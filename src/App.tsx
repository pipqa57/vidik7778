import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bot,
  Captions,
  Cpu,
  Download,
  Factory,
  Film,
  FolderKanban,
  FolderOpen,
  Gamepad2,
  Home,
  Layers,
  LayoutTemplate,
  Palette,
  PlusSquare,
  Radio,
  Scissors,
  Search,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Wand2,
  Workflow,
  Wrench,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import type {
  AnalysisProfile,
  BrandKit,
  Clip,
  ClipTimeline,
  ExportPreset,
  JobRecord,
  MediaAsset,
  MomentCandidate,
  NavSection,
  Project,
  Streamer,
  StudioCapabilities,
  StudioSettings,
  Template,
} from "./types/studio";
import { HomeView } from "./views/HomeView";
import { NewProjectView } from "./views/NewProjectView";
import { AnalysisView } from "./views/AnalysisView";
import { MomentsView } from "./views/MomentsView";
import { EditorView } from "./views/EditorView";
import { TemplatesView } from "./views/TemplatesView";
import { ExportView } from "./views/ExportView";
import { ProjectsView } from "./views/ProjectsView";
import { StreamersView } from "./views/StreamersView";
import { SettingsView } from "./views/SettingsView";
import { ClipGeneratorView } from "./views/ClipGeneratorView";
import { SubtitleStudioView } from "./views/SubtitleStudioView";
import { AudioEffectsView } from "./views/AudioEffectsView";
import { BrandKitView } from "./views/BrandKitView";
import { MediaLibraryView } from "./views/MediaLibraryView";
import { BatchStudioView } from "./views/BatchStudioView";
import { AiDirectorView } from "./views/AiDirectorView";
import { GamingIntelView } from "./views/GamingIntelView";
import { ContentFactoryView } from "./views/ContentFactoryView";
import { WorkflowsView } from "./views/WorkflowsView";
import { PublishingCenterView } from "./views/PublishingCenterView";
import { CreatorToolsView } from "./views/CreatorToolsView";
import { EngineDesktopView } from "./views/EngineDesktopView";
import { CommandPalette } from "./components/CommandPalette";
import { AssistantDrawer } from "./components/AssistantDrawer";

type NavItem = { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> };

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Автономия 3.0",
    items: [
      { id: "ai-director", label: "AI Director", icon: Bot },
      { id: "content-factory", label: "Content Factory", icon: Factory },
      { id: "workflows", label: "Workflows", icon: Workflow },
      { id: "gaming", label: "Gaming Intel", icon: Gamepad2 },
    ],
  },
  {
    title: "Производство",
    items: [
      { id: "home", label: "Главная", icon: Home },
      { id: "new-project", label: "Новый проект", icon: PlusSquare },
      { id: "clip-generator", label: "AI-генератор", icon: Wand2 },
      { id: "analysis", label: "AI-анализ", icon: Activity },
      { id: "moments", label: "Найденные моменты", icon: Sparkles },
    ],
  },
  {
    title: "Монтаж",
    items: [
      { id: "editor", label: "Видеоредактор", icon: Scissors },
      { id: "subtitles", label: "Субтитры", icon: Captions },
      { id: "audio-effects", label: "Эффекты и звук", icon: Sliders },
      { id: "creator-tools", label: "Creator Lab (26)", icon: Wrench },
    ],
  },
  {
    title: "Активы",
    items: [
      { id: "templates", label: "Шаблоны", icon: LayoutTemplate },
      { id: "brand-kit", label: "Бренд-кит", icon: Palette },
      { id: "media-library", label: "Медиатека", icon: FolderKanban },
    ],
  },
  {
    title: "Выпуск",
    items: [
      { id: "publishing", label: "Центр публикаций", icon: Send },
      { id: "batch", label: "Batch-студия", icon: Layers },
      { id: "export", label: "Экспорт", icon: Download },
      { id: "projects", label: "Проекты", icon: FolderOpen },
      { id: "streamers", label: "Радар стримеров", icon: Radio },
      { id: "engine-desktop", label: "Движок и Windows", icon: Cpu },
      { id: "settings", label: "Настройки", icon: Settings },
    ],
  },
];

