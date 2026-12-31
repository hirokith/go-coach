import { expect, test } from '@playwright/test';
import { installMockKataGoWorker } from './helpers/mockKataGoWorker';

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('i18n auto-detection & multi-ruleset', () => {
  test('auto-detects en-US, ja-JP, ko-KR, and falls back fr-FR to en without persisting', async ({
    browser,
  }) => {
    const cases = [
      { browserLocale: 'en-US', expectedLang: 'en' },
      { browserLocale: 'ja-JP', expectedLang: 'ja' },
      { browserLocale: 'ko-KR', expectedLang: 'ko' },
      { browserLocale: 'fr-FR', expectedLang: 'en' },
    ] as const;

    for (const c of cases) {
      const context = await browser.newContext({ locale: c.browserLocale });
      const page = await context.newPage();
      await installMockKataGoWorker(page);
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', c.expectedLang);
      const stored = await page.evaluate(() => localStorage.getItem('go-coach:locale'));
      expect(stored).toBeNull();
      await context.close();
    }
  });

  test('switches all 4 locales explicitly with target-language controls and no overflow', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1280, height: 840 },
    });
    const page = await context.newPage();
    await installMockKataGoWorker(page);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const targets = [
      {
        btn: '日本語',
        lang: 'ja',
        expectedTexts: ['対局開始', '二人対局', '自由配置サンドボックス', '問題集を見る'],
      },
      {
        btn: '한국어',
        lang: 'ko',
        expectedTexts: ['대국 시작', '2인 대국', '자유 배치 샌드박스', '오답 노트 보기'],
      },
      {
        btn: '中文',
        lang: 'zh-CN',
        expectedTexts: ['开始对弈', '双人对弈', '自由摆子沙盒', '浏览错题集'],
      },
      {
        btn: 'English',
        lang: 'en',
        expectedTexts: ['Start Game', '2-Player', 'Setup Sandbox', 'Browse Drills'],
      },
    ] as const;

    for (const t of targets) {
      await page.getByRole('button', { name: t.btn, exact: true }).first().click();
      await expect(page.locator('html')).toHaveAttribute('lang', t.lang);
      for (const label of t.expectedTexts) {
        await expect(page.getByRole('button', { name: label })).toBeVisible();
      }
      await assertNoHorizontalOverflow(page);
    }

    // Verify English Home contains no unexpected CJK outside language switch buttons
    const enMainText = await page.locator('main, [class*="max-w-"]').first().innerText();
    expect(enMainText).not.toMatch(/[\u4e00-\u9fff]{2,}/);

    const stored = await page.evaluate(() => localStorage.getItem('go-coach:locale'));
    expect(stored).toBe('en');

    // Enter 2-Player game in English and assert localized capture badge (Cap 0, NOT 提 0)
    await page.getByRole('button', { name: '2-Player' }).click();
    await expect(page.getByText('Cap 0').first()).toBeVisible();
    await expect(page.getByText('提 0')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 820, height: 1180 });
    await assertNoHorizontalOverflow(page);
    await context.close();
  });

  test('persists Japanese ruleset across reload, 2P start, setup commit, and clears stale result', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'ja-JP',
      viewport: { width: 1280, height: 840 },
    });
    const page = await context.newPage();
    await installMockKataGoWorker(page);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');

    // Open Settings and select Japanese ruleset explicitly
    await page.getByRole('button', { name: '設定' }).click();
    await page.getByRole('radio', { name: /日本ルール/ }).click();
    const storedRule = await page.evaluate(() => localStorage.getItem('go-coach:default-ruleset'));
    expect(storedRule).toBe('japanese');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    const reloadedRule = await page.evaluate(() => localStorage.getItem('go-coach:default-ruleset'));
    expect(reloadedRule).toBe('japanese');

    // Start 2-Player game from Home and verify SGF uses Japanese rules & 6.5 komi
    await page.getByRole('button', { name: '二人対局' }).click();
    await page.waitForFunction(() => {
      const m = window.location.pathname.match(/\/g\/([^/]+)/);
      if (!m) return false;
      const snap = localStorage.getItem(`go-coach:sgf-v1:${m[1]}`);
      return Boolean(snap);
    });
    const readActiveGame = async () =>
      page.evaluate(() => {
        const m = window.location.pathname.match(/\/g\/([^/]+)/);
        const id = m?.[1] ?? '';
        const snapRaw = localStorage.getItem(`go-coach:sgf-v1:${id}`);
        const snap = snapRaw ? (JSON.parse(snapRaw) as { sgf: string }) : null;
        const recentRaw = localStorage.getItem('go-coach:recent-games-v1');
        const recent = recentRaw
          ? (JSON.parse(recentRaw) as Array<{ gameId: string; ruleset?: string; resultCode?: string; resultZh?: string }>)
          : [];
        return { id, sgf: snap?.sgf ?? '', entry: recent.find((g) => g.gameId === id) ?? null };
      });

    let active = await readActiveGame();
    expect(active.sgf).toContain('RU[Japanese]');
    expect(active.sgf).toContain('KM[6.5]');

    // Open Setup Sandbox from More menu and commit -> must still keep Japanese rules & 6.5 komi
    await page.getByRole('button', { name: /その他/ }).click();
    await page.getByRole('menuitem', { name: /自由配置/ }).click();
    await page.getByRole('button', { name: '配置完了' }).click();

    await page.waitForTimeout(200);
    active = await readActiveGame();
    expect(active.sgf).toContain('RU[Japanese]');
    expect(active.sgf).toContain('KM[6.5]');

    // Simulate a finished W+R record on this game, then reset via Setup Sandbox -> result must clear
    await page.evaluate((id) => {
      const raw = localStorage.getItem('go-coach:recent-games-v1');
      const list = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
      const idx = list.findIndex((g) => g.gameId === id);
      const finished = {
        ...(idx >= 0 ? list[idx] : {}),
        gameId: id,
        title: 'Reset Test',
        moveCount: 20,
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'human',
        studyMode: false,
        ruleset: 'japanese',
        komi: 6.5,
        handicap: 0,
        resultCode: 'W+R',
        resultReason: 'manual_resign',
        resultZh: '白中盘胜',
        updatedAt: Date.now(),
      };
      if (idx >= 0) list[idx] = finished;
      else list.unshift(finished);
      localStorage.setItem('go-coach:recent-games-v1', JSON.stringify(list));
    }, active.id);
    await page.getByRole('button', { name: /その他/ }).click();
    await page.getByRole('menuitem', { name: /自由配置/ }).click();
    await page.getByRole('button', { name: '配置完了' }).click();
    await page.waitForTimeout(200);
    active = await readActiveGame();
    expect(active.sgf).toContain('RU[Japanese]');
    expect(active.sgf).toContain('KM[6.5]');
    expect(active.entry?.resultCode).toBeUndefined();
    expect(active.entry?.resultZh).toBeUndefined();

    await context.close();
  });
});
