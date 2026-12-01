import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock3,
  Sparkles,
  Utensils,
} from "lucide-react";
import type { AppData, Workout } from "../types";
import { localDate } from "../store";
import { WorkoutHighlight } from "../components/WorkoutHighlight";
import { WeeklyCheckIn } from "../components/WeeklyCheckIn";
import {
  PageHeader,
  SectionTitle,
} from "../components/UI";

export function suggestedWorkout(data: AppData) {
  const last = data.history[0];
  const index = last
    ? data.workouts.findIndex((w) => w.id === last.workout.id)
    : -1;
  return data.workouts[(index + 1) % data.workouts.length];
}
export default function Home({
  data,
  navigate,
  start,
}: {
  data: AppData;
  navigate: (page: string) => void;
  start: (workout: Workout) => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), data.activeSession ? 1000 : 30000);
    return () => window.clearInterval(timer);
  }, [data.activeSession?.id]);
  const
    hour = now.getHours(),
    today = localDate(now);
  const workout = data.activeSession?.workout || suggestedWorkout(data);
  const last = data.history[0];
  const prescription = data.workoutPrescription;
  let restDay = false;
  if (prescription?.restAfterCycle && Array.isArray(prescription.planIds) && last && !data.activeSession) {
    const finalPlan = prescription.planIds.at(-1);
    const lastPlan = last.workout.id.slice(last.workout.id.lastIndexOf(":") + 1);
    if (lastPlan === finalPlan) {
      const restDate = new Date(last.finishedAt);
      restDate.setDate(restDate.getDate() + 1);
      restDay = today <= localDate(restDate);
    }
  }
  const logs = data.mealLogs[today] || [];
  const meals = [...data.meals].sort((a, b) => a.time.localeCompare(b.time));
  const time = `${String(hour).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const pending = meals.filter((m) => !logs.includes(m.id));
  const nextMeal = pending.find((m) => m.time >= time) || pending[0];
  return (
    <>
      <PageHeader
        eyebrow={now.toLocaleDateString("pt-BR", {
          weekday: "long",
          day: "numeric",
          month: "long",
        })}
        title={`${hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite"}, ${data.user.name}!`}
        description="Um passo de cada vez. Todos os dias."
      />
      <div className="dashboard-grid">
        <div className="dashboard-main">
          <WeeklyCheckIn today={now} />
          {restDay ? <section className="hero-workout"><div className="hero-content">
            <h2>Descanso</h2>
            <p>Você concluiu o ciclo A, B, C, A, B. Depois do dia de descanso, recomece pelo Treino A.</p>
          </div></section> : workout ? <WorkoutHighlight workout={workout} session={data.activeSession} now={now.getTime()} start={start} />
            : <section className="hero-workout"><div className="hero-content"><h2>Seus treinos</h2><p>Seus treinos aparecerão aqui assim que seu professor vincular um plano à sua conta.</p></div></section>}
        </div>
        <aside className="dashboard-aside">
          <SectionTitle title="No seu ritmo" />
          <button className="next-meal panel" onClick={() => navigate("diet")}>
            <div className="next-meal-top">
              <span className="tile-icon">
                <Utensils size={25} />
              </span>
              <ArrowUpRight size={20} />
            </div>
            <p className="eyebrow">
              {nextMeal ? "PRÓXIMA REFEIÇÃO" : "TUDO CERTO POR HOJE"}
            </p>
            <h3>{nextMeal?.name || "Refeições concluídas"}</h3>
            <p className="meal-time">
              {nextMeal ? (
                <>
                  <Clock3 size={15} />
                  {nextMeal.time}
                </>
              ) : (
                <>
                  <Check size={15} />
                  Bom trabalho!
                </>
              )}
            </p>
            <span className="meal-summary">
              {nextMeal
                ? nextMeal.foods
                    .map((f) => f.name)
                    .slice(0, 3)
                    .join(" · ")
                : "Consulte seu plano alimentar."}
            </span>
            <span className="inline-action">
              Ver minha dieta
              <ChevronRight size={16} />
            </span>
          </button>
          <div className="small-note">
            <Sparkles size={16} />
            <p>
              Feito para você.
              <br />
              <span>Seu treino. Seu ritmo.</span>
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}
