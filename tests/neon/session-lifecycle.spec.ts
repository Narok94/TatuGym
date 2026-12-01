import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AppData } from '../../src/types';
import { createInitialData } from '../../src/data';
import { appData } from '../../server/validation.mjs';

const initialTime = Date.parse('2026-11-11T12:00:00Z');
const minute = 60000;
const elapsed = (page: Page) => page.getByRole('timer', { name: 'Tempo total de treino', exact: true });

async function setup(page: Page, initial = createInitialData()) {
  initial.welcomed = true;
  let data = initial;
  let revision = 0;
  const writes: AppData[] = [];
  const session = { role: 'ALUNO', userId: 'session-lifecycle', login: 'session-lifecycle', name: 'Aluno' };
  await page.clock.install({ time: new Date(initialTime) });
  await page.clock.pauseAt(new Date(initialTime));
  await page.route('**/api/forja?*', async route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'session') return route.fulfill({ json: { session } });
    if (action === 'student') {
      if (route.request().method() === 'POST') {
        // Validate the actual payload, including unstarted sessions, as the API does.
        data = appData.parse(route.request().postDataJSON().data) as AppData;
        writes.push(structuredClone(data));
        return route.fulfill({ json: { revision: ++revision } });
      }
      return route.fulfill({ json: { data, checkins: {}, revision } });
    }
    return route.abort();
  });
  await page.goto('/#home');
  await expect(page.locator('.dashboard-home')).toBeVisible();
  return { read: () => data, writes };
}

