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

  test('preserves dead-stone Japanese scorecard margin across reload and legacy fallback', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1280, height: 840 },
    });
    const page = await context.newPage();
    await installMockKataGoWorker(page);

    const gameId = 'g_dead_repro';
    const sgf =
      '(;GM[1]FF[4]SZ[19]KM[6.5]RU[Japanese];B[da];W[bb];B[db];W[pp];B[dc];W[pq];B[dd];W[pr];B[cd];W[qp];B[bd];W[qq];B[ad];W[qr])';

    await page.goto('/');
    await page.evaluate(
      ({ id, sgfText }) => {
        localStorage.setItem(
          `go-coach:sgf-v1:${id}`,
          JSON.stringify({
            sgf: sgfText,
            playerColor: 'black',
            opponentMode: 'human',
            studyMode: false,
            cursorDepth: 14,
            updatedAt: Date.now(),
          }),
        );
        localStorage.setItem(
          'go-coach:recent-games-v1',
          JSON.stringify([
            {
              gameId: id,
              title: 'Dead Stone Repro',
              moveCount: 14,
              kyu: 15,
              playerColor: 'black',
              opponentMode: 'human',
              studyMode: false,
              ruleset: 'japanese',
              komi: 6.5,
              handicap: 0,
              updatedAt: Date.now(),
            },
          ]),
        );
      },
      { id: gameId, sgfText: sgf },
    );

    await page.goto(`/g/${gameId}`);
    const board = page.locator('svg[aria-label="19×19 Go board"]');
    await expect(board).toBeVisible();

    // Open End menu -> Count & Score
    await page.getByRole('button', { name: /End/ }).click();
    await page.getByRole('menuitem', { name: /Count & Score/ }).click();
    const confirmRegion = page.getByRole('region', { name: 'Confirm Counting' });
    await expect(confirmRegion).toBeVisible();

    // Ensure white stone at bb (x=1, y=1 => B18) is marked dead (auto-estimate may already mark it dead)
    const confirmText = await confirmRegion.innerText();
    if (!confirmText.includes('Dead 1')) {
      const box = await board.boundingBox();
      if (!box) throw new Error('Board SVG boundingBox unavailable');
      const clickX = box.x + ((44 + 1 * 52) / 1024) * box.width;
      const clickY = box.y + ((44 + 1 * 52) / 1024) * box.height;
      await page.mouse.click(clickX, clickY);
    }

    await expect(confirmRegion.getByText('Black leads by 3.5 pts')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Result' }).click();

    const resultRegion = page.getByRole('region', { name: 'Game Result' });
    await expect(resultRegion.getByText('Black wins by 3.5 pts')).toBeVisible();
    const saved = await page.evaluate((id) => {
      const raw = localStorage.getItem(`go-coach:sgf-v1:${id}`);
      return raw ? (JSON.parse(raw) as { sgf: string; deadStoneCoords?: string[] }) : null;
    }, gameId);
    expect(saved?.sgf).toContain('RE[B+3.5]');
    expect(saved?.deadStoneCoords).toContain('B18');

    // Reload with deadStoneCoords intact -> Scorecard must keep B+3.5, territory 9, dead 1
    await page.reload();
    await page.getByRole('button', { name: 'Scorecard' }).click();
    const reloadedRegion = page.getByRole('region', { name: 'Game Result' });
    await expect(reloadedRegion).toBeVisible();
    await expect(reloadedRegion.getByText('Black wins by 3.5 pts')).toBeVisible();
    await expect(reloadedRegion.getByText(/6\.5 pts/)).toHaveCount(0);
    await expect(reloadedRegion.getByText(/Territory 9/)).toBeVisible();
    await expect(reloadedRegion.getByText(/Dead 1/)).toBeVisible();

    // Simulate legacy snapshot lacking deadStoneCoords -> must keep B+3.5 and hide breakdown
    await page.evaluate((id) => {
      const key = `go-coach:sgf-v1:${id}`;
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      delete parsed.deadStoneCoords;
      localStorage.setItem(key, JSON.stringify(parsed));
    }, gameId);

    await page.reload();
    await page.getByRole('button', { name: 'Scorecard' }).click();
    const legacyRegion = page.getByRole('region', { name: 'Game Result' });
    await expect(legacyRegion).toBeVisible();
    await expect(legacyRegion.getByText('Black wins by 3.5 pts')).toBeVisible();
    await expect(legacyRegion.getByText(/6\.5 pts/)).toHaveCount(0);
    await expect(legacyRegion.getByText(/resignation/i)).toHaveCount(0);
    await expect(legacyRegion.getByText(/Territory/)).toHaveCount(0);

    await context.close();
  });

  test('Japanese 3rd-line move shows localized Hikaru greeting and Japanese commentary', async ({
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

    await page.getByRole('button', { name: '対局開始' }).click();
    const board = page.locator('svg[aria-label="19路囲碁盤"]');
    await expect(board).toBeVisible();

    // Play R14 (x=16, y=5) — 3rd line move from right side
    const box = await board.boundingBox();
    if (!box) throw new Error('Board SVG boundingBox unavailable');
    await page.mouse.click(
      box.x + ((44 + 16 * 52) / 1024) * box.width,
      box.y + ((44 + 5 * 52) / 1024) * box.height,
    );

    // Wait for Japanese 3rd-line commentary pill for move 1 (R14) to appear
    await expect(
      page.getByText('三線の実利重視の手で、隅や辺の根拠を堅実に確保します').first(),
    ).toBeVisible({ timeout: 8000 });

    // Ensure Sai coach panel shows localized name ヒカル (NOT 小光) and Japanese move commentary
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).toContain('ヒカル');
    expect(bodyText).not.toContain('小光');
    expect(bodyText).not.toContain('三线实地着法');
    expect(bodyText).not.toContain('稳健抢占角边根据地');
    expect(bodyText).not.toContain('抢占');
    expect(bodyText).not.toContain('着法');

    // Select D16 (x=3, y=3) via 囲む -> 完了 and verify localized region name 左上隅 (NOT 左上角)
    await page.getByRole('button', { name: '囲む' }).click();
    await page.mouse.click(
      box.x + ((44 + 3 * 52) / 1024) * box.width,
      box.y + ((44 + 3 * 52) / 1024) * box.height,
    );
    await page.getByRole('button', { name: '完了' }).click();
    await expect(page.getByText(/左上隅/).first()).toBeVisible({ timeout: 5000 });
    const afterSelectText = await page.locator('body').innerText();
    expect(afterSelectText).not.toContain('左上角');
    await context.close();
  });
});
