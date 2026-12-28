import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import {
  buildInitialSubtitlesFromCandidate,
  enrichCandidatesSemantically,
  extractKeywords,
  runCreativeAssistant,
  transcribeAudioFile,
} from "../ai.ts";
import { db } from "../db.ts";
import { db25 } from "../db25.ts";
import { eventBus } from "../events.ts";
import {
  analyzeProjectHealth,
  exportSubtitlesToFormat,
  extractAudioForTranscription,
  extractThumbnails,
  getThumbnailFilePath,
  parseChatLogText,
} from "../mediaTools.ts";
import {
  DATA_ROOT,
  MEDIA_LIB_DIR,
  resolveSafePath,
  safeUnlink,
  sanitizeId,
} from "../paths.ts";
import type {
  AnalysisProfile,
  AspectRatio,
  ClipTimeline,
  CropLayout,
  ExportPreset,
  GeneratorMode,
  MediaAsset,
  SubtitleStyle,
  TransitionType,
} from "../../src/types/studio.ts";
import { DEFAULT_AUDIO_EFFECTS, DEFAULT_VIDEO_EFFECTS } from "../../src/types/studio.ts";

const ALLOWED_MEDIA_EXT = new Set([
  ".mp4", ".mov", ".webm", ".mkv",
  ".mp3", ".wav", ".ogg", ".m4a",
  ".png", ".jpg", ".jpeg", ".webp",
  ".ttf", ".otf", ".woff2",
]);

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(MEDIA_LIB_DIR, { recursive: true });
      cb(null, MEDIA_LIB_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_MEDIA_EXT.has(ext) ? ext : ".bin";
      cb(null, `asset_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${safeExt}`);
    },
  }),
  limits: { fileSize: 120 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_MEDIA_EXT.has(ext)) {
      cb(new Error("Неподдерживаемый формат файла медиатеки"));
      return;
    }
    cb(null, true);
  },
});

const MODE_PRESETS: Record<
  GeneratorMode,
  { layout: CropLayout; subtitleStyle: SubtitleStyle; transition: TransitionType; speed: number; targetDur: number; label: string }
> = {
  viral_shorts: { layout: "blur", subtitleStyle: "tiktok_viral", transition: "zoom", speed: 1.05, targetDur: 18, label: "Viral Shorts" },
  gaming_highlights: { layout: "gaming_focus", subtitleStyle: "gaming", transition: "zoom", speed: 1.08, targetDur: 16, label: "Gaming Highlights" },
  podcast_clips: { layout: "speaker_track", subtitleStyle: "podcast", transition: "fade", speed: 1, targetDur: 28, label: "Podcast Clips" },
  reaction_clips: { layout: "face_track", subtitleStyle: "mrbeast", transition: "zoom", speed: 1.04, targetDur: 15, label: "Reaction Clips" },
  storytelling: { layout: "center", subtitleStyle: "clean", transition: "fade", speed: 1, targetDur: 34, label: "Storytelling" },
  cinematic_moments: { layout: "fit", subtitleStyle: "cinematic", transition: "fade", speed: 0.95, targetDur: 24, label: "Cinematic Moments" },
  funny_moments: { layout: "dynamic_zoom", subtitleStyle: "mrbeast", transition: "zoom", speed: 1.06, targetDur: 14, label: "Funny Moments" },
  educational_clips: { layout: "center", subtitleStyle: "bold", transition: "fade", speed: 1, targetDur: 26, label: "Educational Clips" },
  stream_highlights: { layout: "split", subtitleStyle: "gaming", transition: "zoom", speed: 1.05, targetDur: 18, label: "Stream Highlights" },
  minimal_editing: { layout: "center", subtitleStyle: "minimal", transition: "none", speed: 1, targetDur: 20, label: "Minimal Editing" },
};

export const studioRouter = Router();

// ---- Global Search ----
studioRouter.get("/global-search", (req, res) => {
  const q = String(req.query.q || "").slice(0, 80);
  res.json(db25.globalSearch(q));
});

// ---- Media Library ----
studioRouter.get("/media-library", (_req, res) => {
  res.json(db25.listMediaAssets());
});

