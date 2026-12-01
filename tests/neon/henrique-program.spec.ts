import { test, expect } from '@playwright/test';
import program from '../../shared/henrique-workouts.json' with { type: 'json' };
import type { AppData, Workout } from '../../src/types';

for (const width of [320, 390, 1440]) {
  test(`Henrique PDF: five covers, all exercise images and timed sets at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const user = { userId: 'henrique-preview', login: 'henrique-preview', name: 'Henrique', role: 'ALUNO' };
    let data: AppData = { version: 1, user: { id: user.userId, name: user.name }, welcomed: true, theme: 'dark', workouts: [], meals: [], mealLogs: {}, activeSession: null, history: [], weights: [] };
    const assignedPlans = program.workouts.map(workout => ({ ...workout, id: `assigned:teacher:${workout.id}` })) as Workout[];
    let revision = 1;
    await page.route('**/api/forja?*', async route => {
      const action = new URL(route.request().url()).searchParams.get('action');
      if (action === 'session') return route.fulfill({ json: { session: user } });
      if (action === 'student' && route.request().method() === 'GET') return route.fulfill({ json: { data, assignedPlans, checkins: {}, revision } });
      if (action === 'student' && route.request().method() === 'POST') {
        data = route.request().postDataJSON().data;
        return route.fulfill({ json: { revision: ++revision } });
      }
      return route.abort();
    });
    await page.goto('/#workouts');
    const covers = page.locator('.workout-card .anatomy');
    await expect(covers).toHaveCount(5);
    await expect.poll(() => covers.evaluateAll(items => items.every(item => (item as HTMLImageElement).naturalWidth > 0))).toBe(true);
    if (width === 390) {
      for (let i = 0; i < 5; i++) await page.locator('.workout-card').nth(i).screenshot({ path: `test-results/henrique-cover-${i}.png` });
    }
    for (const workout of assignedPlans) {
      await page.goto(`/#workout/${workout.id}`);
      const images = page.locator('.exercise-card img');
      await expect(images).toHaveCount(workout.exercises.length);
      for (let i = 0; i < workout.exercises.length; i++) {
        await images.nth(i).scrollIntoViewIfNeeded();
        await expect.poll(() => images.nth(i).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        await expect(images.nth(i)).toHaveAttribute('src', workout.exercises[i].imageUrl!);
      }
      await page.getByRole('button', { name: `Executar ${workout.exercises[0].name}`, exact: true }).click();
      if (workout !== assignedPlans[0]) await page.getByRole('button', { name: `Descartar sessão e iniciar ${workout.name}`, exact: true }).click();
      for (const [index, exercise] of workout.exercises.entries()) {
        await expect(page.getByRole('heading', { name: exercise.name, exact: true })).toBeVisible();
        const image = page.locator('.execution-image img');
        await expect(image).toHaveAttribute('src', exercise.imageUrl!);
        await expect.poll(() => image.evaluate((item: HTMLImageElement) => item.naturalWidth)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (exercise.unit === 'minutes' || exercise.unit === 'seconds') {
          const label = exercise.unit === 'minutes' ? 'Minutos da série atual' : 'Segundos da série atual';
          await expect(page.getByRole('spinbutton', { name: label })).toHaveValue(exercise.unit === 'minutes' ? '20' : '45');
          await page.getByRole('button', { name: 'Concluir série atual', exact: true }).click();
          await expect.poll(() => data.activeSession?.sets.at(-1)?.reps ?? data.history[0]?.sets.at(-1)?.reps).toBe(exercise.unit === 'minutes' ? 20 : 45);
        }
        if (index + 1 < workout.exercises.length) await page.getByRole('button', { name: 'Próximo exercício', exact: true }).click();
      }
    }
  });
}
