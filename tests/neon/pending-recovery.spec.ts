import { test, expect } from '@playwright/test';
import { createInitialData } from '../../src/data';

test('real API preserves old history entries without a recorded start time', async ({ request }) => {
  const response = await request.post('/api/forja?action=login', { data: { login: 'henrique', password: process.env.FORJA_SEED_STUDENT_PASSWORD! } });
  expect(response.ok()).toBe(true);
  const before = await (await request.get('/api/forja?action=student')).json();
  const data = createInitialData(); data.welcomed = true;
  data.history = [{ id: 'legacy-unrecorded-start', workout: data.workouts[0], startedAt: null, finishedAt: '2026-11-13T16:00:00Z', currentExercise: 0, sets: [], rest: { remaining: 0, endsAt: null } }];
  const saved = await request.post('/api/forja?action=student', { data: { ...before, data } });
  expect(saved.status()).toBe(200);
  const reloaded = await (await request.get('/api/forja?action=student')).json();
  expect(reloaded.data.history).toEqual(data.history);
  const repeated = await request.post('/api/forja?action=student', { data: reloaded });
  expect(repeated.status()).toBe(200);
});

test('real API rejects an invalid pending draft without blocking login or changing the saved account', async ({ page, request }) => {
  const password = process.env.FORJA_SEED_STUDENT_PASSWORD!;
  const authenticated = await request.post('/api/forja?action=login', { data: { login: 'henrique', password } });
  expect(authenticated.ok()).toBe(true);
  const saved = await (await request.get('/api/forja?action=student')).json();
  const pending = JSON.stringify({ ...saved, data: { ...saved.data, version: 0 } });
  const key = `forja:pending:${(await authenticated.json()).session.userId}`;
  await page.goto('/#login');
  await page.evaluate(({ key, pending }) => localStorage.setItem(key, pending), { key, pending });
  const rejected = page.waitForResponse(response => response.url().endsWith('action=student') && response.request().method() === 'POST');
  await page.getByLabel('Usuário ou e-mail', { exact: true }).fill('henrique');
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  expect((await rejected).status()).toBe(400);
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  await page.getByRole('button', { name: 'Perfil', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'pendentes' })).toBeVisible();
  expect(await (await request.get('/api/forja?action=student')).json()).toEqual(saved);
  const copies = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('forja:preserved-pending:')));
  expect(copies).toHaveLength(1);
  expect(copies[0][1]).toBe(pending);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  expect(await (await request.get('/api/forja?action=student')).json()).toEqual(saved);
});