studioRouter.post("/media-library/upload", (req, res) => {
  mediaUpload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || "Ошибка загрузки файла" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Файл не передан" });
      return;
    }
    const rawKind = String(req.body.kind || "");
    const ext = path.extname(file.originalname || "").toLowerCase();
    let kind: MediaAsset["kind"] = "image";
    if (["video", "audio", "image", "logo", "sfx", "music", "font"].includes(rawKind)) {
      kind = rawKind as MediaAsset["kind"];
    } else if ([".mp4", ".mov", ".webm", ".mkv"].includes(ext)) kind = "video";
    else if ([".mp3", ".wav", ".ogg", ".m4a"].includes(ext)) kind = "music";
    else if ([".ttf", ".otf", ".woff2"].includes(ext)) kind = "font";
    else kind = "image";

    const tags = String(req.body.tags || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);

    const asset = db25.createMediaAsset({
      name: String(req.body.name || file.originalname || "asset").slice(0, 100),
      kind,
      mimeType: file.mimetype || "application/octet-stream",
      filePath: file.path,
      sizeBytes: file.size,
      tags,
    });
    res.status(201).json(asset);
  });
});

studioRouter.get("/media-library/:id/file", (req, res) => {
  try {
    const asset = db25.getMediaAssetRaw(sanitizeId(req.params.id));
    if (!asset || !fs.existsSync(asset.filePath)) {
      res.status(404).end();
      return;
    }
    const target = path.resolve(asset.filePath);
    if (!target.startsWith(path.resolve(DATA_ROOT) + path.sep)) {
      res.status(403).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});

studioRouter.patch("/media-library/:id", (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(100).optional(),
    kind: z.enum(["video", "audio", "image", "logo", "sfx", "music", "font"]).optional(),
    tags: z.array(z.string().max(30)).max(10).optional(),
    isFavorite: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные данные ресурса" });
    return;
  }
  try {
    const updated = db25.updateMediaAsset(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Ресурс не найден" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

studioRouter.delete("/media-library/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const asset = db25.getMediaAssetRaw(id);
    if (!asset) {
      res.status(404).json({ error: "Ресурс не найден" });
      return;
    }
    safeUnlink(asset.filePath);
    db25.deleteMediaAsset(id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Ошибка удаления" });
  }
});

// ---- Brand Kits ----
const brandKitSchema = z.object({
  name: z.string().min(1).max(80),
  logoAssetId: z.string().nullable().optional(),
  watermarkOpacity: z.number().min(0.05).max(1).default(0.75),
  watermarkPosition: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]).default("top-right"),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#FFFFFF"),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#4DA8FF"),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0E1520"),
  fontFamily: z.string().min(1).max(60).default("DejaVu Sans"),
  subtitleStyle: z.enum([
    "karaoke", "bold", "clean", "minimal",
    "tiktok_viral", "mrbeast", "gaming", "podcast", "cinematic", "off",
  ]).default("tiktok_viral"),
  introText: z.string().max(120).default(""),
  outroText: z.string().max(120).default(""),
  lowerThirdText: z.string().max(120).default(""),
  transition: z.enum(["none", "fade", "zoom", "slide"]).default("fade"),
  isDefault: z.boolean().default(false),
});

studioRouter.get("/brand-kits", (_req, res) => {
  res.json(db25.listBrandKits());
});

studioRouter.post("/brand-kits", (req, res) => {
  const parsed = brandKitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Проверьте параметры бренд-кита" });
    return;
  }
  const bk = db25.createBrandKit({ ...parsed.data, logoAssetId: parsed.data.logoAssetId ?? null });
  res.status(201).json(bk);
});

studioRouter.patch("/brand-kits/:id", (req, res) => {
  const parsed = brandKitSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные данные бренд-кита" });
    return;
  }
  try {
    const updated = db25.updateBrandKit(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Бренд-кит не найден" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

studioRouter.delete("/brand-kits/:id", (req, res) => {
  try {
    const ok = db25.deleteBrandKit(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "Ошибка удаления" });
  }
});

studioRouter.post("/projects/:id/apply-brand-kit", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const kitId = sanitizeId(String(req.body.brandKitId || ""));
    const kit = db25.getBrandKit(kitId);
    if (!kit) {
      res.status(404).json({ error: "Бренд-кит не найден" });
      return;
    }
    db25.updateProjectMeta(projectId, { brandKitId: kit.id });
    const clips = db.listClips(projectId);
    for (const c of clips) {
      const nextTimeline: ClipTimeline = {
        ...c.timeline,
        primaryColor: kit.primaryColor,
        accentColor: kit.accentColor,
        fontFamily: kit.fontFamily,
        subtitleStyle: kit.subtitleStyle,
        transitionIn: kit.transition,
        transitionOut: kit.transition,
        brandKitId: kit.id,
        watermarkAssetId: kit.logoAssetId,
        watermarkOpacity: kit.watermarkOpacity,
      };
      const upd = db.updateClip(c.id, { timeline: nextTimeline });
      if (upd) eventBus.emit("clip_updated", upd);
    }
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);
    res.json({ ok: true, updatedClips: clips.length });
  } catch {
    res.status(400).json({ error: "Не удалось применить бренд-кит" });
  }
});

