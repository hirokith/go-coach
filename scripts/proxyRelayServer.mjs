/**
 * 本地 OpenAI 出站代理桥接服务（零第三方依赖，纯 Node 22 原生实现）
 *
 * 背景：Cloudflare Wrangler 本地 `workerd` 运行时内的 `fetch()` 默认忽略宿主机的 `http_proxy` / `https_proxy`
 * 环境变量（cloudflare/workers-sdk#4515, #6443）。
 * 本模块支持：
 * 1. 自动识别 `HTTPS_PROXY` / `https_proxy` / `HTTP_PROXY` / `http_proxy` / `ALL_PROXY` / `all_proxy` 与 `.dev.vars`；
 * 2. 同时支持 HTTP CONNECT 正向代理与 SOCKS5 / SOCKS5H 代理（若将纯 SOCKS5 端口配成了 `http://`，自动无缝回退尝试 SOCKS5）；
 * 3. 通过自定义 `https.Agent.createConnection` 将未触发 `secureConnect` 的新鲜 `TLSSocket` 交给 Node 原生 `https.request`，无缓冲流式回传 SSE 响应。
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

/**
 * 解析 `.dev.vars` 中的键值对（作为环境变量的兜底来源）
 * @param {string} [filePath]
 * @returns {Record<string, string>}
 */
export function parseDevVarsFile(filePath = '.dev.vars') {
  /** @type {Record<string, string>} */
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  } catch {
    // ignore read errors
  }
  return out;
}

/**
 * 读取 macOS 系统级网络代理 (`scutil --proxy`) 作为终端未 export 环境变量时的兜底
 */
export function detectMacOsSystemProxy() {
  if (process.platform !== 'darwin') return '';
  try {
    const out = execSync('scutil --proxy', { encoding: 'utf8', timeout: 1500 });
    const getField = (k) => {
      const m = new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, 'm').exec(out);
      return m ? m[1].trim() : '';
    };
    if (getField('HTTPSEnable') === '1') {
      const host = getField('HTTPSProxy');
      const port = getField('HTTPSPort');
      if (host && port) return `http://${host}:${port}`;
    }
    if (getField('HTTPEnable') === '1') {
      const host = getField('HTTPProxy');
      const port = getField('HTTPPort');
      if (host && port) return `http://${host}:${port}`;
    }
    if (getField('SOCKSEnable') === '1') {
      const host = getField('SOCKSProxy');
      const port = getField('SOCKSPort');
      if (host && port) return `socks5h://${host}:${port}`;
    }
  } catch {
    // ignore
  }
  return '';
}

/**
 * 读取宿主机 `https_proxy` / `http_proxy` / `all_proxy` / `no_proxy` 配置（大小写均兼容）
 * @param {NodeJS.ProcessEnv} [env]
 * @param {Record<string, string>} [fallbackVars]
 */
export function resolveProxyEnvConfig(env = process.env, fallbackVars = {}) {
  const pick = (...keys) => {
    for (const k of keys) {
      const v = env[k]?.trim() || fallbackVars[k]?.trim();
      if (v) return v;
    }
    return '';
  };

  const httpsProxy = pick('HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy');
  const httpProxy = pick('HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy');
  const noProxy = pick('NO_PROXY', 'no_proxy');

  return {
    httpsProxy: httpsProxy || httpProxy,
    httpProxy: httpProxy || httpsProxy,
    noProxy,
    hasProxy: Boolean(httpsProxy || httpProxy),
  };
}

/**
 * 判断目标主机是否命中 `NO_PROXY` / `no_proxy` 免代理规则
 * @param {string} hostname
 * @param {number} port
 * @param {string} [noProxy]
 */
