/**
 * 本地 Worker 开发启动器 (`pnpm run dev:worker`)
 *
 * 代理自动识别优先级：
 * 1. 终端环境变量：`HTTPS_PROXY` / `https_proxy` / `HTTP_PROXY` / `http_proxy` / `ALL_PROXY` / `all_proxy`；
 * 2. 项目 `.dev.vars` 中的同名代理配置；
 * 3. macOS 系统网络代理 (`scutil --proxy`)；
 * 4. 本机常见本地代理客户端监听端口自动探测（如 Clash `7890/7897`、V2Ray/Xray `10808/10809`、Surge `6152` 等）。
 *
 * 同时为 Google Gemini (`generativelanguage.googleapis.com`) 与 OpenAI (`api.openai.com`) 建立独立本地回环代理桥，
 * 确保 `workerd` 运行时内无论使用 `GEMINI_API_KEY` 还是 `OPENAI_API_KEY` 均可无缝走代理出站。
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectMacOsSystemProxy,
  maskProxyUrl,
  parseDevVarsFile,
  resolveProxyEnvConfig,
  shouldBypassProxy,
  startOpenAiLocalProxyBridge,
} from './proxyRelayServer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const COMMON_LOCAL_PROXY_PORTS = [7890, 7897, 10808, 10809, 6152, 1087, 7891, 1080, 8118];

function probeLocalPort(port, timeoutMs = 220) {
  return new Promise((resolve) => {
    const s = net.connect({ host: 'localhost', port });
    const t = setTimeout(() => {
      s.destroy();
      resolve(false);
    }, timeoutMs);
    s.once('connect', () => {
      clearTimeout(t);
      s.destroy();
      resolve(true);
    });
    s.once('error', () => {
      clearTimeout(t);
      s.destroy();
      resolve(false);
    });
  });
}

async function detectFallbackLocalProxy() {
  const sysProxy = detectMacOsSystemProxy();
  if (sysProxy) return { url: sysProxy, source: 'macOS 系统代理' };

  for (const port of COMMON_LOCAL_PROXY_PORTS) {
    if (await probeLocalPort(port)) {
      return { url: `http://localhost:${port}`, source: `本机开放代理端口 :${port}` };
    }
  }
  return null;
}

async function main() {
  const devVars = parseDevVarsFile(path.join(projectRoot, '.dev.vars'));
  let proxyConfig = resolveProxyEnvConfig(process.env, devVars);
  let proxySource = 'http_proxy/https_proxy 环境变量';

  if (!proxyConfig.hasProxy) {
    const fallback = await detectFallbackLocalProxy();
    if (fallback) {
      proxyConfig = {
        httpsProxy: fallback.url,
        httpProxy: fallback.url,
        noProxy: proxyConfig.noProxy,
        hasProxy: true,
      };
      proxySource = fallback.source;
    }
  }

  const openAiBaseUrl =
    process.env.OPENAI_BASE_URL?.trim() ||
    devVars.OPENAI_BASE_URL?.trim() ||
    'https://api.openai.com/v1';

  const geminiBaseUrl =
    process.env.GEMINI_BASE_URL?.trim() ||
    devVars.GEMINI_BASE_URL?.trim() ||
    'https://generativelanguage.googleapis.com/v1beta';

  const extraArgs = process.argv.slice(2);
  const wranglerArgs = ['dev', ...extraArgs];

  /** @type {Array<{ port: number; close: () => Promise<void> }>} */
  const bridges = [];
  const activeBridgedTargets = [];

  if (proxyConfig.hasProxy) {
    const targets = [
      { label: 'Gemini', baseUrl: geminiBaseUrl, varName: 'GEMINI_LOCAL_PROXY_PORT' },
      { label: 'OpenAI', baseUrl: openAiBaseUrl, varName: 'OPENAI_LOCAL_PROXY_PORT' },
      { label: 'HuggingFace', baseUrl: 'https://huggingface.co', varName: 'HF_LOCAL_PROXY_PORT' },
      { label: 'jsDelivr', baseUrl: 'https://cdn.jsdelivr.net', varName: 'JSDELIVR_LOCAL_PROXY_PORT' },
      { label: 'GoogleFontsStatic', baseUrl: 'https://fonts.gstatic.com', varName: 'GSTATIC_LOCAL_PROXY_PORT' },
    ];

    for (const item of targets) {
      const parsed = new URL(item.baseUrl);
      const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
      if (shouldBypassProxy(parsed.hostname, port, proxyConfig.noProxy)) continue;

      const b = await startOpenAiLocalProxyBridge({
        upstreamBaseUrl: item.baseUrl,
        httpsProxy: proxyConfig.httpsProxy,
        httpProxy: proxyConfig.httpProxy,
        noProxy: proxyConfig.noProxy,
      });
      bridges.push(b);
      wranglerArgs.push('--var', `${item.varName}:${b.port}`);
      activeBridgedTargets.push(`${item.label}(:${b.port}->${parsed.host})`);
    }
  }

  if (activeBridgedTargets.length > 0) {
    console.info(
      `\x1b[36m[go-coach]\x1b[0m 已启用本地代理 [${proxySource}: ${maskProxyUrl(proxyConfig.httpsProxy || proxyConfig.httpProxy)}]，出站桥接：${activeBridgedTargets.join(' | ')}`,
    );
  } else {
    console.info('\x1b[33m[go-coach]\x1b[0m 未检测到本地代理，Gemini / OpenAI 请求将直接连接');
  }

  const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const mergedNoProxy = Array.from(
    new Set(
      [
        ...existingNoProxy
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        'localhost',
        '127.0.0.1',
      ],
    ),
  ).join(',');

  const wranglerBin = path.join(
    projectRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler',
  );

  const child = spawn(wranglerBin, wranglerArgs, {
    cwd: projectRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      NO_PROXY: mergedNoProxy,
      no_proxy: mergedNoProxy,
    },
  });

  const cleanup = async () => {
    while (bridges.length > 0) {
      const b = bridges.pop();
      if (b) await b.close().catch(() => {});
    }
  };

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!child.killed) {
        child.kill(sig);
      }
    });
  }

  child.on('exit', async (code, signal) => {
    await cleanup();
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

main().catch((err) => {
  console.error('[go-coach] 启动 dev:worker 失败:', err);
  process.exit(1);
});
