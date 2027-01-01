import { expect, test } from '@playwright/test';
import { installMockKataGoWorker } from './helpers/mockKataGoWorker';

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('play guidance mode (guided vs match)', () => {
  test('match mode hides live guidance, persists across reload, lets AI reply, and restores guided mode', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 840 },
    });
    const page = await context.newPage();
    await installMockKataGoWorker(page);
    await page.goto('/');

    // Select match mode on Home lobby and start a game
    await page.getByRole('radio', { name: /对战模式/ }).click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('go-coach:play-guidance-mode')))
      .toBe('match');
    await page.getByRole('button', { name: '开始对弈' }).click();

    const board = page.locator('svg[aria-label="19路围棋棋盘"]');
    await expect(board).toBeVisible();
    await expect(page.getByText(/对战 · /)).toBeVisible();
    await expect(page.getByRole('button', { name: /支一招|提示/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /形势/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /圈选/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /召唤藤原佐为/ })).toHaveCount(0);

    // Play R14 (x=16, y=5) and verify AI still replies (move count advances to 2) with zero coaching text
    const box = await board.boundingBox();
    if (!box) throw new Error('Board SVG boundingBox unavailable');
    await page.mouse.click(
      box.x + ((44 + 16 * 52) / 1024) * box.width,
      box.y + ((44 + 5 * 52) / 1024) * box.height,
    );
    await expect(page.getByText(/第\s*2\s*手/)).toBeVisible({ timeout: 8000 });
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('三线实地着法');
    expect(bodyText).not.toContain('佐为伴弈');

    // Reload and confirm match preference persists
    await page.reload();
    await expect(page.locator('svg[aria-label="19路围棋棋盘"]')).toBeVisible();
    await expect(page.getByText(/对战 · /)).toBeVisible();
    await expect(page.getByRole('button', { name: /形势/ })).toHaveCount(0);

    // Switch back to guided mode via Settings mid-game and confirm coaching UI returns
    await page.getByRole('button', { name: '更多棋局操作' }).click();
    await page.getByRole('menuitem', { name: /设置/ }).click();
    await page.getByRole('radio', { name: /指导棋/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: '关闭弹窗' }).click();

    await expect(page.getByText(/指导棋 · /)).toBeVisible();
    await expect(page.getByRole('button', { name: /形势/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /圈选/ })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Check narrow mobile (390px) and iPad (820px) layouts have zero horizontal overflow
    await page.setViewportSize({ width: 820, height: 1080 });
    await assertNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page);

    await context.close();
  });

  test('post-game Territory Judgment remains available after resign in match mode', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 840 },
    });
    const page = await context.newPage();
    await installMockKataGoWorker(page);
    await page.goto('/');

    await page.getByRole('radio', { name: /对战模式/ }).click();
    await page.getByRole('button', { name: '开始对弈' }).click();

    const board = page.locator('svg[aria-label="19路围棋棋盘"]');
    await expect(board).toBeVisible();
    await expect(page.getByRole('button', { name: /形势/ })).toHaveCount(0);

    const box = await board.boundingBox();
    if (!box) throw new Error('Board SVG boundingBox unavailable');
    await page.mouse.click(
      box.x + ((44 + 3 * 52) / 1024) * box.width,
      box.y + ((44 + 3 * 52) / 1024) * box.height,
    );
    await expect(
      page.locator(
        'svg[aria-label="19路围棋棋盘"] circle[fill^="url(#blackStoneGrad)"], svg[aria-label="19路围棋棋盘"] circle[fill^="url(#whiteStoneGrad)"]',
      ),
    ).toHaveCount(2, { timeout: 8000 });

    await page.getByRole('button', { name: '终局结算' }).click();
    await page.getByRole('menuitem', { name: '认输结算' }).click();
    await expect(page.getByRole('region', { name: '对局结算结果' })).toBeVisible();

    const judgmentBtn = page.getByRole('button', { name: '形势' });
    await expect(judgmentBtn).toBeVisible();
    await expect(judgmentBtn).toBeEnabled();
    await judgmentBtn.click();
    await expect(page.getByRole('region', { name: '形势判断' })).toBeVisible({ timeout: 5000 });

    await context.close();
  });
});
