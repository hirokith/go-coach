import { expect, test } from '@playwright/test';
import { isDiagnostic, type DiagnosticEvent } from '../shared/diagnostics';
import { installMockKataGoWorker } from './helpers/mockKataGoWorker';

test.use({ locale: 'zh-CN', serviceWorkers: 'block' });
test('normal reload, abrupt renderer loss, offline retry and opt out', async ({
  page: initialPage,
  context,
}) => {
  let page = initialPage;
  const marker = 'go-coach:diagnostics:active';
  const received: DiagnosticEvent[] = [];
  const requests: string[] = [];
  let online = false;
  await context.addInitScript(() =>
    Object.defineProperty(navigator, 'standalone', { value: true }),
  );
  await installMockKataGoWorker(page);
  await context.route('**/api/diagnostics', async (route) => {
    const req = route.request();
    requests.push(req.postData() || '');
    expect(req.headers().referer).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    if (!online) return route.abort();
    received.push(req.postDataJSON());
    await route.fulfill({ status: 204 });
  });
  const url = '/g/g_diagnosticsecret';
  const waitBoard = () => expect(page.locator('svg[role="application"]').first()).toBeVisible();
  await page.goto(url);
  await waitBoard();
  await page.reload();
  await waitBoard();
  expect(requests).toHaveLength(0);
  const old = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), marker);
  expect(old).toMatchObject({ view: 'play', phase: 'idle', mode: 'standalone' });
  const session = await context.newCDPSession(page);
  const crashed = page.waitForEvent('crash');
  void session.send('Page.crash').catch(() => {});
  await crashed;
  await page.close();
  page = await context.newPage();
  await installMockKataGoWorker(page);
  await page.goto(url);
  await waitBoard();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => received.length).toBe(1);
  expect(received[0]).toMatchObject({ kind: 'interrupted', repeats: 1, view: 'play', id: old.id });
  await page.evaluate(() =>
    window.dispatchEvent(
      new ErrorEvent('error', {
        error: new TypeError('private text'),
        lineno: 24,
        colno: 45,
      }),
    ),
  );
  await expect.poll(() => received.length).toBe(2);
  expect(received[1]).toMatchObject({ kind: 'js', fault: 'TypeError', line: 24, column: 45 });
  expect(received.every(isDiagnostic)).toBe(true);
  expect(requests.join('')).not.toMatch(/private text|diagnosticsecret/);
  await page.evaluate(() => localStorage.setItem('go-coach:diagnostics:off', '1'));
  await page.reload();
  await waitBoard();
  expect(await page.evaluate((key) => localStorage.getItem(key), marker)).toBeNull();
  expect(received).toHaveLength(2);
});