// ---- Effect Presets ----
studioRouter.get("/effect-presets", (_req, res) => {
  res.json(db25.listEffectPresets());
});

studioRouter.post("/effect-presets", (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    category: z.enum(["color", "motion", "audio", "combo"]).default("combo"),
    description: z.string().max(240).default(""),
    videoEffects: z.record(z.unknown()).default({}),
    audioEffects: z.record(z.unknown()).default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные данные пресета эффектов" });
    return;
  }
  res.status(201).json(
    db25.createEffectPreset({
      name: parsed.data.name,
      category: parsed.data.category,
      description: parsed.data.description,
      videoEffects: parsed.data.videoEffects as never,
      audioEffects: parsed.data.audioEffects as never,
    })
  );
});

studioRouter.delete("/effect-presets/:id", (req, res) => {
  try {
    const ok = db25.deleteEffectPreset(sanitizeId(req.params.id));
    if (!ok) {
      res.status(400).json({ error: "Встроенные пресеты нельзя удалять" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Ошибка удаления пресета" });
  }
});

// ---- AI Clip Generator (10 modes + variants) ----
studioRouter.post("/projects/:id/generate-clips", (req, res) => {
  const schema = z.object({
    mode: z.enum([
      "viral_shorts", "gaming_highlights", "podcast_clips", "reaction_clips",
      "storytelling", "cinematic_moments", "funny_moments", "educational_clips",
      "stream_highlights", "minimal_editing",
    ]),
    count: z.number().min(1).max(12).default(3),
    variantsPerMoment: z.number().min(1).max(2).default(1),
    targetDurationSec: z.number().min(8).max(90).default(18),
    aspect: z.enum(["9:16", "16:9", "1:1", "4:5", "custom"]).default("9:16"),
    subtitleStyle: z.enum([
      "karaoke", "bold", "clean", "minimal",
      "tiktok_viral", "mrbeast", "gaming", "podcast", "cinematic", "off",
    ]).optional(),
    effectIntensity: z.enum(["none", "light", "medium", "strong"]).default("medium"),
    platform: z.enum(["tiktok", "shorts", "reels", "youtube", "universal"]).default("shorts"),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры генератора клипов" });
    return;
  }

  try {
    const projectId = sanitizeId(req.params.id);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    if (candidates.length === 0) {
      res.status(400).json({ error: "Сначала выполните анализ проекта, чтобы найти моменты" });
      return;
    }

    const modeCfg = MODE_PRESETS[parsed.data.mode];
    const subStyle = parsed.data.subtitleStyle || modeCfg.subtitleStyle;
    const fxScale =
      parsed.data.effectIntensity === "none" ? 0
      : parsed.data.effectIntensity === "light" ? 0.5
      : parsed.data.effectIntensity === "strong" ? 1.35 : 1;
    const projectTranscript = db25.getProjectTranscript(projectId);
    const picked = candidates.slice(0, parsed.data.count);
    const createdClips = [];

    for (const cand of picked) {
      for (let v = 0; v < parsed.data.variantsPerMoment; v++) {
        const isAlt = v > 0;
        const maxDur = project.media?.durationSec || cand.endSec;
        const targetLen = isAlt ? Math.max(8, parsed.data.targetDurationSec * 0.75) : parsed.data.targetDurationSec;
        const startSec = cand.startSec;
        const endSec = Number(Math.min(maxDur, startSec + Math.min(cand.durationSec, Math.max(8, targetLen))).toFixed(2));
        if (endSec <= startSec + 1) continue;

        const matchingTranscript = projectTranscript.filter(
          (t) => t.endSec >= startSec && t.startSec <= endSec
        );
        const cues =
          matchingTranscript.length > 0
            ? matchingTranscript
            : buildInitialSubtitlesFromCandidate(cand);

        const exportPreset: ExportPreset = {
          aspect: parsed.data.aspect,
          resolution: "1080p",
          fps: parsed.data.mode === "gaming_highlights" ? 60 : 30,
          codec: "h264",
          crf: 21,
          loudnorm: true,
          denoise: parsed.data.mode === "podcast_clips",
          platformPreset: parsed.data.platform,
        };

        const timeline: ClipTimeline = {
          segments: [{ id: `seg_${cand.id}_${v}`, startSec, endSec, removed: false, label: cand.title }],
          subtitles: cues,
          overlays: [
            {
              id: `ov_${cand.id}_${v}_hook`,
              type: "hook",
              text: isAlt ? `Вариант B · ${cand.title}` : cand.hookSuggestion || cand.title,
              startSec,
              endSec: Math.min(endSec, startSec + 3.2),
              yPct: 14,
              color: "#FFFFFF",
              bgColor: "#0A0F17",
            },
          ],
          keyframes: [{ id: `kf_${cand.id}_${v}_0`, timeSec: startSec, zoom: isAlt ? 1.12 : 1, panX: 0, panY: 0 }],
          transitionIn: isAlt ? "fade" : modeCfg.transition,
          transitionOut: modeCfg.transition,
          transitionDurationSec: 0.3,
          aspect: parsed.data.aspect,
          layout: isAlt ? "center" : modeCfg.layout,
          subtitleStyle: isAlt ? "bold" : subStyle,
          fontSize: parsed.data.aspect === "16:9" ? 46 : 60,
          primaryColor: "#FFFFFF",
          accentColor: parsed.data.mode === "gaming_highlights" ? "#5BCB8B" : "#4DA8FF",
          outlineColor: "#000000",
          hookEnabled: parsed.data.mode !== "minimal_editing",
          hookText: cand.hookSuggestion || cand.title,
          audioVolume: 1,
          denoise: exportPreset.denoise,
          loudnorm: true,
          zoomDefault: isAlt ? 1.12 : 1,
          effects: {
            ...DEFAULT_VIDEO_EFFECTS,
            contrast: Number((1 + 0.08 * fxScale).toFixed(2)),
            saturation: Number((1 + 0.12 * fxScale).toFixed(2)),
            sharpen: Number((0.4 * fxScale).toFixed(2)),
            speed: fxScale > 0 ? modeCfg.speed : 1,
            flashIntro: parsed.data.effectIntensity === "strong",
            vignette: parsed.data.mode === "cinematic_moments",
          },
          audio: {
            ...DEFAULT_AUDIO_EFFECTS,
            denoise: exportPreset.denoise,
            compressor: parsed.data.mode === "podcast_clips" || parsed.data.effectIntensity !== "none",
            loudnorm: true,
            limiter: true,
          },
        };

        const title = isAlt
          ? `${cand.title} · ${modeCfg.label} (B)`
          : `${cand.title} · ${modeCfg.label}`;
        const clip = db.createClip({
          projectId,
          candidateId: cand.id,
          title,
          startSec,
          endSec,
          templateId: null,
          exportPreset,
          timeline,
        });
        if (v === 0) db.updateCandidate(cand.id, { clipId: clip.id });
        createdClips.push(clip);
        eventBus.emit("clip_updated", clip);
      }
    }

    db25.createRevision(projectId, `AI-генератор: ${modeCfg.label} (${createdClips.length} клипов)`);
    eventBus.emit("candidates_updated", { projectId, candidates: db.listCandidates(projectId) });
    res.status(201).json({ clips: createdClips });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка генерации клипов" });
  }
});

// ---- AI Video Intelligence: Semantic Enrichment ----
studioRouter.post("/projects/:id/enrich", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    const transcript = db25.getProjectTranscript(projectId);
    const chatPoints = db25.getProjectChatLog(projectId);
    const chatSummary =
      chatPoints.length > 0
        ? `Пики чата на ${chatPoints.slice(0, 5).map((p) => `${p.timeSec}s (${p.count} сообщ.)`).join(", ")}`
        : "";

    const result = await enrichCandidatesSemantically(project, candidates, transcript, chatSummary);
    for (const item of result.enriched) {
      db25.updateCandidateEnrichment(item.id, {
        summary: item.summary,
        keywords: item.keywords,
        recommendedPlatform: item.recommendedPlatform,
        recommendedDurationSec: item.recommendedDurationSec,
        hookSuggestion: item.hookSuggestion,
        analysisSource: item.analysisSource,
      });
    }
    const updated = db.listCandidates(projectId);
    eventBus.emit("candidates_updated", { projectId, candidates: updated });
    res.json({ candidates: updated, source: result.source });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка обогащения моментов" });
  }
});

// ---- Real Audio Transcription (Gemini 3.5 Transcribe) ----
studioRouter.post("/projects/:id/transcribe", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(projectId);
    if (!raw || !raw.sourcePath || !fs.existsSync(raw.sourcePath)) {
      res.status(404).json({ error: "Исходное видео не найдено" });
      return;
    }
    const settings = db.getSettings();
    const audioPath = await extractAudioForTranscription(
      raw.sourcePath,
      projectId,
      raw.media?.durationSec || 120
    );
    try {
      const result = await transcribeAudioFile(audioPath, raw.media?.durationSec || 42, settings.aiLanguage);
      db25.saveProjectTranscript(projectId, result.cues);
      res.json(result);
    } finally {
      safeUnlink(audioPath);
    }
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка транскрибации аудио" });
  }
});

