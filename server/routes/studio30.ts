import fs from "node:fs";
import express from "express";
import { z } from "zod";
import { db } from "../db.ts";
import { db30 } from "../db30.ts";
import {
  analyzeGamingStream,
  applyEditPlan,
  buildPublishDraftForClip,
  confirmDirectorRun,
  createEditPlanForCandidate,
  evaluateViralIntelligence,
  getWorkflowTemplateSteps,
  requestStopWorkflowRun,
  revertEditPlan,
  runContentFactory,
  startDirectorRun,
  startWorkflowExecution,
} from "../director.ts";
import { CREATOR_TOOLS_CATALOG, runCreatorTool } from "../creatorTools.ts";
import { getWindowsDesktopBundle } from "../desktopBundle.ts";
import { ENGINE_PROFILES, probeEngineCapabilities } from "../hardware.ts";
import { getMultimodalFramePath, runMultimodalAnalysis } from "../multimodal.ts";
import { DATA_ROOT, sanitizeId } from "../paths.ts";
import type { AutonomyLevel, PublishPlatform } from "../../src/types/studio30.ts";

export const studio30Router = express.Router();

// ---- 1. Autonomous AI Director ----
const startDirectorSchema = z.object({
  autonomyLevel: z.enum(["analyze_only", "suggest_edits", "auto_confirm", "fully_autonomous"]),
  maxClips: z.number().int().min(1).max(6).optional(),
  autoExport: z.boolean().optional(),
});

studio30Router.get("/director/runs", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : undefined;
    res.json(db30.listDirectorRuns(projectId));
  } catch {
    res.status(400).json({ error: "Некорректный идентификатор проекта" });
  }
});

studio30Router.get("/director/runs/:id", (req, res) => {
  try {
    const run = db30.getDirectorRun(sanitizeId(req.params.id));
    if (!run) {
      res.status(404).json({ error: "Запуск AI Director не найден" });
      return;
    }
    res.json(run);
  } catch {
    res.status(400).json({ error: "Некорректный ID запуска" });
  }
});

studio30Router.post("/projects/:id/director/run", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const parsed = startDirectorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Некорректные параметры AI Director" });
      return;
    }
    const run = await startDirectorRun(
      projectId,
      parsed.data.autonomyLevel as AutonomyLevel,
      { maxClips: parsed.data.maxClips, autoExport: parsed.data.autoExport }
    );
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка запуска AI Director" });
  }
});

studio30Router.post("/director/runs/:id/confirm", async (req, res) => {
  try {
    const run = await confirmDirectorRun(sanitizeId(req.params.id));
    res.json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка подтверждения" });
  }
});

