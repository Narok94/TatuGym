import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowRight,
  Check,
  Dumbbell,
  Flame,
  LogOut,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type { Meal, Session as SessionType, Workout } from "./types";
import { expireInactiveSession, finishActiveSession, isComplete, previousDrafts, selectExercise, sessionInteraction, signalRestEnd } from "./sessionLogic";
import { createInitialData } from "./data";
import { localDate, uid, useAppData } from "./store";
import { Anatomy } from "./components/Anatomy";
import { BottomNav, Brand, Modal } from "./components/UI";
import { MealEditor } from "./components/Editors";
import Home from "./pages/Home";
import { WorkoutDetails, Workouts } from "./pages/Workouts";
import Session from "./pages/Session";
import Diet from "./pages/Diet";
import Progress from "./pages/Progress";
import Profile from "./pages/Profile";
import Cardio from "./pages/Cardio";

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
const readPage = () => location.hash.slice(1) || "home";
export default function App({ onLogout, localDataNotice, cardioEnabled = false }: {
  cardioEnabled?: boolean;
  onLogout?: () => void;
  localDataNotice?: ReactNode;
} = {}) {
  const { data, setData, storageError } = useAppData();
  const scrollArea = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(readPage);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [editingMeal, setEditingMeal] = useState<Meal | null>(null);
  const [finishModal, setFinishModal] = useState(false);
  const [startConflict, setStartConflict] = useState<Workout | null>(null);
  const [pendingExerciseId, setPendingExerciseId] = useState<string>();
  const [finished, setFinished] = useState<{
    name: string;
    sets: number;
  } | null>(null);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(
    null,
  );
  useEffect(() => {
    const updatePage = () => {
      setPage(readPage());
      scrollArea.current?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    };
    const updateOnline = () => setOffline(!navigator.onLine);
    const prompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as InstallPrompt);
    };
    window.addEventListener("hashchange", updatePage);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    window.addEventListener("beforeinstallprompt", prompt);
    return () => {
      window.removeEventListener("hashchange", updatePage);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("beforeinstallprompt", prompt);
    };
  }, []);
  const navigate = (next: string) => {
    if (readPage() === next) {
      setPage(next);
      scrollArea.current?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    } else location.hash = next;
  };
  const start = (workout: Workout, exerciseId?: string, replaceSessionId?: string) => {
    let opened = false;
    setData(current => {
      const now = Date.now();
      const d = expireInactiveSession(current, now);
      const active = d.activeSession;
      if (active && active.workout.id !== workout.id && active.id !== replaceSessionId) {
        setPendingExerciseId(exerciseId);
        setStartConflict(workout);
        return d;
      }
      opened = true;
      if (active && active.workout.id === workout.id) {
        const session = exerciseId ? selectExercise(active, active.workout.exercises.findIndex(e => e.id === exerciseId)) : active;
        return { ...d, activeSession: sessionInteraction(session, exerciseId === undefined, now) };
      }
      return { ...d, activeSession: {
        id: uid(), workout: structuredClone(workout),
        startedAt: exerciseId === undefined ? new Date(now).toISOString() : null,
        lastInteractionAt: new Date(now).toISOString(),
        currentExercise: Math.max(0, workout.exercises.findIndex(e => e.id === exerciseId)),
        sets: [], drafts: previousDrafts(workout, d.history), rest: { remaining: 0, endsAt: null },
      } };
    });
    if (opened) navigate("session");
  };
  const updateSession = (fn: (session: SessionType) => SessionType, activate = false) =>
    setData(current => {
      const now = Date.now();
      const d = expireInactiveSession(current, now);
      if (!d.activeSession || d.activeSession.id !== data.activeSession?.id) return d;
      return { ...d, activeSession: sessionInteraction(fn(d.activeSession), activate, now) };
    });
  useEffect(() => {
    const check = () => setData(d => expireInactiveSession(d));
    const timer = window.setInterval(check, 1000);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [setData]);
  useEffect(() => {
    if (!data.activeSession || !isComplete(data.activeSession)) return;
    const session = data.activeSession;
    setData(d => d.activeSession?.id !== session.id ? d : finishActiveSession(d));
    setFinished({ name: session.workout.name, sets: session.sets.length });
    navigate("progress");
  }, [data.activeSession, setData]);
  const [restNotice, setRestNotice] = useState(false);
  const restDeadline = data.activeSession?.rest.endsAt;
  useEffect(() => {
    if (!restDeadline) return;
    setRestNotice(false);
    const check = () => {
      if (Date.now() < restDeadline) return;
      window.clearInterval(timer);
      let signaled = false;
      setData(current => {
        const d = expireInactiveSession(current);
        if (!d.activeSession || d.activeSession.rest.endsAt !== restDeadline) return d;
        signaled = true;
        return { ...d, activeSession: { ...d.activeSession, rest: { remaining: 0, endsAt: null } } };
      });
      if (signaled) { signalRestEnd(); setRestNotice(true); }
    };
    const timer = window.setInterval(check, 250);
    check();
    return () => window.clearInterval(timer);
  }, [restDeadline, setData]);
  useEffect(() => {
    if (!restNotice) return;
    const timer = window.setTimeout(() => setRestNotice(false), 6000);
    return () => window.clearTimeout(timer);
  }, [restNotice]);
  useEffect(() => {
    if (data.activeSession) return;
    setFinishModal(false);
    setStartConflict(null);
    setRestNotice(false);
  }, [data.activeSession?.id]);
  const currentWorkout = data.workouts.find((w) => w.id === page.split("/")[1]);
  if (!data.welcomed)
    return (
      <main className="welcome">
        <div className="welcome-top">
          <Brand />
          {onLogout && <button className="icon-button student-logout" aria-label="Sair da conta" onClick={onLogout}><LogOut size={18} /><span>Sair</span></button>}
          <span className="welcome-tag">SUA EVOLUÇÃO COMEÇA AQUI</span>
        </div>
        <div className="welcome-layout">
          <div className="welcome-copy">
            <span className="pill">
              <Flame size={14} />
              UM NOVO DIA. UMA NOVA CHANCE.
            </span>
            <h1>
              Seu treino.
              <br />
              Seu ritmo.
              <br />
              <em>Sua evolução.</em>
            </h1>
            <p>
              Um espaço para cuidar de você. Organize seus treinos, acompanhe
              sua alimentação e celebre cada conquista.
            </p>
            <button
              className="button primary"
              onClick={() => {
                setData((d) => ({ ...d, welcomed: true }));
                navigate("home");
              }}
            >
              Entrar
              <ArrowRight size={20} />
            </button>
            <span className="welcome-privacy">
              <ShieldCheck size={15} />
              Pessoal. Simples. No seu dispositivo.
            </span>
          </div>
          <div className="welcome-art">
            <div className="art-orbit" />
            <span className="art-word">EVOLUA</span>
            <Anatomy group="push" />
            <div className="art-caption">
              <Dumbbell size={24} />
              <div>
                <strong>Mais forte a cada dia.</strong>
                <span>O seu único limite é o próximo passo.</span>
              </div>
            </div>
          </div>
        </div>
        <div className="welcome-bottom">
          <span className="welcome-copyright"><Brand /> © {new Date().getFullYear()}</span>
          <span>CONSTÂNCIA TRANSFORMA.</span>
        </div>
      </main>
    );
  return (
    <div className="student-layout">
    <div className="student-scroll" ref={scrollArea}>
    <div className={`app-shell ${page === "home" ? "dashboard-home" : ""} ${page === "session" && data.activeSession ? "executing" : ""}`}>
      <header className={`topbar${onLogout ? " with-session-controls" : ""}`}>
        <button
          className="brand-button"
          onClick={() => navigate("home")}
          aria-label="FORJA — Início"
        >
          <Brand />
        </button>
        <div className="topbar-right">
          <span className="local-badge">
            <span className="pulse-dot" />
            {offline ? "Modo offline" : "Seu espaço pessoal"}
          </span>
          <button
            className="avatar-small"
            onClick={() => navigate("profile")}
            aria-label={`Abrir perfil de ${data.user.name}`}
          >
            {data.user.name.trim().charAt(0).toUpperCase()}
          </button>
          {onLogout && <button className="icon-button student-logout" aria-label="Sair da conta" title="Sair" onClick={onLogout}><LogOut size={18} /><span>Sair</span></button>}
        </div>
      </header>
      {offline && (
        <div className="offline-banner">
          <WifiOff size={14} />
          Você está offline. Seus registros continuam sendo salvos neste
          dispositivo.
        </div>
      )}
      {storageError && (
        <div role="alert" className="storage-error">
          {storageError}
        </div>
      )}
      <main className="main-content" id="main-content">
        {cardioEnabled && <div hidden={page !== "cardio"}><Cardio /></div>}
        {page === "home" ? (
          <Home data={data} navigate={navigate} start={start} />
        ) : page === "workouts" ? (
          <Workouts workouts={data.workouts} navigate={navigate}
            restAfterCycle={data.workoutPrescription?.restAfterCycle}
            activeWorkoutName={data.activeSession?.startedAt ? data.activeSession.workout.name : undefined} />
        ) : page.startsWith("workout/") && currentWorkout ? (
          <WorkoutDetails
            workout={currentWorkout}
            back={() => navigate("workouts")}
            start={() => start(currentWorkout)}
            execute={(exerciseId) => start(currentWorkout, exerciseId)}
          />
        ) : page === "session" && data.activeSession ? (
          <Session
            history={data.history}
            session={data.activeSession}
            update={updateSession}
            back={() => navigate(`workout/${data.activeSession!.workout.id}`)}
            finish={() => setFinishModal(true)}
          />
        ) : page === "cardio" && cardioEnabled ? (
          null
        ) : page === "diet" ? (
          <Diet
            meals={data.meals}
            completed={data.mealLogs[localDate()] || []}
            toggle={(id) =>
              setData((d) => {
                const day = localDate(),
                  logs = d.mealLogs[day] || [];
                return {
                  ...d,
                  mealLogs: {
                    ...d.mealLogs,
                    [day]: logs.includes(id)
                      ? logs.filter((l) => l !== id)
                      : [...logs, id],
                  },
                };
              })
            }
            edit={setEditingMeal}
          />
        ) : page === "progress" ? (
          <Progress
            data={data}
            back={() => navigate("profile")}
            saveWeight={(entry) =>
              setData((d) => ({
                ...d,
                weights: [
                  ...d.weights.filter((w) => w.date !== entry.date),
                  entry,
                ],
              }))
            }
            deleteWeight={(id) =>
              setData((d) => ({
                ...d,
                weights: d.weights.filter((w) => w.id !== id),
              }))
            }
          />
        ) : page === "profile" ? (
          <Profile
            data={data}
            localDataNotice={localDataNotice}
            onLogout={onLogout}
            navigate={navigate}
            reset={() => {
              setData({ ...createInitialData(), user:data.user, welcomed: true });
              navigate("home");
            }}
            install={
              installPrompt
                ? async () => {
                    await installPrompt.prompt();
                    await installPrompt.userChoice;
                    setInstallPrompt(null);
                  }
                : undefined
            }
          />
        ) : (
          <div className="empty-state">
            <h1>
              {page === "session"
                ? "Nenhum treino em andamento"
                : "Página não encontrada"}
            </h1>
            <button
              className="button primary"
              onClick={() => navigate("workouts")}
            >
              Ver meus treinos
            </button>
          </div>
        )}
      </main>
      {restNotice && <div className="rest-notice" role="status">Descanso concluído. Pronto para a próxima série!</div>}
      {editingMeal && (
        <MealEditor
          meal={editingMeal}
          onClose={() => setEditingMeal(null)}
          onSave={(meal) => {
            setData((d) => ({
              ...d,
              meals: d.meals.map((m) => (m.id === meal.id ? meal : m)),
            }));
            setEditingMeal(null);
          }}
        />
      )}
      {startConflict && (
        <Modal
          title="Você tem um treino em andamento"
          onClose={() => setStartConflict(null)}
        >
          <p className="muted">
            Continue o {data.activeSession?.workout.name} ou descarte a sessão
            em andamento para iniciar o {startConflict.name}.
          </p>
          <div className="modal-actions">
            <button
              className="button primary"
              onClick={() => {
                updateSession(s => s);
                setStartConflict(null);
                navigate("session");
              }}
            >
              Continuar treino atual
            </button>
            <button
              className="button secondary"
              onClick={() => {
                start(startConflict, pendingExerciseId, data.activeSession?.id);
                setStartConflict(null);
              }}
            >
              Descartar sessão e iniciar {startConflict.name}
            </button>
          </div>
        </Modal>
      )}
      {finishModal && data.activeSession && (
        <Modal title="Finalizar treino?" onClose={() => { updateSession(s => s); setFinishModal(false); }}>
          <p className="muted">
            Você registrou {data.activeSession.sets.length} de{" "}
            {data.activeSession.workout.exercises.reduce(
              (n, e) => n + e.sets,
              0,
            )}{" "}
            séries. As séries concluídas e suas cargas serão salvas no
            histórico.
          </p>
          <div className="modal-actions">
            <button
              className="button primary"
              onClick={() => {
                const session = data.activeSession!;
                setData(d => {
                  const current = expireInactiveSession(d);
                  return current.activeSession?.id !== session.id ? current : finishActiveSession(current);
                });
                setFinishModal(false);
                setFinished({
                  name: session.workout.name,
                  sets: session.sets.length,
                });
                navigate("progress");
              }}
            >
              <Check size={18} />
              Finalizar e salvar
            </button>
            <button
              className="button secondary"
              onClick={() => { updateSession(s => s); setFinishModal(false); }}
            >
              Continuar treinando
            </button>
          </div>
        </Modal>
      )}
      {finished && (
        <Modal title="Mais um passo dado!" onClose={() => setFinished(null)}>
          <div className="finished-message">
            <span>
              <Check size={35} />
            </span>
            <h3>{finished.name} registrado.</h3>
            <p className="muted">
              {finished.sets} séries salvas. Cada repetição faz parte da sua
              evolução.
            </p>
          </div>
          <button
            className="button primary full-width"
            onClick={() => setFinished(null)}
          >
            Ver meu progresso
            <ArrowRight size={17} />
          </button>
        </Modal>
      )}
    </div>
    </div>
    <BottomNav page={page} navigate={navigate} cardioEnabled={cardioEnabled} />
    </div>
  );
}
