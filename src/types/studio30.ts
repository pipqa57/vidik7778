import type {
  AnalysisProfile,
  AspectRatio,
  ClipTimeline,
  CropLayout,
  SubtitleStyle,
} from "./studio";

// ---- 1. Autonomous AI Director ----
export type AutonomyLevel =
  | "analyze_only"
  | "suggest_edits"
  | "auto_confirm"
  | "fully_autonomous";

export type DirectorStageId =
  | "ingest"
  | "analyze_media"
  | "detect_topic"
  | "find_moments"
  | "score_potential"
  | "select_fragments"
  | "plan_structure"
  | "build_edit_plan"
  | "pick_styling"
  | "create_clips"
  | "verify_quality"
  | "deliver";

export interface DirectorStage {
  id: DirectorStageId;
  label: string;
  status: "pending" | "running" | "done" | "waiting_confirm" | "skipped" | "error";
  detail: string;
  source?: string;
  durationMs?: number;
}

export interface DirectorRun {
  id: string;
  projectId: string;
  autonomyLevel: AutonomyLevel;
  status: "queued" | "running" | "awaiting_confirmation" | "done" | "error" | "cancelled";
  topic: string;
  contentType: string;
  summary: string;
  sourcesUsed: string[];
  stages: DirectorStage[];
  selectedCandidateIds: string[];
  editPlanIds: string[];
  createdClipIds: string[];
  coverUrls: string[];
  publishItemIds: string[];
  verificationNotes: string[];
  errorText: string;
  elapsedMs: number;
  createdAt: string;
  updatedAt: string;
}

// ---- 2. Real Multimodal Intelligence ----
export interface MultimodalFrame {
  timestampSec: number;
  url: string;
  brightness: number;
  motionScore: number;
  caption?: string;
  eventTag?: string;
  emotion?: string;
}

export interface MultimodalReport {
  projectId: string;
  topic: string;
  contentType: string;
  moodSummary: string;
  themeShifts: Array<{ timestampSec: number; label: string; reason: string }>;
  emotions: Array<{ timestampSec: number; emotion: string; intensity: number; source: string }>;
  visualEvents: Array<{ timestampSec: number; label: string; confidence: number; source: string }>;
  humorPeaks: Array<{ timestampSec: number; reason: string; score: number }>;
  storyArcs: Array<{ startSec: number; endSec: number; title: string; completeness: number }>;
  frames: MultimodalFrame[];
  sources: Array<{
    name: string;
    kind: "model" | "signal" | "heuristic";
    available: boolean;
    used: boolean;
    note: string;
  }>;
  updatedAt: string;
}

// ---- 3. AI Editing Director (reversible plans) ----
export interface EditPlanAction {
  step: string;
  detail: string;
  appliedValue: string;
}

export interface EditPlan {
  id: string;
  projectId: string;
  clipId: string | null;
  candidateId: string | null;
  title: string;
  rationale: string[];
  actions: EditPlanAction[];
  hookText: string;
  recommendedAspect: AspectRatio;
  recommendedLayout: CropLayout;
  recommendedSubtitleStyle: SubtitleStyle;
  bgmAssetId: string | null;
  beforeTimeline: ClipTimeline | null;
  afterTimeline: ClipTimeline | null;
  status: "proposed" | "applied" | "reverted";
  source: string;
  createdAt: string;
}

// ---- 4. Viral Intelligence 2.0 ----
export interface ViralFactorScores {
  hookStrength: number;
  emotionalExpression: number;
  standaloneClarity: number;
  pacingDynamics: number;
  surpriseFactor: number;
  storyCompleteness: number;
  audioQuality: number;
  subtitleReadability: number;
  visualAppeal: number;
  durationFit: number;
}

export interface ViralAnalysis {
  id: string;
  projectId: string;
  candidateId: string | null;
  clipId: string | null;
  internalScore: number; // 0-100 internal quality rubric (NOT a view prediction)
  factors: ViralFactorScores;
  explanation: string;
  weaknesses: string[];
  recommendations: string[];
  altTitles: string[];
  coverConcepts: string[];
  source: string;
  createdAt: string;
}

// ---- 5. Gaming Intelligence ----
export interface GameProfile {
  id: string;
  name: string;
  slug: string;
  genre: string;
  chatKeywords: string[];
  audioSpikeDb: number;
  motionSensitivity: number;
  hudZones: Array<{ label: string; xPct: number; yPct: number; wPct: number; hPct: number }>;
  highlightDurationSec: number;
  recommendedLayout: CropLayout;
  isBuiltin: boolean;
  createdAt: string;
}

