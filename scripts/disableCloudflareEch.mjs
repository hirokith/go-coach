/**
 * 一键关闭 Cloudflare 域名（tensio.cc）的 ECH 与 HTTP/3 (QUIC)
 *
 * 背景：Cloudflare 免费版默认开启 ECH（外层 SNI 为 cloudflare-ech.com）与 HTTP/3，
 * 在国内部分运营商网络下会直接导致 iPadOS / iOS Safari TLS 握手失败。
 * 本脚本通过 curl `-K -` 标准输入传递鉴权头，避免密钥出现在进程命令行参数中。
 *
 * 用法（推荐 API Token）：
 *   CLOUDFLARE_API_TOKEN="具备 Zone Settings Edit 权限的 Token" pnpm run cf:disable-ech
 * 或 Global API Key（必须同时提供对应 Cloudflare 登录邮箱）：
 *   CLOUDFLARE_EMAIL="你的Cloudflare邮箱" CLOUDFLARE_API_KEY="你的Global_API_Key" pnpm run cf:disable-ech
 */
import { execFileSync } from 'node:child_process';

const DEFAULT_ZONE_ID = '34ba0c650b8e5a6833699292b0cd8d81';

function resolveAuthHeaders() {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (token) {
    return { headers: [`Authorization: Bearer ${token}`] };
  }
  const apiKey = process.env.CLOUDFLARE_API_KEY?.trim();
  const email = process.env.CLOUDFLARE_EMAIL?.trim();
  if (apiKey) {
    if (!email) {
      return {
        error: '使用 CLOUDFLARE_API_KEY (Global API Key) 时必须同时设置 CLOUDFLARE_EMAIL。',
      };
    }
    return { headers: [`X-Auth-Email: ${email}`, `X-Auth-Key: ${apiKey}`] };
  }
  return { error: '缺少 Cloudflare 鉴权环境变量。' };
}

function cfApiRequest(method, url, authHeaders, bodyObj) {
  const configLines = [
    `url = "${url}"`,
    `request = "${method}"`,
    'silent',
    'show-error',
    'header = "Content-Type: application/json"',
    ...authHeaders.map((h) => `header = "${h}"`),
  ];
  if (bodyObj !== undefined) {
    const escaped = JSON.stringify(bodyObj).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    configLines.push(`data = "${escaped}"`);
  }

  const raw = execFileSync('curl', ['--max-time', '25', '-K', '-'], {
    input: `${configLines.join('\n')}\n`,
    encoding: 'utf8',
  });
  return JSON.parse(raw);
}

function main() {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim() || DEFAULT_ZONE_ID;
  const auth = resolveAuthHeaders();
  if (!auth.headers) {
    console.error(auth.error);
    console.error('请打开以下页面获取鉴权信息后重试：');
    console.error('  https://dash.cloudflare.com/profile/api-tokens');
    console.error('');
    console.error('方式一（推荐：带 Zone Settings -> Edit 权限的 API Token）：');
    console.error('  HTTPS_PROXY=http://127.0.0.1:10808 CLOUDFLARE_API_TOKEN="你的_API_Token" pnpm run cf:disable-ech');
    console.error('');
    console.error('方式二（Global API Key，必须同时提供对应 Cloudflare 登录邮箱）：');
    console.error(
      '  HTTPS_PROXY=http://127.0.0.1:10808 CLOUDFLARE_EMAIL="你的Cloudflare邮箱" CLOUDFLARE_API_KEY="你的_Global_API_Key" pnpm run cf:disable-ech',
    );
    process.exit(1);
  }
  const authHeaders = auth.headers;

  let hasFailure = false;
  for (const setting of ['ech', 'http3']) {
    const endpoint = `https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/${setting}`;
    const before = cfApiRequest('GET', endpoint, authHeaders);
    const beforeVal = before?.success ? before.result?.value : `读取失败(${before?.errors?.[0]?.message ?? 'unknown'})`;
    const updated = cfApiRequest('PATCH', endpoint, authHeaders, { value: 'off' });
    if (updated?.success) {
      console.info(`[cf] ${setting}: ${beforeVal} -> ${updated.result?.value}`);
    } else {
      hasFailure = true;
      const errMsg = updated?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || 'unknown';
      console.error(`[cf] ${setting}: ${beforeVal} -> 修改失败 (${errMsg})`);
    }
  }

  if (hasFailure) {
    process.exit(1);
  }
  console.info('[cf] 已成功关闭 ech 与 http3，约 3–5 分钟后 DNS TYPE65 记录中的 ech 字段将清除。');
}

main();
