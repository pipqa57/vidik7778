export type AspectRatio = "9:16" | "16:9" | "1:1" | "4:5" | "custom";
export type ResolutionPreset = "480p" | "720p" | "1080p" | "1440p" | "4k";
export type VideoCodec = "h264" | "hevc" | "av1";
export type CropLayout =
  | "blur"
  | "center"
  | "fit"
  | "split"
  | "face_track"
  | "speaker_track"
  | "gaming_focus"
  | "dynamic_zoom"
  | "smart_reframe";
export type AnalysisProfile = "stream" | "podcast" | "video" | "highlight";
export type SubtitleStyle =
  | "karaoke"
  | "bold"
  | "clean"
  | "minimal"
  | "tiktok_viral"
  | "mrbeast"
  | "gaming"
  | "podcast"
  | "cinematic"
  | "off";
export type TransitionType = "none" | "fade" | "zoom" | "slide";

export type GeneratorMode =
  | "viral_shorts"
  | "gaming_highlights"
  | "podcast_clips"
  | "reaction_clips"
  | "storytelling"
  | "cinematic_moments"
  | "funny_moments"
  | "educational_clips"
  | "stream_highlights"
  | "minimal_editing";

export type NavSection =
  | "home"
  | "new-project"
  | "ai-director"
  | "content-factory"
  | "clip-generator"
  | "analysis"
  | "gaming"
  | "moments"
  | "editor"
  | "subtitles"
  | "audio-effects"
  | "creator-tools"
  | "templates"
  | "brand-kit"
  | "media-library"
  | "workflows"
  | "batch"
  | "publishing"
  | "export"
  | "projects"
  | "streamers"
  | "engine-desktop"
  | "settings";

export interface ScoreBreakdown {
  hook: number;
  energy: number;
  scene: number;
  pacing: number;
  completeness: number;
  semantic?: number;
  chat?: number;
}

export interface TimelineSegment {
  id: string;
  startSec: number;
  endSec: number;
  removed?: boolean;
  label?: string;
  speed?: number;
  reverse?: boolean;
  freezeFrameSec?: number;
}

export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  removed?: boolean;
  highlightWords?: string[];
  animation?: "pop" | "fade" | "slide" | "none";
}

export interface KeyframePoint {
  id: string;
  timeSec: number;
  zoom: number;
  panX: number;
  panY: number;
  opacity?: number;
  rotation?: number;
}

export interface ClipOverlay {
  id: string;
  type: "hook" | "badge" | "lower_third" | "watermark";
  text: string;
  startSec: number;
  endSec: number;
  yPct: number;
  color: string;
  bgColor: string;
  assetId?: string | null;
  opacity?: number;
}

export interface VideoEffectsConfig {
  brightness: number; // -0.5..0.5
  contrast: number; // 0.5..1.8
  saturation: number; // 0..2.0
  vignette: boolean;
  filmGrain: number; // 0..30
  blur: number; // 0..15
  sharpen: number; // 0..2
  rgbSplit: number; // 0..12
  chromaKeyEnabled: boolean;
  chromaKeyColor: string;
  chromaKeySimilarity: number;
  speed: number; // 0.5..2.0
  reverse: boolean;
  flashIntro: boolean;
  shakeIntensity: number; // 0..10
  hflip: boolean;
}

export interface AudioEffectsConfig {
  volume: number; // 0..2
  denoise: boolean;
  loudnorm: boolean;
  compressor: boolean;
  limiter: boolean;
  eqBass: number; // -12..12 dB
  eqMid: number; // -12..12 dB
  eqTreble: number; // -12..12 dB
  fadeInSec: number;
  fadeOutSec: number;
  musicAssetId: string | null;
  musicVolume: number; // 0..1
  autoDucking: boolean;
}

export interface ExportPreset {
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  fps: 24 | 25 | 30 | 50 | 60;
  codec: VideoCodec;
  crf: number;
  videoBitrateKbps?: number;
  audioCodec?: "aac" | "opus";
  audioBitrateKbps?: number;
  presetSpeed?: "ultrafast" | "veryfast" | "fast" | "medium" | "slow";
  loudnorm: boolean;
  denoise: boolean;
  platformPreset?: "tiktok" | "shorts" | "reels" | "youtube" | "universal";
}