export interface GamingEvent {
  id: string;
  projectId: string;
  profileId: string;
  timestampSec: number;
  endSec: number;
  eventKind: "kill" | "victory" | "defeat" | "clutch" | "funny" | "reaction" | "spike" | "chat_burst";
  title: string;
  confidence: number;
  audioScore: number;
  motionScore: number;
  chatScore: number;
  source: string;
  createdAt: string;
}

// ---- 6. Creator Workflows ----
export type WorkflowStepKind =
  | "import"
  | "analyze"
  | "select_moments"
  | "edit_plan"
  | "subtitles"
  | "covers"
  | "export"
  | "prepare_publish";

export interface WorkflowStepNode {
  id: string;
  kind: WorkflowStepKind;
  label: string;
  enabled: boolean;
  retries: number;
  conditionMinScore?: number;
  params?: Record<string, string | number | boolean>;
}

export interface CreatorWorkflow {
  id: string;
  name: string;
  description: string;
  triggerType: "manual" | "on_import" | "scheduled" | "watch_folder";
  triggerConfig: {
    scheduleCron?: string;
    watchFolder?: string;
    minDurationSec?: number;
    profile?: AnalysisProfile;
  };
  steps: WorkflowStepNode[];
  isTemplate: boolean;
  enabled: boolean;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  projectId: string;
  status: "queued" | "running" | "stopped" | "done" | "error";
  currentStepIndex: number;
  logs: Array<{ stepId: string; status: string; message: string; ts: string }>;
  attempts: number;
  errorText: string;
  elapsedMs: number;
  createdAt: string;
  updatedAt: string;
}

// ---- 7. Publishing Center ----
export type PublishPlatform = "youtube_shorts" | "tiktok" | "instagram_reels" | "youtube_video";

export interface PublishCheckResult {
  passed: boolean;
  items: Array<{ label: string; ok: boolean; detail: string }>;
}

export interface PublishItem {
  id: string;
  projectId: string;
  clipId: string | null;
  platform: PublishPlatform;
  title: string;
  description: string;
  hashtags: string[];
  coverUrl: string | null;
  scheduledFor: string | null;
  status: "draft" | "ready" | "scheduled" | "manual_required" | "published" | "error";
  specCheck: PublishCheckResult;
  safeZoneCheck: PublishCheckResult;
  apiStatusNote: string;
  createdAt: string;
  updatedAt: string;
}

// ---- 8. Advanced Video Engine ----
export type EngineProfileId = "draft" | "balanced" | "quality" | "master" | "auto_gpu";

export interface HardwareEncoderProbe {
  name: string;
  family: "nvidia" | "intel" | "amd" | "vaapi" | "cpu";
  compiled: boolean;
  usable: boolean;
  reason: string;
}

export interface EngineCapabilitiesReport {
  cpuCount: number;
  totalMemMb: number;
  freeMemMb: number;
  loadAvg1m: number;
  uptimeSec: number;
  platform: string;
  ffmpegVersion: string;
  encoders: HardwareEncoderProbe[];
  recommendedEncoder: string;
  providers: {
    gemini: boolean;
    geminiVision: boolean;
    whisperLocal: boolean;
    ollama: boolean;
    openaiCompat: boolean;
    youtubeApi: boolean;
    tiktokApi: boolean;
    metaApi: boolean;
  };
  cacheEntries: number;
  cacheBytes: number;
  recoveredJobsCount: number;
}

// ---- 9. Content Factory ----
export interface FactoryReport {
  videosProcessed: number;
  momentsFound: number;
  clipsCreated: number;
  shortsCount: number;
  horizontalCount: number;
  podcastCount: number;
  subtitleVariantsCount: number;
  coversCount: number;
  publishDraftsCount: number;
  jobsCompleted: number;
  elapsedMs: number;
  errors: string[];
}

export interface FactoryRun {
  id: string;
  projectId: string;
  status: "running" | "done" | "error";
  config: {
    shortsCount: number;
    horizontalCount: number;
    podcastCount: number;
    subtitleVariants: SubtitleStyle[];
    autoCovers: boolean;
    autoPublishDrafts: boolean;
    autoExport: boolean;
  };
  report: FactoryReport;
  createdClipIds: string[];
  coverUrls: string[];
  publishItemIds: string[];
  createdAt: string;
  updatedAt: string;
}

// ---- 11. 26 Autonomous Creator Lab Tools ----
export interface CreatorToolDescriptor {
  id: string;
  number: number;
  category: "audio" | "video" | "subtitles" | "growth" | "ops";
  name: string;
  benefit: string;
  scenario: string;
  tech: string;
  requiresProject: boolean;
}

export interface CreatorToolRunResult {
  toolId: string;
  title: string;
  summary: string;
  source: string;
  data: Record<string, unknown>;
  executedAt: string;
}