export function shouldBypassProxy(hostname, port, noProxy = '') {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.startsWith('127.') || host === '::1' || host === '[::1]') {
    return true;
  }
  if (!noProxy.trim()) return false;

  const rules = noProxy
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const rule of rules) {
    if (rule === '*') return true;
    const [ruleHostRaw, rulePort] = rule.split(':');
    if (!ruleHostRaw) continue;
    if (rulePort && String(port) !== rulePort) continue;

    const ruleHost = ruleHostRaw.startsWith('*.') ? ruleHostRaw.slice(1) : ruleHostRaw;
    if (ruleHost.startsWith('.')) {
      if (host === ruleHost.slice(1) || host.endsWith(ruleHost)) return true;
    } else if (host === ruleHost || host.endsWith(`.${ruleHost}`)) {
      return true;
    }
  }
  return false;
}

/**
 * 脱敏展示代理地址（隐藏凭证）
 * @param {string} rawUrl
 */
export function maskProxyUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.includes('://') ? rawUrl : `http://${rawUrl}`);
    if (u.username || u.password) {
      u.username = '***';
      u.password = '***';
    }
    return u.toString().replace(/\/$/, '');
  } catch {
    return rawUrl;
  }
}

/**
 * 构造标准 `HTTP CONNECT` 隧道握手报文（支持 Basic 代理鉴权）
 * @param {URL} proxyUrl
 * @param {string} targetHost
 * @param {number} targetPort
 */