// ---- Subtitle Export (.srt / .vtt / .ass) ----
studioRouter.get("/clips/:id/subtitles/export", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "Клип не найден" });
      return;
    }
    const fmt = ["srt", "vtt", "ass"].includes(String(req.query.format))
      ? (String(req.query.format) as "srt" | "vtt" | "ass")
      : "srt";
    const content = exportSubtitlesToFormat(clip.timeline.subtitles || [], fmt, {
      baseStartSec: clip.startSec,
      fontSize: clip.timeline.fontSize,
      primaryColor: clip.timeline.primaryColor,
      accentColor: clip.timeline.accentColor,
    });
    const asciiName = clip.title.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").slice(0, 40) || clip.id;
    const utf8Name = encodeURIComponent(`${clip.title.slice(0, 50)}.${fmt}`);
    const mime = fmt === "vtt" ? "text/vtt" : "text/plain";
    res.setHeader("Content-Type", `${mime}; charset=utf-8`);
    res.setHeader("Content-Disposition", `attachment; filename="${asciiName}.${fmt}"; filename*=UTF-8''${utf8Name}`);
    res.send(content);
  } catch {
    res.status(400).json({ error: "Ошибка экспорта субтитров" });
  }
});

studioRouter.post("/clips/:id/subtitles/highlight-keywords", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "Клип не найден" });
      return;
    }
    const nextSubs = (clip.timeline.subtitles || []).map((cue) => ({
      ...cue,
      highlightWords: extractKeywords(cue.text),
    }));
    const updated = db.updateClip(clip.id, {
      timeline: { ...clip.timeline, subtitles: nextSubs },
    });
    if (updated) eventBus.emit("clip_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Ошибка выделения ключевых слов" });
  }
});