export interface Template {
  id: string;
  name: string;
  description: string;
  aspect: AspectRatio;
  layout: CropLayout;
  subtitleStyle: SubtitleStyle;
  fontSize: number;
  primaryColor: string;
  accentColor: string;
  outlineColor: string;
  hookEnabled: boolean;
  hookBgColor: string;
  hookTextColor: string;
  safeZoneGuide: "shorts" | "reels" | "tiktok" | "none";
  transition: TransitionType;
  exportPreset: ExportPreset;
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MediaProbe {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  hasAudio: boolean;
  sizeBytes: number;
}

export interface SilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SceneChange {
  timeSec: number;
  score: number;
}

export interface ChatActivityPoint {
  timeSec: number;
  count: number;
  topEmotes: string[];
}

export interface Project {
  id: string;
  title: string;
  sourceType: "upload" | "url" | "sample";
  sourceRef: string;
  profile: AnalysisProfile;
  status: "created" | "analyzing" | "review" | "ready" | "error";
  stage: string;
  progress: number;
  errorText: string;
  templateId: string | null;
  targetAspect: AspectRatio;
  media: MediaProbe | null;
  hasProxy: boolean;
  waveformCount: number;
  filmstripCount: number;
  silenceIntervals: SilenceInterval[];
  sceneChanges: SceneChange[];
  candidateCount: number;
  clipCount: number;
  diskBytes: number;
  tags: string[];
  category: string;
  isFavorite: boolean;
  isArchived: boolean;
  hasChatLog: boolean;
  hasTranscript: boolean;
  brandKitId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MomentCandidate {
  id: string;
  projectId: string;
  title: string;
  hookSuggestion: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  score: number;
  breakdown: ScoreBreakdown;
  tags: string[];
  reason: string;
  speakerCount: number;
  selected: boolean;
  clipId: string | null;
  summary?: string;
  keywords?: string[];
  recommendedPlatform?: string;
  recommendedDurationSec?: number;
  analysisSource?: "gemini" | "ollama" | "local-signal";
  createdAt: string;
}

export interface ClipTimeline {
  segments: TimelineSegment[];
  subtitles: SubtitleCue[];
  overlays: ClipOverlay[];
  keyframes: KeyframePoint[];
  transitionIn: TransitionType;
  transitionOut: TransitionType;
  transitionDurationSec: number;
  aspect: AspectRatio;
  layout: CropLayout;
  subtitleStyle: SubtitleStyle;
  fontSize: number;
  primaryColor: string;
  accentColor: string;
  outlineColor: string;
  fontFamily?: string;
  subtitlePositionY?: number;
  hookEnabled: boolean;
  hookText: string;
  audioVolume: number;
  denoise: boolean;
  loudnorm: boolean;
  zoomDefault: number;
  effects?: VideoEffectsConfig;
  audio?: AudioEffectsConfig;
  brandKitId?: string | null;
  watermarkAssetId?: string | null;
  watermarkOpacity?: number;
}

export interface Clip {
  id: string;
  projectId: string;
  candidateId: string | null;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  templateId: string | null;
  status: "draft" | "exporting" | "exported" | "error";
  exportProgress: number;
  exportPreset: ExportPreset;
  timeline: ClipTimeline;
  outputSizeBytes: number;
  errorText: string;
  hasOutput: boolean;
  createdAt: string;
  updatedAt: string;
}

export type JobPool = "analysis" | "media" | "render";

export interface JobRecord {
  id: string;
  pool: JobPool;
  type: string;
  entityId: string;
  entityTitle: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  stage: string;
  progress: number;
  errorText: string;
  logs: string[];
  priority?: number;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface Streamer {
  id: string;
  name: string;
  platform: "youtube" | "twitch" | "vk" | "kick";
  url: string;
  profile: AnalysisProfile;
  templateId: string | null;
  autoMonitor: boolean;
  checkIntervalMin: number;
  lastCheckedAt: string | null;
  notes: string;
  priority?: "high" | "normal" | "low";
  status?: "unknown" | "offline" | "live";
  processedHours?: number;
  createdAt: string;
}

export interface StreamEvent {
  id: string;
  streamerId: string;
  title: string;
  eventType: "check" | "vod_found" | "live_detected" | "clip_created" | "error";
  summary: string;
  durationMin: number;
  createdAt: string;
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: "video" | "audio" | "image" | "logo" | "sfx" | "music" | "font";
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  tags: string[];
  isFavorite: boolean;
  createdAt: string;
}

export interface BrandKit {
  id: string;
  name: string;
  logoAssetId: string | null;
  watermarkOpacity: number;
  watermarkPosition: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  fontFamily: string;
  subtitleStyle: SubtitleStyle;
  introText: string;
  outroText: string;
  lowerThirdText: string;
  transition: TransitionType;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EffectPreset {
  id: string;
  name: string;
  category: "color" | "motion" | "audio" | "combo";
  description: string;
  videoEffects: Partial<VideoEffectsConfig>;
  audioEffects: Partial<AudioEffectsConfig>;
  isBuiltin: boolean;
  createdAt: string;
}

export interface AssistantAction {
  type:
    | "set_hook"
    | "update_title"
    | "apply_effect_preset"
    | "apply_subtitle_style"
    | "create_clips_top"
    | "trim_silences"
    | "apply_brand_kit";
  label: string;
  payload: Record<string, string | number | boolean>;
}

export interface AssistantMessage {
  id: string;
  projectId: string;
  role: "user" | "assistant";
  content: string;
  source: "gemini" | "ollama" | "local-heuristic" | "user";
  actions: AssistantAction[];
  createdAt: string;
}

export interface ProjectRevision {
  id: string;
  projectId: string;
  label: string;
  clipCount: number;
  candidateCount: number;
  createdAt: string;
}

export interface BatchRun {
  id: string;
  name: string;
  projectIds: string[];
  templateId: string | null;
  status: "idle" | "running" | "paused" | "done" | "error";
  totalItems: number;
  completedItems: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudioCapabilities {
  ffmpegVersion: string;
  codecs: {
    h264: boolean;
    hevc: boolean;
    av1: boolean;
    vp9: boolean;
  };
  filters: {
    drawtext: boolean;
    ass: boolean;
    silencedetect: boolean;
    scdet: boolean;
    astats: boolean;
    loudnorm: boolean;
    afftdn: boolean;
    xfade: boolean;
    gblur: boolean;
    acompressor?: boolean;
    alimiter?: boolean;
    rgbashift?: boolean;
    chromakey?: boolean;
    vignette?: boolean;
    noise?: boolean;
    sidechaincompress?: boolean;
  };
  aiProviders: {
    localHeuristic: boolean;
    ollamaConfigured: boolean;
    ollamaModel: string | null;
    customLlmConfigured: boolean;
    geminiConfigured: boolean;
    telegramConfigured?: boolean;
  };
}

export interface StudioSettings {
  defaultAspect: AspectRatio;
  defaultResolution: ResolutionPreset;
  defaultFps: 24 | 25 | 30 | 50 | 60;
  defaultCodec: VideoCodec;
  defaultCrf: number;
  proxyEnabled: boolean;
  autosaveEnabled: boolean;
  autosaveIntervalSec: number;
  snappingEnabled: boolean;
  defaultLoudnorm: boolean;
  defaultDenoise: boolean;
  aiMode: "local" | "ollama" | "custom" | "gemini";
  aiLanguage: "ru" | "en";
  maxCacheGb: number;
}

export interface CacheStats {
  totalBytes: number;
  uploadsBytes: number;
  proxiesBytes: number;
  exportsBytes: number;
  artifactsBytes: number;
  mediaLibraryBytes?: number;
  fileCount: number;
}

export interface ProjectDetailResponse {
  project: Project;
  waveform: number[];
  filmstrip: string[];
  candidates: MomentCandidate[];
  clips: Clip[];
  jobs: JobRecord[];
  thumbnails?: string[];
  chatActivity?: ChatActivityPoint[];
  transcript?: SubtitleCue[];
}

export interface GlobalSearchResult {
  projects: Array<{ id: string; title: string; status: string }>;
  clips: Array<{ id: string; projectId: string; title: string; status: string }>;
  candidates: Array<{ id: string; projectId: string; title: string; score: number }>;
  templates: Array<{ id: string; name: string; aspect: string }>;
  streamers: Array<{ id: string; name: string; platform: string }>;
  mediaAssets: Array<{ id: string; name: string; kind: string }>;
}

export const DEFAULT_VIDEO_EFFECTS: VideoEffectsConfig = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  vignette: false,
  filmGrain: 0,
  blur: 0,
  sharpen: 0,
  rgbSplit: 0,
  chromaKeyEnabled: false,
  chromaKeyColor: "#00FF00",
  chromaKeySimilarity: 0.25,
  speed: 1,
  reverse: false,
  flashIntro: false,
  shakeIntensity: 0,
  hflip: false,
};

export const DEFAULT_AUDIO_EFFECTS: AudioEffectsConfig = {
  volume: 1,
  denoise: false,
  loudnorm: true,
  compressor: false,
  limiter: true,
  eqBass: 0,
  eqMid: 0,
  eqTreble: 0,
  fadeInSec: 0.08,
  fadeOutSec: 0.14,
  musicAssetId: null,
  musicVolume: 0.2,
  autoDucking: true,
};
