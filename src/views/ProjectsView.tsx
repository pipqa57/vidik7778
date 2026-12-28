import { useMemo, useState } from "react";
import {
  Activity,
  Archive,
  Copy,
  Download,
  Film,
  FolderOpen,
  Scissors,
  Search,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import type { NavSection, Project } from "../types/studio";
import { fmtBytes, fmtTimeShort, profileLabel, statusLabel } from "../lib/format";

interface Props {
  projects: Project[];
  activeProjectId: string | null;
  onOpenProject: (projectId: string, target: NavSection) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onNavigate: (section: NavSection) => void;
}

type ProjectFilter = "all" | "favorites" | "archived" | Project["status"];

const STATUS_FILTERS: Array<{ id: ProjectFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "favorites", label: "Избранные" },
  { id: "review", label: "Выбор" },
  { id: "ready", label: "Готовы" },
  { id: "analyzing", label: "Анализ" },
  { id: "archived", label: "Архив" },
  { id: "error", label: "Ошибки" },
];

export function ProjectsView({
  projects,
  activeProjectId,
  onOpenProject,
  onDeleteProject,
  onRefresh,
  onNotify,
  onNavigate,
}: Props) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectFilter>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter === "archived") {
        if (!p.isArchived) return false;
      } else {
        if (p.isArchived && statusFilter !== "all") return false;
        if (statusFilter === "favorites" && !p.isFavorite) return false;
        if (
          statusFilter !== "all" &&
          statusFilter !== "favorites" &&
          p.status !== statusFilter
        ) {
          return false;
        }
        if (statusFilter === "all" && p.isArchived) return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        profileLabel(p.profile).toLowerCase().includes(q) ||
        p.sourceRef.toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [projects, query, statusFilter]);

  const handleToggleFavorite = async (p: Project) => {
    setBusyId(p.id);
    try {
      await api.updateProjectMeta(p.id, { isFavorite: !p.isFavorite });
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleArchive = async (p: Project) => {
    setBusyId(p.id);
    try {
      await api.updateProjectMeta(p.id, { isArchived: !p.isArchived });
      await onRefresh();
      onNotify(p.isArchived ? "Проект возвращён из архива" : "Проект перенесён в архив");
    } finally {
      setBusyId(null);
    }
  };

  const handleDuplicate = async (p: Project) => {
    setBusyId(p.id);
    try {
      const dup = await api.duplicateProject(p.id);
      await onRefresh();
      onNotify(`Создана копия «${dup.title}»`);
    } finally {
      setBusyId(null);
    }
  };

  const totalBytes = useMemo(
    () => projects.reduce((sum, p) => sum + (p.diskBytes || 0), 0),
    [projects]
  );

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteProject(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Проекты</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Локальное хранилище исходников, прокси, кандидатов и готовых клипов. Всего:{" "}
            <span className="font-mono tabular-nums text-[#E6EEF9]">{projects.length}</span> ·{" "}
            <span className="font-mono tabular-nums text-[#E6EEF9]">{fmtBytes(totalBytes)}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("new-project")}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold transition-colors cursor-pointer"
        >
          <FolderOpen className="w-4 h-4" />
          Новый проект
        </button>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#7D90A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или профилю..."
            className="w-full h-9 pl-9 pr-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[13px] text-[#F4F8FE] placeholder:text-[#6F8198] focus:outline-none focus:border-[#4DA8FF]/60"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`h-8 px-3 rounded-md text-[12px] font-medium transition-colors cursor-pointer border ${
                  active
                    ? "bg-[#4DA8FF]/15 text-[#8EC8FF] border-[#4DA8FF]/40"
                    : "bg-[#0E1520] text-[#B1C0D4] border-white/[0.08] hover:text-[#F4F8FE]"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-10 text-center space-y-3">
          <Film className="w-8 h-8 text-[#5D718A] mx-auto" />
          <div className="text-[14px] text-[#D7E3F2]">
            {projects.length === 0
              ? "Проектов пока нет. Загрузите видео или запустите тестовый ролик."
              : "По заданному фильтру проекты не найдены."}
          </div>
          {projects.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigate("new-project")}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#16202E] hover:bg-[#1E2B3E] border border-white/[0.1] text-[13px] text-[#F4F8FE] transition-colors cursor-pointer"
            >
              Создать первый проект
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#7D90A8] bg-[#0A0F17]">
                  <th className="py-2.5 px-4 font-medium">Проект</th>
                  <th className="py-2.5 px-3 font-medium">Профиль</th>
                  <th className="py-2.5 px-3 font-medium">Статус</th>
                  <th className="py-2.5 px-3 font-medium">Медиа</th>
                  <th className="py-2.5 px-3 font-medium text-right">Моменты / Клипы</th>
                  <th className="py-2.5 px-3 font-medium text-right">Диск</th>
                  <th className="py-2.5 px-4 font-medium text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[13px]">
                {filtered.map((p) => {
                  const isActive = p.id === activeProjectId;
                  const confirming = confirmDeleteId === p.id;
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        isActive ? "bg-[#131E2D]" : "hover:bg-[#111926]"
                      }`}
                    >
                      <td className="py-3 px-4 min-w-[220px]">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenProject(p.id, p.clipCount > 0 ? "editor" : p.candidateCount > 0 ? "moments" : "analysis")
                            }
                            className="font-medium text-[#F4F8FE] hover:text-[#4DA8FF] transition-colors text-left cursor-pointer"
                          >
                            {p.title}
                          </button>
                          {isActive && (
                            <span className="text-[10px] font-mono uppercase tracking-wider text-[#4DA8FF]">
                              активен
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#7D90A8] font-mono tabular-nums mt-0.5">
                          {p.sourceType === "sample" ? "FFmpeg sample" : p.sourceType} · {p.targetAspect} ·{" "}
                          {new Date(p.updatedAt).toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-[#C5D3E5] whitespace-nowrap">
                        {profileLabel(p.profile)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-[12.5px] text-[#E6EEF9]">
                          <span
                            className={
                              p.status === "error"
                                ? "text-[#F87171]"
                                : p.status === "review" || p.status === "ready"
                                  ? "text-[#4ADE80]"
                                  : p.status === "analyzing"
                                    ? "text-[#4DA8FF]"
                                    : "text-[#C5D3E5]"
                            }
                          >
                            {statusLabel(p.status)}
                          </span>
                        </div>
                        {p.status === "analyzing" && (
                          <div className="w-24 h-1 rounded-full bg-white/[0.08] overflow-hidden mt-1">
                            <div
                              className="h-full bg-[#4DA8FF] transition-all"
                              style={{ width: `${Math.round(p.progress * 100)}%` }}
                            />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[12px] text-[#B1C0D4] whitespace-nowrap">
                        {p.media
                          ? `${fmtTimeShort(p.media.durationSec)} · ${p.media.width}×${p.media.height}`
                          : "—"}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[12.5px] text-[#E6EEF9] text-right whitespace-nowrap">
                        {p.candidateCount} / {p.clipCount}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[12px] text-[#B1C0D4] text-right whitespace-nowrap">
                        {fmtBytes(p.diskBytes)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingId === p.id}
                              onClick={() => void handleConfirmDelete(p.id)}
                              className="h-7 px-2.5 rounded bg-[#EF4444] hover:bg-[#F87171] text-white text-[12px] font-medium cursor-pointer disabled:opacity-60"
                            >
                              Удалить
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 px-2 rounded bg-[#16202E] text-[#C5D3E5] text-[12px] hover:text-white cursor-pointer"
                            >
                              Отмена
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              title={p.isFavorite ? "Убрать из избранного" : "В избранное"}
                              onClick={() => void handleToggleFavorite(p)}
                              className={`h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] inline-flex items-center cursor-pointer disabled:opacity-50 ${
                                p.isFavorite ? "text-[#FACC15]" : "text-[#9EB0C7] hover:text-white"
                              }`}
                            >
                              <Star className="w-3.5 h-3.5" fill={p.isFavorite ? "currentColor" : "none"} />
                            </button>
                            <button
                              type="button"
                              title="Анализ"
                              onClick={() => onOpenProject(p.id, "analysis")}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#C5D3E5] hover:text-white inline-flex items-center gap-1 text-[12px] cursor-pointer"
                            >
                              <Activity className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Моменты"
                              onClick={() => onOpenProject(p.id, "moments")}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#C5D3E5] hover:text-white inline-flex items-center gap-1 text-[12px] cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Редактор"
                              onClick={() => onOpenProject(p.id, "editor")}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#C5D3E5] hover:text-white inline-flex items-center gap-1 text-[12px] cursor-pointer"
                            >
                              <Scissors className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              title="Дублировать проект"
                              onClick={() => void handleDuplicate(p)}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#9EB0C7] hover:text-white inline-flex items-center cursor-pointer disabled:opacity-50"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={`/api/studio/projects/${p.id}/export-json`}
                              download
                              title="Резервная копия JSON"
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#9EB0C7] hover:text-white inline-flex items-center"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              title={p.isArchived ? "Восстановить из архива" : "В архив"}
                              onClick={() => void handleToggleArchive(p)}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#9EB0C7] hover:text-white inline-flex items-center cursor-pointer disabled:opacity-50"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Удалить проект"
                              onClick={() => setConfirmDeleteId(p.id)}
                              className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#3A1E24] text-[#9EB0C7] hover:text-[#FCA5A5] inline-flex items-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
