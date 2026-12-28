import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { db } from "../db.ts";
import { db25 } from "../db25.ts";
import { eventBus } from "../events.ts";
import {
  buildCandidatesFromSignals,
  detectSceneChanges,
  detectSilences,
  extractFilmstrip,
  extractWaveform,
  generateProxy,
  generateSampleVideo,
  probeMedia,
} from "../ffmpeg.ts";
import { generateHookSuggestions } from "../ai.ts";
import {
  UPLOADS_DIR,
  dirSizeBytes,
  projectArtifactsDir,
  projectFilmstripDir,
  resolveSafePath,
  safeUnlink,
  sanitizeId,
} from "../paths.ts";
import { jobQueue } from "../queue.ts";
import type { AnalysisProfile, AspectRatio } from "../../src/types/studio.ts";

const ALLOWED_VIDEO_EXT = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_VIDEO_EXT.has(ext) ? ext : ".mp4";
      cb(null, `src_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB max upload
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_VIDEO_EXT.has(ext) && !file.mimetype.startsWith("video/")) {
      cb(new Error("Поддерживаются только видеофайлы (MP4, MOV, MKV, WEBM, AVI)"));
      return;
    }
    cb(null, true);
  },
});

const createSampleSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  profile: z.enum(["stream", "podcast", "video", "highlight"]).default("stream"),
  targetAspect: z.enum(["9:16", "16:9", "1:1", "4:5"]).default("9:16"),
  templateId: z.string().nullable().optional(),
  autoAnalyze: z.boolean().default(true),
});

const patchCandidateSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  hookSuggestion: z.string().max(180).optional(),
  startSec: z.number().min(0).optional(),
  endSec: z.number().min(0.5).optional(),
  selected: z.boolean().optional(),
});

function enqueueProjectAnalysis(projectId: string) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("Проект не найден");
  if (!raw.sourcePath || !fs.existsSync(raw.sourcePath)) {
    throw new Error("Исходный видеофайл не найден на диске");
  }

  db.updateProject(projectId, {
    status: "analyzing",
    stage: "В очереди на анализ",
    progress: 0.02,
    errorText: "",
  });

  const job = jobQueue.enqueue({
    pool: "analysis",
    type: "analyze_project",
    entityId: projectId,
    entityTitle: raw.title,
    runner: async (ctx) => {
      try {
        ctx.log(`Анализ проекта «${raw.title}» (${raw.profile})`);

        // Step 1: Probe
        ctx.progress(0.06, "Чтение метаданных FFprobe…");
        const media = await probeMedia(raw.sourcePath);
        db.updateProject(projectId, {
          media,
          stage: "Чтение метаданных завершено",
          progress: 0.12,
        });
        ctx.log(`Исходник: ${media.width}×${media.height} · ${media.fps} FPS · ${media.durationSec.toFixed(1)} сек · ${media.videoCodec}`);

        // Step 2: Proxy (optional from settings)
        const settings = db.getSettings();
        let proxyPath = raw.proxyPath;
        if (settings.proxyEnabled) {
          ctx.progress(0.16, "Генерация прокси 540p…");
          proxyPath = await generateProxy(projectId, raw.sourcePath, media.durationSec, {
            signal: ctx.signal,
            onProgress: (f) => ctx.progress(0.16 + f * 0.28, `Прокси 540p (${Math.round(f * 100)}%)`),
          });
          db.updateProject(projectId, { proxyPath });
          ctx.log("Прокси-файл 540p готов для плавного монтажа");
        }

        // Step 3: Waveform + Filmstrip in parallel
        ctx.progress(0.46, "Извлечение waveform и кадров таймлайна…");
        const [waveform, filmstrip] = await Promise.all([
          extractWaveform(raw.sourcePath, media.hasAudio, 240, ctx.signal),
          extractFilmstrip(projectId, raw.sourcePath, media.durationSec, 14, ctx.signal),
        ]);
        db.updateProject(projectId, {
          waveform,
          filmstrip,
          stage: "Waveform и миниатюры готовы",
          progress: 0.62,
        });
        ctx.log(`Извлечено ${waveform.length} пиков аудио и ${filmstrip.length} миниатюр`);

        // Step 4: Silence detection
        ctx.progress(0.66, "Поиск пауз и речевых сегментов…");
        const silences = await detectSilences(
          raw.sourcePath,
          media.hasAudio,
          media.durationSec,
          ctx.signal
        );
        ctx.log(`Найдено пауз: ${silences.length}`);

        // Step 5: Scene change detection
        ctx.progress(0.8, "Детекция смены сцен (scdet)…");
        const scenes = await detectSceneChanges(raw.sourcePath, ctx.signal);
        ctx.log(`Найдено смен сцен: ${scenes.length}`);

        // Step 6: Multimodal candidate scoring
        ctx.progress(0.92, "Оценка и ранжирование лучших моментов…");
        const scored = buildCandidatesFromSignals({
          durationSec: media.durationSec,
          profile: raw.profile,
          waveform,
          silences,
          scenes,
          title: raw.title,
        });

        const candidates = db.replaceCandidates(projectId, scored);
        const diskBytes =
          media.sizeBytes + dirSizeBytes(projectArtifactsDir(projectId));

        const updatedProject = db.updateProject(projectId, {
          silenceIntervals: silences,
          sceneChanges: scenes,
          diskBytes,
          status: "review",
          stage: `Найдено ${candidates.length} моментов`,
          progress: 1,
          errorText: "",
        });

        ctx.log(`Анализ завершён: ${candidates.length} кандидатов готовы к выбору`);
        eventBus.emit("candidates_updated", { projectId, candidates });
        if (updatedProject) eventBus.emit("project_updated", updatedProject);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const upd = db.updateProject(projectId, {
          status: ctx.signal.aborted ? "created" : "error",
          stage: ctx.signal.aborted ? "Анализ отменён" : "Ошибка анализа",
          errorText: ctx.signal.aborted ? "" : msg.slice(0, 500),
        });
        if (upd) eventBus.emit("project_updated", upd);
        throw err;
      }
    },
  });

  const proj = db.getProject(projectId)!;
  eventBus.emit("project_updated", proj);
  return { project: proj, job };
}

export const projectsRouter = Router();

projectsRouter.get("/", (_req, res) => {
  res.json(db.listProjects());
});

projectsRouter.get("/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    res.json({
      project: db.toPublicProject(raw),
      waveform: JSON.parse(raw.waveformJson || "[]") as number[],
      filmstrip: (JSON.parse(raw.filmstripJson || "[]") as string[]).map(
        (f) => `/api/media/filmstrip/${id}/${encodeURIComponent(f)}`
      ),
      candidates: db.listCandidates(id),
      clips: db.listClips(id),
      jobs: db.listJobsForEntity(id),
      thumbnails: db25.getProjectThumbnails(id).map(
        (f) => `/api/studio/projects/${id}/thumbnails/${encodeURIComponent(f)}`
      ),
      chatActivity: db25.getProjectChatLog(id),
      transcript: db25.getProjectTranscript(id),
    });
  } catch {
    res.status(400).json({ error: "Некорректный идентификатор проекта" });
  }
});

projectsRouter.post("/upload", (req, res) => {
  upload.single("video")(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err.message || "Ошибка загрузки файла" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Видеофайл не передан" });
      return;
    }
    try {
      const profile = (["stream", "podcast", "video", "highlight"].includes(req.body.profile)
        ? req.body.profile
        : "stream") as AnalysisProfile;
      const targetAspect = (["9:16", "16:9", "1:1", "4:5"].includes(req.body.targetAspect)
        ? req.body.targetAspect
        : "9:16") as AspectRatio;
      const templateId = req.body.templateId ? String(req.body.templateId) : null;
      const autoAnalyze = req.body.autoAnalyze !== "false";

      const title =
        String(req.body.title || "").trim() ||
        path.basename(file.originalname || file.filename, path.extname(file.originalname || ""));

      const media = await probeMedia(file.path);
      const project = db.createProject({
        title: title.slice(0, 120),
        sourceType: "upload",
        sourceRef: path.basename(file.originalname || file.filename),
        sourcePath: file.path,
        profile,
        templateId,
        targetAspect,
        media,
        diskBytes: media.sizeBytes,
      });

      if (autoAnalyze) {
        const result = enqueueProjectAnalysis(project.id);
        res.status(201).json(result);
        return;
      }

      eventBus.emit("project_updated", project);
      res.status(201).json({ project, job: null });
    } catch (e) {
      safeUnlink(file.path);
      res.status(500).json({
        error: e instanceof Error ? e.message : "Не удалось обработать загруженный файл",
      });
    }
  });
});

projectsRouter.post("/sample", async (req, res) => {
  const parsed = createSampleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры демо-проекта" });
    return;
  }
  try {
    const fileName = `sample_${Date.now()}_${crypto.randomBytes(3).toString("hex")}.mp4`;
    const filePath = resolveSafePath(UPLOADS_DIR, fileName);
    await generateSampleVideo(filePath);
    const media = await probeMedia(filePath);

    const project = db.createProject({
      title: parsed.data.title || "Тестовый стрим (FFmpeg 42 сек)",
      sourceType: "sample",
      sourceRef: "FFmpeg testsrc2 + dynamic audio",
      sourcePath: filePath,
      profile: parsed.data.profile,
      templateId: parsed.data.templateId ?? "tpl_shorts_bold",
      targetAspect: parsed.data.targetAspect,
      media,
      diskBytes: media.sizeBytes,
    });

    if (parsed.data.autoAnalyze) {
      const result = enqueueProjectAnalysis(project.id);
      res.status(201).json(result);
      return;
    }
    res.status(201).json({ project, job: null });
  } catch (e) {
    res.status(500).json({
      error: e instanceof Error ? e.message : "Не удалось создать тестовое видео",
    });
  }
});

projectsRouter.post("/:id/analyze", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const result = enqueueProjectAnalysis(id);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Ошибка запуска анализа" });
  }
});

projectsRouter.patch("/candidates/:candidateId", (req, res) => {
  const parsed = patchCandidateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры кандидата" });
    return;
  }
  try {
    const candidateId = sanitizeId(req.params.candidateId);
    const updated = db.updateCandidate(candidateId, parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Момент не найден" });
      return;
    }
    eventBus.emit("candidates_updated", {
      projectId: updated.projectId,
      candidates: db.listCandidates(updated.projectId),
    });
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный идентификатор" });
  }
});

projectsRouter.post("/candidates/:candidateId/hooks", async (req, res) => {
  try {
    const candidateId = sanitizeId(req.params.candidateId);
    const cand = db.getCandidate(candidateId);
    if (!cand) {
      res.status(404).json({ error: "Момент не найден" });
      return;
    }
    const settings = db.getSettings();
    const result = await generateHookSuggestions(cand.title, cand.reason, settings.aiMode);
    res.json(result);
  } catch {
    res.status(400).json({ error: "Ошибка генерации хуков" });
  }
});

projectsRouter.delete("/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }
    const clips = db.listClips(id);
    for (const c of clips) {
      const craw = db.getClipRaw(c.id);
      if (craw?.outputPath) safeUnlink(craw.outputPath);
    }
    safeUnlink(raw.sourcePath);
    safeUnlink(projectArtifactsDir(id));
    safeUnlink(projectFilmstripDir(id));
    db.deleteProject(id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Не удалось удалить проект" });
  }
});
