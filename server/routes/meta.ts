import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db.ts";
import { eventBus } from "../events.ts";
import { probeCapabilities } from "../ffmpeg.ts";
import {
  DATA_ROOT,
  EXPORTS_DIR,
  PROJECTS_DIR,
  TMP_DIR,
  UPLOADS_DIR,
  countFiles,
  dirSizeBytes,
  projectFilmstripDir,
  resolveSafePath,
  safeUnlink,
  sanitizeId,
} from "../paths.ts";
import { jobQueue } from "../queue.ts";

const templateSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(240).default(""),
  aspect: z.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
  layout: z.enum([
    "blur", "center", "fit", "split",
    "face_track", "speaker_track", "gaming_focus", "dynamic_zoom", "smart_reframe",
  ]),
  subtitleStyle: z.enum([
    "karaoke", "bold", "clean", "minimal",
    "tiktok_viral", "mrbeast", "gaming", "podcast", "cinematic", "off",
  ]),
  fontSize: z.number().min(24).max(96),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  outlineColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  hookEnabled: z.boolean(),
  hookBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  hookTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  safeZoneGuide: z.enum(["shorts", "reels", "tiktok", "none"]),
  transition: z.enum(["none", "fade", "zoom", "slide"]),
  exportPreset: z.object({
    aspect: z.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
    resolution: z.enum(["480p", "720p", "1080p", "1440p", "4k"]),
    fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
    codec: z.enum(["h264", "hevc", "av1"]),
    crf: z.number().min(14).max(36),
    loudnorm: z.boolean(),
    denoise: z.boolean(),
  }),
});

const streamerSchema = z.object({
  name: z.string().min(1).max(80),
  platform: z.enum(["youtube", "twitch", "vk", "kick"]),
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), "Только HTTP/HTTPS ссылки"),
  profile: z.enum(["stream", "podcast", "video", "highlight"]).default("stream"),
  templateId: z.string().nullable().optional(),
  autoMonitor: z.boolean().default(true),
  checkIntervalMin: z.number().min(5).max(1440).default(30),
  notes: z.string().max(240).default(""),
});

