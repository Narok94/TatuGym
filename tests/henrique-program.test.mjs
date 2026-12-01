import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import program from '../shared/henrique-workouts.json' with { type: 'json' };
import catalog from '../shared/exercise-catalog.json' with { type: 'json' };
import { plan } from '../server/validation.mjs';

test('Henrique prescription matches the ABCDE prescription of 24 November, including timed work', () => {
  const expected = [
    [[4,'8–10'],[3,'10–12'],[3,'12–15'],[3,'10–12'],[3,'10'],[3,'12–15']],
    [[4,'8–10'],[3,'12–15'],[3,'10–12'],[3,'12–15'],[3,'15–20'],[3,'15–20'],[3,'12–15']],
    [[4,'10–12'],[3,'8–10'],[4,'8–10'],[3,'10–12'],[3,'12'],[3,'15']],
    [[4,'12–15'],[4,'8–10'],[4,'12–15'],[3,'12–15'],[4,'15–20'],[3,'15–20'],[3,'45–60']],
    [[4,'8–10'],[3,'12–15'],[4,'10'],[3,'10–12'],[3,'15–20'],[1,'20–30']],
  ];
  assert.deepEqual(program.workouts.map(w=>w.exercises.length),[6,7,6,7,6]);
  assert.equal(program.workouts[2].exercises[2].libraryId,'forja:remada-curvada-smith');
  assert.deepEqual(program.workouts.map(workout => workout.exercises.map(exercise => [exercise.sets,exercise.reps])), expected);
  for (const workout of program.workouts) {
    assert.ok(existsSync(new URL(`../public${workout.anatomyImageUrl}`, import.meta.url)));
    const parsed = plan.parse({ ...workout, studentId: 'henrique', description: workout.subtitle, status: 'ATIVO' });
    assert.equal(parsed.anatomyImageUrl, workout.anatomyImageUrl);
    for (const exercise of workout.exercises) {
      const source = catalog.find(item => item.id === exercise.libraryId);
      assert.ok(source);
      assert.equal(exercise.imageUrl, source.imageUrl);
      assert.ok(existsSync(new URL(`../public${exercise.imageUrl}`, import.meta.url)));
      assert.equal(exercise.load, 0);
      assert.equal(exercise.rest, exercise.unit === 'minutes' ? 0 : 45);
    }
  }
  assert.equal(program.workouts[3].exercises.at(-1).unit, 'seconds');
  assert.equal(program.workouts[4].exercises.at(-1).unit, 'minutes');
});
