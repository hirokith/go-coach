/**
 * PlayerDO: 按不可变 user_id 命名的个人云同步 Durable Object（内置 SQLite）
 *
 * 负责同步：
 * 1. 段位档案（player_profile，按 updatedAt LWW）；
 * 2. 界面偏好（player_prefs，按 updatedAt LWW）；
 * 3. 对局棋谱列表与 SGF 快照（player_games，支持 deleted_at 墓碑防复活）；
 * 4. 错题本（player_mistakes，支持 deleted_at 墓碑，同题合并取 Math.max(solvedCount)）。
 */
import { DurableObject } from 'cloudflare:workers';
import { mergeProfilesForSync, sanitizeProfileState } from '../shared/practiceGrowth';
import type {
  CloudSyncPushPayload,
  CloudSyncSnapshot,
  SyncedGameEntry,
  SyncedGameRecord,
  SyncedGameSnapshot,
  SyncedMistakeRecord,
  SyncedPreferences,
  SyncedProfileEnvelope,
} from '../shared/sync';

const MAX_GAMES = 100;
const MAX_MISTAKES = 120;
const MAX_SGF_CHARS = 200_000;
const MAX_PUSH_BYTES = 2 * 1024 * 1024;
const GAME_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;

export class PlayerDO extends DurableObject<Record<string, unknown>> {
  private initialized = false;