// ---- Thumbnails / Cover Generator ----
studioRouter.post("/projects/:id/thumbnails", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(projectId);
    if (!raw || !raw.sourcePath || !fs.existsSync(raw.sourcePath)) {
      res.status(404).json({ error: "Исходное видео не найдено" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    const dur = raw.media?.durationSec || 30;
    const customTs = Number(req.body?.timestampSec);
    const timestamps = Number.isFinite(customTs) && customTs >= 0
      ? [Math.min(dur - 0.2, customTs)]
      : candidates.length > 0
        ? candidates.slice(0, 4).map((c) => Math.min(dur - 0.2, c.startSec + Math.min(2, c.durationSec * 0.25)))
        : [dur * 0.15, dur * 0.4, dur * 0.65, dur * 0.85];

    const files = await extractThumbnails(raw.sourcePath, projectId, timestamps);
    db25.saveProjectThumbnails(projectId, files);
    res.json({
      thumbnails: files.map((f) => `/api/studio/projects/${projectId}/thumbnails/${encodeURIComponent(f)}`),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка извлечения обложек" });
  }
});

studioRouter.get("/projects/:id/thumbnails/:filename", (req, res) => {
  try {
    const target = getThumbnailFilePath(sanitizeId(req.params.id), String(req.params.filename || ""));
    if (!fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});

// ---- Chat Log Import & Signal Merge ----
studioRouter.post("/projects/:id/chat-log", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const rawText = String(req.body.text || "");
    if (!rawText.trim()) {
      res.status(400).json({ error: "Вставьте текст или JSON чата стрима" });
      return;
    }
    const points = parseChatLogText(rawText);
    if (points.length === 0) {
      res.status(400).json({ error: "Не удалось распознать таймкоды чата (формат [MM:SS] или Twitch JSON)" });
      return;
    }
    db25.saveProjectChatLog(projectId, points);

    // Boost candidate scores using real chat activity density
    const maxCount = Math.max(...points.map((p) => p.count), 1);
    const candidates = db.listCandidates(projectId);
    for (const c of candidates) {
      const local = points.filter((p) => p.timeSec >= c.startSec - 5 && p.timeSec <= c.endSec + 5);
      const chatScore =
        local.length > 0
          ? Math.min(100, Math.round((local.reduce((a, b) => a + b.count, 0) / (maxCount * local.length)) * 100))
          : 0;
      const mergedScore = Math.min(99, Math.round(c.score * 0.78 + chatScore * 0.22));
      db25.updateCandidateEnrichment(c.id, {
        score: mergedScore,
        breakdown: { ...c.breakdown, chat: chatScore },
      });
    }
    const updated = db.listCandidates(projectId);
    eventBus.emit("candidates_updated", { projectId, candidates: updated });
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);
    res.json({ points, candidates: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка импорта чата" });
  }
});

// ---- Project Management (Meta, Duplicate, Backup, Health, Revisions) ----
studioRouter.patch("/projects/:id/meta", (req, res) => {
  const schema = z.object({
    tags: z.array(z.string().max(32)).max(12).optional(),
    category: z.string().max(40).optional(),
    isFavorite: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    brandKitId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные метаданные проекта" });
    return;
  }
  try {
    const id = sanitizeId(req.params.id);
    db25.updateProjectMeta(id, parsed.data);
    const updated = db.getProject(id);
    if (!updated) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    eventBus.emit("project_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Ошибка обновления метаданных" });
  }
});

studioRouter.post("/projects/:id/duplicate", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const copy = db.createProject({
      title: `${raw.title} (копия)`,
      sourceType: raw.sourceType,
      sourceRef: raw.sourceRef,
      sourcePath: raw.sourcePath,
      profile: raw.profile,
      templateId: raw.templateId,
      targetAspect: raw.targetAspect,
      media: raw.media,
      diskBytes: 0,
    });
    db.updateProject(copy.id, {
      status: raw.status,
      stage: raw.stage,
      progress: raw.progress,
      waveform: JSON.parse(raw.waveformJson || "[]"),
      silenceIntervals: raw.silenceIntervals,
      sceneChanges: raw.sceneChanges,
    });
    const cands = db.listCandidates(id);
    db.replaceCandidates(
      copy.id,
      cands.map(({ id: _id, projectId: _pid, clipId: _cid, createdAt: _ca, ...rest }) => rest)
    );
    res.status(201).json(db.getProject(copy.id));
  } catch {
    res.status(400).json({ error: "Не удалось дублировать проект" });
  }
});

studioRouter.get("/projects/:id/health", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const health = analyzeProjectHealth(
      db.listCandidates(id),
      raw.silenceIntervals,
      JSON.parse(raw.waveformJson || "[]"),
      raw.media?.durationSec || 0,
      Boolean(raw.sourcePath && fs.existsSync(raw.sourcePath))
    );
    res.json(health);
  } catch {
    res.status(400).json({ error: "Ошибка проверки здоровья проекта" });
  }
});