export function buildHttpConnectRequest(proxyUrl, targetHost, targetPort) {
  const auth =
    proxyUrl.username || proxyUrl.password
      ? `Basic ${Buffer.from(`${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`).toString('base64')}`
      : null;

  const lines = [
    `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
    `Host: ${targetHost}:${targetPort}`,
    'Proxy-Connection: Keep-Alive',
  ];
  if (auth) lines.push(`Proxy-Authorization: ${auth}`);
  lines.push('', '');
  return lines.join('\r\n');
}

/**
 * 解析代理服务器返回的 `HTTP/1.x 200 Connection Established` 响应头并分离黏包余量字节
 * @param {Buffer} headerBuf
 * @returns {{ complete: boolean; statusCode?: number; statusLine?: string; leftover?: Buffer }}
 */
export function parseHttpConnectResponse(headerBuf) {
  const endIdx = headerBuf.indexOf('\r\n\r\n');
  if (endIdx < 0) {
    return { complete: false };
  }
  const headerText = headerBuf.subarray(0, endIdx).toString('latin1');
  const statusLine = headerText.split('\r\n')[0] || '';
  const match = /^HTTP\/1\.[01]\s+(\d{3})/i.exec(statusLine);
  const statusCode = match ? Number(match[1]) : 0;
  const leftover = headerBuf.subarray(endIdx + 4);
  return { complete: true, statusCode, statusLine, leftover };
}

/**
 * 通过 HTTP/HTTPS 正向代理发起 `CONNECT` 隧道
 * @param {URL} proxyUrl
 * @param {string} targetHost
 * @param {number} targetPort
 * @param {number} [timeoutMs]
 * @returns {Promise<net.Socket | tls.TLSSocket>}
 */
function openHttpConnectTunnel(proxyUrl, targetHost, targetPort, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const isHttpsProxy = proxyUrl.protocol === 'https:';
    const proxyPort = Number(proxyUrl.port) || (isHttpsProxy ? 443 : 8080);
    const proxyHost = proxyUrl.hostname;

    const socket = isHttpsProxy
      ? tls.connect({ host: proxyHost, port: proxyPort, servername: proxyHost })
      : net.connect({ host: proxyHost, port: proxyPort });

    socket.setNoDelay(true);
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(new Error(`HTTP CONNECT 代理 ${proxyHost}:${proxyPort} 握手超时 (${timeoutMs}ms)`));
      }
    }, timeoutMs);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    };

    socket.once('error', fail);
    socket.once('close', () => {
      if (!settled) fail(new Error(`代理 ${proxyHost}:${proxyPort} 在 CONNECT 握手期间主动关闭连接`));
    });

    const onConnected = () => {
      let headerBuf = Buffer.alloc(0);
      const onData = (chunk) => {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const parsed = parseHttpConnectResponse(headerBuf);
        if (!parsed.complete) {
          if (headerBuf.length > 16384) {
            fail(new Error('代理 CONNECT 响应头超长'));
          }
          return;
        }

        socket.removeListener('data', onData);
        if (parsed.statusCode !== 200) {
          fail(new Error(`代理 CONNECT ${targetHost}:${targetPort} 返回异常: ${parsed.statusLine}`));
          return;
        }

        if (parsed.leftover && parsed.leftover.length > 0) {
          socket.unshift(parsed.leftover);
        }

        settled = true;
        clearTimeout(timer);
        socket.removeListener('error', fail);
        resolve(socket);
      };

      socket.on('data', onData);
      socket.write(buildHttpConnectRequest(proxyUrl, targetHost, targetPort));
    };

    socket.once(isHttpsProxy ? 'secureConnect' : 'connect', onConnected);
  });
}

/**
 * 通过 SOCKS5 / SOCKS5H 代理建立隧道
 * @param {URL} proxyUrl
 * @param {string} targetHost
 * @param {number} targetPort
 * @param {number} [timeoutMs]
 * @returns {Promise<net.Socket>}
 */
function openSocks5Tunnel(proxyUrl, targetHost, targetPort, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxyUrl.port) || 1080;
    const proxyHost = proxyUrl.hostname;
    const hasAuth = Boolean(proxyUrl.username || proxyUrl.password);
    const socket = net.connect({ host: proxyHost, port: proxyPort });
    socket.setNoDelay(true);

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(new Error(`SOCKS5 代理 ${proxyHost}:${proxyPort} 握手超时 (${timeoutMs}ms)`));
      }
    }, timeoutMs);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    };

    let buf = Buffer.alloc(0);
    /** @type {Array<{ n: number; resolve: (b: Buffer) => void }>} */
    const waiters = [];

    const pumpWaiters = () => {
      while (waiters.length > 0 && buf.length >= waiters[0].n) {
        const w = waiters.shift();
        const slice = buf.subarray(0, w.n);
        buf = buf.subarray(w.n);
        w.resolve(slice);
      }
    };

    const onSocketData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      pumpWaiters();
    };

    const readExact = (n) =>
      new Promise((res) => {
        waiters.push({ n, resolve: res });
        pumpWaiters();
      });

    socket.once('error', fail);
    socket.once('close', () => {
      if (!settled) fail(new Error(`SOCKS5 代理 ${proxyHost}:${proxyPort} 握手中断`));
    });

    socket.once('connect', async () => {
      socket.on('data', onSocketData);
      try {
        socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
        const methodResp = await readExact(2);
        if (methodResp[0] !== 0x05) throw new Error('非 SOCKS5 代理响应');

        if (methodResp[1] === 0x02) {
          const u = Buffer.from(decodeURIComponent(proxyUrl.username), 'utf8');
          const p = Buffer.from(decodeURIComponent(proxyUrl.password), 'utf8');
          socket.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
          const authResp = await readExact(2);
          if (authResp[1] !== 0x00) throw new Error('SOCKS5 代理认证失败');
        } else if (methodResp[1] !== 0x00) {
          throw new Error(`SOCKS5 代理拒绝无密码认证 (${methodResp[1]})`);
        }

        const hostBuf = Buffer.from(targetHost, 'utf8');
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        socket.write(
          Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]),
        );

        const head = await readExact(4);
        if (head[1] !== 0x00) throw new Error(`SOCKS5 CONNECT 失败 (REP=${head[1]})`);
        const atyp = head[3];
        if (atyp === 0x01) await readExact(6);
        else if (atyp === 0x04) await readExact(18);
        else if (atyp === 0x03) {
          const lenBuf = await readExact(1);
          await readExact(lenBuf[0] + 2);
        }

        socket.removeListener('data', onSocketData);
        if (buf.length > 0) {
          socket.unshift(buf);
        }

        settled = true;
        clearTimeout(timer);
        socket.removeListener('error', fail);
        resolve(socket);
      } catch (err) {
        socket.removeListener('data', onSocketData);
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

/**
 * 智能建立代理隧道：若配置为 `socks5://` 直接走 SOCKS5；若配置为 `http://` 先走 HTTP CONNECT，
 * 若端口实际为纯 SOCKS5 监听（如 V2Ray 10808 端口），自动无缝回退尝试 SOCKS5 握手
 */
async function openSmartProxyTunnel(proxyUrl, targetHost, targetPort) {
  const isSocks =
    proxyUrl.protocol === 'socks5:' ||
    proxyUrl.protocol === 'socks5h:' ||
    proxyUrl.protocol === 'socks:';
  if (isSocks) {
    return openSocks5Tunnel(proxyUrl, targetHost, targetPort);
  }
  try {
    return await openHttpConnectTunnel(proxyUrl, targetHost, targetPort);
  } catch (httpErr) {
    if (proxyUrl.protocol === 'http:') {
      try {
        return await openSocks5Tunnel(proxyUrl, targetHost, targetPort);
      } catch {
        // throw original HTTP CONNECT error
      }
    }
    throw httpErr;
  }
}

/**
 * 发起经由本地代理隧道的上游请求
 */
async function dispatchProxiedRequest({ targetUrl, method, headers, bodyBuffer, proxyConfig }) {
  const isHttpsTarget = targetUrl.protocol === 'https:';
  const targetPort = Number(targetUrl.port) || (isHttpsTarget ? 443 : 80);
  const rawProxy = isHttpsTarget ? proxyConfig.httpsProxy : proxyConfig.httpProxy;
  const useProxy =
    Boolean(rawProxy) && !shouldBypassProxy(targetUrl.hostname, targetPort, proxyConfig.noProxy);

  const forwardHeaders = { ...headers, host: targetUrl.host };

  if (!useProxy) {
    const mod = isHttpsTarget ? https : http;
    return new Promise((resolve, reject) => {
      const req = mod.request(targetUrl, { method, headers: forwardHeaders }, (res) => resolve(res));
      req.once('error', reject);
      if (bodyBuffer.length > 0) req.write(bodyBuffer);
      req.end();
    });
  }

  const proxyUrl = new URL(rawProxy.includes('://') ? rawProxy : `http://${rawProxy}`);
  const isSocks =
    proxyUrl.protocol === 'socks5:' ||
    proxyUrl.protocol === 'socks5h:' ||
    proxyUrl.protocol === 'socks:';

  if (!isHttpsTarget && !isSocks) {
    const isHttpsProxy = proxyUrl.protocol === 'https:';
    const mod = isHttpsProxy ? https : http;
    const proxyPort = Number(proxyUrl.port) || (isHttpsProxy ? 443 : 8080);
    const reqHeaders = { ...forwardHeaders };
    if (proxyUrl.username || proxyUrl.password) {
      const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
      reqHeaders['proxy-authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
    }

    return new Promise((resolve, reject) => {
      const req = mod.request(
        {
          host: proxyUrl.hostname,
          port: proxyPort,
          method,
          path: targetUrl.toString(),
          headers: reqHeaders,
        },
        (res) => resolve(res),
      );
      req.once('error', reject);
      if (bodyBuffer.length > 0) req.write(bodyBuffer);
      req.end();
    });
  }

  const rawTunnelSocket = await openSmartProxyTunnel(proxyUrl, targetUrl.hostname, targetPort);

  if (!isHttpsTarget) {
    const agent = new http.Agent({ keepAlive: false });
    agent.createConnection = (_opts, cb) => {
      if (typeof cb === 'function') cb(null, rawTunnelSocket);
      return rawTunnelSocket;
    };
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: targetUrl.hostname,
          port: targetPort,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method,
          headers: forwardHeaders,
          agent,
        },
        (res) => resolve(res),
      );
      req.once('error', (err) => {
        rawTunnelSocket.destroy();
        reject(err);
      });
      if (bodyBuffer.length > 0) req.write(bodyBuffer);
      req.end();
    });
  }

  // HTTPS 目标：自定义 https.Agent.createConnection，将新鲜 TLSSocket 交由原生 https.request 驱动 secureConnect
  const agent = new https.Agent({ keepAlive: false, servername: targetUrl.hostname });
  agent.createConnection = (_opts, cb) => {
    const tlsSock = tls.connect({
      socket: rawTunnelSocket,
      servername: targetUrl.hostname,
    });
    tlsSock.setNoDelay(true);
    if (typeof cb === 'function') cb(null, tlsSock);
    return tlsSock;
  };

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: targetUrl.hostname,
        port: targetPort,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method,
        headers: forwardHeaders,
        servername: targetUrl.hostname,
        agent,
      },
      (res) => resolve(res),
    );
    req.once('error', (err) => {
      rawTunnelSocket.destroy();
      reject(err);
    });
    if (bodyBuffer.length > 0) req.write(bodyBuffer);
    req.end();
  });
}

