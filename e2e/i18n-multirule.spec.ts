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

  test('switches all 4 locales explicitly with no horizontal overflow on desktop & iPad', async ({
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
      { btn: '日本語', lang: 'ja' },
      { btn: '한국어', lang: 'ko' },
      { btn: '中文', lang: 'zh-CN' },
      { btn: 'English', lang: 'en' },
    ] as const;

    for (const t of targets) {
      await page.getByRole('button', { name: t.btn, exact: true }).first().click();
      await expect(page.locator('html')).toHaveAttribute('lang', t.lang);
      await assertNoHorizontalOverflow(page);
    }

    const stored = await page.evaluate(() => localStorage.getItem('go-coach:locale'));
    expect(stored).toBe('en');

    await page.setViewportSize({ width: 820, height: 1180 });
    await assertNoHorizontalOverflow(page);
    await context.close();
  });

  test('persists Japanese ruleset across reload via settings', async ({ browser }) => {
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
    await context.close();
  });
});
