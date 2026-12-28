import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Check,
  Eye,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Undo2,
  Wand2,
} from "lucide-react";
import { api30 } from "../lib/api30";
import type { NavSection, Project } from "../types/studio";
import type {
  AutonomyLevel,
  DirectorRun,
  EditPlan,
  MultimodalReport,
  ViralAnalysis,
} from "../types/studio30";
import { fmtTimeShort } from "../lib/format";

interface Props {
  project: Project | null;
  onRefreshProject: () => Promise<void>;
  onNavigate: (sec: NavSection) => void;
  onNotify: (msg: string) => void;
}

const AUTONOMY_OPTIONS: Array<{ id: AutonomyLevel; title: string; desc: string }> = [
  { id: "analyze_only", title: "Только анализ", desc: "Кадры, тема, моменты и оценки Viral 2.0 без создания клипов." },
  { id: "suggest_edits", title: "Предлагать монтаж", desc: "Строит обратимые планы монтажа для ручного применения." },
  { id: "auto_confirm", title: "Авто с подтверждением", desc: "Готовит план и ждёт нажатия «Подтвердить и собрать»." },
  { id: "fully_autonomous", title: "Полный автомат", desc: "Анализ → монтаж → клипы → обложки → черновики публикаций." },
];

const FACTOR_LABELS: Record<keyof ViralAnalysis["factors"], string> = {
  hookStrength: "Сила хука",
  emotionalExpression: "Эмоции",
  standaloneClarity: "Понятность",
  pacingDynamics: "Динамика",
  surpriseFactor: "Неожиданность",
  storyCompleteness: "Завершённость",
  audioQuality: "Качество звука",
  subtitleReadability: "Субтитры",
  visualAppeal: "Визуал",
  durationFit: "Длительность",
};