/**
 * 启动固定上游源站 (`upstreamBaseUrl`，默认 `https://api.openai.com/v1`) 的本地回环代理桥接服务
 * @param {{
 *   upstreamBaseUrl?: string;
 *   httpsProxy: string;
 *   httpProxy: string;
 *   noProxy?: string;
 * }} opts
 * @returns {Promise<{ port: number; close: () => Promise<void> }>}
 */
export async function startOpenAiLocalProxyBridge(opts) {
  const upstreamParsed = new URL(opts.upstreamBaseUrl || 'https://api.openai.com/v1');
  const upstreamOrigin = upstreamParsed.origin;

  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const ch of req) {
        chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
      }
      const bodyBuffer = Buffer.concat(chunks);

      /** @type {Record<string, string | string[]>} */
      const cleanHeaders = {};
      const skip = new Set([
        'host',
        'connection',
        'keep-alive',
        'proxy-connection',
        'transfer-encoding',
        'content-length',
      ]);
      for (const [k, v] of Object.entries(req.headers)) {
        if (v !== undefined && !skip.has(k.toLowerCase())) {
          cleanHeaders[k] = v;
        }
      }
      if (bodyBuffer.length > 0) {
        cleanHeaders['content-length'] = String(bodyBuffer.length);
      }

      let currentTargetUrl = new URL(req.url || '/', upstreamOrigin);
      const isSafeRedirectMethod = req.method === 'GET' || req.method === 'HEAD';
      let upstreamRes = null;

      for (let hops = 0; hops <= 5; hops += 1) {
        const resCandidate = await dispatchProxiedRequest({
          targetUrl: currentTargetUrl,
          method: req.method || 'POST',
          headers: cleanHeaders,
          bodyBuffer,
          proxyConfig: {
            httpsProxy: opts.httpsProxy,
            httpProxy: opts.httpProxy,
            noProxy: opts.noProxy ?? '',
          },
        });
        const statusCode = resCandidate.statusCode || 200;
        const locationHeader = resCandidate.headers.location;
        const isRedirect =
          statusCode === 301 ||
          statusCode === 302 ||
          statusCode === 303 ||
          statusCode === 307 ||
          statusCode === 308;

        if (isSafeRedirectMethod && isRedirect && typeof locationHeader === 'string') {
          resCandidate.resume();
          if (hops >= 5) {
            throw new Error('上游重定向次数超过限制');
          }
          currentTargetUrl = new URL(locationHeader, currentTargetUrl);
          continue;
        }
        upstreamRes = resCandidate;
        break;
      }

      if (!upstreamRes) {
        throw new Error('上游重定向次数超过限制');
      }

      /** @type {Record<string, string | string[]>} */
      const outHeaders = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (
          v !== undefined &&
          k.toLowerCase() !== 'transfer-encoding' &&
          k.toLowerCase() !== 'connection'
        ) {
          outHeaders[k] = v;
        }
      }

      res.socket?.setNoDelay(true);
      res.writeHead(upstreamRes.statusCode || 200, outHeaders);
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      req.once('close', () => {
        if (!res.writableEnded) {
          upstreamRes.destroy();
        }
      });

      upstreamRes.pipe(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      }
      res.end(JSON.stringify({ error: { message: `本地代理连接失败: ${msg}` } }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, 'localhost', () => resolve(undefined));
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    port,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
