/**
 * Worker 访问口令鉴权纯函数：
 * - 已配置 FAMILY_PASSCODE 时严格比对 Authorization Bearer 或 `?passcode=`；
 * - 未配置时默认 fail-closed 拒绝访问，仅放行本地回环地址或显式 `ALLOW_UNAUTHENTICATED_ACCESS=true`。
 */
export interface PasscodeAuthEnv {
  FAMILY_PASSCODE?: string;
  ALLOW_UNAUTHENTICATED_ACCESS?: string;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function checkFamilyPasscode(request: Request, url: URL, env: PasscodeAuthEnv): boolean {
  const expected = env.FAMILY_PASSCODE?.trim();
  if (!expected) {
    return (
      env.ALLOW_UNAUTHENTICATED_ACCESS?.trim().toLowerCase() === 'true' ||
      isLoopbackHostname(url.hostname)
    );
  }

  const authHeader = request.headers.get('Authorization');
  if (authHeader === `Bearer ${expected}`) return true;
  const queryCode = url.searchParams.get('passcode');
  return queryCode === expected;
}
