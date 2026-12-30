import { describe, expect, it } from 'vitest';
import { isAllowedKataGoModelKey } from '../shared/modelKeys';
import { applyGameOutcomeToProfile, createInitialProfile } from '../shared/rankLadder';
import { checkFamilyPasscode } from '../worker/auth';
import { shouldFailoverToBackupProvider } from '../worker/llmProvider';

describe('Worker 安全边界与共享段位档案 (P3)', () => {
  it('shared/rankLadder 覆盖升级、连败降级、惨败降级与极值边界', () => {
    const base = createInitialProfile(1);
    const up = applyGameOutcomeToProfile(base, 'win');
    expect(up.step).toBe('up');
    expect(up.next.currentKyu).toBe(0);

    const loss1 = applyGameOutcomeToProfile(up.next, 'loss', { marginAbs: 5 });
    expect(loss1.step).toBe('same');
    expect(loss1.next.streak).toBe(-1);

    const loss2 = applyGameOutcomeToProfile(loss1.next, 'loss', { marginAbs: 5 });
    expect(loss2.step).toBe('down');
    expect(loss2.next.currentKyu).toBe(1);
    expect(loss2.next.streak).toBe(0);

    const heavy = applyGameOutcomeToProfile(loss2.next, 'loss', { marginAbs: 30 });
    expect(heavy.step).toBe('down');
    expect(heavy.next.currentKyu).toBe(2);

    const topBound = applyGameOutcomeToProfile(createInitialProfile(-5), 'win');
    expect(topBound.step).toBe('top');
    expect(topBound.next.currentKyu).toBe(-5);

    const bottomBound = applyGameOutcomeToProfile(createInitialProfile(25), 'loss', {
      marginAbs: 50,
    });
    expect(bottomBound.step).toBe('bottom');
    expect(bottomBound.next.currentKyu).toBe(25);
  });

  it('shouldFailoverToBackupProvider 不再将普通 HTTP 400 当成灾备切换条件', () => {
    expect(shouldFailoverToBackupProvider('Gemini API HTTP 400: Invalid JSON payload')).toBe(false);
    expect(shouldFailoverToBackupProvider('OpenAI API HTTP 400: bad parameter')).toBe(false);
    expect(shouldFailoverToBackupProvider('Gemini API HTTP 429: rate limit exceeded')).toBe(true);
    expect(shouldFailoverToBackupProvider('HTTP 502 Bad Gateway')).toBe(true);
    expect(shouldFailoverToBackupProvider('HTTP 503 Service Unavailable')).toBe(true);
    expect(shouldFailoverToBackupProvider('connect timeout after 40s')).toBe(true);
  });

  it('checkFamilyPasscode 生产未配口令默认拒绝，本地回环或显式开关放行', () => {
    const prodUrl = new URL('https://sai.tensio.cc/api/session/g_1/state');
    const localUrl = new URL('http://127.0.0.1:8787/api/session/g_1/state');

    expect(checkFamilyPasscode(new Request(prodUrl), prodUrl, {})).toBe(false);
    expect(checkFamilyPasscode(new Request(localUrl), localUrl, {})).toBe(true);
    expect(
      checkFamilyPasscode(new Request(prodUrl), prodUrl, { ALLOW_UNAUTHENTICATED_ACCESS: 'true' }),
    ).toBe(true);

    const authEnv = { FAMILY_PASSCODE: 'secret-123' };
    expect(checkFamilyPasscode(new Request(prodUrl), prodUrl, authEnv)).toBe(false);
    expect(
      checkFamilyPasscode(
        new Request(prodUrl, { headers: { Authorization: 'Bearer secret-123' } }),
        prodUrl,
        authEnv,
      ),
    ).toBe(true);
    const withQuery = new URL('https://sai.tensio.cc/api/session/g_1/ws?passcode=secret-123');
    expect(checkFamilyPasscode(new Request(withQuery), withQuery, authEnv)).toBe(true);
  });

  it('isAllowedKataGoModelKey 拒绝任意非白名单 R2 路径', () => {
    expect(isAllowedKataGoModelKey('kata1-b18c384nbt.bin.gz')).toBe(true);
    expect(isAllowedKataGoModelKey('yike/private.sgf')).toBe(false);
    expect(isAllowedKataGoModelKey('../secrets')).toBe(false);
  });
});
