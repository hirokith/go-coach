/**
 * /api/credits/* 与 /api/admin/redemption-codes* 路由
 */
import type {
  CreateRedemptionCodeRequest,
  CreateRedemptionCodeResponse,
  RedeemCodeResponse,
} from '../../shared/credits';
import { buildLocalizedErrorJson, resolveRequestLocale } from '../i18n';
import {
  type AuthEnv,
  isAllowedMutationOrigin,
  resolveSessionFromRequest,
} from '../auth/session';
import { getWalletSummary } from './ledger';
import {
  createRedemptionCodes,
  listRedemptionCodes,
  redeemCodeForUser,
  setRedemptionCodeStatus,
} from './redemption';

function jsonNoStore(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export async function handleCreditsAndAdminRequest(
  request: Request,
  url: URL,
  env: AuthEnv,
): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  const locale = resolveRequestLocale(request, undefined, 'zh-CN');

  if (method !== 'GET' && method !== 'HEAD' && !isAllowedMutationOrigin(request, url)) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'invalid_origin'), 403);
  }
  if (!env.DB) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'db_unconfigured'), 503);
  }

  const session = await resolveSessionFromRequest(request, env);
  if (!session) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'auth_required'), 401);
  }

  const isUnlimited = Boolean(session.profile.isUnlimitedAi);

  if (path === '/api/credits/wallet' && method === 'GET') {
    const wallet = await getWalletSummary(env.DB, session.userId, isUnlimited);
    return jsonNoStore({ ok: true, wallet });
  }

  if (path === '/api/credits/redeem' && method === 'POST') {
    const body = await readJsonBody(request);
    const code = typeof body?.code === 'string' ? body.code : '';
    const res = await redeemCodeForUser(env.DB, { userId: session.userId, rawCode: code });
    if (!res.ok) {
      return jsonNoStore({ error: res.error }, res.status);
    }
    const wallet = await getWalletSummary(env.DB, session.userId, isUnlimited);
    const payload: RedeemCodeResponse = {
      ok: true,
      creditAmount: res.creditAmount,
      expiresAt: res.expiresAt,
      wallet,
    };
    return jsonNoStore(payload);
  }

  // 以下接口仅限管理员
  if (path.startsWith('/api/admin/')) {
    if (session.profile.role !== 'admin') {
      return jsonNoStore(buildLocalizedErrorJson(locale, 'admin_only'), 403);
    }

    if (path === '/api/admin/redemption-codes' && method === 'GET') {
      const rows = await listRedemptionCodes(env.DB);
      return jsonNoStore({ ok: true, rows });
    }

    if (path === '/api/admin/redemption-codes' && method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) return jsonNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
      const req: CreateRedemptionCodeRequest = {
        mode: body.mode === 'custom' ? 'custom' : 'batch',
        customCode: typeof body.customCode === 'string' ? body.customCode : undefined,
        count: typeof body.count === 'number' ? body.count : undefined,
        batchName: typeof body.batchName === 'string' ? body.batchName : 'manual',
        creditAmount: Number(body.creditAmount ?? 0),
        maxRedemptions:
          typeof body.maxRedemptions === 'number' ? body.maxRedemptions : undefined,
        grantTtlDays:
          typeof body.grantTtlDays === 'number' ? body.grantTtlDays : null,
        expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null,
      };
      const res = await createRedemptionCodes(env.DB, req);
      if (!res.ok) return jsonNoStore({ error: res.error }, res.status);
      const payload: CreateRedemptionCodeResponse = {
        ok: true,
        codes: res.codes,
        rows: res.rows,
      };
      return jsonNoStore(payload);
    }

    const patchMatch = /^\/api\/admin\/redemption-codes\/([a-zA-Z0-9_-]+)$/.exec(path);
    if (patchMatch && method === 'PATCH') {
      const body = await readJsonBody(request);
      const status = body?.status === 'active' ? 'active' : 'disabled';
      const ok = await setRedemptionCodeStatus(env.DB, patchMatch[1]!, status);
      if (!ok) return jsonNoStore(buildLocalizedErrorJson(locale, 'code_not_found'), 404);
      return jsonNoStore({ ok: true, status });
    }
  }

  return jsonNoStore({ error: 'Not Found' }, 404);
}
