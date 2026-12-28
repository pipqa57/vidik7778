import { ArrowRight, Film, Loader2, Play, Plus, Sparkles, Upload } from "lucide-react";
import type { AnalysisProfile, JobRecord, NavSection, Project } from "../types/studio";
import { fmtBytes, fmtTimeShort, profileLabel, statusLabel } from "../lib/format";

interface Props {
  projects: Project[];
  jobs: JobRecord[];
  creatingSample: boolean;
  onNavigate: (section: NavSection) => void;
  onOpenProject: (projectId: string, target?: NavSection) => void;
  onStartSample: (profile: AnalysisProfile) => void;
}

const PROFILES: Array<{ id: AnalysisProfile; title: string; desc: string }> = [
  { id: "stream", title: "Стрим / игры", desc: "Короткие пики реакции, смены сцен и громкости (18 сек)" },
  { id: "podcast", title: "Подкаст / интервью", desc: "Завершённые мысли с выравниванием по паузам (24 сек)" },
  { id: "video", title: "Видео / обзор", desc: "Ключевые выводы и наглядные эпизоды (20 сек)" },
  { id: "highlight", title: "Клип / хайлайт", desc: "Сверхдинамичная нарезка для Shorts и TikTok (14 сек)" },
];

export function HomeView({
  projects,
  jobs,
  creatingSample,
  onNavigate,
  onOpenProject,
  onStartSample,
}: Props) {
  const activeJobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const totalCandidates = projects.reduce((sum, p) => sum + p.candidateCount, 0);
  const totalClips = projects.reduce((sum, p) => sum + p.clipCount, 0);

  return (
    <div className="space-y-8">
      <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-6 lg:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <h1 className="text-[26px] lg:text-[30px] font-semibold tracking-tight text-[#F4F8FE] leading-tight [text-wrap:balance]">
            Рабочая среда для быстрого производства коротких нарезок
          </h1>
          <p className="text-[14px] text-[#B1C0D4] leading-relaxed">
            Загрузите длинное видео или создайте тестовый ролик через встроенный FFmpeg — студия
            выполнит реальную детекцию пауз, смен сцен и пиков громкости, соберёт прокси, waveform
            и откроет монтаж в одном потоке.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate("new-project")}
            className="px-5 py-2.5 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[13px] font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Upload className="w-4 h-4" />
            <span>Новый проект</span>
          </button>
          <button
            type="button"
            disabled={creatingSample}
            onClick={() => onStartSample("stream")}
            className="px-4 py-2.5 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] border border-white/[0.08] text-[#F4F8FE] text-[13px] font-medium flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50 transition-colors"
          >
            {creatingSample ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4 text-[#4DA8FF]" />
            )}
            <span>{creatingSample ? "Генерация 42 сек…" : "Тестовое видео FFmpeg"}</span>
          </button>
        </div>
      </section>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Сводка студии">
        <div className="p-4 rounded-lg bg-[#0E1520] border border-white/[0.08]">
          <div className="text-[12px] text-[#8FA1B8]">Проектов</div>
          <div className="text-[22px] font-semibold font-mono tabular-nums text-[#F4F8FE] mt-1">
            {projects.length}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[#0E1520] border border-white/[0.08]">
          <div className="text-[12px] text-[#8FA1B8]">Найдено моментов</div>
          <div className="text-[22px] font-semibold font-mono tabular-nums text-[#F4F8FE] mt-1">
            {totalCandidates}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[#0E1520] border border-white/[0.08]">
          <div className="text-[12px] text-[#8FA1B8]">Клипов в работе</div>
          <div className="text-[22px] font-semibold font-mono tabular-nums text-[#F4F8FE] mt-1">
            {totalClips}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[#0E1520] border border-white/[0.08]">
          <div className="text-[12px] text-[#8FA1B8]">Активных задач</div>
          <div className="text-[22px] font-semibold font-mono tabular-nums text-[#4DA8FF] mt-1">
            {activeJobs.length}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-[#F4F8FE]">Быстрый старт по профилю</h2>
          <span className="text-[12px] text-[#8FA1B8]">Запуск на демо-видео 42 сек в 1 клик</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {PROFILES.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={creatingSample}
              onClick={() => onStartSample(p.id)}
              className="p-4 rounded-lg bg-[#0E1520] hover:bg-[#141E2C] border border-white/[0.08] text-left transition-colors flex flex-col justify-between gap-3 cursor-pointer disabled:opacity-50"
            >
              <div className="space-y-1">
                <div className="text-[14px] font-medium text-[#F4F8FE] flex items-center justify-between gap-2">
                  <span>{p.title}</span>
                  <Sparkles className="w-3.5 h-3.5 text-[#4DA8FF] shrink-0" />
                </div>
                <p className="text-[12.5px] text-[#8FA1B8] leading-snug">{p.desc}</p>
              </div>
              <div className="text-[12px] text-[#4DA8FF] flex items-center gap-1 font-medium">
                <span>Запустить</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <h2 className="text-[15px] font-semibold text-[#F4F8FE]">Последние проекты</h2>
            <button
              type="button"
              onClick={() => onNavigate("projects")}
              className="text-[12.5px] text-[#4DA8FF] hover:text-[#7BC0FF] cursor-pointer whitespace-nowrap"
            >
              Все проекты
            </button>
          </div>

          {projects.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <Film className="w-7 h-7 text-[#8FA1B8] mx-auto" strokeWidth={1.5} />
              <div className="text-[14px] font-medium text-[#F4F8FE]">Проектов пока нет</div>
              <p className="text-[13px] text-[#8FA1B8] max-w-md mx-auto">
                Загрузите собственный видеофайл или нажмите «Тестовое видео FFmpeg», чтобы сразу
                проверить анализ, редактор и экспорт.
              </p>
              <button
                type="button"
                onClick={() => onNavigate("new-project")}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] text-[13px] text-[#F4F8FE] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Создать проект</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {projects.slice(0, 6).map((prj) => (
                <button
                  key={prj.id}
                  type="button"
                  onClick={() =>
                    onOpenProject(
                      prj.id,
                      prj.status === "analyzing"
                        ? "analysis"
                        : prj.candidateCount > 0
                          ? "moments"
                          : "analysis"
                    )
                  }
                  className="w-full px-5 py-3.5 hover:bg-[#141E2C] transition-colors flex items-center justify-between gap-4 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-[#F4F8FE] truncate">
                      {prj.title}
                    </div>
                    <div className="text-[12px] text-[#8FA1B8] mt-0.5 tabular-nums">
                      {profileLabel(prj.profile)} · {prj.targetAspect} ·{" "}
                      {prj.media ? fmtTimeShort(prj.media.durationSec) : "—"} ·{" "}
                      {fmtBytes(prj.diskBytes)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="text-[12.5px] text-[#F4F8FE]">{statusLabel(prj.status)}</div>
                    <div className="text-[11.5px] text-[#8FA1B8] font-mono tabular-nums">
                      {prj.candidateCount} мом. · {prj.clipCount} кл.
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <h2 className="text-[15px] font-semibold text-[#F4F8FE]">Очередь задач</h2>
            <button
              type="button"
              onClick={() => onNavigate("analysis")}
              className="text-[12.5px] text-[#4DA8FF] hover:text-[#7BC0FF] cursor-pointer whitespace-nowrap"
            >
              Подробнее
            </button>
          </div>
          {jobs.length === 0 ? (
            <div className="p-6 text-[13px] text-[#8FA1B8]">
              Фоновых задач пока нет. Очередь обновляется мгновенно по SSE без поллинга.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {jobs.slice(0, 6).map((job) => (
                <div key={job.id} className="px-5 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#F4F8FE] truncate font-medium">{job.entityTitle}</span>
                    <span className="font-mono tabular-nums text-[12px] text-[#8FA1B8] shrink-0">
                      {Math.round(job.progress * 100)}%
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[#8FA1B8] truncate">
                    {job.pool} · {job.stage}
                  </div>
                  <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        job.status === "error"
                          ? "bg-[#F07171]"
                          : job.status === "done"
                            ? "bg-[#5BCB8B]"
                            : "bg-[#4DA8FF]"
                      }`}
                      style={{ width: `${Math.max(2, Math.round(job.progress * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
