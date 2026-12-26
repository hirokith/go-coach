import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseYikeShareUrl } from '../shared/yike';
import { BLACK, WHITE } from '../src/core/board19';
import { classifyImportInput, extractFoxChessId, fetchFoxSgf, fetchYikeSgf } from '../src/core/foxwq';
import { GameTree19, normalizeSgfKomi } from '../src/core/sgf';
import { type BrowserScriptBinding, handleYikeSgfRequest } from '../worker/yikeHandler';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 野狐真实对局（293 手，白胜 7¼ 子），双方昵称已替换为「黑方 / 白方」 */
const FOX_SGF = fs.readFileSync(path.join(__dirname, 'fixtures/foxwq-293.sgf'), 'utf8');
/** 弈客少儿围棋真实对局（259 手，黑胜 50¼ 子），双方姓名已替换为「黑方 / 白方」 */
const YIKE_SGF = fs.readFileSync(path.join(__dirname, 'fixtures/yike-259.sgf'), 'utf8');
const SHARE_LINK =
  'https://h5.foxwq.com/yehunewshare/?chessid=1798254366030012588&title=&desc=00992200%5B2%E7%BA%A7%5D%20VS%20zh2020%5B18%E7%BA%A7%5D&catelog=2&statisticsShareType=4&clientType=13&boardsize=19&uid=532293107&report=0';
const YIKE_LINK =
  'https://shaoer.yikeweiqi.com/ifk/chess_detail?p=ZXlKMWMyVnlVMmRtUkdWd2IzUkpaQ0k2TVRneE5qazFORFl3TENKaVlXTnJSbTl5ZDJGeVpDSTZkSEoxWlgwPQ==';

function fakeFetch(handler: () => Promise<Response>): typeof fetch {
  return (() => handler()) as typeof fetch;
}

describe('野狐分享链接解析', () => {
  it('从完整分享链接、分享文案与纯数字编号中提取 chessid', () => {
    expect(extractFoxChessId(SHARE_LINK)).toBe('1798254366030012588');
    expect(extractFoxChessId(`快来看这盘棋 ${SHARE_LINK} 来自野狐围棋`)).toBe('1798254366030012588');
    expect(extractFoxChessId(' 1798254366030012588 ')).toBe('1798254366030012588');
    expect(extractFoxChessId('https://h5.foxwq.com/yehunewshare/?roomid=123')).toBeNull();
    expect(extractFoxChessId('chessid=12345')).toBeNull();
  });

  it('区分 SGF 文本、野狐链接与无法识别的内容', () => {
    expect(classifyImportInput(`棋谱如下：\n${FOX_SGF}`)).toEqual({ kind: 'sgf', sgf: FOX_SGF.trim() });
    expect(classifyImportInput(SHARE_LINK)).toEqual({ kind: 'fox', chessId: '1798254366030012588' });
    expect(classifyImportInput('随便一段文字')).toEqual({ kind: 'unknown' });
  });
});

describe('野狐棋谱拉取', () => {
  it('成功时返回 SGF 原文', async () => {
    const fetchImpl = fakeFetch(async () => Response.json({ result: 0, chess: FOX_SGF }));
    await expect(fetchFoxSgf('1798254366030012588', { fetchImpl })).resolves.toBe(FOX_SGF.trim());
  });

  it('接口未返回棋谱、HTTP 异常、网络异常时给出中文提示', async () => {
    const notFound = fakeFetch(async () => Response.json({ result: 1, chess: '' }));
    await expect(fetchFoxSgf('1798254366030012588', { fetchImpl: notFound })).rejects.toThrow('没有找到这盘棋谱');

    const serverError = fakeFetch(async () => new Response('busy', { status: 502 }));
    await expect(fetchFoxSgf('1798254366030012588', { fetchImpl: serverError })).rejects.toThrow('HTTP 502');

    const offline = fakeFetch(async () => {
      throw new TypeError('Load failed');
    });
    await expect(fetchFoxSgf('1798254366030012588', { fetchImpl: offline })).rejects.toThrow('无法连接野狐服务器');

    await expect(fetchFoxSgf('abc')).rejects.toThrow('编号格式不正确');
  });
});

describe('野狐 SGF 兼容', () => {
  it('百倍贴目编码按规则换算为目数', () => {
    expect(normalizeSgfKomi(375, 'Chinese')).toBe(7.5);
    expect(normalizeSgfKomi(650, 'Japanese')).toBe(6.5);
    expect(normalizeSgfKomi(7.5, 'Chinese')).toBe(7.5);
    expect(normalizeSgfKomi(0, 'Chinese')).toBe(0);
  });

  it('完整解析 293 手真实对局：贴 7.5 目，终局 140 黑 127 白', () => {
    const tree = GameTree19.fromSGF(FOX_SGF);
    const line = tree.mainLine(tree.root);
    const endBoard = line[line.length - 1]!.board;
    let black = 0;
    let white = 0;
    for (const c of endBoard.color) {
      if (c === BLACK) black++;
      else if (c === WHITE) white++;
    }

    expect(line.length - 1).toBe(293);
    expect(tree.komi).toBe(7.5);
    expect(tree.info.RE).toBe('W+7.25');
    expect({ black, white }).toEqual({ black: 140, white: 127 });
    expect(GameTree19.fromSGF(tree.toSGF()).komi).toBe(7.5);
  });
});

