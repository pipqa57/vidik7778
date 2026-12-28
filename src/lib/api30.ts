import type {
  AutonomyLevel,
  CreatorToolDescriptor,
  CreatorToolRunResult,
  CreatorWorkflow,
  DirectorRun,
  EditPlan,
  EngineCapabilitiesReport,
  EngineProfileId,
  FactoryRun,
  GameProfile,
  GamingEvent,
  MultimodalReport,
  PublishItem,
  PublishPlatform,
  ViralAnalysis,
  WorkflowRun,
  WorkflowStepNode,
} from "../types/studio30";

async function req30<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api30 = {
  // AI Director
  listDirectorRuns: (projectId?: string) =>
    req30<DirectorRun[]>(projectId ? `/api/v3/director/runs?projectId=${encodeURIComponent(projectId)}` : "/api/v3/director/runs"),
  getDirectorRun: (id: string) => req30<DirectorRun>(`/api/v3/director/runs/${id}`),
  runDirector: (projectId: string, body: { autonomyLevel: AutonomyLevel; maxClips?: number; autoExport?: boolean }) =>
    req30<DirectorRun>(`/api/v3/projects/${projectId}/director/run`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  confirmDirectorRun: (id: string) =>
    req30<DirectorRun>(`/api/v3/director/runs/${id}/confirm`, { method: "POST" }),

  // Multimodal
  getMultimodal: (projectId: string) => req30<MultimodalReport | null>(`/api/v3/projects/${projectId}/multimodal`),
  runMultimodal: (projectId: string) =>
    req30<MultimodalReport>(`/api/v3/projects/${projectId}/multimodal`, { method: "POST" }),

  // Editing Director (reversible)
  listEditPlans: (projectId: string) => req30<EditPlan[]>(`/api/v3/projects/${projectId}/edit-plans`),
  generateEditPlans: (projectId: string) =>
    req30<EditPlan[]>(`/api/v3/projects/${projectId}/edit-plans/generate`, { method: "POST" }),
  applyEditPlan: (id: string) => req30<{ plan: EditPlan; clip: unknown }>(`/api/v3/edit-plans/${id}/apply`, { method: "POST" }),
  revertEditPlan: (id: string) => req30<{ plan: EditPlan }>(`/api/v3/edit-plans/${id}/revert`, { method: "POST" }),

  // Viral Intelligence 2.0
  listViral: (projectId: string) => req30<ViralAnalysis[]>(`/api/v3/projects/${projectId}/viral`),
  evaluateViral: (projectId: string) =>
    req30<ViralAnalysis[]>(`/api/v3/projects/${projectId}/viral/evaluate`, { method: "POST" }),

  // Gaming Intelligence
  listGameProfiles: () => req30<GameProfile[]>("/api/v3/gaming/profiles"),
  createGameProfile: (body: Omit<GameProfile, "id" | "slug" | "isBuiltin" | "createdAt">) =>
    req30<GameProfile>("/api/v3/gaming/profiles", { method: "POST", body: JSON.stringify(body) }),
  deleteGameProfile: (id: string) => req30<{ ok: boolean }>(`/api/v3/gaming/profiles/${id}`, { method: "DELETE" }),
  listGamingEvents: (projectId: string) => req30<GamingEvent[]>(`/api/v3/projects/${projectId}/gaming/events`),
  analyzeGaming: (projectId: string, profileId: string) =>
    req30<GamingEvent[]>(`/api/v3/projects/${projectId}/gaming/analyze`, {
      method: "POST",
      body: JSON.stringify({ profileId }),
    }),

  // Content Factory
  listFactoryRuns: (projectId?: string) =>
    req30<FactoryRun[]>(projectId ? `/api/v3/factory/runs?projectId=${encodeURIComponent(projectId)}` : "/api/v3/factory/runs"),
  runFactory: (projectId: string, config: FactoryRun["config"]) =>
    req30<FactoryRun>(`/api/v3/projects/${projectId}/factory/run`, {
      method: "POST",
      body: JSON.stringify(config),
    }),

  // Creator Workflows
  getWorkflowsState: () =>
    req30<{ workflows: CreatorWorkflow[]; runs: WorkflowRun[]; defaultSteps: WorkflowStepNode[] }>("/api/v3/workflows"),
  createWorkflow: (body: {
    name: string;
    description: string;
    triggerType: CreatorWorkflow["triggerType"];
    triggerConfig: Record<string, unknown>;
    steps: WorkflowStepNode[];
    enabled: boolean;
  }) => req30<CreatorWorkflow>("/api/v3/workflows", { method: "POST", body: JSON.stringify(body) }),
  deleteWorkflow: (id: string) => req30<{ ok: boolean }>(`/api/v3/workflows/${id}`, { method: "DELETE" }),
  runWorkflow: (id: string, projectId: string) =>
    req30<WorkflowRun>(`/api/v3/workflows/${id}/run`, {
      method: "POST",
      body: JSON.stringify({ projectId }),
    }),
  stopWorkflowRun: (runId: string) =>
    req30<WorkflowRun>(`/api/v3/workflow-runs/${runId}/stop`, { method: "POST" }),

  // Publishing Center
  listPublishItems: (projectId?: string) =>
    req30<PublishItem[]>(projectId ? `/api/v3/publishing?projectId=${encodeURIComponent(projectId)}` : "/api/v3/publishing"),
  createPublishDraft: (body: { projectId: string; clipId?: string | null; platform: PublishPlatform; coverUrl?: string | null }) =>
    req30<PublishItem>("/api/v3/publishing/draft", { method: "POST", body: JSON.stringify(body) }),
  updatePublishItem: (id: string, patch: Partial<PublishItem>) =>
    req30<PublishItem>(`/api/v3/publishing/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deletePublishItem: (id: string) => req30<{ ok: boolean }>(`/api/v3/publishing/${id}`, { method: "DELETE" }),

  // Engine & Windows Desktop
  getEngineCapabilities: (refresh = false) =>
    req30<
      EngineCapabilitiesReport & {
        profiles: Record<EngineProfileId, { label: string; desc: string; presetSpeed: string; crfOffset: number; preferGpu: boolean }>;
      }
    >(`/api/v3/engine/capabilities${refresh ? "?refresh=1" : ""}`),
  clearEngineCache: () => req30<{ removed: number }>("/api/v3/engine/cache/clear", { method: "POST" }),
  getDesktopBundle: () =>
    req30<{ files: Array<{ filename: string; language: string; description: string; content: string }> }>("/api/v3/desktop/bundle"),

  // 26 Creator Lab Tools
  getCreatorTools: () => req30<{ catalog: CreatorToolDescriptor[]; history: CreatorToolRunResult[] }>("/api/v3/tools"),
  runCreatorTool: (toolId: string, projectId: string | null, input: Record<string, unknown> = {}) =>
    req30<CreatorToolRunResult>(`/api/v3/tools/${toolId}/run`, {
      method: "POST",
      body: JSON.stringify({ projectId, input }),
    }),
};
