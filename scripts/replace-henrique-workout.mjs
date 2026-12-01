
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { database, transaction } from '../server/db.mjs';
import { checksum, studentRead, studentWrite } from '../server/data.mjs';
import { hashPassword } from '../server/password.mjs';
import { teacherRead, teacherMutation } from '../server/teacher.mjs';
import previousProgram from '../shared/henrique-workouts.json' with { type: 'json' };
import nextProgram from '../shared/henrique-workouts-2026-12-01.json' with { type: 'json' };

const source = 'henrique-abc-2026-12-01';
const copyLogin = 'henrique1';
const previousPlanIds = previousProgram.workouts.map(workout => workout.id);
const planIds = nextProgram.workouts.map(workout => workout.id);
const prescription = { id: source, planIds, restAfterCycle: true };
const copyId = id => `${copyLogin}-${id}`;

export async function replaceHenriqueWorkout(db, { apply = false, password } = {}) {
  const account = (await db.query("SELECT id,login,name,role FROM forja.users WHERE login='henrique' FOR UPDATE")).rows[0];
  assert.equal(account?.role, 'ALUNO', 'Conta do Henrique não encontrada.');
  const link = (await db.query('SELECT s.id,ts.teacher_id FROM forja.students s JOIN forja.teacher_students ts ON ts.student_id=s.id WHERE s.user_id=$1', [account.id])).rows[0];
  assert.ok(link, 'Henrique precisa estar vinculado a um professor.');
  const teacher = { id: link.teacher_id };
  await db.query('SELECT id FROM forja.users WHERE id=$1 FOR UPDATE', [teacher.id]);
  const copy = (await db.query('SELECT id FROM forja.users WHERE login=$1', [copyLogin])).rows[0];
  const backup = (await db.query('SELECT original FROM forja.local_imports WHERE user_id=$1 AND source=$2', [account.id, source])).rows[0];
  const before = await studentRead(db, account);
  const workspace = await teacherRead(db, teacher);
  if (backup) {
    assert.ok(copy, 'O backup existe, mas a conta Henrique1 está ausente.');
    const archive = await studentRead(db, copy);
    assert.deepEqual(before.data.workoutPrescription, prescription);
    assert.deepEqual(archive.assignedPlans.map(plan => plan.id).sort(),
      previousPlanIds.map(id => `assigned:${teacher.id}:${copyId(id)}`).sort());
    assert.deepEqual(before.assignedPlans.map(plan => plan.id).sort(),
      planIds.map(id => `assigned:${teacher.id}:${id}`).sort());
    return { alreadyApplied: true };
  }
  assert.ok(!copy, 'Já existe uma conta Henrique1.');
  const previousPlans = workspace.plans.filter(plan => plan.studentId === link.id && plan.status === 'ATIVO');
  assert.deepEqual(previousPlans.map(plan => plan.id).sort(), previousPlanIds.toSorted(),
    'A ficha ativa diverge do ABCDE esperado. Confira os planos antes de substituir.');
  assert.equal(before.data.workouts.length, 0, 'A conta possui treinos pessoais que precisam de conciliação.');
  const newIds = [...planIds, ...previousPlanIds.map(copyId)];
  const reserved = await db.query('SELECT id FROM forja.workouts WHERE owner_id=$1 AND id=ANY($2::text[])', [teacher.id, newIds]);
  assert.equal(reserved.rowCount, 0, 'Um dos novos identificadores de treino já está em uso.');
  const library = new Set(workspace.library.map(item => item.id));
  for (const plan of [...previousPlans, ...nextProgram.workouts]) {
    for (const exercise of plan.exercises) {
      assert.ok(!exercise.libraryId || library.has(exercise.libraryId), `Exercício ausente da biblioteca: ${exercise.name}`);
    }
  }
  const summary = {
    applied: apply,
    henrique: nextProgram.workouts.map(plan => ({ name: plan.name, exercises: plan.exercises.length })),
    henrique1: previousPlans.toSorted((a,b) => a.name.localeCompare(b.name)).map(plan => ({ name: plan.name, exercises: plan.exercises.length })),
    archivesActiveSession: Boolean(before.data.activeSession),
  };
  if (!apply) return summary;
  assert.ok(password, 'Informe FORJA_HENRIQUE1_PASSWORD no ambiente do processo.');

  const original = { ...before, previousPlans };
  await db.query('INSERT INTO forja.local_imports(user_id,source,checksum,original) VALUES($1,$2,$3,$4)',
    [account.id, source, checksum(original), JSON.stringify(original)]);
  const archiveUser = { id: randomUUID(), name: 'Henrique1' };
  await db.query("INSERT INTO forja.users(id,login,password_hash,role,name) VALUES($1,$2,$3,'ALUNO',$4)",
    [archiveUser.id, copyLogin, await hashPassword(password), archiveUser.name]);
  await teacherMutation(db, teacher, { action: 'saveStudent', id: archiveUser.id, input: {
    name: archiveUser.name, email: 'henrique1@example.test', phone: '', birthDate: '', goal: '', status: 'ATIVO', notes: '',
  } }, true);
  await db.query('UPDATE forja.students SET user_id=$1 WHERE id=$1', [archiveUser.id]);
  for (const plan of previousPlans) {
    await teacherMutation(db, teacher, {
      action: 'savePlan', id: copyId(plan.id), input: { ...plan, studentId: archiveUser.id },
    }, true);
    await teacherMutation(db, teacher, { action: 'deletePlan', id: plan.id });
  }
  for (const plan of nextProgram.workouts) {
    await teacherMutation(db, teacher, {
      action: 'savePlan', id: plan.id, input: { ...plan, studentId: link.id, status: 'ATIVO' },
    }, true);
  }
  await db.query("UPDATE forja.student_data SET data=jsonb_set(data,'{workoutPrescription}',$2::jsonb) WHERE user_id=$1",
    [account.id, JSON.stringify(prescription)]);
  await studentWrite(db, account, { ...before, data: { ...before.data, activeSession: null } });

  const after = await studentRead(db, account);
  const archive = await studentRead(db, archiveUser);
  assert.deepEqual(after.data, { ...before.data, activeSession: null, workoutPrescription: prescription });
  assert.deepEqual(after.checkins, before.checkins);
  assert.equal(after.assignedPlans.length, planIds.length);
  for (const expected of nextProgram.workouts) {
    const actual = after.assignedPlans.find(plan => plan.id === `assigned:${teacher.id}:${expected.id}`);
    assert.deepEqual(actual?.exercises, expected.exercises);
    assert.equal(actual?.anatomyImageUrl, expected.anatomyImageUrl);
  }
  assert.equal(archive.assignedPlans.length, previousPlanIds.length);
  for (const old of before.assignedPlans) {
    const originalId = old.id.slice(`assigned:${teacher.id}:`.length);
    const id = `assigned:${teacher.id}:${copyId(originalId)}`;
    const archived = archive.assignedPlans.find(plan => plan.id === id);
    assert.deepEqual(archived, { ...old, id, studentId: archiveUser.id });
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const summary = await transaction(db => replaceHenriqueWorkout(db, {
      apply: process.argv.includes('--apply'), password: process.env.FORJA_HENRIQUE1_PASSWORD,
    }));
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    console.error(error.code === 'ERR_ASSERTION' ? error.message : (error.code ?? error.name));
    process.exitCode = 1;
  } finally {
    await database().end();
  }
}