// ---- 2. Real Multimodal Intelligence ----
studio30Router.get("/projects/:id/multimodal", (req, res) => {
  try {
    res.json(db30.getMultimodalReport(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Некорректный ID проекта" });
  }
});

studio30Router.post("/projects/:id/multimodal", async (req, res) => {
  try {
    const report = await runMultimodalAnalysis(sanitizeId(req.params.id));
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка мультимодального анализа" });
  }
});

studio30Router.get("/projects/:id/mm-frames/:filename", (req, res) => {
  try {
    const full = getMultimodalFramePath(req.params.id, req.params.filename);
    if (!full.startsWith(DATA_ROOT + "/") || !fs.existsSync(full)) {
      res.status(404).json({ error: "Кадр не найден" });
      return;
    }
    res.sendFile(full, { dotfiles: "allow" });
  } catch {
    res.status(400).json({ error: "Некорректный путь кадра" });
  }
});

// ---- 3. AI Editing Director (reversible edit plans) ----
studio30Router.get("/projects/:id/edit-plans", (req, res) => {
  try {
    res.json(db30.listEditPlans(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки планов монтажа" });
  }
});

studio30Router.post("/projects/:id/edit-plans/generate", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const cands = db.listCandidates(projectId);
    if (cands.length === 0) {
      res.status(400).json({ error: "Сначала выполните анализ и найдите моменты" });
      return;
    }
    const plans = cands.slice(0, 3).map((c) => createEditPlanForCandidate(projectId, c));
    res.status(201).json(plans);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка генерации планов" });
  }
});

studio30Router.post("/edit-plans/:id/apply", (req, res) => {
  try {
    const out = applyEditPlan(sanitizeId(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка применения плана" });
  }
});

studio30Router.post("/edit-plans/:id/revert", (req, res) => {
  try {
    const out = revertEditPlan(sanitizeId(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка отмены плана" });
  }
});

// ---- 4. Viral Intelligence 2.0 ----
studio30Router.get("/projects/:id/viral", (req, res) => {
  try {
    res.json(db30.listViralAnalyses(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки оценок Viral 2.0" });
  }
});

studio30Router.post("/projects/:id/viral/evaluate", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const cands = db.listCandidates(projectId);
    const clips = db.listClips(projectId);
    if (cands.length === 0) {
      res.status(400).json({ error: "Нет моментов для оценки" });
      return;
    }
    const results = cands.map((c) => {
      const linkedClip = clips.find((cl) => cl.candidateId === c.id) || null;
      return evaluateViralIntelligence(projectId, c, linkedClip);
    });
    results.sort((a, b) => b.internalScore - a.internalScore);
    res.json(results);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка оценки Viral 2.0" });
  }
});

// ---- 5. Gaming Intelligence ----
const createGameProfileSchema = z.object({
  name: z.string().min(2).max(60),
  genre: z.string().min(2).max(40),
  chatKeywords: z.array(z.string().min(1).max(30)).max(25),
  audioSpikeDb: z.number().min(-24).max(0).default(-8),
  motionSensitivity: z.number().min(0.1).max(1).default(0.65),
  highlightDurationSec: z.number().int().min(6).max(60).default(18),
  recommendedLayout: z.enum(["blur", "center", "fit", "split", "face_track", "speaker_track", "gaming_focus", "dynamic_zoom", "smart_reframe"]).default("gaming_focus"),
  hudZones: z
    .array(
      z.object({
        label: z.string().min(1).max(30),
        xPct: z.number().min(0).max(100),
        yPct: z.number().min(0).max(100),
        wPct: z.number().min(1).max(100),
        hPct: z.number().min(1).max(100),
      })
    )
    .max(6)
    .default([]),
});

studio30Router.get("/gaming/profiles", (_req, res) => {
  res.json(db30.listGameProfiles());
});

studio30Router.post("/gaming/profiles", (req, res) => {
  const parsed = createGameProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректные поля профиля игры" });
    return;
  }
  const slug = parsed.data.name.toLowerCase().replace(/[^a-zа-я0-9]+/gi, "-").replace(/^-|-$/g, "") || "game";
  const profile = db30.createGameProfile({ ...parsed.data, slug });
  res.status(201).json(profile);
});

studio30Router.delete("/gaming/profiles/:id", (req, res) => {
  try {
    const ok = db30.deleteGameProfile(sanitizeId(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Пользовательский профиль не найден (встроенные защищены)" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

studio30Router.get("/projects/:id/gaming/events", (req, res) => {
  try {
    res.json(db30.listGamingEvents(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "Некорректный ID проекта" });
  }
});

studio30Router.post("/projects/:id/gaming/analyze", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const profileId = sanitizeId(String(req.body?.profileId || "gp_generic"));
    const events = await analyzeGamingStream(projectId, profileId);
    res.json(events);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка игрового анализа" });
  }
});

// ---- 6. Content Factory ----
const factorySchema = z.object({
  shortsCount: z.number().int().min(0).max(8).default(3),
  horizontalCount: z.number().int().min(0).max(4).default(1),
  podcastCount: z.number().int().min(0).max(4).default(1),
  subtitleVariants: z.array(z.string()).max(4).default(["tiktok_viral", "minimal"]),
  autoCovers: z.boolean().default(true),
  autoPublishDrafts: z.boolean().default(true),
  autoExport: z.boolean().default(false),
});

studio30Router.get("/factory/runs", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : undefined;
    res.json(db30.listFactoryRuns(projectId));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки отчётов фабрики" });
  }
});

studio30Router.post("/projects/:id/factory/run", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const parsed = factorySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Некорректная конфигурация Content Factory" });
      return;
    }
    const run = await runContentFactory(projectId, {
      ...parsed.data,
      subtitleVariants: parsed.data.subtitleVariants as Parameters<typeof runContentFactory>[1]["subtitleVariants"],
    });
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка Content Factory" });
  }
});

// ---- 7. Creator Workflows ----
const workflowSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(240).default(""),
  triggerType: z.enum(["manual", "on_import", "scheduled", "watch_folder"]).default("manual"),
  triggerConfig: z.record(z.string(), z.unknown()).default({}),
  steps: z
    .array(
      z.object({
        id: z.string().min(1).max(30),
        kind: z.enum(["import", "analyze", "select_moments", "edit_plan", "subtitles", "covers", "export", "prepare_publish"]),
        label: z.string().min(1).max(60),
        enabled: z.boolean(),
        retries: z.number().int().min(0).max(3).default(0),
        conditionMinScore: z.number().min(0).max(100).optional(),
      })
    )
    .min(1)
    .max(12),
  enabled: z.boolean().default(true),
});

studio30Router.get("/workflows", (_req, res) => {
  res.json({ workflows: db30.listWorkflows(), runs: db30.listWorkflowRuns(30), defaultSteps: getWorkflowTemplateSteps() });
});

studio30Router.post("/workflows", (req, res) => {
  const parsed = workflowSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректная конфигурация workflow" });
    return;
  }
  const wf = db30.createWorkflow({
    name: parsed.data.name,
    description: parsed.data.description,
    triggerType: parsed.data.triggerType,
    triggerConfig: parsed.data.triggerConfig,
    steps: parsed.data.steps,
    isTemplate: false,
    enabled: parsed.data.enabled,
  });
  res.status(201).json(wf);
});

