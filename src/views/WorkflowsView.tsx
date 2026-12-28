import { useEffect, useState } from "react";
import { ArrowRight, Play, Plus, Square, Trash2, Workflow } from "lucide-react";
import { api30 } from "../lib/api30";
import type { Project } from "../types/studio";
import type { CreatorWorkflow, WorkflowRun, WorkflowStepNode } from "../types/studio30";

interface Props {
  project: Project | null;
  onNotify: (msg: string) => void;
}

export function WorkflowsView({ project, onNotify }: Props) {
  const [workflows, setWorkflows] = useState<CreatorWorkflow[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [defaultSteps, setDefaultSteps] = useState<WorkflowStepNode[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState<CreatorWorkflow["triggerType"]>("manual");
  const [steps, setSteps] = useState<WorkflowStepNode[]>([]);

  const load = async () => {
    const res = await api30.getWorkflowsState();
    setWorkflows(res.workflows);
    setRuns(res.runs);
    setDefaultSteps(res.defaultSteps);
    if (steps.length === 0) setSteps(res.defaultSteps);
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!runs.some((r) => r.status === "queued" || r.status === "running")) return;
    const t = window.setInterval(() => void load(), 1200);
    return () => window.clearInterval(t);
  }, [runs]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api30.createWorkflow({
      name: name.trim(),
      description: `Триггер: ${triggerType}`,
      triggerType,
      triggerConfig: {},
      steps,
      enabled: true,
    });
    setName("");
    setCreating(false);
    setSteps(defaultSteps);
    await load();
    onNotify("Workflow сохранён");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Creator Workflows</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Визуальные цепочки автоматизации: импорт → анализ → отбор → монтаж → субтитры → обложки → экспорт → публикация.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="h-9 px-3.5 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Создать цепочку
        </button>
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="rounded-lg bg-[#0E1520] border border-white/[0.1] p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Название workflow (напр. Вечерний стрим → 3 Shorts)"
              className="h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
            />
            <select
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as CreatorWorkflow["triggerType"])}
              className="h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
            >
              <option value="manual">Запуск вручную</option>
              <option value="on_import">После импорта файла</option>
              <option value="scheduled">По расписанию</option>
              <option value="watch_folder">Watch Folder (новый файл)</option>
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
            {steps.map((s, idx) => (
              <div key={s.id} className="p-2.5 rounded bg-[#0A0F17] border border-white/[0.08] space-y-1.5 text-[12px]">
                <label className="flex items-center gap-2 text-[#E6EEF9] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={s.enabled}
                    onChange={(e) =>
                      setSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x)))
                    }
                    className="accent-[#4DA8FF]"
                  />
                  <span>{s.label}</span>
                </label>
                <div className="flex items-center justify-between text-[11px] text-[#7D90A8]">
                  <span>Повторы</span>
                  <input
                    type="number"
                    min={0}
                    max={3}
                    value={s.retries}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, retries: Number(e.target.value) || 0 } : x))
                      )
                    }
                    className="w-12 h-6 px-1.5 rounded bg-[#0E1520] border border-white/[0.1] text-[#F4F8FE] font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
          <button type="submit" className="h-9 px-4 rounded bg-[#4DA8FF] text-[#05080D] text-[13px] font-semibold cursor-pointer">
            Сохранить workflow
          </button>
        </form>
      )}

      <div className="space-y-3">
        {workflows.map((wf) => (
          <div key={wf.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-semibold text-[#F4F8FE] flex items-center gap-2">
                  <Workflow className="w-4 h-4 text-[#4DA8FF]" />
                  {wf.name}
                  <span className="text-[11px] font-mono text-[#7D90A8]">[{wf.triggerType}]</span>
                </div>
                <div className="text-[12px] text-[#8FA1B8]">{wf.description}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!project}
                  onClick={async () => {
                    if (!project) return;
                    await api30.runWorkflow(wf.id, project.id);
                    await load();
                    onNotify(`Запущен workflow «${wf.name}»`);
                  }}
                  className="h-8 px-3 rounded bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Play className="w-3.5 h-3.5" />
                  Запустить
                </button>
                {!wf.isTemplate && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api30.deleteWorkflow(wf.id);
                      await load();
                    }}
                    className="h-8 px-2.5 rounded bg-[#16202E] hover:bg-[#3A1E24] text-[#9EB0C7] hover:text-[#FCA5A5] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              {wf.steps.map((s, idx) => (
                <div key={s.id} className="inline-flex items-center gap-1.5">
                  <span
                    className={`px-2 py-1 rounded border font-mono ${
                      s.enabled
                        ? "bg-[#0A0F17] border-white/[0.1] text-[#D7E3F2]"
                        : "bg-[#0A0F17]/40 border-white/[0.04] text-[#5D718A] line-through"
                    }`}
                  >
                    {s.label}
                  </span>
                  {idx < wf.steps.length - 1 && <ArrowRight className="w-3 h-3 text-[#5D718A]" />}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {runs.length > 0 && (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
          <div className="text-[13.5px] font-semibold text-[#F4F8FE]">История запусков</div>
          <div className="space-y-2">
            {runs.slice(0, 6).map((r) => (
              <div key={r.id} className="p-3 rounded bg-[#0A0F17] border border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between text-[12px] font-mono">
                  <span className="text-[#E6EEF9]">{r.id} · шагов: {r.currentStepIndex}</span>
                  <div className="flex items-center gap-2">
                    <span className={r.status === "done" ? "text-[#4ADE80]" : r.status === "error" ? "text-[#F87171]" : "text-[#4DA8FF]"}>
                      {r.status}
                    </span>
                    {(r.status === "running" || r.status === "queued") && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api30.stopWorkflowRun(r.id);
                          await load();
                        }}
                        className="px-2 py-0.5 rounded bg-[#EF4444]/20 text-[#FCA5A5] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Square className="w-3 h-3" /> Стоп
                      </button>
                    )}
                  </div>
                </div>
                {r.logs.slice(-2).map((l, i) => (
                  <div key={`${r.id}_${i}`} className="text-[11px] font-mono text-[#8FA1B8]">
                    [{l.status}] {l.message}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
