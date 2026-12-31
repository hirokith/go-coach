import { expect, test } from '@playwright/test';

test.use({ locale: 'zh-CN' });

test.describe('EngineBootGate (unmocked)', () => {
  test('renders error & retry UI when models fail to load, and keeps main bundle free of tfjs', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const loadedScripts: string[] = [];
    page.on('request', (req) => {
      if (req.resourceType() === 'script') {
        loadedScripts.push(req.url());
      }
    });

    // Abort font proxy and model downloads so boot gate enters error state quickly without 94MB downloads
    await page.route('**/r2-fonts/**', (route) => route.abort('failed'));
    await page.route('**/r2-models/**', (route) => route.abort('failed'));

    await page.goto('/');

    await expect(page.getByRole('heading', { name: '弈境' })).toBeVisible();
    await expect(page.getByRole('button', { name: '重新加载' })).toBeVisible({ timeout: 15_000 });

    // Confirm no @tensorflow/tfjs chunk was loaded on the main thread
    const tfjsScripts = loadedScripts.filter((u) => u.toLowerCase().includes('tfjs'));
    expect(tfjsScripts).toEqual([]);
    expect(pageErrors).toEqual([]);

    // Retry button triggers cleanly without throwing
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.getByRole('heading', { name: '弈境' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
