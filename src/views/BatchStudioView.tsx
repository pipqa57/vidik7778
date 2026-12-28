import { useEffect, useState } from "react";
import { Layers, Pause, Play, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import type { BatchRun, JobRecord, Project, Template } from "../types/studio";
import { statusLabel } from "../lib/format";

interface Props {
  projects: Project[];
  templates: Template[];
  jobs: JobRecord[];
  onRefreshCore: () => Promise<void>;
}

export function BatchStudioView({ projects, templates, jobs, onRefreshCore }: Props) {
  const [runs, setRuns] = useState<BatchRun[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState(templates[0]?.id || "");
  const [batchName, setBatchName] = useState("Пакетная обработка");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const loadRuns = async () => {
    try {
      setRuns(await api.listBatchRuns());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void loadRuns();
  }, []);

  const toggle = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleApplyBatch = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setMsg("");
    try {
      await api.createBatchRun({
        name: batchName.trim() || "Пакет",
        projectIds: selectedIds,
        templateId: templateId || null,
      });
      await loadRuns();
      await onRefreshCore();
      setMsg(`Шаблон применён к проектам: ${selectedIds.length}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeSelected = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      for (const id of selectedIds) {
        await api.analyzeProject(id);
      }
      await onRefreshCore();
      setMsg(`В очередь анализа поставлено проектов: ${selectedIds.length}.`);
    } finally {
      setBusy(false);
    }
  };

  const runningJobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const etaSec = runningJobs.length * 14;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Batch-студия</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Массовое применение шаблонов и пакетный запуск анализа проектов с оценкой времени очереди.
          </p>
        </div>

        <div className="text-[12px] font-mono tabular-nums text-[#B1C0D4]">
          В очереди: {runningJobs.length} · прогноз ETA: ~{etaSec}с
        </div>
      </div>

      {msg && <div className="px-4 py-2 rounded-md bg-[#0F241B] border border-[#4ADE80]/30 text-[12.5px] text-[#86EFAC]">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#F4F8FE]">Выберите проекты ({selectedIds.length}/{projects.length})</span>
            <button
              type="button"
              onClick={() => setSelectedIds(selectedIds.length === projects.length ? [] : projects.map((p) => p.id))}
              className="text-[12px] text-[#4DA8FF] hover:underline cursor-pointer"
            >
              {selectedIds.length === projects.length ? "Снять всё" : "Выбрать все"}
            </button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {projects.map((p) => (
              <label key={p.id} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#111926] cursor-pointer">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(p.id)}
                    onChange={() => toggle(p.id)}
                    className="accent-[#4DA8FF]"
                  />
                  <div>
                    <div className="text-[13px] font-medium text-[#F4F8FE]">{p.title}</div>
                    <div className="text-[11.5px] font-mono text-[#7D90A8]">
                      {p.targetAspect} · моментов: {p.candidateCount} · клипов: {p.clipCount}
                    </div>
                  </div>
                </div>
                <span className="text-[12px] text-[#9EB0C7]">{statusLabel(p.status)}</span>
              </label>
            ))}
            {projects.length === 0 && (
              <div className="p-8 text-center text-[13px] text-[#8DA0B8]">Нет проектов для пакетной обработки.</div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-3 text-[12.5px]">
            <div className="text-[14px] font-semibold text-[#F4F8FE] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#4DA8FF]" />
              Пакетное действие
            </div>
            <input
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="Название пакета"
              className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
            />
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
            >
              <option value="">Без смены шаблона</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.aspect})</option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void handleApplyBatch()}
              className="w-full h-9 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] font-semibold cursor-pointer disabled:opacity-50"
            >
              Применить шаблон к выбранным
            </button>
            <button
              type="button"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void handleAnalyzeSelected()}
              className="w-full h-9 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[#E6EEF9] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Запустить пакетный AI-анализ
            </button>
          </div>

          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-2.5">
            <div className="text-[13px] font-semibold text-[#F4F8FE]">История запусков</div>
            {runs.length === 0 ? (
              <div className="text-[12px] text-[#7D90A8]">Пакеты ещё не запускались.</div>
            ) : (
              runs.map((r) => (
                <div key={r.id} className="p-2.5 rounded bg-[#0A0F17] border border-white/[0.06] flex items-center justify-between gap-2 text-[12px]">
                  <div>
                    <div className="text-[#F4F8FE] font-medium">{r.name}</div>
                    <div className="font-mono text-[#7D90A8]">{r.completedItems}/{r.totalItems} · {r.status}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (r.status === "paused") await api.resumeBatchRun(r.id);
                      else await api.pauseBatchRun(r.id);
                      await loadRuns();
                    }}
                    className="h-7 px-2 rounded bg-[#16202E] text-[#C5D3E5] cursor-pointer"
                    title={r.status === "paused" ? "Возобновить" : "Пауза"}
                  >
                    {r.status === "paused" ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