export function AiDirectorView({ project, onRefreshProject, onNavigate, onNotify }: Props) {
  const [tab, setTab] = useState<"director" | "multimodal" | "editing" | "viral">("director");
  const [autonomy, setAutonomy] = useState<AutonomyLevel>("auto_confirm");
  const [maxClips, setMaxClips] = useState(3);
  const [autoExport, setAutoExport] = useState(false);
  const [runs, setRuns] = useState<DirectorRun[]>([]);
  const [mm, setMm] = useState<MultimodalReport | null>(null);
  const [plans, setPlans] = useState<EditPlan[]>([]);
  const [viral, setViral] = useState<ViralAnalysis[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadAll = useCallback(async () => {
    if (!project) return;
    try {
      const [r, m, p, v] = await Promise.all([
        api30.listDirectorRuns(project.id),
        api30.getMultimodal(project.id),
        api30.listEditPlans(project.id),
        api30.listViral(project.id),
      ]);
      setRuns(r);
      setMm(m);
      setPlans(p);
      setViral(v);
    } catch {
      /* ignore transient */
    }
  }, [project?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeRun = runs[0] || null;

  useEffect(() => {
    if (!activeRun || (activeRun.status !== "queued" && activeRun.status !== "running")) return;
    const t = window.setInterval(() => {
      void loadAll();
    }, 1200);
    return () => window.clearInterval(t);
  }, [activeRun?.id, activeRun?.status, loadAll]);

  if (!project) {
    return (
      <div className="p-10 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[14px] text-[#8FA1B8]">
        Выберите или создайте проект, чтобы запустить AI Director.
      </div>
    );
  }

  const handleRunDirector = async () => {
    setBusy(true);
    setError("");
    try {
      const run = await api30.runDirector(project.id, {
        autonomyLevel: autonomy,
        maxClips,
        autoExport,
      });
      setRuns((prev) => [run, ...prev]);
      onNotify("AI Director запущен в очереди задач");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка запуска AI Director");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (runId: string) => {
    setBusy(true);
    try {
      const upd = await api30.confirmDirectorRun(runId);
      setRuns((prev) => prev.map((r) => (r.id === runId ? upd : r)));
      await loadAll();
      await onRefreshProject();
      onNotify(upd.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка подтверждения");
    } finally {
      setBusy(false);
    }
  };

  const handleRunMultimodal = async () => {
    setBusy(true);
    setError("");
    try {
      const rep = await api30.runMultimodal(project.id);
      setMm(rep);
      onNotify(`Мультимодальный анализ завершён (кадров: ${rep.frames.length})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка мультимодального анализа");
    } finally {
      setBusy(false);
    }
  };

  const handleGenPlans = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await api30.generateEditPlans(project.id);
      setPlans((prev) => [...next, ...prev]);
      onNotify(`Создано планов монтажа: ${next.length}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка генерации планов");
    } finally {
      setBusy(false);
    }
  };

  const handleEvalViral = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api30.evaluateViral(project.id);
      setViral(res);
      onNotify(`Оценка Viral 2.0 обновлена для ${res.length} фрагментов`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка оценки Viral 2.0");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
            Autonomous AI Director
          </h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            12-этапный автономный режиссёр: от анализа кадров и оценки Viral 2.0 до обратимого монтажа и публикаций.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-md bg-[#0A0F17] border border-white/[0.08]">
          {(
            [
              ["director", "Режиссёр (12 этапов)"],
              ["multimodal", "Мультимодальный анализ"],
              ["editing", `Монтаж (${plans.length})`],
              ["viral", `Viral 2.0 (${viral.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded text-[12px] cursor-pointer transition-colors ${
                tab === id ? "bg-[#16202E] text-[#F4F8FE] font-medium" : "text-[#8FA1B8] hover:text-[#E6EEF9]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-md bg-[#2C1518] border border-[#EF4444]/35 text-[13px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      {tab === "director" && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
          <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F8FE]">
              <Bot className="w-4 h-4 text-[#4DA8FF]" />
              Уровень самостоятельности
            </div>
            <div className="space-y-2">
              {AUTONOMY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAutonomy(opt.id)}
                  className={`w-full text-left p-3 rounded-md border cursor-pointer transition-colors ${
                    autonomy === opt.id
                      ? "bg-[#142235] border-[#4DA8FF]/55 text-[#F4F8FE]"
                      : "bg-[#0A0F17] border-white/[0.07] text-[#B1C0D4] hover:border-white/[0.18]"
                  }`}
                >
                  <div className="text-[13px] font-medium">{opt.title}</div>
                  <div className="text-[11.5px] text-[#8FA1B8] mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="space-y-1 text-[12px] text-[#B1C0D4]">
                <span>Клипов (1–6)</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={maxClips}
                  onChange={(e) => setMaxClips(Math.max(1, Math.min(6, Number(e.target.value) || 3)))}
                  className="w-full h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE] font-mono tabular-nums"
                />
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[#D7E3F2] pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoExport}
                  onChange={(e) => setAutoExport(e.target.checked)}
                  className="accent-[#4DA8FF]"
                />
                Авто-экспорт 1-го MP4
              </label>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRunDirector()}
              className="w-full h-10 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              Запустить AI Director
            </button>
          </section>

          <section className="xl:col-span-2 rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14.5px] font-semibold text-[#F4F8FE]">
                  {activeRun ? `Последний запуск · ${activeRun.topic || project.title}` : "Конвейер AI Director"}
                </h2>
                {activeRun && (
                  <div className="text-[12px] text-[#8FA1B8] font-mono mt-0.5">
                    статус: {activeRun.status} · {(activeRun.elapsedMs / 1000).toFixed(1)}с
                    {activeRun.sourcesUsed.length > 0 && ` · источники: ${activeRun.sourcesUsed.join(", ")}`}
                  </div>
                )}
              </div>

              {activeRun?.status === "awaiting_confirmation" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirm(activeRun.id)}
                  className="h-9 px-4 rounded-md bg-[#4ADE80] hover:bg-[#6EE7A0] text-[#05080D] text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  Подтвердить и собрать
                </button>
              )}
            </div>

            {!activeRun ? (
              <div className="p-8 rounded-md bg-[#0A0F17] border border-white/[0.06] text-center text-[13px] text-[#8FA1B8]">
                Выберите уровень самостоятельности и нажмите «Запустить AI Director».
              </div>
            ) : (
              <>
                {activeRun.summary && (
                  <div className="px-3.5 py-2.5 rounded-md bg-[#102336] border border-[#4DA8FF]/30 text-[13px] text-[#D7E3F2]">
                    {activeRun.summary}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {activeRun.stages.map((st) => (
                    <div
                      key={st.id}
                      className="p-3 rounded-md bg-[#0A0F17] border border-white/[0.06] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-[#E6EEF9]">{st.label}</div>
                        <div className="text-[11.5px] text-[#8FA1B8] truncate">{st.detail || "—"}</div>
                      </div>
                      <span
                        className={`text-[11px] font-mono shrink-0 ${
                          st.status === "done"
                            ? "text-[#4ADE80]"
                            : st.status === "running"
                              ? "text-[#4DA8FF]"
                              : st.status === "waiting_confirm"
                                ? "text-[#FACC15]"
                                : st.status === "error"
                                  ? "text-[#F87171]"
                                  : "text-[#6F8198]"
                        }`}
                      >
                        {st.status}
                      </span>
                    </div>
                  ))}
                </div>

                {activeRun.createdClipIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => onNavigate("editor")}
                      className="h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[12px] text-[#F4F8FE] cursor-pointer"
                    >
                      Открыть клипы в редакторе ({activeRun.createdClipIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate("publishing")}
                      className="h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[12px] text-[#8EC8FF] cursor-pointer"
                    >
                      Перейти в Центр публикаций ({activeRun.publishItemIds.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {tab === "multimodal" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[#B1C0D4]">
              Честное разделение реальных AI-моделей и локальных сигналов FFmpeg (`signalstats`, амплитуда, чат).
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRunMultimodal()}
              className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
              Запустить анализ кадров
            </button>
          </div>

          {!mm ? (
            <div className="p-8 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
              Мультимодальный отчёт ещё не создан для этого проекта.
            </div>
          ) : (
            <>
              <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-2">
                <div className="text-[13.5px] font-semibold text-[#F4F8FE]">Источники анализа</div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[12px]">
                  {mm.sources.map((s) => (
                    <div key={s.name} className="p-2.5 rounded bg-[#0A0F17] border border-white/[0.06]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#E6EEF9] font-medium truncate">{s.name}</span>
                        <span className={`font-mono text-[10.5px] ${s.used ? "text-[#4ADE80]" : s.available ? "text-[#FACC15]" : "text-[#6F8198]"}`}>
                          {s.used ? "USED" : s.available ? "READY" : "OFF"}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8FA1B8] mt-0.5">{s.note}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {mm.frames.map((f) => (
                  <div key={f.url} className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
                    <img src={f.url} alt={`Frame ${f.timestampSec}s`} className="w-full h-36 object-cover bg-black" />
                    <div className="p-3 space-y-1 text-[12px]">
                      <div className="flex justify-between font-mono text-[#8EC8FF]">
                        <span>{fmtTimeShort(f.timestampSec)}</span>
                        <span>яркость {f.brightness}% · энергия {f.motionScore}%</span>
                      </div>
                      <div className="text-[#C5D3E5]">{f.caption || f.eventTag || "Кадр"}</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {tab === "editing" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[#B1C0D4]">
              Обратимые монтажные планы: подрезка старта, умный кроп, субтитры, цветокор, аудиообработка и BGM.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenPlans()}
              className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Wand2 className="w-4 h-4" />
              Сформировать планы монтажа
            </button>
          </div>

          {plans.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
              Планы монтажа пока не созданы.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {plans.map((p) => (
                <div key={p.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#F4F8FE]">{p.title}</h3>
                      <div className="text-[11.5px] font-mono text-[#7D90A8]">
                        {p.recommendedAspect} · {p.recommendedLayout} · {p.recommendedSubtitleStyle} · {p.status}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1 text-[12px] text-[#B1C0D4]">
                    {p.actions.map((a) => (
                      <div key={a.step} className="flex justify-between gap-2 bg-[#0A0F17] px-2.5 py-1.5 rounded">
                        <span className="text-[#E6EEF9]">{a.step}</span>
                        <span className="font-mono text-[#8EC8FF]">{a.appliedValue}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {p.status !== "applied" ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await api30.applyEditPlan(p.id);
                          await loadAll();
                          await onRefreshProject();
                          onNotify(`Применён план «${p.title}»`);
                        }}
                        className="h-8 px-3 rounded bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Применить к проекту
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await api30.revertEditPlan(p.id);
                          await loadAll();
                          await onRefreshProject();
                          onNotify(`Откат плана «${p.title}» выполнен`);
                        }}
                        className="h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#FACC15] text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        Откатить
                      </button>
                    )}
                    {p.clipId && (
                      <button
                        type="button"
                        onClick={() => onNavigate("editor")}
                        className="h-8 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[#D7E3F2] text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        В редактор
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "viral" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[#B1C0D4]">
              Внутренняя 10-факторная рубрика качества фрагмента (не является прогнозом реальных просмотров).
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEvalViral()}
              className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              Оценить все моменты
            </button>
          </div>

          {viral.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
              Оценок пока нет. Нажмите «Оценить все моменты».
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {viral.map((v) => (
                <div key={v.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-semibold text-[#F4F8FE]">
                        {v.altTitles[0] || "Фрагмент"}
                      </div>
                      <div className="text-[11px] font-mono text-[#7D90A8]">источник: {v.source}</div>
                    </div>
                    <div className="text-[20px] font-mono font-semibold text-[#4DA8FF] tabular-nums">
                      {v.internalScore}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11.5px]">
                    {(Object.keys(FACTOR_LABELS) as Array<keyof ViralAnalysis["factors"]>).map((k) => (
                      <div key={k} className="space-y-0.5">
                        <div className="flex justify-between text-[#B1C0D4]">
                          <span>{FACTOR_LABELS[k]}</span>
                          <span className="font-mono text-[#F4F8FE]">{v.factors[k]}</span>
                        </div>
                        <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                          <div className="h-full bg-[#4DA8FF]" style={{ width: `${v.factors[k]}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>

                  {v.weaknesses.length > 0 && (
                    <div className="text-[11.5px] text-[#FCA5A5] space-y-0.5">
                      {v.weaknesses.map((w) => (
                        <div key={w}>• {w}</div>
                      ))}
                    </div>
                  )}
                  <div className="text-[11.5px] text-[#9EE2B6] space-y-0.5">
                    {v.recommendations.map((r) => (
                      <div key={r}>→ {r}</div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