async function openExercise(page: Page) {
  await page.getByRole('navigation').getByRole('button', { name: 'Treinos', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir Treino A', exact: true }).click();
  await page.getByRole('button', { name: 'Executar Supino reto', exact: true }).click();
  await expect(elapsed(page)).toHaveText('Tempo de treino00:00:00');
}

test('preview and edits stay at zero; explicit start reuses the session across reloads', async ({ page }) => {
  const state = await setup(page);
  expect(state.read().activeSession).toBeNull();
  await openExercise(page);
  await expect.poll(() => state.read().activeSession?.lastInteractionAt).toBeTruthy();
  const id = state.read().activeSession!.id;
  expect(state.read().activeSession!.startedAt).toBeNull();
  await page.getByRole('button', { name: 'Selecionar série 2', exact: true }).click();
  await page.getByRole('button', { name: 'Selecionar série 1', exact: true }).click();
  await page.getByRole('button', { name: 'Próximo exercício', exact: true }).click();
  await page.getByRole('button', { name: 'Exercício anterior', exact: true }).click();
  await page.clock.fastForward(65000);
  await page.getByLabel('Carga da série atual em kg', { exact: true }).fill('45');
  await expect.poll(() => state.read().activeSession?.drafts?.['supino-reto:0']?.load).toBe(45);
  expect(state.read().activeSession!.startedAt).toBeNull();
  await expect(elapsed(page)).toHaveText('Tempo de treino00:00:00');
  await page.reload();
  await expect(elapsed(page)).toHaveText('Tempo de treino00:00:00');
  expect(state.read().activeSession!.startedAt).toBeNull();
  await page.getByRole('navigation').getByRole('button', { name: 'Treinos', exact: true }).click();
  await expect(page.getByRole('button', { name: /em andamento/ })).toHaveCount(0);
  await page.getByRole('navigation').getByRole('button', { name: 'Início', exact: true }).click();
  await page.getByRole('button', { name: 'Iniciar treino', exact: true }).click();
  await expect.poll(() => state.read().activeSession?.startedAt).toBe(new Date(initialTime + 65000).toISOString());
  await page.clock.fastForward(5000);
  await expect(elapsed(page)).toContainText('00:00:05');
  await page.getByRole('navigation').getByRole('button', { name: 'Início', exact: true }).click();
  await page.getByRole('button', { name: 'Continuar treino', exact: true }).click();
  await page.reload();
  await expect(elapsed(page)).toContainText('00:00:05');
  expect(state.read().activeSession!.id).toBe(id);
  expect(state.read().history).toEqual([]);
});

test('only confirming a series starts the clock; real interactions renew the deadline, automatic rest and home updates do not', async ({ page }) => {
  const state = await setup(page);
  await openExercise(page);
  await page.clock.fastForward(minute);
  await page.getByRole('button', { name: 'Selecionar série 1', exact: true }).click();
  await expect(elapsed(page)).toHaveText('Tempo de treino00:00:00');
  expect(state.read().activeSession!.startedAt).toBeNull();
  await page.getByRole('button', { name: 'Concluir série atual', exact: true }).click();
  const start = new Date(initialTime + minute).toISOString();
  await expect.poll(() => state.read().activeSession?.startedAt).toBe(start);
  await page.clock.fastForward(59 * minute);
  await page.getByRole('button', { name: 'Concluir série atual', exact: true }).click();
  await expect.poll(() => state.read().activeSession?.sets.length).toBe(2);
  const active = structuredClone(state.read().activeSession!);
  expect(active.startedAt).toBe(start);
  const lastInteraction = active.lastInteractionAt!;
  await page.clock.fastForward(2 * minute);
  await expect.poll(() => state.read().activeSession?.rest.endsAt).toBeNull();
  await page.getByLabel('Carga da série atual em kg', { exact: true }).evaluate((input: HTMLInputElement) => input.focus());
  expect(state.read().activeSession!.lastInteractionAt).toBe(lastInteraction);
  await page.getByRole('navigation').getByRole('button', { name: 'Início', exact: true }).click();
  await page.clock.fastForward(58 * minute - 1000);
  expect(state.read().activeSession?.id).toBe(active.id);
  expect(state.read().activeSession!.lastInteractionAt).toBe(lastInteraction);
  await page.clock.fastForward(1000);
  await expect.poll(() => state.read().activeSession).toBeNull();
  expect(state.read().history).toHaveLength(1);
  expect(state.read().history[0]).toMatchObject({ id: active.id, startedAt: start,
    finishedAt: new Date(Date.parse(lastInteraction) + 60 * minute).toISOString(), sets: active.sets });
  await page.reload();
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.locator('.dashboard-home')).toBeVisible();
  expect(state.read().history).toHaveLength(1);
});

test('confirming the first set starts the clock; repeated start clicks create only one session', async ({ page }) => {
  const state = await setup(page);
  await page.getByRole('button', { name: 'Iniciar treino', exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click(); button.click();
  });
  await expect.poll(() => state.read().activeSession?.startedAt).toBe(new Date(initialTime).toISOString());
  const id = state.read().activeSession!.id;
  await page.getByRole('navigation').getByRole('button', { name: 'Início', exact: true }).click();
  await page.getByRole('button', { name: 'Continuar treino', exact: true }).click();
  expect(state.read().activeSession!.id).toBe(id);
  expect(new Set(state.writes.map(data => data.activeSession?.id))).toEqual(new Set([id]));

  // A fresh preview can also start directly by confirming its first set.
  await page.getByRole('button', { name: 'Lista de exercícios', exact: true }).click();
  await page.getByRole('button', { name: 'Finalizar treino agora', exact: true }).click();
  await page.getByRole('button', { name: 'Finalizar e salvar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).click();
  await openExercise(page);
  await page.clock.fastForward(minute);
  await page.getByRole('button', { name: 'Concluir série atual', exact: true }).click();
  await expect.poll(() => state.read().activeSession?.startedAt).toBe(new Date(initialTime + minute).toISOString());
  await expect.poll(() => state.read().activeSession?.sets.length).toBe(1);
  expect(state.read().history).toHaveLength(1);
});

for (const restore of ['visibilitychange', 'reload'] as const) {
  test(`expired persisted sessions are archived once on ${restore}, preserving history and unfinished work`, async ({ page }) => {
    const initial = createInitialData();
    const workout = initial.workouts[0];
    const timestamp = new Date(initialTime).toISOString();
    initial.activeSession = { id: 'persisted', workout, startedAt: timestamp, lastInteractionAt: timestamp,
      currentExercise: 0, sets: [{ exerciseId: workout.exercises[0].id, setIndex: 0, load: 40, reps: 8, completedAt: timestamp }],
      drafts: { 'supino-reto:1': { load: 42, reps: 9 } }, rest: { remaining: 0, endsAt: null } };
    initial.history = [{ ...structuredClone(initial.activeSession), id: 'previous', finishedAt: timestamp }];
    const previous = structuredClone(initial.history[0]);
    const state = await setup(page, initial);
    await page.clock.setSystemTime(new Date(initialTime + 3 * 60 * minute));
    if (restore === 'reload') await page.reload();
    else await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => state.read().activeSession).toBeNull();
    expect(state.read().history).toHaveLength(2);
    expect(state.read().history[0]).toMatchObject({ id: 'persisted', finishedAt: new Date(initialTime + 60 * minute).toISOString(),
      sets: initial.activeSession!.sets, drafts: { 'supino-reto:1': { load: 42, reps: 9 } } });
    expect(state.read().history[1]).toEqual(previous);
    await page.reload();
    await expect(page.locator('.dashboard-home')).toBeVisible();
    expect(state.read().history).toHaveLength(2);
  });
}

test('legacy sessions expire from their last completed set without losing their original start', async ({ page }) => {
  const initial = createInitialData();
  initial.activeSession = { id: 'legacy', workout: initial.workouts[0], startedAt: new Date(initialTime - 90 * minute).toISOString(),
    currentExercise: 0, sets: [{ exerciseId: 'supino-reto', setIndex: 0, load: 40, reps: 8,
      completedAt: new Date(initialTime - 30 * minute).toISOString() }], rest: { remaining: 0, endsAt: null } };
  const state = await setup(page, initial);
  expect(state.read().activeSession?.id).toBe('legacy');
  await page.clock.fastForward(30 * minute);
  await expect.poll(() => state.read().activeSession).toBeNull();
  expect(state.read().history[0].startedAt).toBe(initial.activeSession!.startedAt);
  expect(state.read().history[0].finishedAt).toBe(new Date(initialTime + 30 * minute).toISOString());
});
