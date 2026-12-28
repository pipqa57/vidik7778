import fs from "node:fs";
import { Router } from "express";
import { z } from "zod";
import { buildInitialSubtitlesFromCandidate } from "../ai.ts";
import { db } from "../db.ts";
import { eventBus } from "../events.ts";
import { renderClip } from "../ffmpeg.ts";
import { EXPORTS_DIR, resolveSafePath, safeUnlink, sanitizeId } from "../paths.ts";
import { jobQueue } from "../queue.ts";
import type { ClipTimeline, ExportPreset } from "../../src/types/studio.ts";

const createFromCandidatesSchema = z.object({
  projectId: z.string().min(1),
  candidateIds: z.array(z.string().min(1)).min(1),
  templateId: z.string().nullable().optional(),
});

const exportPresetSchema = z.object({
  aspect: z.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
  resolution: z.enum(["480p", "720p", "1080p", "1440p", "4k"]),
  customWidth: z.number().min(240).max(3840).optional(),
  customHeight: z.number().min(240).max(3840).optional(),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
  codec: z.enum(["h264", "hevc", "av1"]),
  crf: z.number().min(14).max(36),
  videoBitrateKbps: z.number().min(200).max(80000).optional(),
  audioCodec: z.enum(["aac", "opus"]).optional(),
  audioBitrateKbps: z.number().min(64).max(320).optional(),
  presetSpeed: z.enum(["ultrafast", "veryfast", "fast", "medium", "slow"]).optional(),
  loudnorm: z.boolean(),
  denoise: z.boolean(),
  platformPreset: z.enum(["tiktok", "shorts", "reels", "youtube", "universal"]).optional(),
});

const patchClipSchema = z.object({
  title: z.string().min(1).max(140).optional(),
  startSec: z.number().min(0).optional(),
  endSec: z.number().min(0.5).optional(),
  templateId: z.string().nullable().optional(),
  exportPreset: exportPresetSchema.optional(),
  timeline: z.record(z.unknown()).optional(),
});

const batchExportSchema = z.object({
  clipIds: z.array(z.string().min(1)).min(1),
  preset: exportPresetSchema.optional(),
});

export const clipsRouter = Router();

clipsRouter.get("/", (req, res) => {
  const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
  try {
    res.json(db.listClips(projectId ? sanitizeId(projectId) : undefined));
  } catch {
    res.status(400).json({ error: "Некорректный projectId" });
  }
});

clipsRouter.get("/:id", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "Клип не найден" });
      return;
    }
    res.json(clip);
  } catch {
    res.status(400).json({ error: "Некорректный ID клипа" });
  }
});

clipsRouter.post("/from-candidates", (req, res) => {
  const parsed = createFromCandidatesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные параметры создания клипов" });
    return;
  }
  try {
    const projectId = sanitizeId(parsed.data.projectId);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "Проект не найден" });
      return;
    }

    const template =
      (parsed.data.templateId && db.getTemplate(parsed.data.templateId)) ||
      (project.templateId && db.getTemplate(project.templateId)) ||
      db.listTemplates()[0];

    const created = [];
    for (const cid of parsed.data.candidateIds) {
      const cand = db.getCandidate(sanitizeId(cid));
      if (!cand || cand.projectId !== projectId) continue;

      const exportPreset: ExportPreset = template
        ? { ...template.exportPreset }
        : {
            aspect: project.targetAspect,
            resolution: "1080p",
            fps: 30,
            codec: "h264",
            crf: 22,
            loudnorm: true,
            denoise: false,
          };

      const timeline: ClipTimeline = {
        segments: [
          {
            id: `seg_${cand.id}_0`,
            startSec: cand.startSec,
            endSec: cand.endSec,
            removed: false,
            label: cand.title,
          },
        ],
        subtitles: buildInitialSubtitlesFromCandidate(cand),
        overlays: [
          {
            id: `ov_${cand.id}_hook`,
            type: "hook",
            text: cand.hookSuggestion || cand.title,
            startSec: cand.startSec,
            endSec: Math.min(cand.endSec, cand.startSec + 3.5),
            yPct: 14,
            color: template?.hookTextColor || "#FFFFFF",
            bgColor: template?.hookBgColor || "#0A0F17",
          },
        ],
        keyframes: [
          { id: `kf_${cand.id}_0`, timeSec: cand.startSec, zoom: 1, panX: 0, panY: 0 },
        ],
        transitionIn: template?.transition || "none",
        transitionOut: template?.transition || "none",
        transitionDurationSec: 0.35,
        aspect: template?.aspect || project.targetAspect,
        layout: template?.layout || "blur",
        subtitleStyle: template?.subtitleStyle || "karaoke",
        fontSize: template?.fontSize || 56,
        primaryColor: template?.primaryColor || "#FFFFFF",
        accentColor: template?.accentColor || "#4DA8FF",
        outlineColor: template?.outlineColor || "#000000",
        hookEnabled: template ? template.hookEnabled : true,
        hookText: cand.hookSuggestion || cand.title,
        audioVolume: 1,
        denoise: exportPreset.denoise,
        loudnorm: exportPreset.loudnorm,
        zoomDefault: 1,
      };

      const clip = db.createClip({
        projectId,
        candidateId: cand.id,
        title: cand.title,
        startSec: cand.startSec,
        endSec: cand.endSec,
        templateId: template?.id ?? null,
        exportPreset,
        timeline,
      });
      db.updateCandidate(cand.id, { clipId: clip.id });
      created.push(clip);
    }

    eventBus.emit("candidates_updated", {
      projectId,
      candidates: db.listCandidates(projectId),
    });
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);

    res.status(201).json({ clips: created });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Ошибка создания клипов" });
  }
});

