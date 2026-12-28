import { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Play, Scissors, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import type { MomentCandidate, Project, Template } from "../types/studio";
import { fmtTimeShort } from "../lib/format";

interface Props {
  project: Project | null;
  candidates: MomentCandidate[];
  templates: Template[];
  onToggleSelect: (id: string, selected: boolean) => void;
  onCreateClips: (candidateIds: string[], templateId: string) => Promise<void>;
  onOpenEditorForCandidate: (cand: MomentCandidate, templateId: string) => Promise<void>;
  onCandidateHookUpdated: (cand: MomentCandidate) => void;
}

export function MomentsView({
  project,
  candidates,
  templates,
  onToggleSelect,
  onCreateClips,
  onOpenEditorForCandidate,
  onCandidateHookUpdated,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [minScore, setMinScore] = useState(0);
  const [sortBy, setSortBy] = useState<"score" | "time">("score");
  const [templateId, setTemplateId] = useState(project?.templateId || templates[0]?.id || "");
  const [previewCandId, setPreviewCandId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hookBusyId, setHookBusyId] = useState<string | null>(null);
  const [hookOptions, setHookOptions] = useState<Record<string, string[]>>({});
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [chatText, setChatText] = useState("");
  const [intelNote, setIntelNote] = useState("");

  const filtered = useMemo(() => {
    const arr = candidates.filter((c) => c.score >= minScore);
    return sortBy === "score"
      ? [...arr].sort((a, b) => b.score - a.score)
      : [...arr].sort((a, b) => a.startSec - b.startSec);
  }, [candidates, minScore, sortBy]);

  const selectedIds = candidates.filter((c) => c.selected).map((c) => c.id);

  const playSegment = (cand: MomentCandidate) => {
    setPreviewCandId(cand.id);
    const v = videoRef.current;
    if (v) {
      v.currentTime = cand.startSec;
      void v.play().catch(() => {
        /* ignore autoplay */
      });
    }
  };

  const handleGenerateHooks = async (cand: MomentCandidate) => {
    setHookBusyId(cand.id);
    try {
      const { hooks } = await api.generateCandidateHooks(cand.id);
      setHookOptions((prev) => ({ ...prev, [cand.id]: hooks }));
    } finally {
      setHookBusyId(null);
    }
  };

  if (!project) {
    return (
      <div className="p-10 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[14px] text-[#8FA1B8]">
        Откройте проект с завершённым анализом, чтобы просмотреть найденные моменты.
      </div>
    );
  }

  const videoUrl = `/api/media/source/${project.id}${project.hasProxy ? "?proxy=1" : ""}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
            Найденные моменты
          </h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            {project.title} · найдено {candidates.length} · выбрано {selectedIds.length}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="h-9 px-3 rounded-lg bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
            aria-label="Шаблон для создания клипов"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.aspect})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={selectedIds.length === 0 || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onCreateClips(selectedIds, templateId);
              } finally {
                setBusy(false);
              }
            }}
            className="h-9 px-4 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[13px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-45"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Создать клипы ({selectedIds.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        <div className="xl:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#0E1520] border border-white/[0.08]">
            <div className="flex items-center gap-1 p-1 rounded-md bg-[#05080D]">
              <button
                type="button"
                onClick={() => setSortBy("score")}
                className={`px-3 py-1 rounded text-[12px] cursor-pointer ${
                  sortBy === "score" ? "bg-[#16202E] text-[#F4F8FE]" : "text-[#8FA1B8]"
                }`}
              >
                По рейтингу
              </button>
              <button
                type="button"
                onClick={() => setSortBy("time")}
                className={`px-3 py-1 rounded text-[12px] cursor-pointer ${
                  sortBy === "time" ? "bg-[#16202E] text-[#F4F8FE]" : "text-[#8FA1B8]"
                }`}
              >
                По времени
              </button>
            </div>

            <label className="flex items-center gap-2.5 text-[12px] text-[#B1C0D4]">
              <span>Мин. рейтинг: {minScore}</span>
              <input
                type="range"
                min={0}
                max={90}
                step={5}
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                className="w-28 accent-[#4DA8FF]"
              />
            </label>
          </div>

          {filtered.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
              Нет моментов с выбранным порогом рейтинга.
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((cand) => {
                const isPreview = previewCandId === cand.id;
                const opts = hookOptions[cand.id];
                return (
                  <article
                    key={cand.id}
                    className={`p-4 rounded-lg border transition-colors space-y-3 ${
                      isPreview
                        ? "bg-[#141E2C] border-[#4DA8FF]/50"
                        : "bg-[#0E1520] border-white/[0.08]"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleSelect(cand.id, !cand.selected)}
                        aria-pressed={cand.selected}
                        aria-label={`Выбрать ${cand.title}`}
                        className={`mt-0.5 w-5 h-5 rounded shrink-0 flex items-center justify-center border cursor-pointer ${
                          cand.selected
                            ? "bg-[#4DA8FF] border-[#4DA8FF] text-[#05080D]"
                            : "border-white/25 hover:border-white/45"
                        }`}
                      >
                        {cand.selected && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                      </button>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h2 className="text-[14.5px] font-semibold text-[#F4F8FE]">
                            {cand.title}
                          </h2>
                          <span className="font-mono tabular-nums text-[14px] font-semibold text-[#4DA8FF]">
                            {cand.score} / 100
                          </span>
                        </div>
                        <div className="text-[12px] text-[#8FA1B8] font-mono tabular-nums">
                          {fmtTimeShort(cand.startSec)} – {fmtTimeShort(cand.endSec)} ·{" "}
                          {Math.round(cand.durationSec)} сек · {cand.tags.join(" · ")}
                        </div>
                        <p className="text-[12.5px] text-[#B1C0D4]">{cand.summary || cand.reason}</p>
                        <div className="text-[12.5px] text-[#F4F8FE]/90">
                          Хук: {cand.hookSuggestion}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-[#7D90A8] pt-0.5">
                          {cand.recommendedPlatform && <span>платформа: {cand.recommendedPlatform}</span>}
                          {cand.recommendedDurationSec && <span>рек. длит.: {Math.round(cand.recommendedDurationSec)}с</span>}
                          {cand.keywords && cand.keywords.length > 0 && <span>ключ: {cand.keywords.join(", ")}</span>}
                          {cand.analysisSource && <span>анализ: {cand.analysisSource}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-2 text-[11px] font-mono tabular-nums text-[#8FA1B8]">
                      {(
                        [
                          ["Хук", cand.breakdown.hook],
                          ["Энергия", cand.breakdown.energy],
                          ["Сцены", cand.breakdown.scene],
                          ["Темп", cand.breakdown.pacing],
                          [cand.breakdown.chat !== undefined ? "Чат" : "Границы", cand.breakdown.chat ?? cand.breakdown.completeness],
                        ] as const
                      ).map(([lbl, val]) => (
                        <div key={lbl} className="space-y-1">
                          <div className="flex justify-between">
                            <span>{lbl}</span>
                            <span className="text-[#F4F8FE]">{val}</span>
                          </div>
                          <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                            <div className="h-full bg-[#4DA8FF]" style={{ width: `${val}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>

                    {opts && opts.length > 0 && (
                      <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2">
                        {opts.map((hook) => (
                          <button
                            key={hook}
                            type="button"
                            onClick={async () => {
                              const upd = await api.patchCandidate(cand.id, { hookSuggestion: hook });
                              onCandidateHookUpdated(upd);
                            }}
                            className="px-2.5 py-1 rounded bg-[#05080D] hover:bg-[#16202E] border border-white/[0.08] text-[12px] text-[#B1C0D4] hover:text-[#F4F8FE] cursor-pointer"
                          >
                            {hook}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => playSegment(cand)}
                        className="px-3 py-1.5 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] text-[12.5px] text-[#F4F8FE] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-[#4DA8FF]" />
                        <span>Предпросмотр</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateHooks(cand)}
                        disabled={hookBusyId === cand.id}
                        className="px-3 py-1.5 rounded-lg bg-[#0A0F17] hover:bg-[#16202E] border border-white/[0.08] text-[12.5px] text-[#B1C0D4] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#4DA8FF]" />
                        <span>{hookBusyId === cand.id ? "Подбор…" : "Варианты хука"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onOpenEditorForCandidate(cand, templateId)}
                        className="px-3 py-1.5 rounded-lg bg-[#0A0F17] hover:bg-[#16202E] border border-white/[0.08] text-[12.5px] text-[#F4F8FE] cursor-pointer"
                      >
                        {cand.clipId ? "Открыть в редакторе" : "Редактировать"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <aside className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3 xl:sticky xl:top-6">
          <div className="text-[13px] font-medium text-[#F4F8FE]">Быстрый просмотр</div>
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            className="w-full rounded-lg bg-black aspect-video"
          />
          <div className="text-[12px] text-[#8FA1B8]">
            {project.hasProxy
              ? "Воспроизводится лёгкий прокси 540p для мгновенного перехода."
              : "Воспроизводится исходный файл."}
          </div>

          <div className="pt-3 border-t border-white/[0.08] space-y-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await api.extractThumbnails(project.id);
                  setThumbs(res.thumbnails);
                  setIntelNote(`Извлечено обложек FFmpeg: ${res.thumbnails.length}`);
                } catch (err) {
                  setIntelNote(err instanceof Error ? err.message : "Ошибка обложек");
                }
              }}
              className="w-full h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.08] text-[12px] text-[#E6EEF9] cursor-pointer"
            >
              Сгенерировать обложки (4 пик-кадра)
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const h = await api.getProjectHealth(project.id);
                  setIntelNote(
                    `Исходник: ${h.sourceExists ? "OK" : "НЕ НАЙДЕН"} · дублей: ${h.duplicatePairs.length} · пауз/скучных зон: ${h.boringSpans.length}`
                  );
                } catch {
                  setIntelNote("Ошибка проверки качества");
                }
              }}
              className="w-full h-8 px-3 rounded bg-[#0A0F17] hover:bg-[#16202E] border border-white/[0.08] text-[12px] text-[#C5D3E5] cursor-pointer"
            >
              Проверить дубли и скучные зоны
            </button>
            {thumbs.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {thumbs.map((t) => (
                  <a key={t} href={t} target="_blank" rel="noreferrer" className="block rounded overflow-hidden border border-white/[0.08]">
                    <img src={t} alt="Cover frame" className="w-full h-16 object-cover" />
                  </a>
                ))}
              </div>
            )}
            <div className="pt-2 space-y-1.5">
              <textarea
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                rows={2}
                placeholder="Вставьте лог чата стрима ([00:15] pog!) или JSON…"
                className="w-full p-2 rounded bg-[#0A0F17] border border-white/[0.08] text-[11.5px] text-[#E6EEF9]"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.importChatLog(project.id, chatText);
                    setIntelNote(`Учтено пиков чата: ${res.points.length}. Рейтинг моментов обновлён.`);
                    setChatText("");
                    if (res.candidates[0]) onCandidateHookUpdated(res.candidates[0]);
                  } catch (err) {
                    setIntelNote(err instanceof Error ? err.message : "Ошибка чата");
                  }
                }}
                disabled={!chatText.trim()}
                className="w-full h-7 rounded bg-[#16202E] text-[11.5px] text-[#E6EEF9] cursor-pointer disabled:opacity-45"
              >
                Учитывать чат в рейтинге
              </button>
            </div>
            {intelNote && <div className="text-[11.5px] text-[#8EC8FF]">{intelNote}</div>}
          </div>
        </aside>
      </div>
    </div>
  );
}