studio30Router.delete("/workflows/:id", (req, res) => {
  try {
    const ok = db30.deleteWorkflow(sanitizeId(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Workflow не найден (шаблоны защищены)" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

studio30Router.post("/workflows/:id/run", (req, res) => {
  try {
    const wfId = sanitizeId(req.params.id);
    const projectId = sanitizeId(String(req.body?.projectId || ""));
    const run = startWorkflowExecution(wfId, projectId);
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка запуска workflow" });
  }
});

studio30Router.post("/workflow-runs/:id/stop", (req, res) => {
  try {
    const stopped = requestStopWorkflowRun(sanitizeId(req.params.id));
    if (!stopped) {
      res.status(404).json({ error: "Запуск workflow не найден" });
      return;
    }
    res.json(stopped);
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

// ---- 8. Publishing Center ----
const publishCreateSchema = z.object({
  projectId: z.string().min(1),
  clipId: z.string().nullable().optional(),
  platform: z.enum(["youtube_shorts", "tiktok", "instagram_reels", "youtube_video"]),
  coverUrl: z.string().nullable().optional(),
});

studio30Router.get("/publishing", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : undefined;
    res.json(db30.listPublishItems(projectId));
  } catch {
    res.status(400).json({ error: "Ошибка загрузки очереди публикаций" });
  }
});

studio30Router.post("/publishing/draft", async (req, res) => {
  try {
    const parsed = publishCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Некорректные параметры публикации" });
      return;
    }
    const projectId = sanitizeId(parsed.data.projectId);
    const clip = parsed.data.clipId ? db.getClip(sanitizeId(parsed.data.clipId)) : null;
    const item = await buildPublishDraftForClip(
      projectId,
      clip,
      parsed.data.platform as PublishPlatform,
      parsed.data.coverUrl || null
    );
    res.status(201).json(item);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка подготовки публикации" });
  }
});

studio30Router.patch("/publishing/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const b = req.body || {};
    const updated = db30.updatePublishItem(id, {
      ...(typeof b.title === "string" ? { title: b.title.slice(0, 150) } : {}),
      ...(typeof b.description === "string" ? { description: b.description.slice(0, 2000) } : {}),
      ...(Array.isArray(b.hashtags) ? { hashtags: b.hashtags.map((x: unknown) => String(x).slice(0, 40)).slice(0, 15) } : {}),
      ...(b.scheduledFor === null || typeof b.scheduledFor === "string" ? { scheduledFor: b.scheduledFor } : {}),
      ...(typeof b.status === "string" && ["draft", "ready", "scheduled", "manual_required", "published", "error"].includes(b.status)
        ? { status: b.status }
        : {}),
    });
    if (!updated) {
      res.status(404).json({ error: "Запись публикации не найдена" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Ошибка обновления публикации" });
  }
});

studio30Router.delete("/publishing/:id", (req, res) => {
  try {
    const ok = db30.deletePublishItem(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "Некорректный ID" });
  }
});

// ---- 9. Advanced Video Engine & Windows Desktop ----
studio30Router.get("/engine/capabilities", async (req, res) => {
  try {
    const force = req.query.refresh === "1";
    const report = await probeEngineCapabilities(force);
    res.json({ ...report, profiles: ENGINE_PROFILES });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Ошибка диагностики движка" });
  }
});

studio30Router.post("/engine/cache/clear", (_req, res) => {
  const removed = db30.clearEngineCacheRows();
  res.json({ removed });
});

studio30Router.get("/desktop/bundle", (_req, res) => {
  res.json({ files: getWindowsDesktopBundle() });
});

studio30Router.get("/desktop/files/:filename", (req, res) => {
  const files = getWindowsDesktopBundle();
  const found = files.find((f) => f.filename === req.params.filename);
  if (!found) {
    res.status(404).json({ error: "Файл оболочки не найден" });
    return;
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${found.filename}"`);
  res.send(found.content);
});

// ---- 10. 26 Autonomous Creator Lab Tools ----
studio30Router.get("/tools", (_req, res) => {
  res.json({ catalog: CREATOR_TOOLS_CATALOG, history: db30.listToolRuns() });
});

studio30Router.post("/tools/:toolId/run", async (req, res) => {
  try {
    const toolId = String(req.params.toolId).replace(/[^a-z0-9_]/g, "");
    const projectId = req.body?.projectId ? sanitizeId(String(req.body.projectId)) : null;
    const result = await runCreatorTool(toolId, projectId, req.body?.input || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Ошибка выполнения инструмента" });
  }
});
