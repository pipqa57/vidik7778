import { useEffect, useState } from "react";
import { Factory, Loader2, Play } from "lucide-react";
import { api30 } from "../lib/api30";
import type { NavSection, Project, SubtitleStyle } from "../types/studio";
import type { FactoryRun } from "../types/studio30";

interface Props {
  project: Project | null;
  onRefreshProject: () => Promise<void>;
  onNavigate: (sec: NavSection) => void;
  onNotify: (msg: string) => void;
}

export function ContentFactoryView({ project, onRefreshProject, onNavigate, onNotify }: Props) {
  const [shortsCount, setShortsCount] = useState(3);
  const [horizontalCount, setHorizontalCount] = useState(1);
  const [podcastCount, setPodcastCount] = useState(1);
  const [autoCovers, setAutoCovers] = useState(true);
  const [autoPublishDrafts, setAutoPublishDrafts] = useState(true);
  const [runs, setRuns] = useState<FactoryRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadRuns = async () => {
    try {
      setRuns(await api30.listFactoryRuns(project?.id));
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void loadRuns();
  }, [project?.id]);

  const handleRun = async () => {
    if (!project) return;
    setBusy(true);
    setError("");
    try {
      const variants: SubtitleStyle[] = ["tiktok_viral", "mrbeast", "clean"];
      const res = await api30.runFactory(project.id, {
        shortsCount,
        horizontalCount,
        podcastCount,
        subtitleVariants: variants,
        autoCovers,
        autoPublishDrafts,
        autoExport: false,
      });
      setRuns((prev) => [res, ...prev]);
      await onRefreshProject();
      onNotify(`Content Factory готова: создано ${res.report.clipsCreated} клипов и ${res.report.publishDraftsCount} черновиков`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка Content Factory");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Content Factory</h1>
        <p className="text-[13.5px] text-[#B1C0D4]">
          Пакетное производство Shorts, горизонтальных клипов, подкастовых нарезок, обложек и черновиков публикаций из одного исходника.
        </p>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-md bg-[#2C1518] border border-[#EF4444]/35 text-[13px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F8FE]">
            <Factory className="w-4 h-4 text-[#4DA8FF]" />
            Конфигурация пакета
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="space-y-1 text-[12px] text-[#B1C0D4]">
              <span>Shorts</span>
              <input
                type="number"
                min={0}
                max={8}
                value={shortsCount}
                onChange={(e) => setShortsCount(Number(e.target.value) || 0)}
                className="w-full h-9 px-2.5 rounded bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE] font-mono"
              />
            </label>
            <label className="space-y-1 text-[12px] text-[#B1C0D4]">
              <span>16:9</span>
              <input
                type="number"
                min={0}
                max={4}
                value={horizontalCount}
                onChange={(e) => setHorizontalCount(Number(e.target.value) || 0)}
                className="w-full h-9 px-2.5 rounded bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE] font-mono"
              />
            </label>
            <label className="space-y-1 text-[12px] text-[#B1C0D4]">
              <span>Подкаст</span>
              <input
                type="number"
                min={0}
                max={4}
                value={podcastCount}
                onChange={(e) => setPodcastCount(Number(e.target.value) || 0)}
                className="w-full h-9 px-2.5 rounded bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE] font-mono"
              />
            </label>
          </div>

          <div className="space-y-2 text-[12.5px] text-[#D7E3F2]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={autoCovers} onChange={(e) => setAutoCovers(e.target.checked)} className="accent-[#4DA8FF]" />
              Извлекать обложки (FFmpeg)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={autoPublishDrafts} onChange={(e) => setAutoPublishDrafts(e.target.checked)} className="accent-[#4DA8FF]" />
              Готовить черновики публикаций
            </label>
          </div>

          <button
            type="button"
            disabled={!project || busy}
            onClick={() => void handleRun()}
            className="w-full h-10 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Запустить Content Factory
          </button>
        </section>

        <section className="lg:col-span-2 space-y-3">
          {runs.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
              Запусков Content Factory пока нет.
            </div>
          ) : (
            runs.map((r) => (
              <div key={r.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[13.5px] font-semibold text-[#F4F8FE]">
                    Отчёт фабрики · {new Date(r.createdAt).toLocaleString("ru-RU")}
                  </div>
                  <span className={`font-mono text-[11.5px] ${r.status === "done" ? "text-[#4ADE80]" : "text-[#F87171]"}`}>
                    {r.status} · {(r.report.elapsedMs / 1000).toFixed(1)}с
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                  <div className="p-2.5 rounded bg-[#0A0F17]">
                    <div className="text-[#7D90A8]">Моментов</div>
                    <div className="font-mono text-[17px] text-[#F4F8FE]">{r.report.momentsFound}</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#0A0F17]">
                    <div className="text-[#7D90A8]">Клипов всего</div>
                    <div className="font-mono text-[17px] text-[#4DA8FF]">{r.report.clipsCreated}</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#0A0F17]">
                    <div className="text-[#7D90A8]">Обложек</div>
                    <div className="font-mono text-[17px] text-[#F4F8FE]">{r.report.coversCount}</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#0A0F17]">
                    <div className="text-[#7D90A8]">Публикаций</div>
                    <div className="font-mono text-[17px] text-[#4ADE80]">{r.report.publishDraftsCount}</div>
                  </div>
                </div>
                <div className="text-[11.5px] font-mono text-[#8FA1B8]">
                  Shorts: {r.report.shortsCount} · 16:9: {r.report.horizontalCount} · Podcast: {r.report.podcastCount} · ошибок: {r.report.errors.length}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => onNavigate("editor")} className="h-8 px-3 rounded bg-[#16202E] text-[12px] text-[#F4F8FE] cursor-pointer">
                    Открыть в редакторе
                  </button>
                  <button type="button" onClick={() => onNavigate("publishing")} className="h-8 px-3 rounded bg-[#16202E] text-[12px] text-[#8EC8FF] cursor-pointer">
                    В Центр публикаций
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
