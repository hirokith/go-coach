import type { Page } from '@playwright/test';

/**
 * 在真实浏览器 E2E 中注入确定性的 KataGo Worker Mock，
 * 免去 94MB 双模型下载与 WebGPU 编译，直接验证完整生产构建的前端交互链路。
 * （真实 EngineBootGate 失败/重试行为由 e2e/boot-gate.spec.ts 单独验证。）
 */
export async function installMockKataGoWorker(page: Page): Promise<void> {
  // 静态 vite preview 无 Worker 后端，拦截字体代理与 session 查询以避免 ECONNREFUSED 噪声
  await page.route('**/r2-fonts/**', (route) => route.abort('failed'));
  await page.route('**/api/session/*/state*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'session_state',
        gameId: 'mock',
        sgf: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
        playerColor: 'black',
        opponentMode: 'ai',
        profile: {
          currentKyu: 15,
          wins: 0,
          losses: 0,
          streak: 0,
          bestKyu: null,
          mistakeTagCounts: {},
        },
        messages: [],
        llmConfigured: false,
      }),
    });
  });

  await page.addInitScript(() => {
    const W = 21;
    const pt = (x: number, y: number) => (y + 1) * W + (x + 1);
    const PREFERRED_POINTS: number[] = [
      pt(15, 3),
      pt(3, 15),
      pt(15, 15),
      pt(3, 3),
      pt(15, 13),
      pt(16, 13),
      pt(5, 3),
      pt(3, 5),
      pt(13, 16),
      pt(16, 5),
      pt(5, 16),
      pt(9, 9),
      pt(9, 3),
      pt(3, 9),
      pt(15, 9),
      pt(9, 15),
      pt(10, 10),
      pt(8, 8),
      pt(12, 12),
      pt(6, 6),
    ];

    function getOccupied(recipe: {
      setup?: Array<[number, number]>;
      moves?: Array<[number, number]>;
    }): Set<number> {
      const occupied = new Set<number>();
      for (const entry of recipe?.setup ?? []) {
        if (Array.isArray(entry) && typeof entry[0] === 'number' && entry[0] >= 0) {
          occupied.add(entry[0]);
        }
      }
      for (const entry of recipe?.moves ?? []) {
        if (Array.isArray(entry) && typeof entry[0] === 'number' && entry[0] >= 0) {
          occupied.add(entry[0]);
        }
      }
      return occupied;
    }

    function pickLegalMoves(
      recipe: { setup?: Array<[number, number]>; moves?: Array<[number, number]> },
      count: number,
    ): number[] {
      const occupied = getOccupied(recipe);
      const out: number[] = [];
      for (const p of PREFERRED_POINTS) {
        if (!occupied.has(p)) {
          out.push(p);
          if (out.length >= count) return out;
        }
      }
      for (let y = 0; y < 19; y++) {
        for (let x = 0; x < 19; x++) {
          const p = pt(x, y);
          if (!occupied.has(p) && !out.includes(p)) {
            out.push(p);
            if (out.length >= count) return out;
          }
        }
      }
      return out;
    }

    function buildAnalysis(
      recipe: {
        setup?: Array<[number, number]>;
        moves?: Array<[number, number]>;
        whiteFirst?: boolean;
      },
      visits: number,
    ) {
      const movesArr = recipe?.moves ?? [];
      const toPlay =
        movesArr.length > 0
          ? movesArr[movesArr.length - 1][1] === 1
            ? 2
            : 1
          : recipe?.whiteFirst
            ? 2
            : 1;
      const legal = pickLegalMoves(recipe, 3);
      const ownership = new Float32Array(361);
      for (let y = 0; y < 19; y++) {
        for (let x = 0; x < 19; x++) {
          ownership[y * 19 + x] = x + y < 18 ? 0.55 : -0.45;
        }
      }
      const policy = new Float32Array(362);
      const candidates = legal.map((mv, idx) => {
        const y = ((mv / W) | 0) - 1;
        const x = (mv % W) - 1;
        policy[y * 19 + x] = 0.45 - idx * 0.12;
        return {
          move: mv,
          visits: Math.max(4, Math.floor(visits / (idx + 2))),
          winrate: toPlay === 1 ? 0.53 - idx * 0.02 : 0.47 - idx * 0.02,
          blackWinrate: 0.53 - idx * 0.02,
          blackScoreLead: 1.8 - idx * 0.9,
          prior: 0.45 - idx * 0.12,
          humanPrior: 0.4 - idx * 0.1,
          pv: [mv],
        };
      });
      return {
        toPlay,
        visits,
        blackWinrate: 0.53,
        blackScoreLead: 1.8,
        blackOwnership: ownership,
        moves: candidates,
        policy,
      };
    }

    const NativeWorker = window.Worker;
    const NativeWebSocket = window.WebSocket;

    class SilentMockWebSocket extends EventTarget {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = SilentMockWebSocket.CLOSED;
      url: string;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor(url: string | URL) {
        super();
        this.url = String(url);
      }
      send() {}
      close() {}
    }

    // 拦截本地无 Worker 后端时的 /api/session/*/ws 连接，避免控制台出现 WebSocket 报错噪声
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args: [string | URL, (string | string[])?]) {
        if (String(args[0] ?? '').includes('/api/session/')) {
          return new SilentMockWebSocket(args[0]) as unknown as WebSocket;
        }
        return new target(...args);
      },
    });

    class MockKataGoWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;
      private cancelled = new Set<string>();
      private terminated = false;

      private emit(data: unknown) {
        if (this.terminated) return;
        setTimeout(() => {
          if (this.terminated) return;
          this.onmessage?.({ data } as MessageEvent);
        }, 5);
      }

      postMessage(msg: Record<string, unknown>) {
        if (this.terminated) return;
        const type = String(msg.type ?? '');
        const id = String(msg.id ?? '');

        if (type === 'cancel') {
          const targetId = String(msg.targetId ?? '');
          if (targetId) {
            this.cancelled.add(targetId);
            this.emit({ type: 'cancelled', id: targetId });
          }
          return;
        }

        if (type === 'init') {
          this.emit({
            type: 'progress',
            progress: { modelKey: 'kata1-b18c384nbt-v1', phase: 'ready', fromCache: true },
          });
          this.emit({
            type: 'progress',
            progress: { modelKey: 'b18c384nbt-humanv0-v1', phase: 'ready', fromCache: true },
          });
          this.emit({
            type: 'ready',
            id,
            backend: 'mock-e2e',
            mainModelName: 'kata1-b18c384nbt-mock',
            humanModelName: 'b18c384nbt-humanv0-mock',
          });
          return;
        }

        if (this.cancelled.has(id)) {
          this.cancelled.delete(id);
          this.emit({ type: 'cancelled', id });
          return;
        }

        const recipe = (msg.recipe ?? msg.beforeRecipe ?? {}) as {
          setup?: Array<[number, number]>;
          moves?: Array<[number, number]>;
          whiteFirst?: boolean;
        };

        if (type === 'bot_move') {
          const an = buildAnalysis(recipe, 24);
          this.emit({
            type: 'bot_move_done',
            id,
            move: an.moves[0]?.move ?? -1,
            analysis: an,
          });
          return;
        }

        if (type === 'analyze') {
          this.emit({
            type: 'analyze_done',
            id,
            analysis: buildAnalysis(recipe, Number(msg.visits ?? 36)),
          });
          return;
        }

        if (type === 'analyze_four_way') {
          const before = buildAnalysis(recipe, Number(msg.visits ?? 24));
          const after = buildAnalysis(recipe, Number(msg.visits ?? 24));
          this.emit({
            type: 'four_way_done',
            id,
            reads: { before, after, threat: null, baseline: null },
          });
          return;
        }

        if (type === 'scan_game_crux') {
          this.emit({
            type: 'scan_game_crux_done',
            id,
            candidates: [],
            curve: [],
          });
        }
      }

      terminate() {
        this.terminated = true;
      }
    }

    window.Worker = new Proxy(NativeWorker, {
      construct(target, args: [string | URL, WorkerOptions?]) {
        const scriptUrl = String(args[0] ?? '');
        if (scriptUrl.includes('katagoWorker')) {
          return new MockKataGoWorker() as unknown as Worker;
        }
        return new target(...args);
      },
    });
  });
}