  private ensureSchema(): void {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sync_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        initialized_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        profile_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_prefs (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        prefs_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_games (
        game_id TEXT PRIMARY KEY,
        entry_json TEXT NOT NULL,
        snapshot_json TEXT,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS player_mistakes (
        id TEXT PRIMARY KEY,
        item_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
    `);
    this.initialized = true;
  }

  private touchMeta(now: number): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO sync_meta (id, initialized_at, updated_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`,
      now,
      now,
    );
  }

  private readSnapshot(): CloudSyncSnapshot {
    this.ensureSchema();
    const metaRow = this.ctx.storage.sql
      .exec('SELECT initialized_at FROM sync_meta WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;

    const profileRow = this.ctx.storage.sql
      .exec('SELECT profile_json, updated_at FROM player_profile WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    let profile: SyncedProfileEnvelope | null = null;
    if (profileRow?.profile_json) {
      try {
        profile = {
          profile: sanitizeProfileState(JSON.parse(String(profileRow.profile_json))),
          updatedAt: Number(profileRow.updated_at ?? 0),
        };
      } catch {
        profile = null;
      }
    }

    const prefsRow = this.ctx.storage.sql
      .exec('SELECT prefs_json, updated_at FROM player_prefs WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    let prefs: SyncedPreferences | null = null;
    if (prefsRow?.prefs_json) {
      try {
        prefs = {
          ...(JSON.parse(String(prefsRow.prefs_json)) as SyncedPreferences),
          updatedAt: Number(prefsRow.updated_at ?? 0),
        };
      } catch {
        prefs = null;
      }
    }

    const gameRows = this.ctx.storage.sql
      .exec(
        `SELECT game_id, entry_json, snapshot_json, updated_at, deleted_at
         FROM player_games
         ORDER BY updated_at DESC`,
      )
      .toArray() as Array<Record<string, unknown>>;

    const games: SyncedGameRecord[] = [];
    const deletedGameIds: Array<{ gameId: string; deletedAt: number }> = [];
    for (const r of gameRows) {
      const gameId = String(r.game_id);
      if (r.deleted_at !== null && r.deleted_at !== undefined) {
        deletedGameIds.push({ gameId, deletedAt: Number(r.deleted_at) });
        continue;
      }
      if (games.length >= MAX_GAMES) continue;
      try {
        const entry = JSON.parse(String(r.entry_json)) as SyncedGameEntry;
        const snapshot = r.snapshot_json
          ? (JSON.parse(String(r.snapshot_json)) as SyncedGameSnapshot)
          : null;
        games.push({
          gameId,
          entry,
          snapshot,
          updatedAt: Number(r.updated_at ?? 0),
        });
      } catch {
        // skip corrupted row
      }
    }

    const mistakeRows = this.ctx.storage.sql
      .exec(
        `SELECT id, item_json, updated_at, deleted_at
         FROM player_mistakes
         ORDER BY updated_at DESC`,
      )
      .toArray() as Array<Record<string, unknown>>;

    const mistakes: SyncedMistakeRecord[] = [];
    const deletedMistakeIds: Array<{ id: string; deletedAt: number }> = [];
    for (const r of mistakeRows) {
      const id = String(r.id);
      if (r.deleted_at !== null && r.deleted_at !== undefined) {
        deletedMistakeIds.push({ id, deletedAt: Number(r.deleted_at) });
        continue;
      }
      if (mistakes.length >= MAX_MISTAKES) continue;
      try {
        mistakes.push(JSON.parse(String(r.item_json)) as SyncedMistakeRecord);
      } catch {
        // skip corrupted row
      }
    }

    const hasCloudData = Boolean(
      metaRow || profile || games.length > 0 || mistakes.length > 0 || prefs,
    );

    return {
      hasCloudData,
      serverTime: Date.now(),
      profile,
      prefs,
      games,
      deletedGameIds: deletedGameIds.slice(0, 200),
      mistakes,
      deletedMistakeIds: deletedMistakeIds.slice(0, 240),
    };
  }

  private mergePush(payload: CloudSyncPushPayload): CloudSyncSnapshot {
    this.ensureSchema();
    const now = Date.now();
    let changed = false;

    if (payload.profile && typeof payload.profile === 'object' && payload.profile.profile) {
      const incomingTs = Number(payload.profile.updatedAt || now);
      const cleanIncoming = sanitizeProfileState(payload.profile.profile, 15, now);
      const cur = this.ctx.storage.sql
        .exec('SELECT profile_json, updated_at FROM player_profile WHERE id = 1')
        .toArray()[0] as Record<string, unknown> | undefined;

      if (!cur) {
        this.ctx.storage.sql.exec(
          `INSERT INTO player_profile (id, profile_json, updated_at)
           VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at`,
          JSON.stringify(cleanIncoming),
          incomingTs,
        );
        changed = true;
      } else {
        const curTs = Number(cur.updated_at ?? 0);
        const incomingIsNewer = incomingTs >= curTs;
        let existingProfile = cleanIncoming;
        let parsedExisting = false;
        try {
          existingProfile = sanitizeProfileState(JSON.parse(String(cur.profile_json)), 15, now);
          parsedExisting = true;
        } catch {
          parsedExisting = false;
        }
        const merged = parsedExisting
          ? mergeProfilesForSync(existingProfile, cleanIncoming, incomingIsNewer, now)
          : cleanIncoming;
        const nextTs = Math.max(curTs, incomingTs);
        const serializedMerged = JSON.stringify(merged);
        const shouldPersist =
          incomingIsNewer || !parsedExisting || serializedMerged !== JSON.stringify(existingProfile);
        if (shouldPersist) {
          this.ctx.storage.sql.exec(
            `INSERT INTO player_profile (id, profile_json, updated_at)
             VALUES (1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at`,
            serializedMerged,
            nextTs,
          );
          changed = true;
        }
      }
    }

    if (payload.prefs && typeof payload.prefs === 'object') {
      const incomingTs = Number(payload.prefs.updatedAt || now);
      const cur = this.ctx.storage.sql
        .exec('SELECT updated_at FROM player_prefs WHERE id = 1')
        .toArray()[0] as Record<string, unknown> | undefined;
      if (!cur || incomingTs >= Number(cur.updated_at ?? 0)) {
        this.ctx.storage.sql.exec(
          `INSERT INTO player_prefs (id, prefs_json, updated_at)
           VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at`,
          JSON.stringify(payload.prefs),
          incomingTs,
        );
        changed = true;
      }
    }

    // 处理删除墓碑（先写墓碑，防止旧快照同批误复活）
    if (Array.isArray(payload.deletedGameIds)) {
      for (const del of payload.deletedGameIds.slice(0, MAX_GAMES)) {
        if (!del || typeof del.gameId !== 'string' || !GAME_ID_RE.test(del.gameId)) continue;
        const delAt = Number(del.deletedAt || now);
        const cur = this.ctx.storage.sql
          .exec('SELECT updated_at, deleted_at FROM player_games WHERE game_id = ?', del.gameId)
          .toArray()[0] as Record<string, unknown> | undefined;
        const curTs = cur ? Math.max(Number(cur.updated_at ?? 0), Number(cur.deleted_at ?? 0)) : 0;
        if (!cur || delAt >= curTs) {
          this.ctx.storage.sql.exec(
            `INSERT INTO player_games (game_id, entry_json, snapshot_json, updated_at, deleted_at)
             VALUES (?, '{}', NULL, ?, ?)
             ON CONFLICT(game_id) DO UPDATE SET entry_json = '{}', snapshot_json = NULL, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
            del.gameId,
            delAt,
            delAt,
          );
          changed = true;
        }
      }
    }

    if (Array.isArray(payload.games)) {
      for (const rec of payload.games.slice(0, MAX_GAMES)) {
        if (!rec || typeof rec.gameId !== 'string' || !GAME_ID_RE.test(rec.gameId) || !rec.entry) {
          continue;
        }
        const sgf = rec.snapshot?.sgf;
        if (typeof sgf === 'string' && sgf.length > MAX_SGF_CHARS) continue;
        const incomingTs = Number(rec.updatedAt || rec.entry.updatedAt || now);

        const cur = this.ctx.storage.sql
          .exec('SELECT snapshot_json, updated_at, deleted_at FROM player_games WHERE game_id = ?', rec.gameId)
          .toArray()[0] as Record<string, unknown> | undefined;

        if (cur?.deleted_at !== null && cur?.deleted_at !== undefined) {
          // 只有严格更新的写入才能覆盖删除墓碑
          if (incomingTs <= Number(cur.deleted_at)) continue;
        }
        if (cur && incomingTs < Number(cur.updated_at ?? 0)) {
          continue;
        }
        const nextSnapshotJson = rec.snapshot
          ? JSON.stringify(rec.snapshot)
          : cur?.snapshot_json
            ? String(cur.snapshot_json)
            : null;
        this.ctx.storage.sql.exec(
          `INSERT INTO player_games (game_id, entry_json, snapshot_json, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, NULL)
           ON CONFLICT(game_id) DO UPDATE SET
             entry_json = excluded.entry_json,
             snapshot_json = excluded.snapshot_json,
             updated_at = excluded.updated_at,
             deleted_at = NULL`,
          rec.gameId,
          JSON.stringify(rec.entry),
          nextSnapshotJson,
          incomingTs,
        );
        changed = true;
      }
    }

    if (Array.isArray(payload.deletedMistakeIds)) {
      for (const del of payload.deletedMistakeIds.slice(0, MAX_MISTAKES)) {
        if (!del || typeof del.id !== 'string' || del.id.length > 100) continue;
        const delAt = Number(del.deletedAt || now);
        const cur = this.ctx.storage.sql
          .exec('SELECT updated_at, deleted_at FROM player_mistakes WHERE id = ?', del.id)
          .toArray()[0] as Record<string, unknown> | undefined;
        const curTs = cur ? Math.max(Number(cur.updated_at ?? 0), Number(cur.deleted_at ?? 0)) : 0;
        if (!cur || delAt >= curTs) {
          this.ctx.storage.sql.exec(
            `INSERT INTO player_mistakes (id, item_json, updated_at, deleted_at)
             VALUES (?, '{}', ?, ?)
             ON CONFLICT(id) DO UPDATE SET item_json = '{}', updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
            del.id,
            delAt,
            delAt,
          );
          changed = true;
        }
      }
    }

    if (Array.isArray(payload.mistakes)) {
      for (const item of payload.mistakes.slice(0, MAX_MISTAKES)) {
        if (!item || typeof item.id !== 'string' || item.id.length > 100) continue;
        const incomingTs = Number(item.updatedAt || now);
        const cur = this.ctx.storage.sql
          .exec('SELECT item_json, updated_at, deleted_at FROM player_mistakes WHERE id = ?', item.id)
          .toArray()[0] as Record<string, unknown> | undefined;

        if (cur?.deleted_at !== null && cur?.deleted_at !== undefined) {
          if (incomingTs <= Number(cur.deleted_at)) continue;
        }

        let merged = item;
        if (cur?.item_json && (cur.deleted_at === null || cur.deleted_at === undefined)) {
          try {
            const prev = JSON.parse(String(cur.item_json)) as SyncedMistakeRecord;
            const bestSolved = Math.max(Number(prev.solvedCount ?? 0), Number(item.solvedCount ?? 0));
            const base = incomingTs >= Number(cur.updated_at ?? 0) ? item : prev;
            merged = {
              ...base,
              solvedCount: bestSolved,
              updatedAt: Math.max(incomingTs, Number(cur.updated_at ?? 0)),
            };
          } catch {
            // keep incoming item
          }
        }

        this.ctx.storage.sql.exec(
          `INSERT INTO player_mistakes (id, item_json, updated_at, deleted_at)
           VALUES (?, ?, ?, NULL)
           ON CONFLICT(id) DO UPDATE SET
             item_json = excluded.item_json,
             updated_at = excluded.updated_at,
             deleted_at = NULL`,
          item.id,
          JSON.stringify(merged),
          merged.updatedAt,
        );
        changed = true;
      }
    }

    if (changed) {
      this.touchMeta(now);
    }

    return this.readSnapshot();
  }

  override async fetch(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);

    if (url.pathname.endsWith('/state') && request.method === 'GET') {
      return Response.json(this.readSnapshot(), {
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    if (url.pathname.endsWith('/push') && request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > MAX_PUSH_BYTES) {
        return Response.json({ error: '同步数据包过大（上限 2MB）' }, { status: 413 });
      }
      let payload: CloudSyncPushPayload;
      try {
        payload = JSON.parse(raw) as CloudSyncPushPayload;
      } catch {
        return Response.json({ error: '无效的同步 JSON 数据' }, { status: 400 });
      }
      return Response.json(this.mergePush(payload), {
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    return new Response('Not found', { status: 404 });
  }
}
