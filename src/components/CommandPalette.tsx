import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { api } from "../lib/api";
import type { GlobalSearchResult, NavSection } from "../types/studio";

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenProject: (projectId: string, target: NavSection) => void;
}

const QUICK_COMMANDS: Array<{ label: string; section: NavSection }> = [
  { label: "Открыть Autonomous AI Director", section: "ai-director" },
  { label: "Открыть Content Factory", section: "content-factory" },
  { label: "Открыть Creator Workflows", section: "workflows" },
  { label: "Открыть Gaming Intelligence", section: "gaming" },
  { label: "Открыть Центр публикаций", section: "publishing" },
  { label: "Открыть Creator Lab (26 инструментов)", section: "creator-tools" },
  { label: "Открыть Видеодвижок и Windows Desktop", section: "engine-desktop" },
  { label: "Перейти в AI-генератор клипов", section: "clip-generator" },
  { label: "Открыть видеоредактор", section: "editor" },
  { label: "Открыть студию субтитров", section: "subtitles" },
  { label: "Открыть эффекты и аудиостудию", section: "audio-effects" },
  { label: "Открыть бренд-кит", section: "brand-kit" },
  { label: "Открыть медиатеку", section: "media-library" },
  { label: "Открыть Batch-студию", section: "batch" },
  { label: "Открыть центр экспорта", section: "export" },
  { label: "Открыть радар стримеров", section: "streamers" },
];

export function CommandPalette({ open, onClose, onNavigate, onOpenProject }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults(null);
  }, [open]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        setResults(await api.globalSearch(query));
      } catch {
        /* ignore */
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center pt-24 px-4" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-lg bg-[#0E1520] border border-white/[0.14] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-12 px-4 flex items-center gap-3 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-[#7D90A8]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск проектов, клипов, моментов, шаблонов или команда…"
            className="flex-1 bg-transparent text-[13.5px] text-[#F4F8FE] focus:outline-none placeholder:text-[#6F8198]"
          />
          <button type="button" onClick={onClose} className="text-[#8DA0B8] hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-2 text-[13px]">
          {!results ? (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[11px] uppercase tracking-wider text-[#7D90A8]">Быстрые переходы</div>
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd.section}
                  type="button"
                  onClick={() => {
                    onNavigate(cmd.section);
                    onClose();
                  }}
                  className="w-full text-left px-3 py-2 rounded-md text-[#D7E3F2] hover:bg-[#16202E] cursor-pointer"
                >
                  {cmd.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {results.projects.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[11px] uppercase text-[#7D90A8]">Проекты</div>
                  {results.projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onOpenProject(p.id, "moments");
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2 rounded-md text-[#F4F8FE] hover:bg-[#16202E] flex justify-between cursor-pointer"
                    >
                      <span>{p.title}</span>
                      <span className="text-[11px] font-mono text-[#7D90A8]">{p.status}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.clips.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[11px] uppercase text-[#7D90A8]">Клипы</div>
                  {results.clips.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onOpenProject(c.projectId, "editor");
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2 rounded-md text-[#F4F8FE] hover:bg-[#16202E] cursor-pointer"
                    >
                      {c.title}
                    </button>
                  ))}
                </div>
              )}
              {results.candidates.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[11px] uppercase text-[#7D90A8]">Моменты</div>
                  {results.candidates.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onOpenProject(c.projectId, "moments");
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2 rounded-md text-[#F4F8FE] hover:bg-[#16202E] flex justify-between cursor-pointer"
                    >
                      <span>{c.title}</span>
                      <span className="font-mono text-[#4DA8FF]">{c.score}/100</span>
                    </button>
                  ))}
                </div>
              )}
              {results.projects.length === 0 && results.clips.length === 0 && results.candidates.length === 0 && (
                <div className="p-6 text-center text-[#7D90A8]">Ничего не найдено.</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