studioRouter.get("/projects/:id/revisions", (req, res) => {
  try {
    res.json(db25.listRevisions(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Ошибка получения истории версий" });
  }
});

studioRouter.post("/projects/:id/revisions", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const label = String(req.body.label || `Снимок ${new Date().toLocaleTimeString("ru-RU")}`).slice(0, 80);
    res.status(201).json(db25.createRevision(id, label));
  } catch {
    res.status(400).json({ error: "Ошибка создания снимка" });
  }
});

studioRouter.post("/projects/:id/revisions/:revId/restore", (req, res) => {
  try {
    const ok = db25.restoreRevision(sanitizeId(req.params.id), sanitizeId(req.params.revId));
    if (!ok) {
      res.status(404).json({ error: "Снимок не найден" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Ошибка восстановления снимка" });
  }
});

studioRouter.get("/projects/:id/export-json", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const project = db.getProject(id);
    if (!project) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const payload = {
      format: "bocut-studio-2.5",
      exportedAt: new Date().toISOString(),
      project,
      candidates: db.listCandidates(id),
      clips: db.listClips(id),
      transcript: db25.getProjectTranscript(id),
    };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${id}.bocut.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch {
    res.status(400).json({ error: "Ошибка экспорта проекта" });
  }
});

// ---- Streamer Radar Extensions ----
studioRouter.get("/streamers/:id/events", (req, res) => {
  try {
    res.json(db25.listStreamEvents(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки истории стримов" });
  }
});

studioRouter.post("/streamers/:id/check", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const list = db.listStreamers();
    const s = list.find((x) => x.id === id);
    if (!s) {
      res.status(404).json({ error: "Стример не найден" });
      return;
    }
    const ts = new Date().toISOString();
    db.updateStreamer(id, { lastCheckedAt: ts });
    const ev = db25.addStreamEvent({
      streamerId: id,
      title: `Проверка канала ${s.name}`,
      eventType: "check",
      summary: "Выполнена ручная проверка. Фоновый yt-dlp сбор недоступен в облачной веб-среде — загрузите запись локально.",
      durationMin: 0,
    });
    res.json({ streamer: db.listStreamers().find((x) => x.id === id), event: ev });
  } catch {
    res.status(400).json({ error: "Ошибка проверки стримера" });
  }
});

studioRouter.patch("/streamers/:id/radar", (req, res) => {
  const schema = z.object({
    priority: z.enum(["high", "normal", "low"]).optional(),
    status: z.enum(["unknown", "offline", "live"]).optional(),
    processedHours: z.number().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры радара" });
    return;
  }
  try {
    db25.updateStreamerRadarMeta(sanitizeId(req.params.id), parsed.data);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Ошибка обновления радара" });
  }
});

// ---- Batch Studio ----
studioRouter.get("/batch", (_req, res) => {
  res.json(db25.listBatchRuns());
});

studioRouter.post("/batch", (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    projectIds: z.array(z.string().min(1)).min(1),
    templateId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Выберите хотя бы один проект" });
    return;
  }
  const tpl = parsed.data.templateId ? db.getTemplate(parsed.data.templateId) : null;
  let completed = 0;
  for (const pid of parsed.data.projectIds) {
    try {
      const safePid = sanitizeId(pid);
      if (tpl) {
        db.updateProject(safePid, { templateId: tpl.id, targetAspect: tpl.aspect as AspectRatio });
      }
      completed += 1;
    } catch {
      /* skip invalid */
    }
  }
  const run = db25.createBatchRun({
    name: parsed.data.name,
    projectIds: parsed.data.projectIds,
    templateId: parsed.data.templateId ?? null,
  });
  const done = db25.updateBatchRun(run.id, { status: "done", completedItems: completed });
  res.status(201).json(done || run);
});

studioRouter.post("/batch/:id/pause", (req, res) => {
  try {
    res.json(db25.updateBatchRun(sanitizeId(req.params.id), { status: "paused" }));
  } catch {
    res.status(400).json({ error: "Ошибка паузы" });
  }
});

studioRouter.post("/batch/:id/resume", (req, res) => {
  try {
    res.json(db25.updateBatchRun(sanitizeId(req.params.id), { status: "running" }));
  } catch {
    res.status(400).json({ error: "Ошибка возобновления" });
  }
});

// ---- AI Creative Assistant ----
studioRouter.get("/assistant/:projectId", (req, res) => {
  try {
    res.json(db25.listAssistantMessages(sanitizeId(req.params.projectId)));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки истории ассистента" });
  }
});

studioRouter.post("/assistant/:projectId/chat", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.projectId);
    const prompt = String(req.body.prompt || "").trim().slice(0, 1200);
    if (!prompt) {
      res.status(400).json({ error: "Введите сообщение для ассистента" });
      return;
    }
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }

    const userMsg = db25.addAssistantMessage({
      projectId,
      role: "user",
      content: prompt,
      source: "user",
      actions: [],
    });

    const result = await runCreativeAssistant({
      prompt,
      project,
      candidates: db.listCandidates(projectId),
      clips: db.listClips(projectId),
      transcript: db25.getProjectTranscript(projectId),
      effectPresetNames: db25.listEffectPresets().map((p) => p.name),
      brandKitNames: db25.listBrandKits().map((b) => b.name),
    });

    const assistantMsg = db25.addAssistantMessage({
      projectId,
      role: "assistant",
      content: result.content,
      source: result.source,
      actions: result.actions,
    });

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка AI-ассистента" });
  }
});

