/**
 * Cloudflare Turnstile 服务端校验
 */

export interface TurnstileVerifyResult {
  ok: boolean;
  error?: string;
}

export async function verifyTurnstileToken(args: {
  token?: string | null;
  remoteIp?: string | null;
  secretKey?: string;
}): Promise<TurnstileVerifyResult> {
  const secret = args.secretKey?.trim();
  if (!secret) {
    return { ok: true };
  }

  const token = args.token?.trim();
  if (!token) {
    return { ok: false, error: '请先完成人机验证' };
  }

  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', token);
  if (args.remoteIp?.trim()) {
    body.set('remoteip', args.remoteIp.trim());
  }

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      return { ok: false, error: '人机验证服务暂不可用，请稍后重试' };
    }
    const data = (await res.json()) as { success?: boolean };
    if (data.success === true) {
      return { ok: true };
    }
    return { ok: false, error: '人机验证未通过，请刷新重试' };
  } catch {
    return { ok: false, error: '人机验证连接超时，请稍后重试' };
  }
}