clipsRouter.patch("/:id", (req, res) => {
  const parsed = patchClipSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Неверные данные клипа" });
    return;
  }
  try {
    const id = sanitizeId(req.params.id);
    const cur = db.getClip(id);
    if (!cur) {
      res.status(404).json({ error: "Клип не найден" });
      return;
    }
    const nextTimeline = parsed.data.timeline
      ? ({ ...cur.timeline, ...parsed.data.timeline } as ClipTimeline)
      : cur.timeline;

    const activeSegs = (nextTimeline.segments || []).filter(
      (s) => !s.removed && s.endSec > s.startSec
    );
    const durationSec =
      activeSegs.length > 0
        ? Number(activeSegs.reduce((acc, s) => acc + (s.endSec - s.startSec), 0).toFixed(2))
        : Number(((parsed.data.endSec ?? cur.endSec) - (parsed.data.startSec ?? cur.startSec)).toFixed(2));

    const updated = db.updateClip(id, {
      title: parsed.data.title ?? cur.title,
      startSec: parsed.data.startSec ?? cur.startSec,
      endSec: parsed.data.endSec ?? cur.endSec,
      durationSec: Math.max(0.5, durationSec),
      templateId: parsed.data.templateId !== undefined ? parsed.data.templateId : cur.templateId,
      exportPreset: parsed.data.exportPreset ?? cur.exportPreset,
      timeline: nextTimeline,
    });
    if (updated) eventBus.emit("clip_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "Ошибка сохранения клипа" });
  }
});

clipsRouter.post("/export", (req, res) => {
  const parsed = batchExportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Выберите хотя бы один клип для экспорта" });
    return;
  }

  const jobs = [];
  for (const rawId of parsed.data.clipIds) {
    let clipId: string;
    try {
      clipId = sanitizeId(rawId);
    } catch {
      continue;
    }
    const clipRaw = db.getClipRaw(clipId);
    if (!clipRaw) continue;
    const projRaw = db.getProjectRaw(clipRaw.projectId);
    if (!projRaw || !projRaw.sourcePath || !fs.existsSync(projRaw.sourcePath)) continue;

    const preset: ExportPreset = parsed.data.preset
      ? { ...parsed.data.preset }
      : { ...clipRaw.exportPreset };

    const upd = db.updateClip(clipId, {
      status: "exporting",
      exportProgress: 0.02,
      exportPreset: preset,
      errorText: "",
    });
    if (upd) eventBus.emit("clip_updated", upd);

    const job = jobQueue.enqueue({
      pool: "render",
      type: "export_clip",
      entityId: clipId,
      entityTitle: clipRaw.title,
      runner: async (ctx) => {
        const outPath = resolveSafePath(EXPORTS_DIR, `${clipId}_${preset.aspect.replace(":", "x")}_${preset.resolution}.mp4`);
        try {
          const freshClip = db.getClipRaw(clipId)!;
          const result = await renderClip({
            clip: freshClip,
            sourcePath: projRaw.sourcePath,
            hasAudio: Boolean(projRaw.media?.hasAudio),
            preset,
            outputPath: outPath,
            signal: ctx.signal,
            onProgress: (f, stage) => {
              ctx.progress(f, stage);
              const cu = db.updateClip(clipId, { exportProgress: Number(f.toFixed(3)) });
              if (cu) eventBus.emit("clip_updated", cu);
            },
            onLog: (line) => ctx.log(line),
          });
          const doneClip = db.updateClip(clipId, {
            status: "exported",
            exportProgress: 1,
            outputPath: outPath,
            outputSizeBytes: result.sizeBytes,
            errorText: "",
          });
          if (doneClip) eventBus.emit("clip_updated", doneClip);
        } catch (err) {
          safeUnlink(outPath);
          const msg = err instanceof Error ? err.message : String(err);
          const errClip = db.updateClip(clipId, {
            status: ctx.signal.aborted ? "draft" : "error",
            exportProgress: 0,
            errorText: ctx.signal.aborted ? "" : msg.slice(0, 400),
          });
          if (errClip) eventBus.emit("clip_updated", errClip);
          throw err;
        }
      },
    });
    jobs.push(job);
  }

  res.status(202).json({ jobs });
});

clipsRouter.delete("/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getClipRaw(id);
    if (!raw) {
      res.status(404).json({ error: "Клип не найден" });
      return;
    }
    if (raw.outputPath) safeUnlink(raw.outputPath);
    if (raw.candidateId) db.updateCandidate(raw.candidateId, { clipId: null });
    db.deleteClip(id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "Ошибка удаления клипа" });
  }
});
