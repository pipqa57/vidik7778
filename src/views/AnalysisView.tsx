import { ArrowRight, RefreshCw, Square, Trash2 } from "lucide-react";
import type { JobRecord, NavSection, Project } from "../types/studio";
import { fmtTimeShort, profileLabel, statusLabel } from "../lib/format";

interface Props {
  project: Project | null;
  jobs: JobRecord[];
  pools: {
    active: { analysis: number; media: number; render: number };
    pending: { analysis: number; media: number; render: number };
  };
  onRunAnalysis: (projectId: string) => void;
  onCancelJob: (jobId: string) => void;
  onClearJobs: () => void;
  onNavigate: (section: NavSection) => void;
}

export function AnalysisView({
  project,
  jobs,
  pools,
  onRunAnalysis,
  onCancelJob,
  onClearJobs,
  onNavigate,
}: Props) {
  const projectJobs = project ? jobs.filter((j) => j.entityId === project.id) : [];
  const latestJob = projectJobs[0] || null;
  const pct = Math.round((project?.progress || 0) * 100);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">AI-анализ и очередь</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Реальная конвейерная обработка FFmpeg с обновлениями прогресса и логов по SSE.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[12px] font-mono tabular-nums text-[#B1C0D4]">
          <span>analysis: {pools.active.analysis}/{pools.pending.analysis}</span>
          <span>·</span>
          <span>media: {pools.active.media}/{pools.pending.media}</span>
          <span>·</span>
          <span>render: {pools.active.render}/{pools.pending.render}</span>
        </div>
      </div>

      {project ? (
        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[12px] text-[#8FA1B8]">
                Активный проект · {profileLabel(project.profile)} · {project.targetAspect}
                {project.media ? ` · ${fmtTimeShort(project.media.durationSec)}` : ""}
              </div>
              <h2 className="text-[17px] font-semibold text-[#F4F8FE]">{project.title}</h2>
              <div className="text-[13px] text-[#B1C0D4]">
                {statusLabel(project.status)} — {project.stage}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {project.status !== "analyzing" && (
                <button
                  type="button"
                  onClick={() => onRunAnalysis(project.id)}
                  className="px-4 py-2 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] border border-white/[0.08] text-[13px] text-[#F4F8FE] flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Запустить анализ заново</span>
                </button>
              )}
              {latestJob && (latestJob.status === "running" || latestJob.status === "queued") && (
                <button
                  type="button"
                  onClick={() => onCancelJob(latestJob.id)}
                  className="px-4 py-2 rounded-lg bg-[#F07171]/15 hover:bg-[#F07171]/25 border border-[#F07171]/35 text-[13px] text-[#F07171] flex items-center gap-2 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Отменить</span>
                </button>
              )}
              {project.candidateCount > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate("moments")}
                  className="px-4 py-2 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[13px] font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <span>Открыть моменты ({project.candidateCount})</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[12px] font-mono tabular-nums text-[#8FA1B8]">
              <span>{project.stage}</span>
              <span>{pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  project.status === "error"
                    ? "bg-[#F07171]"
                    : project.status === "review"
                      ? "bg-[#5BCB8B]"
                      : "bg-[#4DA8FF]"
                }`}
                style={{ width: `${Math.max(project.status === "analyzing" ? 3 : 0, pct)}%` }}
              />
            </div>
          </div>

          {project.errorText && (
            <div className="p-3 rounded-lg bg-[#F07171]/10 border border-[#F07171]/35 text-[12.5px] text-[#F07171]">
              {project.errorText}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-[12.5px]">
            <div className="p-3 rounded-lg bg-[#05080D] border border-white/[0.06]">
              <div className="text-[#8FA1B8]">Прокси 540p</div>
              <div className="text-[#F4F8FE] font-medium mt-0.5">{project.hasProxy ? "Готов" : "Нет"}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080D] border border-white/[0.06]">
              <div className="text-[#8FA1B8]">Waveform / кадры</div>
              <div className="text-[#F4F8FE] font-mono tabular-nums mt-0.5">
                {project.waveformCount} / {project.filmstripCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080D] border border-white/[0.06]">
              <div className="text-[#8FA1B8]">Паузы (silencedetect)</div>
              <div className="text-[#F4F8FE] font-mono tabular-nums mt-0.5">
                {project.silenceIntervals.length}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080D] border border-white/[0.06]">
              <div className="text-[#8FA1B8]">Смены сцен (scdet)</div>
              <div className="text-[#F4F8FE] font-mono tabular-nums mt-0.5">
                {project.sceneChanges.length}
              </div>
            </div>
          </div>

          {latestJob && latestJob.logs.length > 0 && (
            <div className="rounded-lg bg-[#05080D] border border-white/[0.06] p-3.5 max-h-56 overflow-y-auto font-mono text-[11.5px] text-[#B1C0D4] space-y-1">
              {latestJob.logs.map((line, i) => (
                <div key={`${latestJob.id}_${i}`}>{line}</div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-8 text-center space-y-3">
          <div className="text-[14px] text-[#F4F8FE] font-medium">Выберите или создайте проект</div>
          <button
            type="button"
            onClick={() => onNavigate("new-project")}
            className="px-4 py-2 rounded-lg bg-[#F3F8FF] text-[#07111E] text-[13px] font-semibold cursor-pointer"
          >
            Создать проект
          </button>
        </div>
      )}

      <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <h2 className="text-[15px] font-semibold text-[#F4F8FE]">История всех задач</h2>
          <button
            type="button"
            onClick={onClearJobs}
            className="text-[12.5px] text-[#8FA1B8] hover:text-[#F4F8FE] flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Очистить завершённые</span>
          </button>
        </div>

        {jobs.length === 0 ? (
          <div className="p-6 text-[13px] text-[#8FA1B8]">Очередь пуста.</div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {jobs.map((job) => (
              <div key={job.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#F4F8FE] truncate">
                    {job.entityTitle}
                  </div>
                  <div className="text-[12px] text-[#8FA1B8] truncate">
                    {job.pool} · {statusLabel(job.status)} · {job.stage}
                    {job.errorText ? ` · ${job.errorText}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono tabular-nums text-[12px] text-[#B1C0D4]">
                    {Math.round(job.progress * 100)}%
                  </span>
                  {(job.status === "running" || job.status === "queued") && (
                    <button
                      type="button"
                      onClick={() => onCancelJob(job.id)}
                      className="px-2.5 py-1 rounded bg-[#F07171]/15 text-[#F07171] text-[12px] cursor-pointer"
                    >
                      Стоп
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
