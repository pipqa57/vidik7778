import type {
  AnalysisProfile,
  AspectRatio,
  AssistantAction,
  AssistantMessage,
  BatchRun,
  BrandKit,
  CacheStats,
  ChatActivityPoint,
  Clip,
  ClipTimeline,
  EffectPreset,
  ExportPreset,
  GeneratorMode,
  GlobalSearchResult,
  JobRecord,
  MediaAsset,
  MomentCandidate,
  Project,
  ProjectDetailResponse,
  ProjectRevision,
  StreamEvent,
  Streamer,
  StudioCapabilities,
  StudioSettings,
  SubtitleCue,
  SubtitleStyle,
  Template,
} from "../types/studio";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      /* ignore non-json error */
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  // Projects
  listProjects: () => request<Project[]>("/api/projects"),
  getProjectDetail: (id: string) => request<ProjectDetailResponse>(`/api/projects/${id}`),
  createSampleProject: (body: {
    title?: string;
    profile: AnalysisProfile;
    targetAspect: AspectRatio;
    templateId?: string | null;
    autoAnalyze?: boolean;
  }) =>
    request<{ project: Project; job: JobRecord | null }>("/api/projects/sample", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  uploadProjectVideo: (
    file: File,
    opts: {
      title?: string;
      profile: AnalysisProfile;
      targetAspect: AspectRatio;
      templateId?: string | null;
      autoAnalyze: boolean;
    },
    onProgress?: (pct: number) => void
  ): Promise<{ project: Project; job: JobRecord | null }> =>
    new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("video", file);
      if (opts.title) form.append("title", opts.title);
      form.append("profile", opts.profile);
      form.append("targetAspect", opts.targetAspect);
      if (opts.templateId) form.append("templateId", opts.templateId);
      form.append("autoAnalyze", String(opts.autoAnalyze));

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/projects/upload");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new Error(data.error || `Ошибка загрузки (${xhr.status})`));
        } catch {
          reject(new Error(`Ошибка загрузки (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error("Сетевая ошибка при загрузке видео"));
      xhr.send(form);
    }),
  analyzeProject: (id: string) =>
    request<{ project: Project; job: JobRecord }>(`/api/projects/${id}/analyze`, {
      method: "POST",
    }),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),

  // Candidates
  patchCandidate: (
    id: string,
    patch: Partial<{
      title: string;
      hookSuggestion: string;
      startSec: number;
      endSec: number;
      selected: boolean;
    }>
  ) =>
    request<MomentCandidate>(`/api/projects/candidates/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  generateCandidateHooks: (id: string) =>
    request<{ hooks: string[]; source?: string }>(`/api/projects/candidates/${id}/hooks`, { method: "POST" }),

  // Clips
  listClips: (projectId?: string) =>
    request<Clip[]>(projectId ? `/api/clips?projectId=${encodeURIComponent(projectId)}` : "/api/clips"),
  createClipsFromCandidates: (body: {
    projectId: string;
    candidateIds: string[];
    templateId?: string | null;
  }) =>
    request<{ clips: Clip[] }>("/api/clips/from-candidates", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchClip: (
    id: string,
    patch: Partial<{
      title: string;
      startSec: number;
      endSec: number;
      templateId: string | null;
      exportPreset: ExportPreset;
      timeline: Partial<ClipTimeline>;
    }>
  ) =>
    request<Clip>(`/api/clips/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  exportClips: (clipIds: string[], preset?: ExportPreset) =>
    request<{ jobs: JobRecord[] }>("/api/clips/export", {
      method: "POST",
      body: JSON.stringify({ clipIds, preset }),
    }),
  deleteClip: (id: string) => request<{ ok: boolean }>(`/api/clips/${id}`, { method: "DELETE" }),

  // Templates
  listTemplates: () => request<Template[]>("/api/templates"),
  createTemplate: (body: Omit<Template, "id" | "isBuiltin" | "createdAt" | "updatedAt">) =>
    request<Template>("/api/templates", { method: "POST", body: JSON.stringify(body) }),
  updateTemplate: (
    id: string,
    patch: Partial<Omit<Template, "id" | "isBuiltin" | "createdAt" | "updatedAt">>
  ) => request<Template>(`/api/templates/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/templates/${id}`, { method: "DELETE" }),

  // Streamers
  listStreamers: () => request<Streamer[]>("/api/streamers"),
  createStreamer: (body: Omit<Streamer, "id" | "lastCheckedAt" | "createdAt">) =>
    request<Streamer>("/api/streamers", { method: "POST", body: JSON.stringify(body) }),
  updateStreamer: (id: string, patch: Partial<Omit<Streamer, "id" | "createdAt">>) =>
    request<Streamer>(`/api/streamers/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteStreamer: (id: string) =>
    request<{ ok: boolean }>(`/api/streamers/${id}`, { method: "DELETE" }),

  // System
  listJobs: () =>
    request<{
      jobs: JobRecord[];
      pools: {
        active: { analysis: number; media: number; render: number };
        pending: { analysis: number; media: number; render: number };
      };
    }>("/api/jobs"),
  cancelJob: (id: string) => request<JobRecord>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  clearCompletedJobs: () => request<{ removed: number }>("/api/jobs/clear", { method: "POST" }),
  getCapabilities: () => request<StudioCapabilities>("/api/capabilities"),
  getSettings: () => request<StudioSettings>("/api/settings"),
  saveSettings: (patch: Partial<StudioSettings>) =>
    request<StudioSettings>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
  getCacheStats: () => request<CacheStats>("/api/cache"),
  clearCache: () => request<{ freedBytes: number }>("/api/cache/clear", { method: "POST" }),

  // ---- Studio 2.5 ----
  globalSearch: (q: string) =>
    request<GlobalSearchResult>(`/api/studio/global-search?q=${encodeURIComponent(q)}`),

  // Media Library
  listMediaAssets: () => request<MediaAsset[]>("/api/studio/media-library"),
  uploadMediaAsset: (file: File, kind: MediaAsset["kind"], name?: string, tags?: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", kind);
    if (name) form.append("name", name);
    if (tags) form.append("tags", tags);
    return request<MediaAsset>("/api/studio/media-library/upload", { method: "POST", body: form });
  },
  updateMediaAsset: (id: string, patch: Partial<{ name: string; kind: MediaAsset["kind"]; tags: string[]; isFavorite: boolean }>) =>
    request<MediaAsset>(`/api/studio/media-library/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteMediaAsset: (id: string) =>
    request<{ ok: boolean }>(`/api/studio/media-library/${id}`, { method: "DELETE" }),

  // Brand Kits
  listBrandKits: () => request<BrandKit[]>("/api/studio/brand-kits"),
  createBrandKit: (body: Omit<BrandKit, "id" | "createdAt" | "updatedAt">) =>
    request<BrandKit>("/api/studio/brand-kits", { method: "POST", body: JSON.stringify(body) }),
  updateBrandKit: (id: string, patch: Partial<Omit<BrandKit, "id" | "createdAt" | "updatedAt">>) =>
    request<BrandKit>(`/api/studio/brand-kits/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteBrandKit: (id: string) =>
    request<{ ok: boolean }>(`/api/studio/brand-kits/${id}`, { method: "DELETE" }),
  applyBrandKit: (projectId: string, brandKitId: string) =>
    request<{ ok: boolean; updatedClips: number }>(`/api/studio/projects/${projectId}/apply-brand-kit`, {
      method: "POST",
      body: JSON.stringify({ brandKitId }),
    }),

  // Effect Presets
  listEffectPresets: () => request<EffectPreset[]>("/api/studio/effect-presets"),
  createEffectPreset: (body: Omit<EffectPreset, "id" | "isBuiltin" | "createdAt">) =>
    request<EffectPreset>("/api/studio/effect-presets", { method: "POST", body: JSON.stringify(body) }),
  deleteEffectPreset: (id: string) =>
    request<{ ok: boolean }>(`/api/studio/effect-presets/${id}`, { method: "DELETE" }),

  // AI Clip Generator & Video Intelligence
  generateClips: (
    projectId: string,
    body: {
      mode: GeneratorMode;
      count: number;
      variantsPerMoment: number;
      targetDurationSec: number;
      aspect: AspectRatio;
      subtitleStyle?: SubtitleStyle;
      effectIntensity: "none" | "light" | "medium" | "strong";
      platform: "tiktok" | "shorts" | "reels" | "youtube" | "universal";
    }
  ) =>
    request<{ clips: Clip[] }>(`/api/studio/projects/${projectId}/generate-clips`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  enrichCandidates: (projectId: string) =>
    request<{ candidates: MomentCandidate[]; source: string }>(`/api/studio/projects/${projectId}/enrich`, {
      method: "POST",
    }),
  transcribeProject: (projectId: string) =>
    request<{ cues: SubtitleCue[]; rawText: string; source: string }>(`/api/studio/projects/${projectId}/transcribe`, {
      method: "POST",
    }),
  highlightKeywords: (clipId: string) =>
    request<Clip>(`/api/studio/clips/${clipId}/subtitles/highlight-keywords`, { method: "POST" }),
  extractThumbnails: (projectId: string, timestampSec?: number) =>
    request<{ thumbnails: string[] }>(`/api/studio/projects/${projectId}/thumbnails`, {
      method: "POST",
      body: JSON.stringify(timestampSec !== undefined ? { timestampSec } : {}),
    }),
  importChatLog: (projectId: string, text: string) =>
    request<{ points: ChatActivityPoint[]; candidates: MomentCandidate[] }>(`/api/studio/projects/${projectId}/chat-log`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),

  // Project Management
  updateProjectMeta: (
    id: string,
    patch: Partial<{ tags: string[]; category: string; isFavorite: boolean; isArchived: boolean }>
  ) =>
    request<Project>(`/api/studio/projects/${id}/meta`, { method: "PATCH", body: JSON.stringify(patch) }),
  duplicateProject: (id: string) =>
    request<Project>(`/api/studio/projects/${id}/duplicate`, { method: "POST" }),
  getProjectHealth: (id: string) =>
    request<{
      sourceExists: boolean;
      duplicatePairs: Array<{ aId: string; bId: string; overlapPct: number }>;
      boringSpans: Array<{ startSec: number; endSec: number; durationSec: number; reason: string }>;
      safeZoneNotes: string[];
    }>(`/api/studio/projects/${id}/health`),
  listRevisions: (id: string) => request<ProjectRevision[]>(`/api/studio/projects/${id}/revisions`),
  createRevision: (id: string, label: string) =>
    request<ProjectRevision>(`/api/studio/projects/${id}/revisions`, {
      method: "POST",
      body: JSON.stringify({ label }),
    }),
  restoreRevision: (id: string, revId: string) =>
    request<{ ok: boolean }>(`/api/studio/projects/${id}/revisions/${revId}/restore`, { method: "POST" }),

  // Streamer Radar
  listStreamEvents: (streamerId: string) =>
    request<StreamEvent[]>(`/api/studio/streamers/${streamerId}/events`),
  checkStreamer: (streamerId: string) =>
    request<{ streamer: Streamer; event: StreamEvent }>(`/api/studio/streamers/${streamerId}/check`, {
      method: "POST",
    }),
  updateStreamerRadar: (
    streamerId: string,
    patch: Partial<{ priority: "high" | "normal" | "low"; status: "unknown" | "offline" | "live"; processedHours: number }>
  ) =>
    request<{ ok: boolean }>(`/api/studio/streamers/${streamerId}/radar`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  // Batch Studio
  listBatchRuns: () => request<BatchRun[]>("/api/studio/batch"),
  createBatchRun: (body: { name: string; projectIds: string[]; templateId: string | null }) =>
    request<BatchRun>("/api/studio/batch", { method: "POST", body: JSON.stringify(body) }),
  pauseBatchRun: (id: string) =>
    request<BatchRun>(`/api/studio/batch/${id}/pause`, { method: "POST" }),
  resumeBatchRun: (id: string) =>
    request<BatchRun>(`/api/studio/batch/${id}/resume`, { method: "POST" }),

  // AI Creative Assistant
  listAssistantMessages: (projectId: string) =>
    request<AssistantMessage[]>(`/api/studio/assistant/${projectId}`),
  sendAssistantMessage: (projectId: string, prompt: string) =>
    request<{ userMessage: AssistantMessage; assistantMessage: AssistantMessage }>(
      `/api/studio/assistant/${projectId}/chat`,
      { method: "POST", body: JSON.stringify({ prompt }) }
    ),
  executeAssistantAction: (projectId: string, action: AssistantAction) =>
    request<{ ok: boolean; message: string; clip?: Clip }>(
      `/api/studio/assistant/${projectId}/execute`,
      { method: "POST", body: JSON.stringify({ type: action.type, payload: action.payload }) }
    ),
};