studioRouter.post("/assistant/:projectId/execute", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.projectId);
    const actionType = String(req.body.type || "");
    const payload = (req.body.payload || {}) as Record<string, unknown>;

    if (actionType === "set_hook" && payload.clipId && payload.hookText) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "Клип не найден" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: { ...clip.timeline, hookEnabled: true, hookText: String(payload.hookText).slice(0, 120) },
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: "Хук обновлён", clip: updated });
      return;
    }

    if (actionType === "update_title" && payload.clipId && payload.title) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "Клип не найден" });
        return;
      }
      const updated = db.updateClip(clip.id, { title: String(payload.title).slice(0, 120) });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: "Название клипа обновлено", clip: updated });
      return;
    }

    if (actionType === "apply_subtitle_style" && payload.clipId && payload.style) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "Клип не найден" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: { ...clip.timeline, subtitleStyle: String(payload.style) as SubtitleStyle },
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `Стиль субтитров изменён на ${payload.style}`, clip: updated });
      return;
    }

    if (actionType === "apply_effect_preset" && payload.clipId && payload.presetName) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      const preset = db25
        .listEffectPresets()
        .find((p) => p.name.toLowerCase() === String(payload.presetName).toLowerCase());
      if (!clip || !preset) {
        res.status(404).json({ error: "Клип или пресет не найден" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: {
          ...clip.timeline,
          effects: { ...DEFAULT_VIDEO_EFFECTS, ...(clip.timeline.effects || {}), ...preset.videoEffects },
          audio: { ...DEFAULT_AUDIO_EFFECTS, ...(clip.timeline.audio || {}), ...preset.audioEffects },
        },
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `Применён пресет «${preset.name}»`, clip: updated });
      return;
    }

    if (actionType === "create_clips_top") {
      const count = Math.max(1, Math.min(5, Number(payload.count) || 3));
      const cands = db.listCandidates(projectId).slice(0, count);
      const created = [];
      for (const cand of cands) {
        const clip = db.createClip({
          projectId,
          candidateId: cand.id,
          title: cand.title,
          startSec: cand.startSec,
          endSec: cand.endSec,
          templateId: null,
          exportPreset: {
            aspect: "9:16", resolution: "1080p", fps: 30, codec: "h264", crf: 21, loudnorm: true, denoise: false,
          },
          timeline: {
            segments: [{ id: `seg_${cand.id}_0`, startSec: cand.startSec, endSec: cand.endSec, removed: false, label: cand.title }],
            subtitles: buildInitialSubtitlesFromCandidate(cand),
            overlays: [],
            keyframes: [],
            transitionIn: "fade",
            transitionOut: "fade",
            transitionDurationSec: 0.3,
            aspect: "9:16",
            layout: "blur",
            subtitleStyle: "tiktok_viral",
            fontSize: 60,
            primaryColor: "#FFFFFF",
            accentColor: "#4DA8FF",
            outlineColor: "#000000",
            hookEnabled: true,
            hookText: cand.hookSuggestion || cand.title,
            audioVolume: 1,
            denoise: false,
            loudnorm: true,
            zoomDefault: 1,
          },
        });
        db.updateCandidate(cand.id, { clipId: clip.id });
        created.push(clip);
        eventBus.emit("clip_updated", clip);
      }
      eventBus.emit("candidates_updated", { projectId, candidates: db.listCandidates(projectId) });
      res.json({ ok: true, message: `Создано клипов: ${created.length}` });
      return;
    }

    if (actionType === "trim_silences" && payload.clipId) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      const project = db.getProject(projectId);
      if (!clip || !project) {
        res.status(404).json({ error: "Клип не найден" });
        return;
      }
      const nextSegs = [];
      let cursor = clip.startSec;
      const silences = project.silenceIntervals
        .filter((s) => s.startSec >= clip.startSec && s.endSec <= clip.endSec && s.durationSec >= 0.4)
        .sort((a, b) => a.startSec - b.startSec);
      for (let i = 0; i < silences.length; i++) {
        if (silences[i].startSec > cursor + 0.3) {
          nextSegs.push({
            id: `seg_trim_${i}`,
            startSec: Number(cursor.toFixed(2)),
            endSec: Number(silences[i].startSec.toFixed(2)),
            removed: false,
          });
        }
        cursor = silences[i].endSec;
      }
      if (clip.endSec > cursor + 0.3) {
        nextSegs.push({
          id: "seg_trim_end",
          startSec: Number(cursor.toFixed(2)),
          endSec: Number(clip.endSec.toFixed(2)),
          removed: false,
        });
      }
      if (nextSegs.length === 0) {
        res.json({ ok: true, message: "Длинных пауз внутри клипа не найдено" });
        return;
      }
      const updated = db.updateClip(clip.id, { timeline: { ...clip.timeline, segments: nextSegs } });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `Вырезано пауз: ${silences.length}`, clip: updated });
      return;
    }

    res.status(400).json({ error: "Неизвестная команда ассистента" });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка выполнения команды" });
  }
});

// Unused import guard for resolveSafePath
void resolveSafePath;
void (undefined as unknown as AnalysisProfile);
