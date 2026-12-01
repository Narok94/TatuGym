import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createInitialData } from '../../src/data';

const background = 'rgb(16, 20, 22)';
const foreground = 'rgb(242, 244, 245)';
const navLabel = 'Navegação principal';

async function expectDarkDocument(page: Page) {
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark only');
  await expect(page.locator('html')).toHaveCSS('background-color', background);
  await expect(page.locator('body')).toHaveCSS('background-color', background);
  await expect(page.locator('body')).toHaveCSS('color', foreground);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#101416');
}

async function expectThemeInvariant(page: Page) {
  await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => {}))));
  const appearance = () => page.locator('body').evaluate(body =>
    [document.documentElement, body, ...body.querySelectorAll('*')].map(element => {
      const css = getComputedStyle(element);
      const { x, y, width, height } = element.getBoundingClientRect();
      return [css.color, css.backgroundColor, css.backgroundImage, css.borderColor, css.boxShadow, css.colorScheme, x, y, width, height];
    }),
  );
  await expectDarkDocument(page);
  const light = await appearance();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expectDarkDocument(page);
  expect(await appearance()).toEqual(light);
  await page.emulateMedia({ colorScheme: 'light' });
}

test('HTML is dark before JavaScript and CSS load, with dark PWA metadata', async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.route(/\.(?:js|css)(?:\?.*)?$/, route => route.abort());
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('background-color', background);
  await expect(page.locator('html')).toHaveCSS('color', foreground);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark only');
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
  // Vite emits the installable manifest only in production builds.
  const manifestLink = page.locator('link[rel="manifest"]');
  if (await manifestLink.count()) {
    const manifest = await (await request.get((await manifestLink.getAttribute('href'))!)).json();
    expect(manifest).toMatchObject({ display: 'standalone', background_color: '#101416', theme_color: '#101416' });
  }
});

test('login and password change keep dark native inputs in both system themes', async ({ page }) => {
  let session: object | null = null;
  await page.route('**/api/forja?*', route => route.fulfill({ json: { session } }));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#login');
  await expect(page.locator('.forja-login-panel')).toBeVisible();
  await expect(page.locator('.forja-input input').first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expectThemeInvariant(page);
  session = { role: 'ALUNO', userId: 'dark-theme', login: 'dark-theme', name: 'Aluno', mustChangePassword: true };
  await page.reload();
  await expect(page.locator('.forja-change-password')).toBeVisible();
  await expectThemeInvariant(page);
});

for (const theme of ['system', 'light', 'dark'] as const) {
  test(`all student screens stay dark with saved theme ${theme}`, async ({ page }, testInfo) => {
    const data = createInitialData();
    data.welcomed = true;
    data.theme = theme;
    let session: object | null = { role: 'ALUNO', userId: 'dark-theme', login: 'dark-theme', name: 'Aluno' };
    await page.clock.setFixedTime(new Date('2026-11-11T12:00:00Z'));
    await page.route('**/api/forja?*', route => {
      const action = new URL(route.request().url()).searchParams.get('action');
      if (action === 'session') return route.fulfill({ json: { session } });
      if (action === 'logout') { session = null; return route.fulfill({ json: {} }); }
      if (action === 'student') {
        if (route.request().method() === 'POST') return route.fulfill({ json: { revision: 1 } });
        return route.fulfill({ json: { data, checkins: {}, revision: 0 } });
      }
      return route.abort();
    });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/#home');
    await expect(page.locator('.dashboard-home')).toBeVisible();
    await page.addStyleTag({ content: ':root { --safe-top: 47px; --safe-bottom: 34px; } * { transition: none !important; animation: none !important; }' });
    const nav = page.getByRole('navigation', { name: navLabel });
    const expectNavigation = async () => {
      await expect(nav).toHaveCSS('background-color', 'rgba(21, 27, 30, 0.937)');
      expect(await nav.evaluate(element => Math.round(element.getBoundingClientRect().bottom))).toBe(page.viewportSize()!.height);
      await expect(nav).toHaveCSS('padding-bottom', '34px');
      await expect(page.locator('.student-layout')).toHaveCSS('background-color', background);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    };
    await expectNavigation();
    await expectThemeInvariant(page);
    if (theme === 'system') await page.screenshot({ path: testInfo.outputPath('home-dark.png') });
    for (const route of ['workouts', 'workout/a', 'diet', 'progress', 'profile']) {
      await page.evaluate(hash => { location.hash = hash; }, route);
      await expect(page).toHaveURL(new RegExp(`#${route}$`));
      await expect(page.locator('.main-content > *').first()).toBeVisible();
      await expectNavigation();
      await expectThemeInvariant(page);
    }
    await expect(page.getByText('O FORJA mantém sempre sua identidade escura.')).toBeVisible();
    await page.evaluate(() => { location.hash = 'workout/a'; });
    await page.getByRole('button', { name: 'Iniciar treino', exact: true }).click();
    await expect(page.locator('.execution')).toBeVisible();
    await expect(page.locator('.execution-values input').first()).toHaveCSS('color', 'rgb(244, 245, 246)');
    await expectNavigation();
    await expectThemeInvariant(page);
    await nav.getByRole('button', { name: 'Perfil', exact: true }).click();
    await page.getByRole('button', { name: 'Sair da conta' }).click();
    await expect(page.locator('.forja-login-panel')).toBeVisible();
    await expectThemeInvariant(page);
  });
}