export const templatesRouter = Router();
templatesRouter.get("/", (_req, res) => res.json(db.listTemplates()));
templatesRouter.post("/", (req, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры шаблона" });
    return;
  }
  res.status(201).json(db.createTemplate(parsed.data));
});
templatesRouter.patch("/:id", (req, res) => {
  const parsed = templateSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные данные обновления" });
    return;
  }
  try {
    const updated = db.updateTemplate(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Шаблон не найден" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});
templatesRouter.delete("/:id", (req, res) => {
  try {
    const ok = db.deleteTemplate(sanitizeId(req.params.id));
    if (!ok) {
      res.status(400).json({ error: "Встроенные шаблоны нельзя удалять" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

export const streamersRouter = Router();
streamersRouter.get("/", (_req, res) => res.json(db.listStreamers()));
streamersRouter.post("/", (req, res) => {
  const parsed = streamerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Проверьте имя, платформу и URL канала" });
    return;
  }
  res.status(201).json(
    db.createStreamer({
      ...parsed.data,
      templateId: parsed.data.templateId ?? null,
    })
  );
});
streamersRouter.patch("/:id", (req, res) => {
  const parsed = streamerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры стримера" });
    return;
  }
  try {
    const updated = db.updateStreamer(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Стример не найден" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});
streamersRouter.delete("/:id", (req, res) => {
  try {
    const ok = db.deleteStreamer(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

export const systemRouter = Router();

systemRouter.get("/events", (req, res) => {
  const unsubscribe = eventBus.subscribe(res);
  req.on("close", unsubscribe);
});

systemRouter.get("/jobs", (_req, res) => {
  res.json({
    jobs: db.listJobs(50),
    pools: jobQueue.getPoolsState(),
  });
});

systemRouter.post("/jobs/:id/cancel", (req, res) => {
  try {
    const updated = jobQueue.cancel(sanitizeId(req.params.id));
    if (!updated) {
      res.status(404).json({ error: "Задача не найдена" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Некорректный ID задачи" });
  }
});

systemRouter.post("/jobs/clear", (_req, res) => {
  const removed = db.clearCompletedJobs();
  eventBus.emit("queue_snapshot", {
    jobs: db.listJobs(40),
    ...jobQueue.getPoolsState(),
  });
  res.json({ removed });
});

systemRouter.get("/capabilities", async (_req, res) => {
  res.json(await probeCapabilities());
});

systemRouter.get("/settings", (_req, res) => {
  res.json(db.getSettings());
});

systemRouter.put("/settings", (req, res) => {
  const schema = z.object({
    defaultAspect: z.enum(["9:16", "16:9", "1:1", "4:5", "custom"]).optional(),
    defaultResolution: z.enum(["480p", "720p", "1080p", "1440p", "4k"]).optional(),
    defaultFps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).optional(),
    defaultCodec: z.enum(["h264", "hevc", "av1"]).optional(),
    defaultCrf: z.number().min(14).max(36).optional(),
    proxyEnabled: z.boolean().optional(),
    autosaveEnabled: z.boolean().optional(),
    autosaveIntervalSec: z.number().min(1).max(30).optional(),
    snappingEnabled: z.boolean().optional(),
    defaultLoudnorm: z.boolean().optional(),
    defaultDenoise: z.boolean().optional(),
    aiMode: z.enum(["local", "ollama", "custom", "gemini"]).optional(),
    aiLanguage: z.enum(["ru", "en"]).optional(),
    maxCacheGb: z.number().min(1).max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные настройки" });
    return;
  }
  res.json(db.saveSettings(parsed.data));
});

systemRouter.get("/cache", (_req, res) => {
  let proxiesBytes = 0;
  if (fs.existsSync(PROJECTS_DIR)) {
    for (const d of fs.readdirSync(PROJECTS_DIR)) {
      const p = path.join(PROJECTS_DIR, d, "proxy_540p.mp4");
      if (fs.existsSync(p)) proxiesBytes += fs.statSync(p).size;
    }
  }
  const uploadsBytes = dirSizeBytes(UPLOADS_DIR);
  const exportsBytes = dirSizeBytes(EXPORTS_DIR);
  const artifactsBytes = Math.max(0, dirSizeBytes(PROJECTS_DIR) - proxiesBytes);
  res.json({
    totalBytes: uploadsBytes + exportsBytes + dirSizeBytes(PROJECTS_DIR) + dirSizeBytes(TMP_DIR),
    uploadsBytes,
    proxiesBytes,
    exportsBytes,
    artifactsBytes,
    fileCount: countFiles(DATA_ROOT),
  });
});

systemRouter.post("/cache/clear", (_req, res) => {
  let freedBytes = 0;
  if (fs.existsSync(TMP_DIR)) {
    freedBytes += dirSizeBytes(TMP_DIR);
    for (const name of fs.readdirSync(TMP_DIR)) safeUnlink(path.join(TMP_DIR, name));
  }
  if (fs.existsSync(PROJECTS_DIR)) {
    for (const d of fs.readdirSync(PROJECTS_DIR)) {
      const proxyPath = path.join(PROJECTS_DIR, d, "proxy_540p.mp4");
      if (fs.existsSync(proxyPath)) {
        freedBytes += fs.statSync(proxyPath).size;
        safeUnlink(proxyPath);
      }
    }
  }
  res.json({ freedBytes });
});

export const mediaRouter = Router();

mediaRouter.get("/source/:projectId", (req, res) => {
  try {
    const raw = db.getProjectRaw(sanitizeId(req.params.projectId));
    if (!raw || !raw.sourcePath || !fs.existsSync(raw.sourcePath)) {
      res.status(404).end();
      return;
    }
    const target = path.resolve(
      req.query.proxy === "1" && raw.proxyPath && fs.existsSync(raw.proxyPath)
        ? raw.proxyPath
        : raw.sourcePath
    );
    if (!target.startsWith(path.resolve(DATA_ROOT) + path.sep)) {
      res.status(403).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});

mediaRouter.get("/export/:clipId", (req, res) => {
  try {
    const raw = db.getClipRaw(sanitizeId(req.params.clipId));
    if (!raw || !raw.outputPath || !fs.existsSync(raw.outputPath)) {
      res.status(404).end();
      return;
    }
    const target = path.resolve(raw.outputPath);
    if (!target.startsWith(path.resolve(DATA_ROOT) + path.sep)) {
      res.status(403).end();
      return;
    }
    const safeName = raw.title.replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]/g, "_").slice(0, 60) || raw.id;
    if (req.query.download === "1") {
      res.download(target, `${safeName}.mp4`, { dotfiles: "allow" });
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});

mediaRouter.get("/filmstrip/:projectId/:filename", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.projectId);
    const filename = path.basename(String(req.params.filename || ""));
    if (!filename.endsWith(".jpg")) {
      res.status(400).end();
      return;
    }
    const target = resolveSafePath(projectFilmstripDir(projectId), filename);
    if (!fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});
