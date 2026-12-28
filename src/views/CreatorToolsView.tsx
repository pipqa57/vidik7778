import { useEffect, useMemo, useState } from "react";
import { Loader2, Play, Wrench } from "lucide-react";
import { api30 } from "../lib/api30";
import type { Project } from "../types/studio";
import type { CreatorToolDescriptor, CreatorToolRunResult } from "../types/studio30";

interface Props {
  project: Project | null;
  onNotify: (msg: string) => void;
}

const CATEGORIES: Array<{ id: "all" | CreatorToolDescriptor["category"]; label: string }> = [
  { id: "all", label: "Все (26)" },
  { id: "video", label: "Видео" },
  { id: "audio", label: "Аудио" },
  { id: "subtitles", label: "Субтитры" },
  { id: "growth", label: "Рост и контент" },
  { id: "ops", label: "Операции" },
];

export function CreatorToolsView({ project, onNotify }: Props) {
  const [catalog, setCatalog] = useState<CreatorToolDescriptor[]>([]);
  const [results, setResults] = useState<Record<string, CreatorToolRunResult>>({});
  const [cat, setCat] = useState<"all" | CreatorToolDescriptor["category"]>("all");
  const [runningId, setRunningId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api30
      .getCreatorTools()
      .then((res) => {
        setCatalog(res.catalog);
        const map: Record<string, CreatorToolRunResult> = {};
        for (const h of res.history) {
          if (!map[h.toolId]) map[h.toolId] = h;
        }
        setResults(map);
      })
      .catch(() => {
        /* ignore */
      });
  }, []);

  const filtered = useMemo(
    () => catalog.filter((t) => cat === "all" || t.category === cat),
    [catalog, cat]
  );

  const handleRun = async (tool: CreatorToolDescriptor) => {
    setRunningId(tool.id);
    setError("");
    try {
      const res = await api30.runCreatorTool(tool.id, tool.requiresProject ? project?.id || null : null);
      setResults((prev) => ({ ...prev, [tool.id]: res }));
      onNotify(`${tool.name}: готово`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка инструмента");
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Creator Lab (26 инструментов)</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Расширенный набор реальных утилит анализа звука, субтитров, удержания, безопасности и подготовки выпусков.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              className={`h-8 px-3 rounded-md text-[12px] border cursor-pointer ${
                cat === c.id
                  ? "bg-[#4DA8FF]/15 text-[#8EC8FF] border-[#4DA8FF]/40"
                  : "bg-[#0E1520] text-[#B1C0D4] border-white/[0.08]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-md bg-[#2C1518] border border-[#EF4444]/35 text-[13px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((tool) => {
          const out = results[tool.id];
          const isRunning = runningId === tool.id;
          return (
            <div key={tool.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 flex flex-col gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#7D90A8]">
                  <span>#{String(tool.number).padStart(2, "0")} · {tool.category}</span>
                  <span>{tool.tech}</span>
                </div>
                <h2 className="text-[14px] font-semibold text-[#F4F8FE] flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-[#4DA8FF] shrink-0" />
                  <span>{tool.name}</span>
                </h2>
                <p className="text-[12px] text-[#B1C0D4]">{tool.benefit}</p>
                <p className="text-[11.5px] text-[#7D90A8]">Сценарий: {tool.scenario}</p>
              </div>

              {out && (
                <div className="p-2.5 rounded bg-[#0A0F17] border border-white/[0.06] text-[11.5px] space-y-1">
                  <div className="text-[#4ADE80] font-mono text-[10.5px]">source: {out.source}</div>
                  <div className="text-[#E6EEF9]">{out.summary}</div>
                </div>
              )}

              <button
                type="button"
                disabled={isRunning || (tool.requiresProject && !project)}
                onClick={() => void handleRun(tool)}
                className="mt-auto h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.08] text-[12px] text-[#F4F8FE] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-[#4DA8FF]" />}
                Запустить
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
