import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { database, transaction } from '../server/db.mjs';
import { checksum, studentRead, studentWrite } from '../server/data.mjs';
import { teacherRead, teacherMutation } from '../server/teacher.mjs';
import program from '../shared/henrique-workouts.json' with { type: 'json' };

export const importSource = 'henrique-abcde-2026-11-24';

// Call inside a transaction: locks the account, preserves the original state,
// and replaces only Henrique's current prescription. Completed history stays intact.
export async function updateHenriqueWorkouts(db, { apply = false } = {}) {
  const account = (await db.query("SELECT id,login,name,role FROM forja.users WHERE login='henrique' FOR UPDATE")).rows[0];
  if (!account || account.role !== 'ALUNO') throw new Error('Conta do Henrique não encontrada.');
  const link = (await db.query('SELECT s.id,ts.teacher_id FROM forja.students s JOIN forja.teacher_students ts ON ts.student_id=s.id WHERE s.user_id=$1', [account.id])).rows[0];
  if (!link) throw new Error('Henrique precisa estar vinculado a um professor.');
  const existing = await db.query('SELECT 1 FROM forja.local_imports WHERE user_id=$1 AND source=$2', [account.id, importSource]);
  if (existing.rowCount) return { alreadyApplied: true, login: account.login };
  const teacher = { id: link.teacher_id };
  // Use the same lock order as studentWrite before teacherMutation.
  await db.query('SELECT id FROM forja.users WHERE id=$1 FOR UPDATE', [teacher.id]);
  const before = await studentRead(db, account);
  const workspace = await teacherRead(db, teacher);
  const previousPlans = workspace.plans.filter(plan => plan.studentId === link.id);
  for (const workout of program.workouts) {
    if (workspace.plans.some(plan => plan.id === workout.id)) throw new Error('Identificador de treino já utilizado.');
    for (const exercise of workout.exercises) {
      if (!workspace.library.some(item => item.id === exercise.libraryId)) throw new Error(`Exercício ausente da biblioteca: ${exercise.name}`);
    }
  }
  const summary = { login: account.login, workouts: program.workouts.map(workout => ({ name: workout.name, groups: workout.groups, exercises: workout.exercises.length })), clearsPreviousSession: !!before.data.activeSession, applied: apply };
  if (!apply) return summary;
  const original = { ...before, previousPlans };
  await db.query('INSERT INTO forja.local_imports(user_id,source,checksum,original) VALUES($1,$2,$3,$4)', [account.id, importSource, checksum(original), JSON.stringify(original)]);
  for (const plan of previousPlans) await teacherMutation(db, teacher, { action: 'deletePlan', id: plan.id });
  for (const workout of program.workouts) {
    await teacherMutation(db, teacher, { action: 'savePlan', id: workout.id, input: {
      name: workout.name, studentId: link.id, description: workout.subtitle, status: 'ATIVO',
      duration: workout.duration, anatomyImageUrl: workout.anatomyImageUrl, exercises: workout.exercises,
    } }, true);
  }
  const prescription={id:importSource,planIds:program.workouts.map(workout=>workout.id)};
  // Set this server-owned marker before accepting any future student writes.
  await db.query("UPDATE forja.student_data SET data=jsonb_set(data,'{workoutPrescription}',$2::jsonb) WHERE user_id=$1",[account.id,JSON.stringify(prescription)]);
  await studentWrite(db, account, { ...before, data: { ...before.data, workouts: [],activeSession:null } });
  const after = await studentRead(db, account);
  const { workouts: oldWorkouts,activeSession:oldSession,workoutPrescription:oldPrescription, ...untouched } = before.data;
  const { workouts: newWorkouts,activeSession:newSession,workoutPrescription:newPrescription, ...actual } = after.data;
  if (!isDeepStrictEqual(untouched, actual) || !isDeepStrictEqual(before.checkins, after.checkins) || newWorkouts.length || newSession || !isDeepStrictEqual(newPrescription,prescription) || after.assignedPlans.length !== 5) {
    throw new Error('A conferência da ficha falhou. A transação será revertida.');
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await transaction(db => updateHenriqueWorkouts(db, { apply: process.argv.includes('--apply') })), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally { await database().end(); }
}
