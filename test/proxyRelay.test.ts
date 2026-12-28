import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- ESM Node launcher helper
import { buildHttpConnectRequest, maskProxyUrl, parseHttpConnectResponse, resolveProxyEnvConfig, shouldBypassProxy, startOpenAiLocalProxyBridge } from '../scripts/proxyRelayServer.mjs';
import { streamOpenAiResponses } from '../worker/openaiResponses';

function resolveLocalProxyBaseUrl(
  rawBaseUrl: string | undefined,
  localProxyPort: string | undefined,
): string {
  const rawBase = rawBaseUrl?.trim() || 'https://api.openai.com/v1';
  const localPort = localProxyPort?.trim();
  if (localPort && /^\d{2,5}$/.test(localPort)) {
    const parsed = new URL(rawBase);
    const pathPart = parsed.pathname.replace(/\/+$/, '') || '/v1';
    return `http://localhost:${localPort}${pathPart}`;
  }
  return rawBase;
}

describe('本地 http_proxy / https_proxy 环境变量识别与 OpenAI 代理桥接', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('正确按大小写优先级读取 https_proxy / http_proxy 并匹配 no_proxy 豁免规则', () => {
    const cfg = resolveProxyEnvConfig(
      {
        http_proxy: 'http://proxy-http.example.test:7890',
        https_proxy: 'http://user:secret@proxy-https.example.test:7891',
        no_proxy: 'internal.example.test, .corp.test, custom.example.test:8080',
      },
      {},
    );

    expect(cfg.hasProxy).toBe(true);
    expect(cfg.httpsProxy).toBe('http://user:secret@proxy-https.example.test:7891');
    expect(cfg.httpProxy).toBe('http://proxy-http.example.test:7890');
    expect(maskProxyUrl(cfg.httpsProxy)).toBe('http://***:***@proxy-https.example.test:7891');

    expect(shouldBypassProxy('api.openai.com', 443, cfg.noProxy)).toBe(false);
    expect(shouldBypassProxy('localhost', 8787, cfg.noProxy)).toBe(true);
    expect(shouldBypassProxy('internal.example.test', 443, cfg.noProxy)).toBe(true);
    expect(shouldBypassProxy('sub.internal.example.test', 443, cfg.noProxy)).toBe(true);
    expect(shouldBypassProxy('dev.corp.test', 80, cfg.noProxy)).toBe(true);
    expect(shouldBypassProxy('custom.example.test', 8080, cfg.noProxy)).toBe(true);
    expect(shouldBypassProxy('custom.example.test', 443, cfg.noProxy)).toBe(false);
  });

  it('正确生成带 Basic 认证的 HTTP CONNECT 隧道握手并分离 TLS 粘包余量字节', () => {
    const proxyUrl = new URL('http://alice:pass123@proxy.example.test:7890');
    const reqWire = buildHttpConnectRequest(proxyUrl, 'api.openai.com', 443);
    expect(reqWire).toContain('CONNECT api.openai.com:443 HTTP/1.1\r\n');
    expect(reqWire).toContain('Proxy-Authorization: Basic YWxpY2U6cGFzczEyMw==\r\n');

    const rawResp = Buffer.from(
      'HTTP/1.1 200 Connection Established\r\nProxy-Agent: Clash\r\n\r\n\x16\x03\x01',
      'latin1',
    );
    const parsed = parseHttpConnectResponse(rawResp);
    expect(parsed.complete).toBe(true);
    expect(parsed.statusCode).toBe(200);
    expect(parsed.leftover?.length).toBe(3);
  });

  it('注入本地代理桥接端口后，OpenAI 流式请求自动路由至本地桥接并完整解析 SSE 增量与错误事件', async () => {
    const effectiveBase = resolveLocalProxyBaseUrl('https://api.openai.com/v1', '58123');
    expect(effectiveBase).toBe('http://localhost:58123/v1');
    expect(resolveLocalProxyBaseUrl('https://api.openai.com/v1', undefined)).toBe(
      'https://api.openai.com/v1',
    );

    let requestedUrl = '';
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"type":"response.created","response":{"id":"resp_proxy_ok"}}\n\n',
      'data: {"type":"response.output_text.delta","delta":"通过本地代理"}\n\n',
      'data: {"type":"response.output_text.delta","delta":"流式返回成功！"}\n\n',
      'data: {"type":"response.completed","response":{"id":"resp_proxy_ok","output":[]}}\n\n',
      'data: [DONE]\n\n',
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      requestedUrl = String(input);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const c of sseChunks) controller.enqueue(encoder.encode(c));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    });

    const deltas: string[] = [];
    const res = await streamOpenAiResponses({
      apiKey: 'sk-test',
      baseUrl: effectiveBase,
      model: 'gpt-6-luna',
      effort: 'low',
      promptCacheKey: 'go-coach:proxy',
      input: [{ role: 'user', content: '测试代理' }],
      onTextDelta: (d) => deltas.push(d),
    });

    expect(requestedUrl).toBe('http://localhost:58123/v1/responses');
    expect(deltas).toEqual(['通过本地代理', '流式返回成功！']);
    expect(res.fullText).toBe('通过本地代理流式返回成功！');
    expect(res.responseId).toBe('resp_proxy_ok');
  });

  it('上游重定向超过 5 跳限制时中断循环并返回 502 错误响应', async () => {
    let hitCount = 0;
    const redirectServer = http.createServer((_req, res) => {
      hitCount += 1;
      res.writeHead(302, { Location: `/loop-${hitCount}` });
      res.end();
    });
    await new Promise<void>((resolve) => redirectServer.listen(0, '127.0.0.1', resolve));
    const redirectAddr = redirectServer.address();
    const redirectPort = typeof redirectAddr === 'object' && redirectAddr ? redirectAddr.port : 0;

    const bridge = await startOpenAiLocalProxyBridge({
      upstreamBaseUrl: `http://127.0.0.1:${redirectPort}/v1`,
      httpsProxy: '',
      httpProxy: '',
      noProxy: '127.0.0.1,localhost',
    });

    try {
      const resp = await fetch(`http://localhost:${bridge.port}/loop-0`, {
        method: 'GET',
        redirect: 'manual',
      });
      expect(resp.status).toBe(502);
      const body = (await resp.json()) as { error?: { message?: string } };
      expect(body.error?.message).toContain('上游重定向次数超过限制');
      expect(hitCount).toBe(6); // hops 0..5 共尝试 6 次，第 6 次仍为 302 时抛出超限
    } finally {
      await bridge.close();
      await new Promise<void>((resolve) => redirectServer.close(() => resolve()));
    }
  });
});
