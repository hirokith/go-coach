import { expect, type Page, test } from '@playwright/test';
import { installMockKataGoWorker } from './helpers/mockKataGoWorker';

const SAVE_SCREENSHOTS_DIR = process.env.E2E_SCREENSHOT_DIR ?? '';

async function countBoardStones(page: Page): Promise<number> {
  return page.locator('svg[aria-label="19路围棋棋盘"] circle[fill^="url(#blackStoneGrad)"], svg[aria-label="19路围棋棋盘"] circle[fill^="url(#whiteStoneGrad)"]').count();
}

async function clickBoardPoint(page: Page, x: number, y: number): Promise<void> {
  const svg = page.locator('svg[aria-label="19路围棋棋盘"]');
  const box = await svg.boundingBox();
  if (!box) throw new Error('Board SVG boundingBox unavailable');
  // Board19Svg viewBox="0 0 1024 1024", MARGIN=44, CELL=52
  const svgX = 44 + x * 52;
  const svgY = 44 + y * 52;
  const clickX = box.x + (svgX / 1024) * box.width;
  const clickY = box.y + (svgY / 1024) * box.height;
  await page.mouse.click(clickX, clickY);
}

async function waitNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.use({ locale: 'zh-CN' });

test.describe('Go Coach E2E flows (mocked KataGo Worker)', () => {
  test.beforeEach(async ({ page }) => {
    await installMockKataGoWorker(page);
  });

  test('Home hub navigation, layout overflow check, and modal mutual exclusion (P4)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('button', { name: '开始对弈' })).toBeVisible();
    await waitNoHorizontalOverflow(page);

    if (SAVE_SCREENSHOTS_DIR) {
      await page.screenshot({ path: `${SAVE_SCREENSHOTS_DIR}/e2e-home.png`, fullPage: false });
    }

    // Navigate to Drills & Stats venues and back home
    await page.getByRole('button', { name: /错题集/ }).first().click();
    await expect(page.getByText('残局错题集')).toBeVisible();
    await waitNoHorizontalOverflow(page);
    await page.getByRole('button', { name: '大厅' }).click();

    await page.getByRole('button', { name: '修行战绩' }).click();
    await expect(page.getByText('修行战绩').first()).toBeVisible();
    await waitNoHorizontalOverflow(page);
    await page.getByRole('button', { name: '大厅' }).click();

    // P4 openDialog mutual exclusion: Settings -> SGF Import -> Photo Import
    await page.getByRole('button', { name: '系统设置' }).click();
    await expect(page.getByRole('dialog', { name: '棋境设置' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.getByRole('button', { name: '关闭弹窗' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: '导入 SGF 棋谱' }).click();
    await expect(page.getByRole('dialog', { name: '导入棋谱' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.getByRole('button', { name: '关闭弹窗' }).click();

    await page.getByRole('button', { name: '拍照识谱' }).click();
    await expect(page.getByRole('dialog', { name: '拍照导入棋谱' })).toBeVisible();
    await page.getByText('书本带手数棋谱').click();
    await page.getByRole('button', { name: /标手数 \(#1\)/ }).click();
    await page.getByTitle('D4').click();
    await page.getByTitle('Q16').click();
    await expect(page.getByTitle('D4')).toHaveText('1');
    await expect(page.getByTitle('Q16')).toHaveText('2');
    await page.getByRole('button', { name: '关闭弹窗' }).click();

    expect(pageErrors).toEqual([]);
  });

  test('AI play, smart hint, territory judgment, undo, counting & resignation (D3/D4/D5/P2/P5)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.getByRole('button', { name: '开始对弈' }).click();

    const board = page.locator('svg[aria-label="19路围棋棋盘"]');
    await expect(board).toBeVisible();
    await waitNoHorizontalOverflow(page);

    // Click star point D16 (x=3, y=3) -> player black + mock AI white reply
    await clickBoardPoint(page, 3, 3);
    await expect.poll(() => countBoardStones(page)).toBe(2);

    // Smart hint (useSmartHint)
    await page.getByRole('button', { name: '支一招' }).click();
    await expect(page.getByRole('region', { name: '落点建议' }).or(page.getByText(/推荐/))).toBeVisible({
      timeout: 5_000,
    });
    if (SAVE_SCREENSHOTS_DIR) {
      await page.screenshot({ path: `${SAVE_SCREENSHOTS_DIR}/e2e-workbench.png`, fullPage: false });
    }
    await page.getByRole('button', { name: '支一招' }).click();

    // Territory judgment
    await page.getByRole('button', { name: '形势' }).click();
    await expect(page.getByRole('region', { name: '形势判断' })).toBeVisible();
    await page.getByRole('region', { name: '形势判断' }).getByRole('button', { name: '关闭' }).click();

    // Undo reverts last move pair cleanly
    await page.getByRole('button', { name: '悔棋' }).click();
    await expect.poll(() => countBoardStones(page)).toBe(0);

    // Play again & run manual counting -> confirm score
    await clickBoardPoint(page, 3, 3);
    await expect.poll(() => countBoardStones(page)).toBe(2);
    await page.getByRole('button', { name: '终局结算' }).click();
    await page.getByRole('menuitem', { name: '点目结算' }).click();
    await expect(page.getByRole('region', { name: '点目确认' })).toBeVisible();
    await page.getByRole('button', { name: '确认结算' }).click();
    await expect(page.getByRole('region', { name: '对局结算结果' })).toBeVisible();

    // Start new game and test resignation (D4 structured winner)
    await page.getByRole('button', { name: '更多棋局操作' }).click();
    await page.getByRole('menuitem', { name: '新开一局' }).click();
    await expect(page.getByRole('dialog', { name: '新开一局' })).toBeVisible();
    await page.getByRole('dialog', { name: '新开一局' }).getByRole('button', { name: /开始对弈/ }).click();
    await expect.poll(() => countBoardStones(page)).toBe(0);

    await clickBoardPoint(page, 3, 3);
    await expect.poll(() => countBoardStones(page)).toBe(2);
    await page.getByRole('button', { name: '终局结算' }).click();
    await page.getByRole('menuitem', { name: '认输结算' }).click();
    const resultCard = page.getByRole('region', { name: '对局结算结果' });
    await expect(resultCard).toBeVisible();
    await expect(resultCard).toContainText('投子认负');

    expect(pageErrors).toEqual([]);
  });

  test('A ten-move loss earns daily practice and persists through a reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('daily-goal-bar')).toHaveCSS('width', '0px');
    await page.getByRole('button', { name: '开始对弈' }).click();
    await expect(page.locator('svg[aria-label="19路围棋棋盘"]')).toBeVisible();
    const points = [[3, 3], [5, 6], [7, 5], [8, 3], [11, 6]];
    for (const [i, [x, y]] of points.entries()) {
      await clickBoardPoint(page, x, y);
      await expect.poll(() => countBoardStones(page)).toBe(2 * (i + 1));
    }
    await page.getByRole('button', { name: '终局结算' }).click();
    await page.getByRole('menuitem', { name: '认输结算' }).click();
    await expect(page.getByTestId('settlement-new-achievements')).toContainText('今日落子');
    await page.getByRole('button', { name: '再来一局' }).click();
    await expect(page.getByRole('dialog', { name: '新开一局' })).toBeVisible();

    await page.goto('/');
    await expect(page.getByText(/今日目标已达成/)).toBeVisible();
    await page.getByTestId('home-next-seal-btn').click();
    await expect(page.getByTestId('achievement-seal-wall')).toContainText('2/12');
    await expect(page.getByTestId('practice-heatmap-card')).toContainText('连续 1 天');
    await expect(page.getByTestId('opponent-trend-card')).toContainText('15级');
    await page.setViewportSize({ width: 390, height: 844 });
    await waitNoHorizontalOverflow(page);
  });

  test('SGF import, delete active game (D9), preferences persistence & Enter button guard (P4/P5/P6)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    // Import 4-move SGF
    await page.getByRole('button', { name: '导入 SGF 棋谱' }).click();
    await page
      .getByPlaceholder('粘贴野狐或弈客分享链接，或直接粘贴 SGF 棋谱内容')
      .fill('(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd];B[pq];W[dp])');
    await page.getByRole('dialog', { name: '导入棋谱' }).getByRole('button', { name: '导入' }).click();

    await expect(page.locator('svg[aria-label="19路围棋棋盘"]')).toBeVisible();
    await expect.poll(() => countBoardStones(page)).toBe(4);

    // Preferences persistence across reload
    await page.getByRole('button', { name: '切换昼夜主题' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
    const moveNumBtn = page.getByRole('button', { name: /显示手数|隐藏手数/ });
    const initialMoveNumLabel = await moveNumBtn.getAttribute('aria-label');
    await moveNumBtn.click();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
    const afterReloadLabel = await page
      .getByRole('button', { name: /显示手数|隐藏手数/ })
      .getAttribute('aria-label');
    expect(afterReloadLabel).not.toBe(initialMoveNumLabel);

    // Enter-key focus guard (P4): Enter on focused theme button toggles theme and adds no stone
    const beforeStones = await countBoardStones(page);
    const themeBtn = page.getByRole('button', { name: '切换昼夜主题' });
    await themeBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
    expect(await countBoardStones(page)).toBe(beforeStones);

    // Delete saved game from Games Library (D9)
    await page.getByRole('button', { name: '返回游戏大厅' }).click();
    await expect(page.getByRole('button', { name: '开始对弈' })).toBeVisible();
    const gamesNav = page.getByRole('button', { name: /对局室|查看全部|全部对局/ }).first();
    if (await gamesNav.isVisible()) {
      await gamesNav.click();
    } else {
      await page.goto('/games');
    }
    const delBtn = page.getByRole('button', { name: '删除此局记录' }).first();
    await expect(delBtn).toBeVisible();
    page.once('dialog', (d) => void d.accept());
    await delBtn.click();
    await expect.poll(() => page.getByRole('button', { name: '删除此局记录' }).count()).toBe(0);

    expect(pageErrors).toEqual([]);
  });
});