describe('弈客分享链接白名单解析与 SSRF 防护', () => {
  it('双层 Base64 解码提取确定性缓存 Key，并支持分享文案中提取', () => {
    const parsed = parseYikeShareUrl(`来看看这盘棋 ${YIKE_LINK}！`);
    expect(parsed).toEqual({
      canonicalUrl: YIKE_LINK,
      cacheKey: 'kifu-cache/yike-depot-181695460.sgf',
    });
    expect(classifyImportInput(YIKE_LINK)).toEqual({
      kind: 'yike',
      canonicalUrl: YIKE_LINK,
    });
  });

  it('拒绝非弈客域名、伪造子域、危险协议、API 路径与空首页', () => {
    expect(parseYikeShareUrl('https://evil.com/?p=abc')).toBeNull();
    expect(parseYikeShareUrl('https://yikeweiqi.com.evil.com/ifk/chess_detail?p=abc')).toBeNull();
    expect(parseYikeShareUrl('javascript:alert(1)')).toBeNull();
    expect(parseYikeShareUrl('https://shaoer.yikeweiqi.com/api/anon/test')).toBeNull();
    expect(parseYikeShareUrl('https://shaoer.yikeweiqi.com/')).toBeNull();
    expect(parseYikeShareUrl('https://shaoer.yikeweiqi.com/ifk/chess_detail')).toBeNull();
  });

  it('完整解析 259 手真实弈客对局：贴 7.5 目且黑白终局子数一致', () => {
    const tree = GameTree19.fromSGF(YIKE_SGF);
    const line = tree.mainLine(tree.root);
    const endBoard = line[line.length - 1]!.board;
    let black = 0;
    let white = 0;
    for (const c of endBoard.color) {
      if (c === BLACK) black++;
      else if (c === WHITE) white++;
    }

    expect(line.length - 1).toBe(259);
    expect(tree.komi).toBe(7.5);
    expect(tree.info.RE).toBe('黑胜50又1/4子');
    expect({ black, white }).toEqual({ black: 119, white: 128 });
  });
});

describe('Worker 弈客链接提取处理器与前端请求', () => {
  const apiUrl = (target: string) =>
    new URL(`https://go-coach.example/api/yike-sgf?url=${encodeURIComponent(target)}`);

  it('未授权返回 401，非法链接返回 400', async () => {
    const unauth = await handleYikeSgfRequest(
      new Request(apiUrl(YIKE_LINK)),
      apiUrl(YIKE_LINK),
      { isAuthorized: false },
    );
    expect(unauth.status).toBe(401);

    const bad = await handleYikeSgfRequest(
      new Request(apiUrl('https://evil.com/x')),
      apiUrl('https://evil.com/x'),
      { isAuthorized: true },
    );
    expect(bad.status).toBe(400);
  });

  it('R2 缓存命中时直接返回且不调用浏览器', async () => {
    let scriptCalled = false;
    const browser: BrowserScriptBinding = {
      script: async () => {
        scriptCalled = true;
        return new Response();
      },
      closeSession: async () => {},
    };
    const bucket = {
      get: async () => ({ text: async () => YIKE_SGF }),
      put: async () => null,
    };

    const res = await handleYikeSgfRequest(
      new Request(apiUrl(YIKE_LINK)),
      apiUrl(YIKE_LINK),
      { browser, bucket, isAuthorized: true },
    );
    const json = (await res.json()) as { ok: boolean; cached: boolean; sgf: string };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.cached).toBe(true);
    expect(json.sgf.startsWith('(;')).toBe(true);
    expect(scriptCalled).toBe(false);
  });

  it('缓存未命中时调用 Browser Run 提取、立即关闭会话并写入 R2 缓存', async () => {
    const closedSessions: string[] = [];
    const stored = new Map<string, string>();
    const browser: BrowserScriptBinding = {
      script: async () =>
        Response.json(
          { success: true, result: { sgf: YIKE_SGF } },
          { headers: { 'cf-browser-session-id': 'sess-test-123' } },
        ),
      closeSession: async (id) => {
        closedSessions.push(id);
      },
    };
    const bucket = {
      get: async () => null,
      put: async (key: string, value: string) => {
        stored.set(key, value);
        return null;
      },
    };

    const res = await handleYikeSgfRequest(
      new Request(apiUrl(YIKE_LINK)),
      apiUrl(YIKE_LINK),
      { browser, bucket, isAuthorized: true },
    );
    const json = (await res.json()) as { ok: boolean; cached: boolean; sgf: string };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.cached).toBe(false);
    expect(closedSessions).toEqual(['sess-test-123']);
    expect(stored.get('kifu-cache/yike-depot-181695460.sgf')?.startsWith('(;')).toBe(true);
  });

  it('Browser Run 限流返回 429 与中文提示', async () => {
    const browser: BrowserScriptBinding = {
      script: async () => new Response('rate limit', { status: 429 }),
      closeSession: async () => {},
    };
    const res = await handleYikeSgfRequest(
      new Request(apiUrl(YIKE_LINK)),
      apiUrl(YIKE_LINK),
      { browser, isAuthorized: true },
    );
    const json = (await res.json()) as { error: string };
    expect(res.status).toBe(429);
    expect(json.error).toContain('每 20 秒限开 1 次');
  });

  it('前端 fetchYikeSgf 透传 Bearer 口令并解析成功或中文错误', async () => {
    let capturedAuth: string | null = null;
    const okFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedAuth = new Headers(init?.headers).get('Authorization');
      return Response.json({ ok: true, sgf: YIKE_SGF, cached: true });
    }) as typeof fetch;

    await expect(
      fetchYikeSgf(YIKE_LINK, { passcode: 'secret123', fetchImpl: okFetch }),
    ).resolves.toBe(YIKE_SGF.trim());
    expect(capturedAuth).toBe('Bearer secret123');

    const failFetch = fakeFetch(async () =>
      Response.json({ error: '云端浏览器正忙' }, { status: 429 }),
    );
    await expect(fetchYikeSgf(YIKE_LINK, { fetchImpl: failFetch })).rejects.toThrow('云端浏览器正忙');
  });
});
