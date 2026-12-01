import { test, expect } from '@playwright/test';
import { createInitialData } from '../../src/data';

test('invalid legacy data cannot block a successful login', async ({ page }) => {
  const session = { role: 'ALUNO', userId: 'legacy-recovery', login: 'henrique', name: 'Aluno' };
  const data = createInitialData();
  data.welcomed = true;
  const original = JSON.stringify({ version: 0, oldFormat: true });
  let authenticated = false;
  let imports = 0;
  await page.route('**/api/forja?*', route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'login') { authenticated = true; return route.fulfill({ json: { session } }); }
    if (action === 'session') return route.fulfill({ json: { session: authenticated ? session : null } });
    if (action === 'student') return route.fulfill({ json: { data, revision: 3, checkins: {} } });
    if (action === 'import-student') { imports++; return route.fulfill({ status: 400, json: { error: 'Dados inválidos. Verifique os campos e preserve sua cópia local.' } }); }
    return route.abort();
  });
  await page.goto('/#login');
  await page.evaluate(value => localStorage.setItem('meu-treino:v1:henrique-local', value), original);
  await page.getByLabel('Usuário ou e-mail', { exact: true }).fill('henrique');
  await page.getByLabel('Senha', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  expect(imports).toBe(1);
  await page.getByRole('button', { name: 'Perfil', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'cópia antiga' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('meu-treino:v1:henrique-local'))).toBe(original);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
});

for (const scenario of ['stale', 'invalid', 'malformed'] as const) {
test(`pending changes (${scenario}) do not send a valid login back to the form`, async ({ page }) => {
  const session = { role: 'ALUNO', userId: 'login-recovery', login: 'login-recovery', name: 'Aluno' };
  const data = createInitialData();
  data.welcomed = true;
  const saved = { data, checkins: {}, revision: 4 };
  const pendingKey = `forja:pending:${session.userId}`;
  const pending = scenario === 'malformed' ? '{broken-json' : JSON.stringify({ ...saved, revision: scenario === 'invalid' ? 4 : 2, data: { ...data, weights: [{ id: 'unsaved', date: '2026-11-23', value: 81 }] } });
  let authenticated = false;
  let writes = 0;
  await page.route('**/api/forja?*', route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'login') { authenticated = true; return route.fulfill({ json: { session } }); }
    if (action === 'session') return route.fulfill({ json: { session: authenticated ? session : null } });
    if (action === 'student' && route.request().method() === 'GET') return route.fulfill({ json: saved });
    writes++;
    return route.fulfill({ status: 400, json: { error: 'Dados inválidos. Verifique os campos e preserve sua cópia local.' } });
  });
  await page.goto('/#login');
  await page.evaluate(({ pendingKey, pending }) => localStorage.setItem(pendingKey, pending), { pendingKey, pending });
  await page.getByLabel('Usuário ou e-mail', { exact: true }).fill(session.login);
  await page.getByLabel('Senha', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  await page.getByRole('button', { name: 'Perfil', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'pendentes' })).toBeVisible();
  const backup = await page.evaluate(userId => Object.entries(localStorage).filter(([key]) => key.startsWith(`forja:preserved-pending:${userId}:`)), session.userId);
  expect(backup).toHaveLength(1);
  expect(backup[0][1]).toBe(pending);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar cópia local', exact: true }).click();
  const download = await downloading;
  const { readFile } = await import('node:fs/promises');
  expect(JSON.parse(await readFile((await download.path())!, 'utf8')).records[backup[0][0]]).toBe(pending);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exportar cópia local', exact: true })).toBeVisible();
  expect(writes).toBe(scenario === 'invalid' ? 1 : 0);
});
}

test('valid pending changes at the current revision are saved before opening the account', async ({ page }) => {
  const session = { role: 'ALUNO', userId: 'valid-pending', login: 'valid-pending', name: 'Aluno' };
  const data = createInitialData(); data.welcomed = true;
  const saved = { data, revision: 4, checkins: {} };
  const draft = { ...saved, data: { ...data, weights: [{ id: 'pending-weight', date: '2026-11-23', value: 81 }] } };
  const key = `forja:pending:${session.userId}`;
  let authenticated = false;
  let uploaded: unknown;
  await page.route('**/api/forja?*', route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'session') return route.fulfill({ json: { session: authenticated ? session : null } });
    if (action === 'login') { authenticated = true; return route.fulfill({ json: { session } }); }
    if (action === 'student' && route.request().method() === 'GET') return route.fulfill({ json: saved });
    uploaded = route.request().postDataJSON();
    return route.fulfill({ json: { revision: 5 } });
  });
  await page.goto('/#login');
  await page.evaluate(({ key, draft }) => localStorage.setItem(key, JSON.stringify(draft)), { key, draft });
  await page.getByLabel('Usuário ou e-mail', { exact: true }).fill(session.login);
  await page.getByLabel('Senha', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  expect(uploaded).toEqual(draft);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  expect(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('forja:preserved-pending:')))).toBe(false);
});

test('data loading errors stay visible beside the login button', async ({ page }) => {
  const session = { role: 'ALUNO', userId: 'loading-error', login: 'loading-error', name: 'Aluno' };
  await page.route('**/api/forja?*', route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'session') return route.fulfill({ json: { session: null } });
    if (action === 'login') return route.fulfill({ json: { session } });
    return route.fulfill({ status: 503, json: { error: 'Não foi possível carregar os dados. Tente novamente.' } });
  });
  await page.goto('/#login');
  await page.getByLabel('Usuário ou e-mail', { exact: true }).fill(session.login);
  await page.getByLabel('Senha', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.forja-login-panel').getByRole('alert')).toContainText('Não foi possível carregar os dados');
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeEnabled();
});
