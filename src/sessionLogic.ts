import type { AppData, Session, Workout, WorkoutRecord } from "./types";

export const SESSION_IDLE_MS = 60 * 60 * 1000;
export function sessionIdleDeadline(session: Session) {
  // Older sessions have no activity field; preserve their last recorded work.
  const timestamps = [session.lastInteractionAt, session.startedAt, ...session.sets.map(set => set.completedAt)]
    .map(value => value ? Date.parse(value) : NaN).filter(Number.isFinite);
  return timestamps.length ? Math.max(...timestamps) + SESSION_IDLE_MS : Infinity;
}
export function sessionInteraction(session: Session, activate = false, now = Date.now()): Session {
  const timestamp = new Date(now).toISOString();
  return { ...session, startedAt: session.startedAt ?? (activate ? timestamp : null), lastInteractionAt: timestamp };
}
export function finishActiveSession(data: AppData, now = Date.now()): AppData {
  const session = data.activeSession;
  if (!session) return data;
  return { ...data, activeSession: null,
    history: data.history.some(record => record.id === session.id) ? data.history : [
      { ...session, finishedAt: new Date(now).toISOString(), rest: emptyRest() }, ...data.history,
    ],
  };
}
export function expireInactiveSession(data: AppData, now = Date.now()): AppData {
  const deadline = data.activeSession ? sessionIdleDeadline(data.activeSession) : Infinity;
  return now >= deadline ? finishActiveSession(data, deadline) : data;
}

export function lastExerciseSets(history: WorkoutRecord[], workoutId: string, exerciseId: string) {
  const records = history.filter(record => record?.workout?.id === workoutId && Array.isArray(record.sets));
  for (const record of records.sort((a, b) => (b.finishedAt ?? b.startedAt ?? "").localeCompare(a.finishedAt ?? a.startedAt ?? ""))) {
    const sets = record.sets.filter(s => s.exerciseId === exerciseId && Number.isFinite(s.load) && s.load >= 0 && s.load <= 1000 && Number.isInteger(s.reps) && s.reps > 0 && s.reps <= 999);
    if (sets.length) return [...sets].sort((a, b) => a.setIndex - b.setIndex);
  }
  return [];
}
export function previousDrafts(workout: Workout, history: WorkoutRecord[]): NonNullable<Session["drafts"]> {
  const drafts: NonNullable<Session["drafts"]> = {};
  for (const exercise of workout.exercises) {
    const previous = lastExerciseSets(history, workout.id, exercise.id);
    for (let index = 0; index < exercise.sets; index++) {
      const set = previous.find(s => s.setIndex === index) ?? previous.at(-1);
      if (set) drafts[`${exercise.id}:${index}`] = { load: set.load, reps: set.reps };
    }
  }
  return drafts;
}

export const emptyRest = () => ({ remaining: 0, endsAt: null });
export function nextSet(session: Session, exerciseIndex = session.currentExercise) {
  const exercise = session.workout.exercises[exerciseIndex];
  return Array.from({ length: exercise.sets }, (_, i) => i).find((i) =>
    !session.sets.some((s) => s.exerciseId === exercise.id && s.setIndex === i));
}
export function isComplete(session: Session) {
  return session.workout.exercises.every((_, index) => nextSet(session, index) === undefined);
}
export function selectExercise(session: Session, index: number): Session {
  if (index < 0 || index >= session.workout.exercises.length || index === session.currentExercise) return session;
  return { ...session, currentExercise: index, currentSet: undefined };
}
export function selectSet(session: Session, index: number): Session {
  const exercise = session.workout.exercises[session.currentExercise];
  if (!Number.isInteger(index) || index < 0 || index >= exercise.sets) return session;
  return { ...session, currentSet: index };
}
export function editSet(session: Session, exerciseId: string, setIndex: number, load: number, reps: number): Session {
  if (!Number.isFinite(load) || load < 0 || load > 1000 || !Number.isInteger(reps) || reps < 1 || reps > 999 ||
    !session.sets.some(s => s.exerciseId === exerciseId && s.setIndex === setIndex)) return session;
  const drafts = { ...session.drafts };
  delete drafts[`${exerciseId}:${setIndex}`];
  return { ...session, drafts, sets: session.sets.map(s => s.exerciseId === exerciseId && s.setIndex === setIndex ? { ...s, load, reps } : s) };
}
export function undoSet(session: Session, exerciseId: string, setIndex: number): Session {
  const log = session.sets.find(s => s.exerciseId === exerciseId && s.setIndex === setIndex);
  if (!log) return session;
  return { ...session, sets: session.sets.filter(s => s !== log),
    drafts: { ...session.drafts, [`${exerciseId}:${setIndex}`]: { load: log.load, reps: log.reps } } };
}
export function completeSet(session: Session, exerciseId: string, setIndex: number, load: number, reps: number, now = Date.now()): Session {
  const exercise = session.workout.exercises[session.currentExercise];
  if (exercise.id !== exerciseId || !Number.isInteger(setIndex) || setIndex < 0 || setIndex >= exercise.sets ||
      session.sets.some(s => s.exerciseId === exerciseId && s.setIndex === setIndex) ||
      !Number.isFinite(load) || !Number.isInteger(reps) || reps < 1 || reps > 999 || load < 0 || load > 1000) return session;
  const updated: Session = { ...session, sets: [...session.sets, {
    exerciseId, setIndex, load, reps, completedAt: new Date(now).toISOString(),
  }], currentSet: undefined, rest: emptyRest() };
  if (nextSet(updated) !== undefined) {
    updated.rest = { remaining: exercise.rest, endsAt: exercise.rest > 0 ? now + exercise.rest * 1000 : null };
  } else {
    // Wrap to unfinished exercises when the user chose a different order.
    const count = session.workout.exercises.length;
    for (let offset = 1; offset < count; offset++) {
      const index = (session.currentExercise + offset) % count;
      if (nextSet(updated, index) !== undefined) { updated.currentExercise = index; break; }
    }
  }
  return updated;
}

let audioContext: AudioContext | undefined;
export function unlockRestAudio() {
  try {
    const Audio = globalThis.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Audio) return;
    audioContext ??= new Audio();
    void audioContext.resume().catch(() => {});
  } catch { /* Vibration and the visual alert remain available. */ }
}
export function signalRestEnd() {
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* Unsupported device. */ }
  try {
    if (!audioContext || audioContext.state !== "running") return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.connect(gain); gain.connect(audioContext.destination);
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.6);
    oscillator.start(); oscillator.stop(audioContext.currentTime + 0.6);
  } catch { /* The visual alert always works without permissions. */ }
}