const DEFAULT_SETTINGS: StudioSettings = {
  defaultAspect: "9:16",
  defaultResolution: "1080p",
  defaultFps: 30,
  defaultCodec: "h264",
  defaultCrf: 21,
  proxyEnabled: true,
  autosaveEnabled: true,
  autosaveIntervalSec: 4,
  snappingEnabled: true,
  defaultLoudnorm: true,
  defaultDenoise: false,
  aiMode: "local",
  aiLanguage: "ru",
  maxCacheGb: 10,
};

export function App() {
  const [section, setSection] = useState<NavSection>("home");
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [filmstrip, setFilmstrip] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<MomentCandidate[]>([]);
  const [allClips, setAllClips] = useState<Clip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [streamers, setStreamers] = useState<Streamer[]>([]);
  const [brandKits, setBrandKits] = useState<BrandKit[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [pools, setPools] = useState({
    active: { analysis: 0, media: 0, render: 0 },
    pending: { analysis: 0, media: 0, render: 0 },
  });
  const [capabilities, setCapabilities] = useState<StudioCapabilities | null>(null);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [creatingSample, setCreatingSample] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [banner, setBanner] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  const showError = useCallback((err: unknown, fallback = "Произошла ошибка") => {
    const text = err instanceof Error ? err.message : fallback;
    setBanner({ kind: "error", text });
  }, []);

  const showInfo = useCallback((text: string) => {
    setBanner({ kind: "info", text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const loadProjectDetail = useCallback(async (projectId: string) => {
    try {
      const detail = await api.getProjectDetail(projectId);
      setProjects((prev) => {
        const exists = prev.some((p) => p.id === projectId);
        return exists
          ? prev.map((p) => (p.id === projectId ? detail.project : p))
          : [detail.project, ...prev];
      });
      setWaveform(detail.waveform);
      setFilmstrip(detail.filmstrip);
      setCandidates(detail.candidates);
      setAllClips((prev) => {
        const others = prev.filter((c) => c.projectId !== projectId);
        return [...detail.clips, ...others];
      });
      setActiveClipId((prev) =>
        prev && detail.clips.some((c) => c.id === prev) ? prev : detail.clips[0]?.id || null
      );
    } catch {
      /* ignore deleted project */
    }
  }, []);

  const refreshCore = useCallback(async () => {
    try {
      const [projList, tplList, strList, clipList, jobsData, caps, cfg, kitList, assetList] =
        await Promise.all([
          api.listProjects(),
          api.listTemplates(),
          api.listStreamers(),
          api.listClips(),
          api.listJobs(),
          api.getCapabilities(),
          api.getSettings(),
          api.listBrandKits().catch(() => [] as BrandKit[]),
          api.listMediaAssets().catch(() => [] as MediaAsset[]),
        ]);
      setProjects(projList);
      setTemplates(tplList);
      setStreamers(strList);
      setAllClips(clipList);
      setJobs(jobsData.jobs);
      setPools(jobsData.pools);
      setCapabilities(caps);
      setSettings(cfg);
      setBrandKits(kitList);
      setMediaAssets(assetList);
      setActiveProjectId((prev) =>
        prev && projList.some((p) => p.id === prev) ? prev : projList[0]?.id || null
      );
    } catch (err) {
      showError(err, "Не удалось загрузить данные студии");
    }
  }, [showError]);

  useEffect(() => {
    void refreshCore();
  }, [refreshCore]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (activeProjectId) {
      void loadProjectDetail(activeProjectId);
    } else {
      setWaveform([]);
      setFilmstrip([]);
      setCandidates([]);
    }
  }, [activeProjectId, loadProjectDetail]);

  // Real-time SSE updates from backend queue, analysis, and FFmpeg render
  useEffect(() => {
    const es = new EventSource("/api/events");

    const onJobUpdated = (ev: MessageEvent) => {
      try {
        const job = JSON.parse(ev.data) as JobRecord;
        setJobs((prev) => {
          const idx = prev.findIndex((j) => j.id === job.id);
          if (idx === -1) return [job, ...prev].slice(0, 80);
          const next = [...prev];
          next[idx] = job;
          return next;
        });
      } catch {
        /* ignore malformed frame */
      }
    };

    const onJobLog = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as { jobId: string; line: string };
        setJobs((prev) =>
          prev.map((j) =>
            j.id === payload.jobId ? { ...j, logs: [...j.logs, payload.line].slice(-80) } : j
          )
        );
      } catch {
        /* ignore */
      }
    };

    const onQueueSnapshot = (ev: MessageEvent) => {
      try {
        const snap = JSON.parse(ev.data) as {
          jobs: JobRecord[];
          active: { analysis: number; media: number; render: number };
          pending: { analysis: number; media: number; render: number };
        };
        if (Array.isArray(snap.jobs)) setJobs(snap.jobs);
        if (snap.active && snap.pending) {
          setPools({ active: snap.active, pending: snap.pending });
        }
      } catch {
        /* ignore */
      }
    };

    const onProjectUpdated = (ev: MessageEvent) => {
      try {
        const proj = JSON.parse(ev.data) as Project;
        setProjects((prev) => {
          const exists = prev.some((p) => p.id === proj.id);
          return exists ? prev.map((p) => (p.id === proj.id ? proj : p)) : [proj, ...prev];
        });
        if (proj.status === "review" || proj.status === "ready") {
          setActiveProjectId((cur) => {
            if (cur === proj.id) {
              void loadProjectDetail(proj.id);
            }
            return cur;
          });
        }
      } catch {
        /* ignore */
      }
    };

    const onClipUpdated = (ev: MessageEvent) => {
      try {
        const clip = JSON.parse(ev.data) as Clip;
        setAllClips((prev) => {
          const exists = prev.some((c) => c.id === clip.id);
          return exists ? prev.map((c) => (c.id === clip.id ? clip : c)) : [clip, ...prev];
        });
      } catch {
        /* ignore */
      }
    };

    const onCandidatesUpdated = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as {
          projectId: string;
          candidates: MomentCandidate[];
        };
        setActiveProjectId((cur) => {
          if (cur === payload.projectId && Array.isArray(payload.candidates)) {
            setCandidates(payload.candidates);
          }
          return cur;
        });
      } catch {
        /* ignore */
      }
    };

    es.addEventListener("job_updated", onJobUpdated);
    es.addEventListener("job_log", onJobLog);
    es.addEventListener("queue_snapshot", onQueueSnapshot);
    es.addEventListener("project_updated", onProjectUpdated);
    es.addEventListener("clip_updated", onClipUpdated);
    es.addEventListener("candidates_updated", onCandidatesUpdated);

    return () => {
      es.close();
    };
  }, [loadProjectDetail]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const projectClips = useMemo(
    () => (activeProjectId ? allClips.filter((c) => c.projectId === activeProjectId) : []),
    [allClips, activeProjectId]
  );

  const defaultPreset: ExportPreset = useMemo(
    () => ({
      aspect: settings.defaultAspect,
      resolution: settings.defaultResolution,
      fps: settings.defaultFps,
      codec: settings.defaultCodec,
      crf: settings.defaultCrf,
      loudnorm: settings.defaultLoudnorm,
      denoise: settings.defaultDenoise,
    }),
    [settings]
  );

  const handleOpenProject = (projectId: string, target: NavSection = "analysis") => {
    setActiveProjectId(projectId);
    setSection(target);
  };

  const handleStartSample = async (profile: AnalysisProfile) => {
    setCreatingSample(true);
    try {
      const res = await api.createSampleProject({
        profile,
        targetAspect: settings.defaultAspect,
        templateId: templates[0]?.id || null,
        autoAnalyze: true,
      });
      setProjects((prev) => [res.project, ...prev]);
      setActiveProjectId(res.project.id);
      setSection("analysis");
      showInfo(`Создан тестовый проект «${res.project.title}»`);
    } catch (err) {
      showError(err, "Не удалось создать тестовый ролик");
    } finally {
      setCreatingSample(false);
    }
  };

  const handleCreatedProject = (project: Project, job: JobRecord | null) => {
    setProjects((prev) => [project, ...prev]);
    if (job) setJobs((prev) => [job, ...prev]);
    setActiveProjectId(project.id);
    setSection("analysis");
  };

  const handleRunAnalysis = async (projectId: string) => {
    try {
      const res = await api.analyzeProject(projectId);
      setProjects((prev) => prev.map((p) => (p.id === projectId ? res.project : p)));
      setJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
    } catch (err) {
      showError(err, "Не удалось запустить анализ");
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      const updated = await api.cancelJob(jobId);
      setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
    } catch (err) {
      showError(err, "Не удалось отменить задачу");
    }
  };

  const handleClearJobs = async () => {
    try {
      await api.clearCompletedJobs();
      const d = await api.listJobs();
      setJobs(d.jobs);
      setPools(d.pools);
    } catch (err) {
      showError(err);
    }
  };

  const handleToggleCandidate = async (id: string, selected: boolean) => {
    try {
      const updated = await api.patchCandidate(id, { selected });
      setCandidates((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (err) {
      showError(err);
    }
  };

  const handleCreateClips = async (candidateIds: string[], templateId: string) => {
    if (!activeProjectId || candidateIds.length === 0) return;
    try {
      const res = await api.createClipsFromCandidates({
        projectId: activeProjectId,
        candidateIds,
        templateId: templateId || null,
      });
      await loadProjectDetail(activeProjectId);
      if (res.clips[0]) {
        setActiveClipId(res.clips[0].id);
      }
      setSection("editor");
      showInfo(`Создано клипов: ${res.clips.length}`);
    } catch (err) {
      showError(err, "Не удалось создать клипы");
    }
  };

  const handleOpenEditorForCandidate = async (cand: MomentCandidate, templateId: string) => {
    if (!activeProjectId) return;
    try {
      if (cand.clipId) {
        setActiveClipId(cand.clipId);
        setSection("editor");
        return;
      }
      const res = await api.createClipsFromCandidates({
        projectId: activeProjectId,
        candidateIds: [cand.id],
        templateId: templateId || null,
      });
      await loadProjectDetail(activeProjectId);
      if (res.clips[0]) {
        setActiveClipId(res.clips[0].id);
      }
      setSection("editor");
    } catch (err) {
      showError(err, "Не удалось открыть клип в редакторе");
    }
  };

  const handleSaveClip = async (clipId: string, timeline: ClipTimeline, title: string) => {
    const updated = await api.patchClip(clipId, { timeline, title });
    setAllClips((prev) => prev.map((c) => (c.id === clipId ? updated : c)));
    return updated;
  };

  const handleExportClip = async (clipId: string) => {
    try {
      await api.exportClips([clipId]);
      showInfo("Клип отправлен в очередь рендера FFmpeg");
      setSection("export");
    } catch (err) {
      showError(err, "Не удалось запустить экспорт");
    }
  };

  const handleExportBatch = async (clipIds: string[], preset: ExportPreset) => {
    try {
      await api.exportClips(clipIds, preset);
      showInfo(`В очередь экспорта добавлено клипов: ${clipIds.length}`);
    } catch (err) {
      showError(err, "Ошибка пакетного экспорта");
    }
  };

  const handleDeleteClip = async (clipId: string) => {
    try {
      await api.deleteClip(clipId);
      setAllClips((prev) => prev.filter((c) => c.id !== clipId));
      setActiveClipId((prev) => (prev === clipId ? null : prev));
    } catch (err) {
      showError(err, "Не удалось удалить клип");
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== projectId);
        if (activeProjectId === projectId) {
          setActiveProjectId(next[0]?.id || null);
        }
        return next;
      });
      setAllClips((prev) => prev.filter((c) => c.projectId !== projectId));
      showInfo("Проект удалён");
    } catch (err) {
      showError(err, "Не удалось удалить проект");
    }
  };

  const handleSaveSettings = async (patch: Partial<StudioSettings>) => {
    const saved = await api.saveSettings(patch);
    setSettings(saved);
    showInfo("Настройки сохранены");
  };

  const activeJobsCount = jobs.filter((j) => j.status === "running" || j.status === "queued").length;

  return (
    <div className="min-h-screen bg-[#05080D] text-[#E6EEF9] flex">
      {/* Sidebar */}
      <aside className="w-[236px] shrink-0 bg-[#0A0F17] border-r border-white/[0.07] flex flex-col">
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-white/[0.07]">
          <div className="w-7 h-7 rounded bg-[#4DA8FF]/15 border border-[#4DA8FF]/35 flex items-center justify-center">
            <Film className="w-4 h-4 text-[#4DA8FF]" />
          </div>
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold text-[#F4F8FE] tracking-tight">
              boCut Studio 3.0
            </div>
            <div className="text-[10.5px] font-mono text-[#7D90A8]">Autonomous Engine</div>
          </div>
        </div>

        <nav className="flex-1 p-2.5 space-y-3 overflow-y-auto">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-0.5">
              <div className="px-3 pb-1 text-[10px] font-mono uppercase tracking-wider text-[#66788F]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const badge =
                  item.id === "analysis" && activeJobsCount > 0
                    ? activeJobsCount
                    : item.id === "moments" && candidates.length > 0
                      ? candidates.length
                      : item.id === "export" && allClips.length > 0
                        ? allClips.length
                        : item.id === "media-library" && mediaAssets.length > 0
                          ? mediaAssets.length
                          : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`w-full h-8 px-3 rounded-md flex items-center justify-between text-[12.5px] transition-colors cursor-pointer ${
                      active
                        ? "bg-[#142031] text-[#F4F8FE] font-medium"
                        : "text-[#9FB0C7] hover:bg-[#101824] hover:text-[#E6EEF9]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-[#4DA8FF]" : "text-[#7D90A8]"}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {badge !== null && (
                      <span className="font-mono tabular-nums text-[10.5px] text-[#8FA3BC]">{badge}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-white/[0.07] text-[11px] font-mono text-[#7D90A8] space-y-1">
          <div className="flex items-center justify-between">
            <span>Проекты</span>
            <span className="tabular-nums text-[#C5D3E5]">{projects.length}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Клипы</span>
            <span className="tabular-nums text-[#C5D3E5]">{allClips.length}</span>
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-5 bg-[#0A0F17] border-b border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[12px] text-[#7D90A8] hidden sm:inline">Проект:</span>
            <select
              value={activeProjectId || ""}
              onChange={(e) => setActiveProjectId(e.target.value || null)}
              className="h-8 max-w-[260px] px-2.5 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
            >
              {projects.length === 0 && <option value="">Нет проектов</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            {activeJobsCount > 0 && (
              <button
                type="button"
                onClick={() => setSection("analysis")}
                className="h-8 px-3 rounded-md bg-[#4DA8FF]/12 border border-[#4DA8FF]/30 text-[12px] font-mono text-[#8EC8FF] cursor-pointer"
              >
                В очереди: {activeJobsCount}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="h-8 px-2.5 rounded-md bg-[#0E1520] hover:bg-[#16202E] border border-white/[0.1] text-[12px] text-[#9FB0C7] hover:text-[#F4F8FE] inline-flex items-center gap-1.5 cursor-pointer"
              title="Быстрый поиск (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Поиск</span>
              <kbd className="hidden lg:inline font-mono text-[10px] text-[#6F8198] ml-1">Ctrl+K</kbd>
            </button>
            <button
              type="button"
              onClick={() => setAssistantOpen((v) => !v)}
              className={`h-8 px-2.5 rounded-md border text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                assistantOpen
                  ? "bg-[#4DA8FF]/20 border-[#4DA8FF]/50 text-[#8EC8FF]"
                  : "bg-[#0E1520] hover:bg-[#16202E] border-white/[0.1] text-[#D7E3F2]"
              }`}
            >
              <Bot className="w-3.5 h-3.5 text-[#4DA8FF]" />
              <span className="hidden sm:inline">AI-ассистент</span>
            </button>
            <button
              type="button"
              onClick={() => setSection("new-project")}
              className="h-8 px-3 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] transition-colors cursor-pointer"
            >
              + Видео
            </button>
          </div>
        </header>

        {banner && (
          <div
            className={`px-5 py-2 text-[12.5px] flex items-center justify-between border-b ${
              banner.kind === "error"
                ? "bg-[#2C1518] border-[#EF4444]/30 text-[#FCA5A5]"
                : "bg-[#102336] border-[#4DA8FF]/30 text-[#B8DCFF]"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-current opacity-80 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-5 lg:p-7">
          <div className="max-w-[1440px] mx-auto">
            {section === "home" && (
              <HomeView
                projects={projects}
                jobs={jobs}
                creatingSample={creatingSample}
                onNavigate={setSection}
                onOpenProject={handleOpenProject}
                onStartSample={(p) => void handleStartSample(p)}
              />
            )}

            {section === "new-project" && (
              <NewProjectView
                templates={templates}
                defaultAspect={settings.defaultAspect}
                onCreated={handleCreatedProject}
              />
            )}

            {section === "analysis" && (
              <AnalysisView
                project={activeProject}
                jobs={jobs}
                pools={pools}
                onRunAnalysis={(id) => void handleRunAnalysis(id)}
                onCancelJob={(id) => void handleCancelJob(id)}
                onClearJobs={() => void handleClearJobs()}
                onNavigate={setSection}
              />
            )}

            {section === "moments" && (
              <MomentsView
                project={activeProject}
                candidates={candidates}
                templates={templates}
                onToggleSelect={(id, sel) => void handleToggleCandidate(id, sel)}
                onCreateClips={handleCreateClips}
                onOpenEditorForCandidate={handleOpenEditorForCandidate}
                onCandidateHookUpdated={(cand) =>
                  setCandidates((prev) => prev.map((c) => (c.id === cand.id ? cand : c)))
                }
              />
            )}

            {section === "editor" && (
              <EditorView
                project={activeProject}
                clips={projectClips}
                activeClipId={activeClipId}
                waveform={waveform}
                filmstrip={filmstrip}
                autosaveEnabled={settings.autosaveEnabled}
                onSelectClip={setActiveClipId}
                onSaveClip={handleSaveClip}
                onExportClip={handleExportClip}
              />
            )}

            {section === "templates" && (
              <TemplatesView
                templates={templates}
                onRefresh={async () => {
                  const list = await api.listTemplates();
                  setTemplates(list);
                }}
              />
            )}

            {section === "export" && (
              <ExportView
                clips={allClips}
                capabilities={capabilities}
                defaultPreset={defaultPreset}
                onExportBatch={handleExportBatch}
                onDeleteClip={handleDeleteClip}
                onOpenInEditor={(clip) => {
                  setActiveProjectId(clip.projectId);
                  setActiveClipId(clip.id);
                  setSection("editor");
                }}
              />
            )}

            {section === "clip-generator" && (
              <ClipGeneratorView
                project={activeProject}
                candidates={candidates}
                onGenerated={(clips) => {
                  setAllClips((prev) => [...clips, ...prev]);
                  if (clips[0]) setActiveClipId(clips[0].id);
                  if (activeProjectId) void loadProjectDetail(activeProjectId);
                  showInfo(`Сгенерировано клипов: ${clips.length}`);
                  setSection("editor");
                }}
                onEnriched={(nextCands, source) => {
                  setCandidates(nextCands);
                  showInfo(`Анализ обновлён (${source})`);
                }}
              />
            )}

            {section === "subtitles" && (
              <SubtitleStudioView
                project={activeProject}
                clips={projectClips}
                activeClipId={activeClipId}
                onSelectClip={setActiveClipId}
                onSaveClip={handleSaveClip}
              />
            )}

            {section === "audio-effects" && (
              <AudioEffectsView
                clips={projectClips}
                activeClipId={activeClipId}
                mediaAssets={mediaAssets}
                onSelectClip={setActiveClipId}
                onSaveClip={handleSaveClip}
              />
            )}

            {section === "brand-kit" && (
              <BrandKitView
                brandKits={brandKits}
                mediaAssets={mediaAssets}
                activeProject={activeProject}
                onRefresh={async () => {
                  setBrandKits(await api.listBrandKits());
                }}
                onApplied={(msg) => {
                  if (activeProjectId) void loadProjectDetail(activeProjectId);
                  showInfo(msg);
                }}
              />
            )}

            {section === "media-library" && (
              <MediaLibraryView
                assets={mediaAssets}
                onRefresh={async () => {
                  setMediaAssets(await api.listMediaAssets());
                }}
              />
            )}

            {section === "ai-director" && (
              <AiDirectorView
                project={activeProject}
                onRefreshProject={async () => {
                  if (activeProjectId) await loadProjectDetail(activeProjectId);
                }}
                onNavigate={setSection}
                onNotify={showInfo}
              />
            )}

            {section === "gaming" && (
              <GamingIntelView project={activeProject} onNotify={showInfo} />
            )}

            {section === "content-factory" && (
              <ContentFactoryView
                project={activeProject}
                onRefreshProject={async () => {
                  if (activeProjectId) await loadProjectDetail(activeProjectId);
                }}
                onNavigate={setSection}
                onNotify={showInfo}
              />
            )}

            {section === "workflows" && (
              <WorkflowsView project={activeProject} onNotify={showInfo} />
            )}

            {section === "publishing" && (
              <PublishingCenterView
                project={activeProject}
                clips={projectClips}
                onNotify={showInfo}
              />
            )}

            {section === "creator-tools" && (
              <CreatorToolsView project={activeProject} onNotify={showInfo} />
            )}

            {section === "engine-desktop" && (
              <EngineDesktopView onNotify={showInfo} />
            )}

            {section === "batch" && (
              <BatchStudioView
                projects={projects}
                templates={templates}
                jobs={jobs}
                onRefreshCore={refreshCore}
              />
            )}

            {section === "projects" && (
              <ProjectsView
                projects={projects}
                activeProjectId={activeProjectId}
                onOpenProject={handleOpenProject}
                onDeleteProject={handleDeleteProject}
                onRefresh={refreshCore}
                onNotify={showInfo}
                onNavigate={setSection}
              />
            )}

            {section === "streamers" && (
              <StreamersView
                streamers={streamers}
                templates={templates}
                telegramConfigured={capabilities?.aiProviders.telegramConfigured}
                onRefresh={async () => {
                  const list = await api.listStreamers();
                  setStreamers(list);
                }}
              />
            )}

            {section === "settings" && (
              <SettingsView
                settings={settings}
                capabilities={capabilities}
                onSaveSettings={handleSaveSettings}
              />
            )}
          </div>
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onNavigate={(sec) => {
          setSection(sec);
          setCmdOpen(false);
        }}
        onOpenProject={(projId, target) => {
          handleOpenProject(projId, target);
          setCmdOpen(false);
        }}
      />

      <AssistantDrawer
        open={assistantOpen}
        project={activeProject}
        onClose={() => setAssistantOpen(false)}
        onActionExecuted={async (msg) => {
          if (activeProjectId) await loadProjectDetail(activeProjectId);
          showInfo(msg);
        }}
      />
    </div>
  );
}

export default App;
