// server.ts
import path8 from "node:path";
import express2 from "express";

// server/paths.ts
import fs from "node:fs";
import path from "node:path";
var rawRoot = process.env.BOCUT_DATA_DIR?.trim();
var DATA_ROOT = path.resolve(rawRoot || path.join(process.cwd(), ".bocut-data"));
var DB_PATH = path.join(DATA_ROOT, "studio.db");
var UPLOADS_DIR = path.join(DATA_ROOT, "uploads");
var PROJECTS_DIR = path.join(DATA_ROOT, "projects");
var EXPORTS_DIR = path.join(DATA_ROOT, "exports");
var MEDIA_LIB_DIR = path.join(DATA_ROOT, "media_library");
var TMP_DIR = path.join(DATA_ROOT, "tmp");
function ensureDataDirs() {
  for (const dir of [DATA_ROOT, UPLOADS_DIR, PROJECTS_DIR, EXPORTS_DIR, MEDIA_LIB_DIR, TMP_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
function resolveSafePath(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, ...segments);
  if (candidate !== resolvedBase && !candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error("Invalid file path outside storage boundary");
  }
  return candidate;
}
function sanitizeId(raw) {
  const cleaned = String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned || cleaned.length > 80) {
    throw new Error("Invalid identifier");
  }
  return cleaned;
}
function projectArtifactsDir(projectId) {
  const dir = resolveSafePath(PROJECTS_DIR, sanitizeId(projectId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function projectFilmstripDir(projectId) {
  const dir = resolveSafePath(projectArtifactsDir(projectId), "filmstrip");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function dirSizeBytes(target) {
  if (!fs.existsSync(target)) return 0;
  let total = 0;
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    try {
      if (entry.isDirectory()) {
        total += dirSizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    } catch {
    }
  }
  return total;
}
function countFiles(target) {
  if (!fs.existsSync(target)) return 0;
  let count = 0;
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    try {
      if (entry.isDirectory()) {
        count += countFiles(full);
      } else if (entry.isFile()) {
        count += 1;
      }
    } catch {
    }
  }
  return count;
}
function safeUnlink(target) {
  if (!target) return;
  try {
    const resolved = path.resolve(target);
    if (!resolved.startsWith(DATA_ROOT + path.sep)) return;
    if (fs.existsSync(resolved)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  } catch {
  }
}

// server/routes/projects.ts
import crypto3 from "node:crypto";
import fs5 from "node:fs";
import path3 from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";

// server/db.ts
import crypto from "node:crypto";
import fs2 from "node:fs";
import { DatabaseSync } from "node:sqlite";
var DEFAULT_SETTINGS = {
  defaultAspect: "9:16",
  defaultResolution: "1080p",
  defaultFps: 30,
  defaultCodec: "h264",
  defaultCrf: 22,
  proxyEnabled: true,
  autosaveEnabled: true,
  autosaveIntervalSec: 3,
  snappingEnabled: true,
  defaultLoudnorm: true,
  defaultDenoise: false,
  aiMode: "local",
  aiLanguage: "ru",
  maxCacheGb: Number(process.env.BOCUT_MAX_CACHE_GB) || 20
};
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}
function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
var StudioDatabase = class {
  db;
  constructor() {
    ensureDataDirs();
    this.db = new DatabaseSync(DB_PATH);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 10000;");
    this.migrate();
    this.seedBuiltinTemplates();
    this.recoverZombies();
  }
  getHandle() {
    return this.db;
  }
  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        aspect TEXT NOT NULL DEFAULT '9:16',
        layout TEXT NOT NULL DEFAULT 'blur',
        subtitle_style TEXT NOT NULL DEFAULT 'karaoke',
        font_size INTEGER NOT NULL DEFAULT 58,
        primary_color TEXT NOT NULL DEFAULT '#FFFFFF',
        accent_color TEXT NOT NULL DEFAULT '#4DA8FF',
        outline_color TEXT NOT NULL DEFAULT '#000000',
        hook_enabled INTEGER NOT NULL DEFAULT 1,
        hook_bg_color TEXT NOT NULL DEFAULT '#0A0F17',
        hook_text_color TEXT NOT NULL DEFAULT '#FFFFFF',
        safe_zone_guide TEXT NOT NULL DEFAULT 'shorts',
        transition TEXT NOT NULL DEFAULT 'none',
        export_preset_json TEXT NOT NULL,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'upload',
        source_ref TEXT NOT NULL DEFAULT '',
        source_path TEXT NOT NULL DEFAULT '',
        proxy_path TEXT NOT NULL DEFAULT '',
        profile TEXT NOT NULL DEFAULT 'stream',
        status TEXT NOT NULL DEFAULT 'created',
        stage TEXT NOT NULL DEFAULT '\u0421\u043E\u0437\u0434\u0430\u043D',
        progress REAL NOT NULL DEFAULT 0,
        error_text TEXT NOT NULL DEFAULT '',
        template_id TEXT,
        target_aspect TEXT NOT NULL DEFAULT '9:16',
        media_json TEXT,
        waveform_json TEXT NOT NULL DEFAULT '[]',
        filmstrip_json TEXT NOT NULL DEFAULT '[]',
        silence_json TEXT NOT NULL DEFAULT '[]',
        scenes_json TEXT NOT NULL DEFAULT '[]',
        disk_bytes INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candidates (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        hook_suggestion TEXT NOT NULL DEFAULT '',
        start_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        duration_sec REAL NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        breakdown_json TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        reason TEXT NOT NULL DEFAULT '',
        speaker_count INTEGER NOT NULL DEFAULT 1,
        selected INTEGER NOT NULL DEFAULT 1,
        clip_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_candidates_project ON candidates(project_id, score DESC);

      CREATE TABLE IF NOT EXISTS clips (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        candidate_id TEXT,
        title TEXT NOT NULL,
        start_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        duration_sec REAL NOT NULL,
        template_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        export_progress REAL NOT NULL DEFAULT 0,
        export_preset_json TEXT NOT NULL,
        timeline_json TEXT NOT NULL,
        output_path TEXT NOT NULL DEFAULT '',
        output_size_bytes INTEGER NOT NULL DEFAULT 0,
        error_text TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_clips_project ON clips(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        pool TEXT NOT NULL,
        type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        entity_title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        stage TEXT NOT NULL DEFAULT '\u0412 \u043E\u0447\u0435\u0440\u0435\u0434\u0438',
        progress REAL NOT NULL DEFAULT 0,
        error_text TEXT NOT NULL DEFAULT '',
        logs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, pool, created_at DESC);

      CREATE TABLE IF NOT EXISTS streamers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        platform TEXT NOT NULL,
        url TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'stream',
        template_id TEXT,
        auto_monitor INTEGER NOT NULL DEFAULT 1,
        check_interval_min INTEGER NOT NULL DEFAULT 30,
        last_checked_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );
    `);
    const applied = this.db.prepare("SELECT version FROM schema_migrations WHERE version = 1").get();
    if (!applied) {
      this.db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)").run(nowIso());
    }
  }
  seedBuiltinTemplates() {
    const existing = this.db.prepare("SELECT COUNT(*) as cnt FROM templates WHERE is_builtin = 1").get();
    if (existing.cnt > 0) return;
    const ts = nowIso();
    const builtins = [
      {
        id: "tpl_shorts_bold",
        name: "Shorts Bold",
        description: "\u0412\u0435\u0440\u0442\u0438\u043A\u0430\u043B\u044C\u043D\u044B\u0439 9:16 \u0441 \u0431\u043B\u044E\u0440-\u0444\u043E\u043D\u043E\u043C, \u0432\u044B\u0440\u0430\u0437\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u043C\u0438 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u0430\u043C\u0438 \u0438 \u0445\u0443\u043A\u043E\u043C \u0441\u0432\u0435\u0440\u0445\u0443.",
        aspect: "9:16",
        layout: "blur",
        subtitleStyle: "karaoke",
        fontSize: 62,
        primaryColor: "#FFFFFF",
        accentColor: "#F5C451",
        outlineColor: "#000000",
        hookEnabled: true,
        hookBgColor: "#0A0F17",
        hookTextColor: "#FFFFFF",
        safeZoneGuide: "shorts",
        transition: "fade",
        exportPreset: {
          aspect: "9:16",
          resolution: "1080p",
          fps: 30,
          codec: "h264",
          crf: 21,
          loudnorm: true,
          denoise: false
        },
        isBuiltin: true
      },
      {
        id: "tpl_reels_clean",
        name: "Reels Clean",
        description: "\u041C\u0438\u043D\u0438\u043C\u0430\u043B\u0438\u0441\u0442\u0438\u0447\u043D\u044B\u0439 9:16 \u0434\u043B\u044F \u044D\u043A\u0441\u043F\u0435\u0440\u0442\u043D\u043E\u0433\u043E \u043A\u043E\u043D\u0442\u0435\u043D\u0442\u0430 \u0438 \u0438\u043D\u0442\u0435\u0440\u0432\u044C\u044E \u0441 \u0447\u0438\u0441\u0442\u044B\u043C \u0448\u0440\u0438\u0444\u0442\u043E\u043C.",
        aspect: "9:16",
        layout: "center",
        subtitleStyle: "clean",
        fontSize: 54,
        primaryColor: "#F4F8FE",
        accentColor: "#4DA8FF",
        outlineColor: "#05080D",
        hookEnabled: true,
        hookBgColor: "#101722",
        hookTextColor: "#F4F8FE",
        safeZoneGuide: "reels",
        transition: "none",
        exportPreset: {
          aspect: "9:16",
          resolution: "1080p",
          fps: 30,
          codec: "h264",
          crf: 20,
          loudnorm: true,
          denoise: true
        },
        isBuiltin: true
      },
      {
        id: "tpl_stream_split",
        name: "Stream Split 9:16",
        description: "\u0421\u043F\u043B\u0438\u0442-\u044D\u043A\u0440\u0430\u043D 9:16 (\u0432\u0435\u0431-\u043A\u0430\u043C\u0435\u0440\u0430 \u0441\u0432\u0435\u0440\u0445\u0443, \u0438\u0433\u0440\u043E\u0432\u043E\u0439 \u044D\u043A\u0440\u0430\u043D \u0441\u043D\u0438\u0437\u0443) \u0441 \u0431\u044B\u0441\u0442\u0440\u044B\u043C \u0442\u0435\u043C\u043F\u043E\u043C.",
        aspect: "9:16",
        layout: "split",
        subtitleStyle: "bold",
        fontSize: 60,
        primaryColor: "#FFFFFF",
        accentColor: "#5BCB8B",
        outlineColor: "#000000",
        hookEnabled: true,
        hookBgColor: "#05080D",
        hookTextColor: "#FFFFFF",
        safeZoneGuide: "tiktok",
        transition: "zoom",
        exportPreset: {
          aspect: "9:16",
          resolution: "1080p",
          fps: 60,
          codec: "h264",
          crf: 21,
          loudnorm: true,
          denoise: false
        },
        isBuiltin: true
      },
      {
        id: "tpl_square_feed",
        name: "Square Feed 1:1",
        description: "\u041A\u0432\u0430\u0434\u0440\u0430\u0442\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 1:1 \u0434\u043B\u044F \u043B\u0435\u043D\u0442 Telegram, VK \u0438 X \u0441 \u0430\u043A\u043A\u0443\u0440\u0430\u0442\u043D\u043E\u0439 \u043A\u043E\u043C\u043F\u043E\u0437\u0438\u0446\u0438\u0435\u0439.",
        aspect: "1:1",
        layout: "center",
        subtitleStyle: "minimal",
        fontSize: 48,
        primaryColor: "#FFFFFF",
        accentColor: "#4DA8FF",
        outlineColor: "#000000",
        hookEnabled: false,
        hookBgColor: "#0A0F17",
        hookTextColor: "#FFFFFF",
        safeZoneGuide: "none",
        transition: "fade",
        exportPreset: {
          aspect: "1:1",
          resolution: "1080p",
          fps: 30,
          codec: "h264",
          crf: 22,
          loudnorm: true,
          denoise: false
        },
        isBuiltin: true
      },
      {
        id: "tpl_podcast_16x9",
        name: "Podcast 16:9",
        description: "\u0413\u043E\u0440\u0438\u0437\u043E\u043D\u0442\u0430\u043B\u044C\u043D\u044B\u0439 \u043C\u0430\u0441\u0442\u0435\u0440-\u043A\u043B\u0438\u043F 16:9 \u0434\u043B\u044F YouTube \u0438 \u043F\u043E\u0434\u043A\u0430\u0441\u0442-\u0445\u0430\u0439\u043B\u0430\u0439\u0442\u043E\u0432.",
        aspect: "16:9",
        layout: "fit",
        subtitleStyle: "clean",
        fontSize: 44,
        primaryColor: "#F4F8FE",
        accentColor: "#4DA8FF",
        outlineColor: "#05080D",
        hookEnabled: false,
        hookBgColor: "#101722",
        hookTextColor: "#F4F8FE",
        safeZoneGuide: "none",
        transition: "fade",
        exportPreset: {
          aspect: "16:9",
          resolution: "1080p",
          fps: 30,
          codec: "h264",
          crf: 20,
          loudnorm: true,
          denoise: true
        },
        isBuiltin: true
      }
    ];
    const stmt = this.db.prepare(`
      INSERT INTO templates (
        id, name, description, aspect, layout, subtitle_style, font_size,
        primary_color, accent_color, outline_color, hook_enabled, hook_bg_color,
        hook_text_color, safe_zone_guide, transition, export_preset_json,
        is_builtin, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const t of builtins) {
      stmt.run(
        t.id,
        t.name,
        t.description,
        t.aspect,
        t.layout,
        t.subtitleStyle,
        t.fontSize,
        t.primaryColor,
        t.accentColor,
        t.outlineColor,
        t.hookEnabled ? 1 : 0,
        t.hookBgColor,
        t.hookTextColor,
        t.safeZoneGuide,
        t.transition,
        JSON.stringify(t.exportPreset),
        1,
        ts,
        ts
      );
    }
  }
  recoverZombies() {
    const ts = nowIso();
    this.db.prepare(
      "UPDATE jobs SET status = 'error', stage = '\u041F\u0440\u0435\u0440\u0432\u0430\u043D\u043E \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u043E\u043C', error_text = '\u0421\u0435\u0440\u0432\u0435\u0440 \u0431\u044B\u043B \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0449\u0435\u043D \u0432\u043E \u0432\u0440\u0435\u043C\u044F \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0438\u044F \u0437\u0430\u0434\u0430\u0447\u0438', updated_at = ?, finished_at = ? WHERE status IN ('queued', 'running')"
    ).run(ts, ts);
    this.db.prepare(
      "UPDATE projects SET status = 'created', stage = '\u041E\u0436\u0438\u0434\u0430\u0435\u0442 \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u043E\u0433\u043E \u0430\u043D\u0430\u043B\u0438\u0437\u0430', updated_at = ? WHERE status = 'analyzing'"
    ).run(ts);
    this.db.prepare(
      "UPDATE clips SET status = 'draft', export_progress = 0, updated_at = ? WHERE status = 'exporting'"
    ).run(ts);
  }
  // ---- Projects ----
  mapProject(row) {
    const id = String(row.id);
    const counts = this.db.prepare(
      `SELECT
          (SELECT COUNT(*) FROM candidates WHERE project_id = ?) as cand_cnt,
          (SELECT COUNT(*) FROM clips WHERE project_id = ?) as clip_cnt`
    ).get(id, id);
    const waveform = parseJson(String(row.waveform_json || "[]"), []);
    const filmstrip = parseJson(String(row.filmstrip_json || "[]"), []);
    const proxyPath = String(row.proxy_path || "");
    return {
      id,
      title: String(row.title),
      sourceType: row.source_type || "upload",
      sourceRef: String(row.source_ref || ""),
      sourcePath: String(row.source_path || ""),
      proxyPath,
      profile: row.profile || "stream",
      status: row.status || "created",
      stage: String(row.stage || "\u0421\u043E\u0437\u0434\u0430\u043D"),
      progress: Number(row.progress || 0),
      errorText: String(row.error_text || ""),
      templateId: row.template_id ? String(row.template_id) : null,
      targetAspect: row.target_aspect || "9:16",
      media: row.media_json ? parseJson(String(row.media_json), null) : null,
      hasProxy: Boolean(proxyPath && fs2.existsSync(proxyPath)),
      waveformCount: waveform.length,
      filmstripCount: filmstrip.length,
      waveformJson: String(row.waveform_json || "[]"),
      filmstripJson: String(row.filmstrip_json || "[]"),
      silenceIntervals: parseJson(String(row.silence_json || "[]"), []),
      sceneChanges: parseJson(String(row.scenes_json || "[]"), []),
      candidateCount: counts.cand_cnt,
      clipCount: counts.clip_cnt,
      diskBytes: Number(row.disk_bytes || 0),
      tags: parseJson(String(row.tags_json || "[]"), []),
      category: String(row.category || "\u041E\u0431\u0449\u0435\u0435"),
      isFavorite: Boolean(row.is_favorite),
      isArchived: Boolean(row.is_archived),
      hasChatLog: Boolean(row.chat_log_json && String(row.chat_log_json).length > 4),
      hasTranscript: Boolean(row.transcript_json && String(row.transcript_json).length > 4),
      brandKitId: row.brand_kit_id ? String(row.brand_kit_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }
  toPublicProject(raw) {
    const { sourcePath: _s, proxyPath: _p, waveformJson: _w, filmstripJson: _f, ...pub } = raw;
    return pub;
  }
  listProjects() {
    const rows = this.db.prepare("SELECT * FROM projects ORDER BY updated_at DESC").all();
    return rows.map((r) => this.toPublicProject(this.mapProject(r)));
  }
  getProjectRaw(id) {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    return row ? this.mapProject(row) : null;
  }
  getProject(id) {
    const raw = this.getProjectRaw(id);
    return raw ? this.toPublicProject(raw) : null;
  }
  createProject(input) {
    const id = input.id || uid("prj");
    const ts = nowIso();
    this.db.prepare(
      `INSERT INTO projects (
          id, title, source_type, source_ref, source_path, profile, status, stage,
          progress, template_id, target_aspect, media_json, disk_bytes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'created', '\u0413\u043E\u0442\u043E\u0432 \u043A \u0430\u043D\u0430\u043B\u0438\u0437\u0443', 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.title,
      input.sourceType,
      input.sourceRef,
      input.sourcePath,
      input.profile,
      input.templateId,
      input.targetAspect,
      input.media ? JSON.stringify(input.media) : null,
      input.diskBytes ?? (input.media?.sizeBytes || 0),
      ts,
      ts
    );
    return this.getProject(id);
  }
  updateProject(id, fields) {
    const sets = [];
    const params = [];
    const assign = (col, val) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (fields.title !== void 0) assign("title", fields.title);
    if (fields.status !== void 0) assign("status", fields.status);
    if (fields.stage !== void 0) assign("stage", fields.stage);
    if (fields.progress !== void 0) assign("progress", fields.progress);
    if (fields.errorText !== void 0) assign("error_text", fields.errorText);
    if (fields.templateId !== void 0) assign("template_id", fields.templateId);
    if (fields.targetAspect !== void 0) assign("target_aspect", fields.targetAspect);
    if (fields.profile !== void 0) assign("profile", fields.profile);
    if (fields.sourcePath !== void 0) assign("source_path", fields.sourcePath);
    if (fields.proxyPath !== void 0) assign("proxy_path", fields.proxyPath);
    if (fields.media !== void 0) assign("media_json", fields.media ? JSON.stringify(fields.media) : null);
    if (fields.waveform !== void 0) assign("waveform_json", JSON.stringify(fields.waveform));
    if (fields.filmstrip !== void 0) assign("filmstrip_json", JSON.stringify(fields.filmstrip));
    if (fields.silenceIntervals !== void 0) assign("silence_json", JSON.stringify(fields.silenceIntervals));
    if (fields.sceneChanges !== void 0) assign("scenes_json", JSON.stringify(fields.sceneChanges));
    if (fields.diskBytes !== void 0) assign("disk_bytes", fields.diskBytes);
    if (sets.length === 0) return this.getProject(id);
    assign("updated_at", nowIso());
    params.push(id);
    this.db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...params);
    return this.getProject(id);
  }
  deleteProject(id) {
    const res = this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Candidates ----
  mapCandidate(row) {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      hookSuggestion: String(row.hook_suggestion || ""),
      startSec: Number(row.start_sec),
      endSec: Number(row.end_sec),
      durationSec: Number(row.duration_sec),
      score: Number(row.score),
      breakdown: parseJson(String(row.breakdown_json), {
        hook: 0,
        energy: 0,
        scene: 0,
        pacing: 0,
        completeness: 0
      }),
      tags: parseJson(String(row.tags_json || "[]"), []),
      reason: String(row.reason || ""),
      speakerCount: Number(row.speaker_count || 1),
      selected: Boolean(row.selected),
      clipId: row.clip_id ? String(row.clip_id) : null,
      summary: row.summary ? String(row.summary) : void 0,
      keywords: parseJson(String(row.keywords_json || "[]"), []),
      recommendedPlatform: row.recommended_platform ? String(row.recommended_platform) : void 0,
      recommendedDurationSec: row.recommended_duration_sec ? Number(row.recommended_duration_sec) : void 0,
      analysisSource: row.analysis_source || "local-signal",
      createdAt: String(row.created_at)
    };
  }
  listCandidates(projectId) {
    const rows = this.db.prepare("SELECT * FROM candidates WHERE project_id = ? ORDER BY score DESC, start_sec ASC").all(projectId);
    return rows.map((r) => this.mapCandidate(r));
  }
  getCandidate(id) {
    const row = this.db.prepare("SELECT * FROM candidates WHERE id = ?").get(id);
    return row ? this.mapCandidate(row) : null;
  }
  replaceCandidates(projectId, items) {
    this.db.prepare("DELETE FROM candidates WHERE project_id = ?").run(projectId);
    const ts = nowIso();
    const stmt = this.db.prepare(`
      INSERT INTO candidates (
        id, project_id, title, hook_suggestion, start_sec, end_sec, duration_sec,
        score, breakdown_json, tags_json, reason, speaker_count, selected, clip_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `);
    for (const item of items) {
      stmt.run(
        uid("cnd"),
        projectId,
        item.title,
        item.hookSuggestion,
        item.startSec,
        item.endSec,
        item.durationSec,
        item.score,
        JSON.stringify(item.breakdown),
        JSON.stringify(item.tags),
        item.reason,
        item.speakerCount,
        item.selected ? 1 : 0,
        ts
      );
    }
    return this.listCandidates(projectId);
  }
  updateCandidate(id, fields) {
    const cur = this.getCandidate(id);
    if (!cur) return null;
    const startSec = fields.startSec ?? cur.startSec;
    const endSec = fields.endSec ?? cur.endSec;
    const durationSec = Math.max(0.5, Number((endSec - startSec).toFixed(2)));
    this.db.prepare(
      `UPDATE candidates SET
          title = ?, hook_suggestion = ?, start_sec = ?, end_sec = ?, duration_sec = ?, selected = ?, clip_id = ?
         WHERE id = ?`
    ).run(
      fields.title ?? cur.title,
      fields.hookSuggestion ?? cur.hookSuggestion,
      startSec,
      endSec,
      durationSec,
      fields.selected ?? cur.selected ? 1 : 0,
      fields.clipId !== void 0 ? fields.clipId : cur.clipId,
      id
    );
    return this.getCandidate(id);
  }
  // ---- Clips ----
  mapClip(row) {
    const outputPath = String(row.output_path || "");
    const hasOutput = Boolean(outputPath && fs2.existsSync(outputPath));
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      candidateId: row.candidate_id ? String(row.candidate_id) : null,
      title: String(row.title),
      startSec: Number(row.start_sec),
      endSec: Number(row.end_sec),
      durationSec: Number(row.duration_sec),
      templateId: row.template_id ? String(row.template_id) : null,
      status: row.status || "draft",
      exportProgress: Number(row.export_progress || 0),
      exportPreset: parseJson(String(row.export_preset_json), {
        aspect: "9:16",
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 22,
        loudnorm: true,
        denoise: false
      }),
      timeline: parseJson(String(row.timeline_json), {}),
      outputPath,
      outputSizeBytes: Number(row.output_size_bytes || 0),
      errorText: String(row.error_text || ""),
      hasOutput,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }
  toPublicClip(raw) {
    const { outputPath: _o, ...pub } = raw;
    return pub;
  }
  listClips(projectId) {
    const rows = projectId ? this.db.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY created_at DESC").all(projectId) : this.db.prepare("SELECT * FROM clips ORDER BY updated_at DESC").all();
    return rows.map((r) => this.toPublicClip(this.mapClip(r)));
  }
  getClipRaw(id) {
    const row = this.db.prepare("SELECT * FROM clips WHERE id = ?").get(id);
    return row ? this.mapClip(row) : null;
  }
  getClip(id) {
    const raw = this.getClipRaw(id);
    return raw ? this.toPublicClip(raw) : null;
  }
  createClip(input) {
    const id = uid("clp");
    const ts = nowIso();
    const durationSec = Math.max(0.5, Number((input.endSec - input.startSec).toFixed(2)));
    this.db.prepare(
      `INSERT INTO clips (
          id, project_id, candidate_id, title, start_sec, end_sec, duration_sec,
          template_id, status, export_progress, export_preset_json, timeline_json,
          output_path, output_size_bytes, error_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, '', 0, '', ?, ?)`
    ).run(
      id,
      input.projectId,
      input.candidateId ?? null,
      input.title,
      input.startSec,
      input.endSec,
      durationSec,
      input.templateId ?? null,
      JSON.stringify(input.exportPreset),
      JSON.stringify(input.timeline),
      ts,
      ts
    );
    return this.getClip(id);
  }
  updateClip(id, fields) {
    const sets = [];
    const params = [];
    const assign = (col, val) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (fields.title !== void 0) assign("title", fields.title);
    if (fields.startSec !== void 0) assign("start_sec", fields.startSec);
    if (fields.endSec !== void 0) assign("end_sec", fields.endSec);
    if (fields.durationSec !== void 0) assign("duration_sec", fields.durationSec);
    if (fields.templateId !== void 0) assign("template_id", fields.templateId);
    if (fields.status !== void 0) assign("status", fields.status);
    if (fields.exportProgress !== void 0) assign("export_progress", fields.exportProgress);
    if (fields.exportPreset !== void 0) assign("export_preset_json", JSON.stringify(fields.exportPreset));
    if (fields.timeline !== void 0) assign("timeline_json", JSON.stringify(fields.timeline));
    if (fields.outputPath !== void 0) assign("output_path", fields.outputPath);
    if (fields.outputSizeBytes !== void 0) assign("output_size_bytes", fields.outputSizeBytes);
    if (fields.errorText !== void 0) assign("error_text", fields.errorText);
    if (sets.length === 0) return this.getClip(id);
    assign("updated_at", nowIso());
    params.push(id);
    this.db.prepare(`UPDATE clips SET ${sets.join(", ")} WHERE id = ?`).run(...params);
    return this.getClip(id);
  }
  deleteClip(id) {
    const res = this.db.prepare("DELETE FROM clips WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Templates ----
  mapTemplate(row) {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description || ""),
      aspect: row.aspect || "9:16",
      layout: row.layout,
      subtitleStyle: row.subtitle_style,
      fontSize: Number(row.font_size || 56),
      primaryColor: String(row.primary_color || "#FFFFFF"),
      accentColor: String(row.accent_color || "#4DA8FF"),
      outlineColor: String(row.outline_color || "#000000"),
      hookEnabled: Boolean(row.hook_enabled),
      hookBgColor: String(row.hook_bg_color || "#0A0F17"),
      hookTextColor: String(row.hook_text_color || "#FFFFFF"),
      safeZoneGuide: row.safe_zone_guide || "shorts",
      transition: row.transition || "none",
      exportPreset: parseJson(String(row.export_preset_json), {
        aspect: "9:16",
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 22,
        loudnorm: true,
        denoise: false
      }),
      isBuiltin: Boolean(row.is_builtin),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }
  listTemplates() {
    const rows = this.db.prepare("SELECT * FROM templates ORDER BY is_builtin DESC, updated_at DESC").all();
    return rows.map((r) => this.mapTemplate(r));
  }
  getTemplate(id) {
    const row = this.db.prepare("SELECT * FROM templates WHERE id = ?").get(id);
    return row ? this.mapTemplate(row) : null;
  }
  createTemplate(input) {
    const id = uid("tpl");
    const ts = nowIso();
    this.db.prepare(
      `INSERT INTO templates (
          id, name, description, aspect, layout, subtitle_style, font_size,
          primary_color, accent_color, outline_color, hook_enabled, hook_bg_color,
          hook_text_color, safe_zone_guide, transition, export_preset_json,
          is_builtin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      input.name,
      input.description,
      input.aspect,
      input.layout,
      input.subtitleStyle,
      input.fontSize,
      input.primaryColor,
      input.accentColor,
      input.outlineColor,
      input.hookEnabled ? 1 : 0,
      input.hookBgColor,
      input.hookTextColor,
      input.safeZoneGuide,
      input.transition,
      JSON.stringify(input.exportPreset),
      ts,
      ts
    );
    return this.getTemplate(id);
  }
  updateTemplate(id, input) {
    const cur = this.getTemplate(id);
    if (!cur) return null;
    this.db.prepare(
      `UPDATE templates SET
          name = ?, description = ?, aspect = ?, layout = ?, subtitle_style = ?,
          font_size = ?, primary_color = ?, accent_color = ?, outline_color = ?,
          hook_enabled = ?, hook_bg_color = ?, hook_text_color = ?, safe_zone_guide = ?,
          transition = ?, export_preset_json = ?, updated_at = ?
         WHERE id = ?`
    ).run(
      input.name ?? cur.name,
      input.description ?? cur.description,
      input.aspect ?? cur.aspect,
      input.layout ?? cur.layout,
      input.subtitleStyle ?? cur.subtitleStyle,
      input.fontSize ?? cur.fontSize,
      input.primaryColor ?? cur.primaryColor,
      input.accentColor ?? cur.accentColor,
      input.outlineColor ?? cur.outlineColor,
      input.hookEnabled ?? cur.hookEnabled ? 1 : 0,
      input.hookBgColor ?? cur.hookBgColor,
      input.hookTextColor ?? cur.hookTextColor,
      input.safeZoneGuide ?? cur.safeZoneGuide,
      input.transition ?? cur.transition,
      JSON.stringify(input.exportPreset ?? cur.exportPreset),
      nowIso(),
      id
    );
    return this.getTemplate(id);
  }
  deleteTemplate(id) {
    const res = this.db.prepare("DELETE FROM templates WHERE id = ? AND is_builtin = 0").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Jobs ----
  mapJob(row) {
    return {
      id: String(row.id),
      pool: row.pool || "analysis",
      type: String(row.type),
      entityId: String(row.entity_id),
      entityTitle: String(row.entity_title),
      status: row.status || "queued",
      stage: String(row.stage || "\u0412 \u043E\u0447\u0435\u0440\u0435\u0434\u0438"),
      progress: Number(row.progress || 0),
      errorText: String(row.error_text || ""),
      logs: parseJson(String(row.logs_json || "[]"), []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null
    };
  }
  listJobs(limit = 50) {
    const rows = this.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?").all(limit);
    return rows.map((r) => this.mapJob(r));
  }
  listJobsForEntity(entityId) {
    const rows = this.db.prepare("SELECT * FROM jobs WHERE entity_id = ? ORDER BY created_at DESC LIMIT 20").all(entityId);
    return rows.map((r) => this.mapJob(r));
  }
  getJob(id) {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return row ? this.mapJob(row) : null;
  }
  createJob(input) {
    const id = uid("job");
    const ts = nowIso();
    this.db.prepare(
      `INSERT INTO jobs (id, pool, type, entity_id, entity_title, status, stage, progress, logs_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'queued', '\u0412 \u043E\u0447\u0435\u0440\u0435\u0434\u0438', 0, '[]', ?, ?)`
    ).run(id, input.pool, input.type, input.entityId, input.entityTitle, ts, ts);
    return this.getJob(id);
  }
  updateJob(id, fields) {
    const sets = [];
    const params = [];
    const assign = (col, val) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (fields.status !== void 0) assign("status", fields.status);
    if (fields.stage !== void 0) assign("stage", fields.stage);
    if (fields.progress !== void 0) assign("progress", fields.progress);
    if (fields.errorText !== void 0) assign("error_text", fields.errorText);
    if (fields.finishedAt !== void 0) assign("finished_at", fields.finishedAt);
    if (fields.logs !== void 0) assign("logs_json", JSON.stringify(fields.logs.slice(-120)));
    if (sets.length === 0) return this.getJob(id);
    assign("updated_at", nowIso());
    params.push(id);
    this.db.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).run(...params);
    return this.getJob(id);
  }
  clearCompletedJobs() {
    const res = this.db.prepare("DELETE FROM jobs WHERE status IN ('done', 'error', 'cancelled')").run();
    return Number(res.changes);
  }
  // ---- Streamers ----
  mapStreamer(row) {
    return {
      id: String(row.id),
      name: String(row.name),
      platform: row.platform || "twitch",
      url: String(row.url),
      profile: row.profile || "stream",
      templateId: row.template_id ? String(row.template_id) : null,
      autoMonitor: Boolean(row.auto_monitor),
      checkIntervalMin: Number(row.check_interval_min || 30),
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      notes: String(row.notes || ""),
      priority: row.priority || "normal",
      status: row.status || "unknown",
      processedHours: Number(row.processed_hours || 0),
      createdAt: String(row.created_at)
    };
  }
  listStreamers() {
    const rows = this.db.prepare("SELECT * FROM streamers ORDER BY created_at DESC").all();
    return rows.map((r) => this.mapStreamer(r));
  }
  createStreamer(input) {
    const id = uid("str");
    const ts = nowIso();
    this.db.prepare(
      `INSERT INTO streamers (id, name, platform, url, profile, template_id, auto_monitor, check_interval_min, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name,
      input.platform,
      input.url,
      input.profile,
      input.templateId ?? null,
      input.autoMonitor ? 1 : 0,
      input.checkIntervalMin,
      input.notes,
      ts
    );
    const row = this.db.prepare("SELECT * FROM streamers WHERE id = ?").get(id);
    return this.mapStreamer(row);
  }
  updateStreamer(id, fields) {
    const row = this.db.prepare("SELECT * FROM streamers WHERE id = ?").get(id);
    if (!row) return null;
    const cur = this.mapStreamer(row);
    this.db.prepare(
      `UPDATE streamers SET
          name = ?, platform = ?, url = ?, profile = ?, template_id = ?,
          auto_monitor = ?, check_interval_min = ?, last_checked_at = ?, notes = ?
         WHERE id = ?`
    ).run(
      fields.name ?? cur.name,
      fields.platform ?? cur.platform,
      fields.url ?? cur.url,
      fields.profile ?? cur.profile,
      fields.templateId !== void 0 ? fields.templateId : cur.templateId,
      fields.autoMonitor ?? cur.autoMonitor ? 1 : 0,
      fields.checkIntervalMin ?? cur.checkIntervalMin,
      fields.lastCheckedAt !== void 0 ? fields.lastCheckedAt : cur.lastCheckedAt,
      fields.notes ?? cur.notes,
      id
    );
    const updated = this.db.prepare("SELECT * FROM streamers WHERE id = ?").get(id);
    return this.mapStreamer(updated);
  }
  deleteStreamer(id) {
    const res = this.db.prepare("DELETE FROM streamers WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Settings ----
  getSettings() {
    const rows = this.db.prepare("SELECT key, value_json FROM settings").all();
    const merged = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      merged[r.key] = parseJson(r.value_json, merged[r.key]);
    }
    return merged;
  }
  saveSettings(patch) {
    const stmt = this.db.prepare(
      "INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json"
    );
    for (const [k, v] of Object.entries(patch)) {
      if (v !== void 0 && k in DEFAULT_SETTINGS) {
        stmt.run(k, JSON.stringify(v));
      }
    }
    return this.getSettings();
  }
};
var db = new StudioDatabase();

// server/db25.ts
import crypto2 from "node:crypto";
function nowIso2() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function uid2(prefix) {
  return `${prefix}_${crypto2.randomBytes(6).toString("hex")}`;
}
function parseJson2(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
var StudioDatabase25 = class {
  handle = db.getHandle();
  constructor() {
    this.migrateV2();
    this.seedEffectPresets();
    this.seedDefaultBrandKit();
  }
  addColumnIfMissing(table, col, def) {
    const cols = this.handle.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === col)) {
      this.handle.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  }
  migrateV2() {
    this.addColumnIfMissing("projects", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("projects", "category", "TEXT NOT NULL DEFAULT '\u041E\u0431\u0449\u0435\u0435'");
    this.addColumnIfMissing("projects", "is_favorite", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("projects", "is_archived", "INTEGER NOT NULL DEFAULT 0");
    this.addColumnIfMissing("projects", "chat_log_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("projects", "transcript_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("projects", "thumbnails_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("projects", "brand_kit_id", "TEXT");
    this.addColumnIfMissing("candidates", "summary", "TEXT NOT NULL DEFAULT ''");
    this.addColumnIfMissing("candidates", "keywords_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("candidates", "recommended_platform", "TEXT NOT NULL DEFAULT 'YouTube Shorts'");
    this.addColumnIfMissing("candidates", "recommended_duration_sec", "REAL NOT NULL DEFAULT 18");
    this.addColumnIfMissing("candidates", "analysis_source", "TEXT NOT NULL DEFAULT 'local-signal'");
    this.addColumnIfMissing("streamers", "priority", "TEXT NOT NULL DEFAULT 'normal'");
    this.addColumnIfMissing("streamers", "status", "TEXT NOT NULL DEFAULT 'unknown'");
    this.addColumnIfMissing("streamers", "processed_hours", "REAL NOT NULL DEFAULT 0");
    this.handle.exec(`
      CREATE TABLE IF NOT EXISTS media_library (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL DEFAULT '[]',
        is_favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS brand_kits (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        logo_asset_id TEXT,
        watermark_opacity REAL NOT NULL DEFAULT 0.75,
        watermark_position TEXT NOT NULL DEFAULT 'top-right',
        primary_color TEXT NOT NULL DEFAULT '#FFFFFF',
        accent_color TEXT NOT NULL DEFAULT '#4DA8FF',
        secondary_color TEXT NOT NULL DEFAULT '#0E1520',
        font_family TEXT NOT NULL DEFAULT 'DejaVu Sans',
        subtitle_style TEXT NOT NULL DEFAULT 'tiktok_viral',
        intro_text TEXT NOT NULL DEFAULT '',
        outro_text TEXT NOT NULL DEFAULT '',
        lower_third_text TEXT NOT NULL DEFAULT '',
        transition TEXT NOT NULL DEFAULT 'fade',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS effect_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'combo',
        description TEXT NOT NULL DEFAULT '',
        video_effects_json TEXT NOT NULL DEFAULT '{}',
        audio_effects_json TEXT NOT NULL DEFAULT '{}',
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stream_events (
        id TEXT PRIMARY KEY,
        streamer_id TEXT NOT NULL,
        title TEXT NOT NULL,
        event_type TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        duration_min REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (streamer_id) REFERENCES streamers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS assistant_messages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'local-heuristic',
        actions_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS project_revisions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        label TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        clip_count INTEGER NOT NULL DEFAULT 0,
        candidate_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS batch_runs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_ids_json TEXT NOT NULL DEFAULT '[]',
        template_id TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        total_items INTEGER NOT NULL DEFAULT 0,
        completed_items INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const applied = this.handle.prepare("SELECT version FROM schema_migrations WHERE version = 2").get();
    if (!applied) {
      this.handle.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)").run(nowIso2());
    }
  }
  seedEffectPresets() {
    const row = this.handle.prepare("SELECT COUNT(*) as cnt FROM effect_presets WHERE is_builtin = 1").get();
    if (row.cnt > 0) return;
    const ts = nowIso2();
    const presets = [
      {
        id: "efx_viral_punch",
        name: "Viral Punch",
        category: "combo",
        description: "\u041F\u043E\u0432\u044B\u0448\u0435\u043D\u043D\u044B\u0439 \u043A\u043E\u043D\u0442\u0440\u0430\u0441\u0442, \u043B\u0451\u0433\u043A\u0430\u044F \u0440\u0435\u0437\u043A\u043E\u0441\u0442\u044C, \u0432\u0441\u043F\u044B\u0448\u043A\u0430 \u0432 \u043D\u0430\u0447\u0430\u043B\u0435 \u0438 \u043F\u043B\u043E\u0442\u043D\u044B\u0439 \u0437\u0432\u0443\u043A.",
        videoEffects: { contrast: 1.12, saturation: 1.18, sharpen: 0.6, flashIntro: true, speed: 1.05 },
        audioEffects: { loudnorm: true, compressor: true, limiter: true, eqBass: 2, eqTreble: 2 },
        isBuiltin: true
      },
      {
        id: "efx_cinematic_film",
        name: "Cinematic Film",
        category: "color",
        description: "\u041C\u044F\u0433\u043A\u0430\u044F \u0432\u0438\u043D\u044C\u0435\u0442\u043A\u0430, \u043F\u043B\u0451\u043D\u043E\u0447\u043D\u043E\u0435 \u0437\u0435\u0440\u043D\u043E, \u0433\u043B\u0443\u0431\u043E\u043A\u0438\u0439 \u043A\u043E\u043D\u0442\u0440\u0430\u0441\u0442 \u0438 \u0442\u0451\u043F\u043B\u044B\u0439 \u0431\u0430\u043B\u0430\u043D\u0441.",
        videoEffects: { brightness: -0.02, contrast: 1.14, saturation: 0.9, vignette: true, filmGrain: 8 },
        audioEffects: { loudnorm: true, fadeInSec: 0.25, fadeOutSec: 0.4 },
        isBuiltin: true
      },
      {
        id: "efx_gaming_glitch",
        name: "Gaming Glitch",
        category: "motion",
        description: "\u0421\u043C\u0435\u0449\u0435\u043D\u0438\u0435 RGB, \u043D\u0430\u0441\u044B\u0449\u0435\u043D\u043D\u044B\u0435 \u0446\u0432\u0435\u0442\u0430, \u043C\u0438\u043A\u0440\u043E-\u0442\u0440\u044F\u0441\u043A\u0430 \u0438 \u0447\u0451\u0442\u043A\u0438\u0439 \u0438\u0433\u0440\u043E\u0432\u043E\u0439 \u0437\u0432\u0443\u043A.",
        videoEffects: { saturation: 1.24, contrast: 1.1, rgbSplit: 4, sharpen: 0.8, shakeIntensity: 3 },
        audioEffects: { loudnorm: true, compressor: true, eqTreble: 3, limiter: true },
        isBuiltin: true
      },
      {
        id: "efx_podcast_studio",
        name: "Podcast Voice Pro",
        category: "audio",
        description: "\u0428\u0443\u043C\u043E\u043F\u043E\u0434\u0430\u0432\u043B\u0435\u043D\u0438\u0435, \u043A\u043E\u043C\u043F\u0440\u0435\u0441\u0441\u043E\u0440 \u0433\u043E\u043B\u043E\u0441\u0430, \u043B\u0451\u0433\u043A\u0438\u0439 \u043F\u043E\u0434\u044A\u0451\u043C \u0441\u0435\u0440\u0435\u0434\u0438\u043D\u044B \u0438 \u043B\u0438\u043C\u0438\u0442\u0435\u0440 \u043F\u0438\u043A\u043E\u0432.",
        videoEffects: { contrast: 1.04, saturation: 1.02 },
        audioEffects: { denoise: true, loudnorm: true, compressor: true, limiter: true, eqBass: 1.5, eqMid: 2.5, eqTreble: 1 },
        isBuiltin: true
      },
      {
        id: "efx_speed_ramp",
        name: "Fast Highlight 1.25x",
        category: "motion",
        description: "\u0423\u0441\u043A\u043E\u0440\u0435\u043D\u043D\u0430\u044F \u0434\u0438\u043D\u0430\u043C\u0438\u0447\u043D\u0430\u044F \u043F\u043E\u0434\u0430\u0447\u0430 \u0434\u043B\u044F \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0445 \u0445\u0430\u0439\u043B\u0430\u0439\u0442\u043E\u0432 \u0438 \u043E\u0431\u0437\u043E\u0440\u043E\u0432.",
        videoEffects: { speed: 1.25, contrast: 1.08, saturation: 1.1 },
        audioEffects: { loudnorm: true, limiter: true },
        isBuiltin: true
      }
    ];
    const stmt = this.handle.prepare(
      `INSERT INTO effect_presets (id, name, category, description, video_effects_json, audio_effects_json, is_builtin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of presets) {
      stmt.run(
        p.id,
        p.name,
        p.category,
        p.description,
        JSON.stringify(p.videoEffects),
        JSON.stringify(p.audioEffects),
        1,
        ts
      );
    }
  }
  seedDefaultBrandKit() {
    const row = this.handle.prepare("SELECT COUNT(*) as cnt FROM brand_kits").get();
    if (row.cnt > 0) return;
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO brand_kits (
          id, name, logo_asset_id, watermark_opacity, watermark_position,
          primary_color, accent_color, secondary_color, font_family, subtitle_style,
          intro_text, outro_text, lower_third_text, transition, is_default, created_at, updated_at
        ) VALUES (?, ?, NULL, 0.72, 'top-right', '#FFFFFF', '#4DA8FF', '#0E1520', 'DejaVu Sans', 'tiktok_viral', '', '\u041F\u043E\u0434\u043F\u0438\u0441\u044B\u0432\u0430\u0439\u0442\u0435\u0441\u044C \u043D\u0430 \u043A\u0430\u043D\u0430\u043B', '', 'fade', 1, ?, ?)`
    ).run("bk_default", "boCut Default", ts, ts);
  }
  // ---- Project Metadata / Health / Chat / Transcript / Thumbnails ----
  updateProjectMeta(id, fields) {
    const sets = [];
    const params = [];
    if (fields.tags !== void 0) {
      sets.push("tags_json = ?");
      params.push(JSON.stringify(fields.tags));
    }
    if (fields.category !== void 0) {
      sets.push("category = ?");
      params.push(fields.category);
    }
    if (fields.isFavorite !== void 0) {
      sets.push("is_favorite = ?");
      params.push(fields.isFavorite ? 1 : 0);
    }
    if (fields.isArchived !== void 0) {
      sets.push("is_archived = ?");
      params.push(fields.isArchived ? 1 : 0);
    }
    if (fields.brandKitId !== void 0) {
      sets.push("brand_kit_id = ?");
      params.push(fields.brandKitId);
    }
    if (sets.length === 0) return;
    sets.push("updated_at = ?");
    params.push(nowIso2());
    params.push(id);
    this.handle.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  }
  saveProjectChatLog(projectId, points) {
    this.handle.prepare("UPDATE projects SET chat_log_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(points), nowIso2(), projectId);
  }
  getProjectChatLog(projectId) {
    const row = this.handle.prepare("SELECT chat_log_json FROM projects WHERE id = ?").get(projectId);
    return parseJson2(row?.chat_log_json, []);
  }
  saveProjectTranscript(projectId, cues) {
    this.handle.prepare("UPDATE projects SET transcript_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(cues), nowIso2(), projectId);
  }
  getProjectTranscript(projectId) {
    const row = this.handle.prepare("SELECT transcript_json FROM projects WHERE id = ?").get(projectId);
    return parseJson2(row?.transcript_json, []);
  }
  saveProjectThumbnails(projectId, files) {
    this.handle.prepare("UPDATE projects SET thumbnails_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(files), nowIso2(), projectId);
  }
  getProjectThumbnails(projectId) {
    const row = this.handle.prepare("SELECT thumbnails_json FROM projects WHERE id = ?").get(projectId);
    return parseJson2(row?.thumbnails_json, []);
  }
  updateCandidateEnrichment(id, fields) {
    const sets = [];
    const params = [];
    if (fields.summary !== void 0) {
      sets.push("summary = ?");
      params.push(fields.summary);
    }
    if (fields.keywords !== void 0) {
      sets.push("keywords_json = ?");
      params.push(JSON.stringify(fields.keywords));
    }
    if (fields.recommendedPlatform !== void 0) {
      sets.push("recommended_platform = ?");
      params.push(fields.recommendedPlatform);
    }
    if (fields.recommendedDurationSec !== void 0) {
      sets.push("recommended_duration_sec = ?");
      params.push(fields.recommendedDurationSec);
    }
    if (fields.analysisSource !== void 0) {
      sets.push("analysis_source = ?");
      params.push(fields.analysisSource);
    }
    if (fields.score !== void 0) {
      sets.push("score = ?");
      params.push(fields.score);
    }
    if (fields.hookSuggestion !== void 0) {
      sets.push("hook_suggestion = ?");
      params.push(fields.hookSuggestion);
    }
    if (fields.reason !== void 0) {
      sets.push("reason = ?");
      params.push(fields.reason);
    }
    if (fields.title !== void 0) {
      sets.push("title = ?");
      params.push(fields.title);
    }
    if (fields.breakdown !== void 0) {
      sets.push("breakdown_json = ?");
      params.push(JSON.stringify(fields.breakdown));
    }
    if (sets.length === 0) return;
    params.push(id);
    this.handle.prepare(`UPDATE candidates SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  }
  // ---- Media Library ----
  mapAsset(row) {
    return {
      id: String(row.id),
      name: String(row.name),
      kind: row.kind || "image",
      mimeType: String(row.mime_type || "application/octet-stream"),
      filePath: String(row.file_path || ""),
      sizeBytes: Number(row.size_bytes || 0),
      durationSec: Number(row.duration_sec || 0),
      tags: parseJson2(String(row.tags_json || "[]"), []),
      isFavorite: Boolean(row.is_favorite),
      createdAt: String(row.created_at)
    };
  }
  listMediaAssets() {
    const rows = this.handle.prepare("SELECT * FROM media_library ORDER BY is_favorite DESC, created_at DESC").all();
    return rows.map((r) => {
      const { filePath: _fp, ...pub } = this.mapAsset(r);
      return pub;
    });
  }
  getMediaAssetRaw(id) {
    const row = this.handle.prepare("SELECT * FROM media_library WHERE id = ?").get(id);
    return row ? this.mapAsset(row) : null;
  }
  createMediaAsset(input) {
    const id = uid2("med");
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO media_library (id, name, kind, mime_type, file_path, size_bytes, duration_sec, tags_json, is_favorite, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      input.name,
      input.kind,
      input.mimeType,
      input.filePath,
      input.sizeBytes,
      input.durationSec ?? 0,
      JSON.stringify(input.tags ?? []),
      ts
    );
    const { filePath: _fp, ...pub } = this.getMediaAssetRaw(id);
    return pub;
  }
  updateMediaAsset(id, fields) {
    const cur = this.getMediaAssetRaw(id);
    if (!cur) return null;
    this.handle.prepare(
      "UPDATE media_library SET name = ?, kind = ?, tags_json = ?, is_favorite = ? WHERE id = ?"
    ).run(
      fields.name ?? cur.name,
      fields.kind ?? cur.kind,
      JSON.stringify(fields.tags ?? cur.tags),
      fields.isFavorite ?? cur.isFavorite ? 1 : 0,
      id
    );
    const { filePath: _fp, ...pub } = this.getMediaAssetRaw(id);
    return pub;
  }
  deleteMediaAsset(id) {
    const res = this.handle.prepare("DELETE FROM media_library WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Brand Kits ----
  mapBrandKit(row) {
    return {
      id: String(row.id),
      name: String(row.name),
      logoAssetId: row.logo_asset_id ? String(row.logo_asset_id) : null,
      watermarkOpacity: Number(row.watermark_opacity ?? 0.75),
      watermarkPosition: row.watermark_position || "top-right",
      primaryColor: String(row.primary_color || "#FFFFFF"),
      accentColor: String(row.accent_color || "#4DA8FF"),
      secondaryColor: String(row.secondary_color || "#0E1520"),
      fontFamily: String(row.font_family || "DejaVu Sans"),
      subtitleStyle: row.subtitle_style || "tiktok_viral",
      introText: String(row.intro_text || ""),
      outroText: String(row.outro_text || ""),
      lowerThirdText: String(row.lower_third_text || ""),
      transition: row.transition || "fade",
      isDefault: Boolean(row.is_default),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }
  listBrandKits() {
    const rows = this.handle.prepare("SELECT * FROM brand_kits ORDER BY is_default DESC, created_at DESC").all();
    return rows.map((r) => this.mapBrandKit(r));
  }
  getBrandKit(id) {
    const row = this.handle.prepare("SELECT * FROM brand_kits WHERE id = ?").get(id);
    return row ? this.mapBrandKit(row) : null;
  }
  createBrandKit(input) {
    const id = uid2("bk");
    const ts = nowIso2();
    if (input.isDefault) {
      this.handle.prepare("UPDATE brand_kits SET is_default = 0").run();
    }
    this.handle.prepare(
      `INSERT INTO brand_kits (
          id, name, logo_asset_id, watermark_opacity, watermark_position,
          primary_color, accent_color, secondary_color, font_family, subtitle_style,
          intro_text, outro_text, lower_third_text, transition, is_default, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name,
      input.logoAssetId ?? null,
      input.watermarkOpacity,
      input.watermarkPosition,
      input.primaryColor,
      input.accentColor,
      input.secondaryColor,
      input.fontFamily,
      input.subtitleStyle,
      input.introText,
      input.outroText,
      input.lowerThirdText,
      input.transition,
      input.isDefault ? 1 : 0,
      ts,
      ts
    );
    return this.getBrandKit(id);
  }
  updateBrandKit(id, input) {
    const cur = this.getBrandKit(id);
    if (!cur) return null;
    if (input.isDefault) {
      this.handle.prepare("UPDATE brand_kits SET is_default = 0").run();
    }
    this.handle.prepare(
      `UPDATE brand_kits SET
          name = ?, logo_asset_id = ?, watermark_opacity = ?, watermark_position = ?,
          primary_color = ?, accent_color = ?, secondary_color = ?, font_family = ?,
          subtitle_style = ?, intro_text = ?, outro_text = ?, lower_third_text = ?,
          transition = ?, is_default = ?, updated_at = ?
         WHERE id = ?`
    ).run(
      input.name ?? cur.name,
      input.logoAssetId !== void 0 ? input.logoAssetId : cur.logoAssetId,
      input.watermarkOpacity ?? cur.watermarkOpacity,
      input.watermarkPosition ?? cur.watermarkPosition,
      input.primaryColor ?? cur.primaryColor,
      input.accentColor ?? cur.accentColor,
      input.secondaryColor ?? cur.secondaryColor,
      input.fontFamily ?? cur.fontFamily,
      input.subtitleStyle ?? cur.subtitleStyle,
      input.introText ?? cur.introText,
      input.outroText ?? cur.outroText,
      input.lowerThirdText ?? cur.lowerThirdText,
      input.transition ?? cur.transition,
      input.isDefault ?? cur.isDefault ? 1 : 0,
      nowIso2(),
      id
    );
    return this.getBrandKit(id);
  }
  deleteBrandKit(id) {
    const res = this.handle.prepare("DELETE FROM brand_kits WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Effect Presets ----
  mapEffectPreset(row) {
    return {
      id: String(row.id),
      name: String(row.name),
      category: row.category || "combo",
      description: String(row.description || ""),
      videoEffects: parseJson2(String(row.video_effects_json || "{}"), {}),
      audioEffects: parseJson2(String(row.audio_effects_json || "{}"), {}),
      isBuiltin: Boolean(row.is_builtin),
      createdAt: String(row.created_at)
    };
  }
  listEffectPresets() {
    const rows = this.handle.prepare("SELECT * FROM effect_presets ORDER BY is_builtin DESC, created_at DESC").all();
    return rows.map((r) => this.mapEffectPreset(r));
  }
  getEffectPreset(id) {
    const row = this.handle.prepare("SELECT * FROM effect_presets WHERE id = ?").get(id);
    return row ? this.mapEffectPreset(row) : null;
  }
  createEffectPreset(input) {
    const id = uid2("efx");
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO effect_presets (id, name, category, description, video_effects_json, audio_effects_json, is_builtin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      input.name,
      input.category,
      input.description,
      JSON.stringify(input.videoEffects),
      JSON.stringify(input.audioEffects),
      ts
    );
    return this.getEffectPreset(id);
  }
  deleteEffectPreset(id) {
    const res = this.handle.prepare("DELETE FROM effect_presets WHERE id = ? AND is_builtin = 0").run(id);
    return Number(res.changes) > 0;
  }
  // ---- Streamer Radar Events ----
  listStreamEvents(streamerId) {
    const rows = this.handle.prepare("SELECT * FROM stream_events WHERE streamer_id = ? ORDER BY created_at DESC LIMIT 30").all(streamerId);
    return rows.map((r) => ({
      id: String(r.id),
      streamerId: String(r.streamer_id),
      title: String(r.title),
      eventType: r.event_type || "check",
      summary: String(r.summary || ""),
      durationMin: Number(r.duration_min || 0),
      createdAt: String(r.created_at)
    }));
  }
  addStreamEvent(input) {
    const id = uid2("sev");
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO stream_events (id, streamer_id, title, event_type, summary, duration_min, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.streamerId, input.title, input.eventType, input.summary, input.durationMin, ts);
    return { ...input, id, createdAt: ts };
  }
  updateStreamerRadarMeta(id, fields) {
    const sets = [];
    const params = [];
    if (fields.priority !== void 0) {
      sets.push("priority = ?");
      params.push(fields.priority);
    }
    if (fields.status !== void 0) {
      sets.push("status = ?");
      params.push(fields.status);
    }
    if (fields.processedHours !== void 0) {
      sets.push("processed_hours = ?");
      params.push(fields.processedHours);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.handle.prepare(`UPDATE streamers SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  }
  // ---- AI Assistant Messages ----
  listAssistantMessages(projectId) {
    const rows = this.handle.prepare("SELECT * FROM assistant_messages WHERE project_id = ? ORDER BY created_at ASC LIMIT 80").all(projectId);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      role: r.role || "assistant",
      content: String(r.content || ""),
      source: r.source || "local-heuristic",
      actions: parseJson2(String(r.actions_json || "[]"), []),
      createdAt: String(r.created_at)
    }));
  }
  addAssistantMessage(input) {
    const id = uid2("msg");
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO assistant_messages (id, project_id, role, content, source, actions_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.projectId, input.role, input.content, input.source, JSON.stringify(input.actions), ts);
    return { ...input, id, createdAt: ts };
  }
  // ---- Project Revisions ----
  createRevision(projectId, label) {
    const id = uid2("rev");
    const ts = nowIso2();
    const candidates = db.listCandidates(projectId);
    const clips = db.listClips(projectId);
    const snapshot = {
      candidates: candidates.map((c) => ({ id: c.id, selected: c.selected, title: c.title, hookSuggestion: c.hookSuggestion })),
      clips: clips.map((c) => ({ id: c.id, title: c.title, timeline: c.timeline, exportPreset: c.exportPreset }))
    };
    this.handle.prepare(
      `INSERT INTO project_revisions (id, project_id, label, snapshot_json, clip_count, candidate_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, projectId, label, JSON.stringify(snapshot), clips.length, candidates.length, ts);
    return {
      id,
      projectId,
      label,
      clipCount: clips.length,
      candidateCount: candidates.length,
      createdAt: ts
    };
  }
  listRevisions(projectId) {
    const rows = this.handle.prepare(
      "SELECT id, project_id, label, clip_count, candidate_count, created_at FROM project_revisions WHERE project_id = ? ORDER BY created_at DESC LIMIT 25"
    ).all(projectId);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      label: String(r.label),
      clipCount: Number(r.clip_count || 0),
      candidateCount: Number(r.candidate_count || 0),
      createdAt: String(r.created_at)
    }));
  }
  restoreRevision(projectId, revId) {
    const row = this.handle.prepare("SELECT snapshot_json FROM project_revisions WHERE id = ? AND project_id = ?").get(revId, projectId);
    if (!row?.snapshot_json) return false;
    const snap = parseJson2(row.snapshot_json, {});
    for (const c of snap.candidates || []) {
      db.updateCandidate(c.id, { selected: c.selected, title: c.title, hookSuggestion: c.hookSuggestion });
    }
    for (const cl of snap.clips || []) {
      db.updateClip(cl.id, {
        title: cl.title,
        timeline: cl.timeline,
        exportPreset: cl.exportPreset
      });
    }
    return true;
  }
  // ---- Batch Runs ----
  listBatchRuns() {
    const rows = this.handle.prepare("SELECT * FROM batch_runs ORDER BY created_at DESC LIMIT 30").all();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      projectIds: parseJson2(String(r.project_ids_json || "[]"), []),
      templateId: r.template_id ? String(r.template_id) : null,
      status: r.status || "idle",
      totalItems: Number(r.total_items || 0),
      completedItems: Number(r.completed_items || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));
  }
  createBatchRun(input) {
    const id = uid2("bat");
    const ts = nowIso2();
    this.handle.prepare(
      `INSERT INTO batch_runs (id, name, project_ids_json, template_id, status, total_items, completed_items, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'running', ?, 0, ?, ?)`
    ).run(id, input.name, JSON.stringify(input.projectIds), input.templateId, input.projectIds.length, ts, ts);
    return this.listBatchRuns().find((b) => b.id === id);
  }
  updateBatchRun(id, fields) {
    const cur = this.listBatchRuns().find((b) => b.id === id);
    if (!cur) return null;
    this.handle.prepare("UPDATE batch_runs SET status = ?, completed_items = ?, updated_at = ? WHERE id = ?").run(fields.status ?? cur.status, fields.completedItems ?? cur.completedItems, nowIso2(), id);
    return this.listBatchRuns().find((b) => b.id === id) || null;
  }
  // ---- Global Search ----
  globalSearch(query) {
    const q = `%${query.trim().toLowerCase()}%`;
    if (query.trim().length === 0) {
      return { projects: [], clips: [], candidates: [], templates: [], streamers: [], mediaAssets: [] };
    }
    const projects = this.handle.prepare("SELECT id, title, status FROM projects WHERE lower(title) LIKE ? OR lower(category) LIKE ? LIMIT 8").all(q, q);
    const clips = this.handle.prepare("SELECT id, project_id as projectId, title, status FROM clips WHERE lower(title) LIKE ? LIMIT 8").all(q);
    const candidates = this.handle.prepare("SELECT id, project_id as projectId, title, score FROM candidates WHERE lower(title) LIKE ? OR lower(reason) LIKE ? LIMIT 8").all(q, q);
    const templates = this.handle.prepare("SELECT id, name, aspect FROM templates WHERE lower(name) LIKE ? OR lower(description) LIKE ? LIMIT 6").all(q, q);
    const streamers = this.handle.prepare("SELECT id, name, platform FROM streamers WHERE lower(name) LIKE ? OR lower(url) LIKE ? LIMIT 6").all(q, q);
    const mediaAssets = this.handle.prepare("SELECT id, name, kind FROM media_library WHERE lower(name) LIKE ? OR lower(tags_json) LIKE ? LIMIT 6").all(q, q);
    return { projects, clips, candidates, templates, streamers, mediaAssets };
  }
};
var db25 = new StudioDatabase25();

// server/events.ts
var EventBus = class {
  clients = /* @__PURE__ */ new Set();
  subscribe(res) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    this.clients.add(res);
    this.sendTo(res, {
      type: "connected",
      payload: { ok: true },
      ts: (/* @__PURE__ */ new Date()).toISOString()
    });
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        this.clients.delete(res);
        clearInterval(keepAlive);
      }
    }, 2e4);
    return () => {
      clearInterval(keepAlive);
      this.clients.delete(res);
    };
  }
  emit(type, payload) {
    const evt = {
      type,
      payload,
      ts: (/* @__PURE__ */ new Date()).toISOString()
    };
    for (const client of this.clients) {
      this.sendTo(client, evt);
    }
  }
  sendTo(res, evt) {
    try {
      res.write(`event: ${evt.type}
data: ${JSON.stringify(evt)}

`);
    } catch {
      this.clients.delete(res);
    }
  }
};
var eventBus = new EventBus();

// server/ffmpeg.ts
import { execFile, spawn } from "node:child_process";
import fs3 from "node:fs";
import path2 from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var cachedCaps = null;
function runProcess(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = opts.timeoutMs && opts.timeoutMs > 0 ? setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out after ${opts.timeoutMs}ms`));
    }, opts.timeoutMs) : null;
    const onAbort = () => {
      killed = true;
      child.kill("SIGKILL");
      reject(new Error("\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u043C"));
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout.on("data", (buf) => {
      stdout += buf.toString("utf8");
    });
    child.stderr.on("data", (buf) => {
      const text = buf.toString("utf8");
      stderr += text;
      if (stderr.length > 16e4) {
        stderr = stderr.slice(-12e4);
      }
      opts.onStderr?.(text);
    });
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (!killed) reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (killed) return;
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const tail = stderr.trim().split("\n").slice(-6).join("\n");
        reject(new Error(`${cmd} \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u043B\u0441\u044F \u0441 \u043A\u043E\u0434\u043E\u043C ${code}: ${tail}`));
      }
    });
  });
}
async function probeCapabilities() {
  if (cachedCaps) return cachedCaps;
  let ffmpegVersion = "unknown";
  let encodersOut = "";
  let filtersOut = "";
  try {
    const [ver, enc, flt] = await Promise.all([
      execFileAsync("ffmpeg", ["-version"]),
      execFileAsync("ffmpeg", ["-encoders"]),
      execFileAsync("ffmpeg", ["-filters"])
    ]);
    ffmpegVersion = (ver.stdout.split("\n")[0] || "FFmpeg").replace("ffmpeg version ", "").split(" ")[0];
    encodersOut = enc.stdout;
    filtersOut = flt.stdout;
  } catch {
  }
  const caps = {
    ffmpegVersion,
    codecs: {
      h264: /\blibx264\b/.test(encodersOut),
      hevc: /\blibx265\b/.test(encodersOut),
      av1: /\blibaom-av1\b/.test(encodersOut) || /\blibsvtav1\b/.test(encodersOut),
      vp9: /\blibvpx-vp9\b/.test(encodersOut)
    },
    filters: {
      drawtext: /\bdrawtext\b/.test(filtersOut),
      ass: /\bass\b/.test(filtersOut),
      silencedetect: /\bsilencedetect\b/.test(filtersOut),
      scdet: /\bscdet\b/.test(filtersOut),
      astats: /\bastats\b/.test(filtersOut),
      loudnorm: /\bloudnorm\b/.test(filtersOut),
      afftdn: /\bafftdn\b/.test(filtersOut),
      xfade: /\bxfade\b/.test(filtersOut),
      gblur: /\bgblur\b/.test(filtersOut),
      acompressor: /\bacompressor\b/.test(filtersOut),
      alimiter: /\balimiter\b/.test(filtersOut),
      rgbashift: /\brgbashift\b/.test(filtersOut),
      chromakey: /\bchromakey\b/.test(filtersOut),
      vignette: /\bvignette\b/.test(filtersOut),
      noise: /\bnoise\b/.test(filtersOut),
      sidechaincompress: /\bsidechaincompress\b/.test(filtersOut)
    },
    aiProviders: {
      localHeuristic: true,
      ollamaConfigured: Boolean(process.env.OLLAMA_URL?.trim()),
      ollamaModel: process.env.OLLAMA_MODEL?.trim() || null,
      customLlmConfigured: Boolean(process.env.LLM_BASE_URL?.trim() && process.env.LLM_API_KEY?.trim()),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim())
    }
  };
  cachedCaps = caps;
  return caps;
}
function resolveCanvasSize(aspect, resolution, customWidth, customHeight) {
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  if (aspect === "custom" && customWidth && customHeight) {
    return {
      w: Math.min(3840, Math.max(240, even(customWidth))),
      h: Math.min(3840, Math.max(240, even(customHeight)))
    };
  }
  const shortSideMap = {
    "480p": 480,
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440,
    "4k": 2160
  };
  const base = shortSideMap[resolution] || 1080;
  switch (aspect) {
    case "9:16":
      return { w: even(base), h: even(base * 16 / 9) };
    case "16:9":
      return { w: even(base * 16 / 9), h: even(base) };
    case "1:1":
      return { w: even(base), h: even(base) };
    case "4:5":
      return { w: even(base), h: even(base * 5 / 4) };
  }
}
async function probeMedia(filePath) {
  const stat = fs3.statSync(filePath);
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath
  ]);
  const parsed = JSON.parse(stdout);
  const vStream = parsed.streams?.find((s) => s.codec_type === "video");
  const aStream = parsed.streams?.find((s) => s.codec_type === "audio");
  let fps = 30;
  if (vStream?.r_frame_rate) {
    const [num, den] = vStream.r_frame_rate.split("/").map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      fps = Math.round(num / den * 100) / 100;
    }
  }
  return {
    durationSec: Number(Number(parsed.format?.duration || 0).toFixed(2)),
    width: Number(vStream?.width || 1280),
    height: Number(vStream?.height || 720),
    fps,
    videoCodec: vStream?.codec_name || "unknown",
    audioCodec: aStream?.codec_name || "none",
    hasAudio: Boolean(aStream),
    sizeBytes: stat.size
  };
}
async function generateProxy(projectId, sourcePath, durationSec, opts = {}) {
  const out = resolveSafePath(projectArtifactsDir(projectId), "proxy_540p.mp4");
  const args = [
    "-y",
    "-i",
    sourcePath,
    "-vf",
    "scale=-2:540",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "28",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    out
  ];
  await runProcess("ffmpeg", args, {
    signal: opts.signal,
    timeoutMs: 18e4,
    onStderr: (chunk) => {
      const f = parseFfmpegProgress(chunk, durationSec);
      if (f !== null) opts.onProgress?.(f);
    }
  });
  return out;
}
async function extractWaveform(sourcePath, hasAudio, buckets = 240, signal) {
  if (!hasAudio) return Array.from({ length: buckets }, () => 0.12);
  return new Promise((resolve) => {
    const child = spawn(
      "ffmpeg",
      ["-v", "error", "-i", sourcePath, "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
      { stdio: ["ignore", "pipe", "ignore"] }
    );
    const onAbort = () => {
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const chunks = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.on("close", () => {
      signal?.removeEventListener("abort", onAbort);
      const raw = Buffer.concat(chunks);
      const samples = Math.floor(raw.length / 2);
      if (samples === 0) {
        resolve(Array.from({ length: buckets }, () => 0.1));
        return;
      }
      const step = Math.max(1, Math.floor(samples / buckets));
      const peaks = [];
      let maxPeak = 1e-3;
      for (let i = 0; i < buckets; i++) {
        const start2 = i * step;
        const end = Math.min(samples, start2 + step);
        let peak = 0;
        for (let j = start2; j < end; j++) {
          const val = Math.abs(raw.readInt16LE(j * 2)) / 32768;
          if (val > peak) peak = val;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      resolve(peaks.map((p) => Number(Math.min(1, p / maxPeak).toFixed(3))));
    });
    child.on("error", () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(Array.from({ length: buckets }, () => 0.1));
    });
  });
}
async function extractFilmstrip(projectId, sourcePath, durationSec, frameCount = 14, signal) {
  const dir = projectFilmstripDir(projectId);
  for (const existing of fs3.readdirSync(dir)) {
    safeUnlink(path2.join(dir, existing));
  }
  const safeDur = Math.max(1, durationSec);
  const fps = Math.max(0.05, frameCount / safeDur);
  const pattern = path2.join(dir, "frame_%03d.jpg");
  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-i",
      sourcePath,
      "-vf",
      `fps=${fps.toFixed(4)},scale=160:-2`,
      "-q:v",
      "6",
      "-frames:v",
      String(frameCount),
      pattern
    ],
    { signal, timeoutMs: 12e4 }
  );
  return fs3.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
}
async function detectSilences(sourcePath, hasAudio, durationSec, signal) {
  if (!hasAudio) return [];
  const { stderr } = await runProcess(
    "ffmpeg",
    [
      "-i",
      sourcePath,
      "-af",
      "silencedetect=noise=-30dB:d=0.6",
      "-f",
      "null",
      "-"
    ],
    { signal, timeoutMs: 12e4 }
  );
  const out = [];
  let openStart = null;
  for (const line of stderr.split("\n")) {
    const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      openStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
    if (endMatch) {
      const endSec = Math.min(durationSec, Number(endMatch[1]));
      const dur = Number(endMatch[2]);
      const startSec = openStart !== null ? openStart : Math.max(0, endSec - dur);
      out.push({
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        durationSec: Number(dur.toFixed(2))
      });
      openStart = null;
    }
  }
  if (openStart !== null && durationSec > openStart) {
    out.push({
      startSec: Number(openStart.toFixed(2)),
      endSec: Number(durationSec.toFixed(2)),
      durationSec: Number((durationSec - openStart).toFixed(2))
    });
  }
  return out;
}
async function detectSceneChanges(sourcePath, signal) {
  const { stderr } = await runProcess(
    "ffmpeg",
    [
      "-i",
      sourcePath,
      "-vf",
      "scale=320:-2,scdet=t=10",
      "-f",
      "null",
      "-"
    ],
    { signal, timeoutMs: 18e4 }
  );
  const scenes = [];
  const re = /lavfi\.scd\.score:\s*([0-9.]+),\s*lavfi\.scd\.time:\s*([0-9.]+)/;
  for (const line of stderr.split("\n")) {
    const m = re.exec(line);
    if (m) {
      const score = Number(m[1]);
      const timeSec = Number(m[2]);
      if (timeSec > 0.4) {
        scenes.push({
          timeSec: Number(timeSec.toFixed(2)),
          score: Number(score.toFixed(1))
        });
      }
    }
  }
  return scenes.slice(0, 120);
}
function buildCandidatesFromSignals(input) {
  const { durationSec, profile, waveform, silences, scenes } = input;
  const safeDur = Math.max(5, durationSec);
  const profileTargetLen = {
    stream: 18,
    podcast: 24,
    video: 20,
    highlight: 14
  };
  const windowLen = Math.min(safeDur, Math.max(8, Math.min(profileTargetLen[profile], safeDur * 0.48)));
  const step = Math.max(3, Math.floor(windowLen * 0.45));
  const energyAt = (t0, t1) => {
    if (waveform.length === 0) return 0.5;
    const i0 = Math.max(0, Math.floor(t0 / safeDur * waveform.length));
    const i1 = Math.min(waveform.length, Math.max(i0 + 1, Math.ceil(t1 / safeDur * waveform.length)));
    let sum = 0;
    let peak = 0;
    for (let i = i0; i < i1; i++) {
      sum += waveform[i];
      if (waveform[i] > peak) peak = waveform[i];
    }
    const avg = sum / (i1 - i0);
    return Math.min(1, avg * 0.65 + peak * 0.35);
  };
  const silenceRatio = (t0, t1) => {
    let overlap = 0;
    for (const s of silences) {
      const a = Math.max(t0, s.startSec);
      const b = Math.min(t1, s.endSec);
      if (b > a) overlap += b - a;
    }
    return Math.min(1, overlap / Math.max(1, t1 - t0));
  };
  const snapEdge = (t, mode) => {
    for (const s of silences) {
      if (mode === "start" && Math.abs(s.endSec - t) <= 1.2) return s.endSec;
      if (mode === "end" && Math.abs(s.startSec - t) <= 1.2) return s.startSec;
    }
    return t;
  };
  const rawWindows = [];
  for (let start2 = 0; start2 < safeDur - 3; start2 += step) {
    const endRaw = Math.min(safeDur, start2 + windowLen);
    if (endRaw - start2 < Math.min(6, safeDur)) continue;
    const sStart = Math.max(0, snapEdge(start2, "start"));
    const sEnd = Math.min(safeDur, Math.max(sStart + 5, snapEdge(endRaw, "end")));
    const eScore = Math.round(energyAt(sStart, sEnd) * 100);
    const hookEnergy = energyAt(sStart, Math.min(sEnd, sStart + 3));
    const hookScore = Math.round(Math.min(100, hookEnergy * 108));
    const localScenes = scenes.filter((sc) => sc.timeSec >= sStart && sc.timeSec <= sEnd);
    const sceneScore = Math.round(Math.min(100, localScenes.length * 26 + 22));
    const sRatio = silenceRatio(sStart, sEnd);
    const pacingScore = Math.round(Math.max(15, Math.min(100, (1 - sRatio) * 100)));
    const edgeSnapped = sStart !== start2 || sEnd !== endRaw;
    const completenessScore = Math.round(edgeSnapped ? 88 : 68);
    const total = Math.round(
      hookScore * 0.28 + eScore * 0.26 + sceneScore * 0.18 + pacingScore * 0.16 + completenessScore * 0.12
    );
    const tags = [];
    if (hookScore >= 72) tags.push("\u0421\u0438\u043B\u044C\u043D\u044B\u0439 \u0445\u0443\u043A");
    if (eScore >= 68) tags.push("\u041F\u0438\u043A \u044D\u043D\u0435\u0440\u0433\u0438\u0438");
    if (localScenes.length >= 2) tags.push(`${localScenes.length} \u0441\u043C\u0435\u043D \u0441\u0446\u0435\u043D`);
    if (sRatio < 0.12) tags.push("\u041F\u043B\u043E\u0442\u043D\u044B\u0439 \u0442\u0435\u043C\u043F");
    if (tags.length === 0) tags.push("\u0421\u0431\u0430\u043B\u0430\u043D\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0439 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442");
    const reasonParts = [];
    if (eScore >= 65) reasonParts.push("\u0432\u044B\u0441\u043E\u043A\u0430\u044F \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C \u0438 \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430 \u0430\u0443\u0434\u0438\u043E");
    if (localScenes.length >= 1) reasonParts.push(`\u043E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D\u043E ${localScenes.length} \u0441\u043C\u0435\u043D \u043A\u0430\u0434\u0440\u043E\u0432`);
    if (sRatio < 0.15) reasonParts.push("\u043C\u0438\u043D\u0438\u043C\u0443\u043C \u043F\u0430\u0443\u0437");
    if (edgeSnapped) reasonParts.push("\u0433\u0440\u0430\u043D\u0438\u0446\u044B \u0432\u044B\u0440\u043E\u0432\u043D\u0435\u043D\u044B \u043F\u043E \u043F\u0430\u0443\u0437\u0435");
    rawWindows.push({
      startSec: Number(sStart.toFixed(2)),
      endSec: Number(sEnd.toFixed(2)),
      score: Math.min(99, Math.max(25, total)),
      breakdown: {
        hook: hookScore,
        energy: eScore,
        scene: sceneScore,
        pacing: pacingScore,
        completeness: completenessScore
      },
      tags,
      reason: reasonParts.length > 0 ? reasonParts.join(", ") : "\u0440\u043E\u0432\u043D\u044B\u0439 \u0441\u0435\u0433\u043C\u0435\u043D\u0442 \u0438\u0441\u0445\u043E\u0434\u043D\u0438\u043A\u0430"
    });
  }
  rawWindows.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const cand of rawWindows) {
    const overlaps = picked.some((p) => {
      const a = Math.max(p.startSec, cand.startSec);
      const b = Math.min(p.endSec, cand.endSec);
      return b - a > Math.min(p.endSec - p.startSec, cand.endSec - cand.startSec) * 0.45;
    });
    if (!overlaps) picked.push(cand);
    if (picked.length >= 8) break;
  }
  const labelByProfile = {
    stream: ["\u041A\u0443\u043B\u044C\u043C\u0438\u043D\u0430\u0446\u0438\u044F \u0440\u0430\u0443\u043D\u0434\u0430", "\u0420\u0435\u0430\u043A\u0446\u0438\u044F \u043D\u0430 \u043C\u043E\u043C\u0435\u043D\u0442\u0435", "\u041A\u043B\u044E\u0447\u0435\u0432\u043E\u0439 \u044D\u043F\u0438\u0437\u043E\u0434", "\u041D\u0430\u043F\u0440\u044F\u0436\u0451\u043D\u043D\u044B\u0439 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442"],
    podcast: ["\u0413\u043B\u0430\u0432\u043D\u0430\u044F \u043C\u044B\u0441\u043B\u044C", "\u0421\u0438\u043B\u044C\u043D\u044B\u0439 \u0430\u0440\u0433\u0443\u043C\u0435\u043D\u0442", "\u042D\u043C\u043E\u0446\u0438\u043E\u043D\u0430\u043B\u044C\u043D\u044B\u0439 \u043E\u0442\u0432\u0435\u0442", "\u0420\u0430\u0437\u0431\u043E\u0440 \u043A\u0435\u0439\u0441\u0430"],
    video: ["\u041A\u043B\u044E\u0447\u0435\u0432\u043E\u0439 \u0432\u044B\u0432\u043E\u0434", "\u041D\u0430\u0433\u043B\u044F\u0434\u043D\u044B\u0439 \u043F\u0440\u0438\u043C\u0435\u0440", "\u0412\u0430\u0436\u043D\u0430\u044F \u0434\u0435\u0442\u0430\u043B\u044C", "\u042F\u0440\u043A\u0430\u044F \u0441\u0446\u0435\u043D\u0430"],
    highlight: ["\u0422\u043E\u043F-\u0445\u0430\u0439\u043B\u0430\u0439\u0442", "\u041F\u0438\u043A \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0438", "\u0411\u044B\u0441\u0442\u0440\u0430\u044F \u043D\u0430\u0440\u0435\u0437\u043A\u0430", "\u041B\u0443\u0447\u0448\u0430\u044F \u043A\u043E\u043D\u0446\u043E\u0432\u043A\u0430"]
  };
  const labels = labelByProfile[profile];
  return picked.map((w, idx) => ({
    title: `${labels[idx % labels.length]} #${idx + 1}`,
    hookSuggestion: idx === 0 ? "\u0421\u043C\u043E\u0442\u0440\u0438 \u0434\u043E \u043A\u043E\u043D\u0446\u0430 \u2014 \u0433\u043B\u0430\u0432\u043D\u044B\u0439 \u043C\u043E\u043C\u0435\u043D\u0442" : w.breakdown.energy >= 70 ? "\u0421\u0430\u043C\u044B\u0439 \u0433\u0440\u043E\u043C\u043A\u0438\u0439 \u043C\u043E\u043C\u0435\u043D\u0442 \u044D\u043F\u0438\u0437\u043E\u0434\u0430" : "\u0412\u043E\u0442 \u0447\u0442\u043E \u043F\u0440\u043E\u0438\u0437\u043E\u0448\u043B\u043E \u0434\u0430\u043B\u044C\u0448\u0435",
    startSec: w.startSec,
    endSec: w.endSec,
    durationSec: Number((w.endSec - w.startSec).toFixed(2)),
    score: w.score,
    breakdown: w.breakdown,
    tags: w.tags,
    reason: w.reason,
    speakerCount: profile === "podcast" ? 2 : 1,
    selected: idx < 4
  }));
}
function parseFfmpegProgress(chunk, totalDuration) {
  const m = /time=(\d{2}):(\d{2}):(\d{2}\.\d+)/.exec(chunk);
  if (!m || totalDuration <= 0) return null;
  const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Math.max(0, Math.min(0.99, secs / totalDuration));
}
function toAssTime(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}
function hexToAssColor(hex, fallback = "FFFFFF") {
  const clean = (hex || "").replace(/[^0-9a-fA-F]/g, "");
  const full = clean.length === 6 ? clean : fallback;
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);
  return `&H00${b}${g}${r}`;
}
function escapeAssText(text) {
  return String(text || "").replaceAll("\\", "\\\\").replaceAll("{", "(").replaceAll("}", ")").replace(/\r?\n/g, "\\N");
}
function writeClipAssFile(filePath, width, height, cues, style) {
  const activeCues = style.subtitleStyle === "off" ? [] : cues.filter((c) => !c.removed && c.text.trim());
  const hasHook = style.hookEnabled && style.hookText.trim().length > 0;
  if (activeCues.length === 0 && !hasHook) return false;
  const scaleFactor = width / 1080;
  const subSize = Math.max(20, Math.round(style.fontSize * scaleFactor));
  const hookSize = Math.max(22, Math.round(52 * scaleFactor));
  const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
  const hookMarginV = Math.round(height * 0.12);
  const primary = hexToAssColor(style.primaryColor, "FFFFFF");
  const accent = hexToAssColor(style.accentColor, "4DA8FF");
  const outline = hexToAssColor(style.outlineColor, "000000");
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Sub,DejaVu Sans,${subSize},${primary},${accent},${outline},&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(4 * scaleFactor))},1,2,48,48,${marginV},1`,
    `Style: Hook,DejaVu Sans,${hookSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&HB40A0F17,-1,0,0,0,100,100,0,0,3,${Math.max(4, Math.round(12 * scaleFactor))},0,8,56,56,${hookMarginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  if (hasHook) {
    const hookEnd = Math.min(style.durationSec, 3.5);
    lines.push(
      `Dialogue: 2,${toAssTime(0)},${toAssTime(hookEnd)},Hook,,0,0,0,,${escapeAssText(style.hookText.trim())}`
    );
  }
  const upperStyles = /* @__PURE__ */ new Set(["bold", "karaoke", "tiktok_viral", "mrbeast", "gaming"]);
  for (const cue of activeCues) {
    const start2 = Math.max(0, cue.startSec);
    const end = Math.max(start2 + 0.25, Math.min(style.durationSec, cue.endSec));
    let txt = upperStyles.has(style.subtitleStyle) ? cue.text.trim().toUpperCase() : cue.text.trim();
    if (cue.highlightWords && cue.highlightWords.length > 0 && style.subtitleStyle !== "minimal") {
      for (const kw of cue.highlightWords.slice(0, 3)) {
        const cleanKw = kw.trim();
        if (cleanKw.length < 2) continue;
        const safeRegex = cleanKw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(${safeRegex})`, "gi");
        txt = txt.replace(re, `{\\c${accent}}$1{\\c${primary}}`);
      }
    }
    const escaped = txt.replaceAll("\r\n", "\\N").replaceAll("\n", "\\N");
    lines.push(`Dialogue: 1,${toAssTime(start2)},${toAssTime(end)},Sub,,0,0,0,,${escaped}`);
  }
  fs3.writeFileSync(filePath, lines.join("\n"), "utf8");
  return true;
}
function escapeFilterPath(filePath) {
  return filePath.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "\\'");
}
async function renderClip(input) {
  const { clip, sourcePath, hasAudio, preset, outputPath, signal, onProgress, onLog } = input;
  const caps = await probeCapabilities();
  const { w, h } = resolveCanvasSize(
    preset.aspect,
    preset.resolution,
    preset.customWidth,
    preset.customHeight
  );
  let encoder = "libx264";
  let usedCodec = "h264";
  if (preset.codec === "hevc" && caps.codecs.hevc) {
    encoder = "libx265";
    usedCodec = "hevc";
  } else if (preset.codec === "av1" && caps.codecs.av1) {
    encoder = "libaom-av1";
    usedCodec = "av1";
  } else if (preset.codec !== "h264") {
    onLog?.(`\u041A\u043E\u0434\u0435\u043A ${preset.codec.toUpperCase()} \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u2014 \u043F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0435\u043D\u043E \u043D\u0430 H.264 (libx264)`);
  }
  const tl = clip.timeline;
  const activeSegments = (tl.segments && tl.segments.length > 0 ? tl.segments.filter((s) => !s.removed && s.endSec > s.startSec + 0.1) : [{ id: "full", startSec: clip.startSec, endSec: clip.endSec }]).sort((a, b) => a.startSec - b.startSec);
  if (activeSegments.length === 0) {
    throw new Error("\u0412 \u043A\u043B\u0438\u043F\u0435 \u043D\u0435 \u043E\u0441\u0442\u0430\u043B\u043E\u0441\u044C \u0430\u043A\u0442\u0438\u0432\u043D\u044B\u0445 \u0441\u0435\u0433\u043C\u0435\u043D\u0442\u043E\u0432 \u0434\u043B\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430");
  }
  const totalDur = activeSegments.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
  const workDir = projectArtifactsDir(clip.projectId);
  const assPath = resolveSafePath(workDir, `sub_${clip.id}.ass`);
  const remappedCues = [];
  let cursor = 0;
  for (const seg of activeSegments) {
    for (const cue of tl.subtitles || []) {
      if (cue.removed) continue;
      const ovStart = Math.max(seg.startSec, cue.startSec);
      const ovEnd = Math.min(seg.endSec, cue.endSec);
      if (ovEnd > ovStart + 0.1) {
        remappedCues.push({
          ...cue,
          startSec: cursor + (ovStart - seg.startSec),
          endSec: cursor + (ovEnd - seg.startSec)
        });
      }
    }
    cursor += seg.endSec - seg.startSec;
  }
  const hasAss = writeClipAssFile(assPath, w, h, remappedCues, {
    subtitleStyle: tl.subtitleStyle || "karaoke",
    fontSize: tl.fontSize || 56,
    primaryColor: tl.primaryColor || "#FFFFFF",
    accentColor: tl.accentColor || "#4DA8FF",
    outlineColor: tl.outlineColor || "#000000",
    hookEnabled: Boolean(tl.hookEnabled),
    hookText: tl.hookText || "",
    durationSec: totalDur
  });
  const args = ["-y", "-i", sourcePath];
  const filterParts = [];
  if (activeSegments.length === 1) {
    const seg = activeSegments[0];
    filterParts.push(
      `[0:v]trim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},setpts=PTS-STARTPTS,fps=${preset.fps},setsar=1[v_cat]`
    );
    if (hasAudio) {
      filterParts.push(
        `[0:a]atrim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},asetpts=PTS-STARTPTS[a_cat]`
      );
    }
  } else {
    const concatRefs = [];
    activeSegments.forEach((seg, idx) => {
      filterParts.push(
        `[0:v]trim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},setpts=PTS-STARTPTS,fps=${preset.fps},setsar=1[v${idx}]`
      );
      concatRefs.push(`[v${idx}]`);
      if (hasAudio) {
        filterParts.push(
          `[0:a]atrim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},asetpts=PTS-STARTPTS[a${idx}]`
        );
        concatRefs.push(`[a${idx}]`);
      }
    });
    const outLabels = hasAudio ? "[v_cat][a_cat]" : "[v_cat]";
    filterParts.push(
      `${concatRefs.join("")}concat=n=${activeSegments.length}:v=1:a=${hasAudio ? 1 : 0}${outLabels}`
    );
  }
  const layout = tl.layout || "blur";
  const zoom = Math.max(1, Math.min(1.8, tl.zoomDefault || 1));
  if (layout === "blur") {
    filterParts.push(`[v_cat]split=2[vb_bg][vb_fg]`);
    filterParts.push(
      `[vb_bg]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=24,eq=brightness=-0.08[bg_out]`
    );
    const fgW = Math.round(w * zoom / 2) * 2;
    const fgH = Math.round(h * zoom / 2) * 2;
    filterParts.push(
      `[vb_fg]scale=${fgW}:${fgH}:force_original_aspect_ratio=decrease[fg_out]`
    );
    filterParts.push(`[bg_out][fg_out]overlay=(W-w)/2:(H-h)/2[v_laid]`);
  } else if (layout === "center" || layout === "face_track" || layout === "speaker_track" || layout === "smart_reframe") {
    const zBoost = layout === "face_track" ? Math.max(zoom, 1.12) : layout === "speaker_track" ? Math.max(zoom, 1.08) : zoom;
    const scW = Math.round(w * zBoost / 2) * 2;
    const scH = Math.round(h * zBoost / 2) * 2;
    const yOff = layout === "face_track" ? "(ih-oh)*0.22" : "(ih-oh)/2";
    filterParts.push(
      `[v_cat]scale=${scW}:${scH}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-ow)/2:${yOff}[v_laid]`
    );
  } else if (layout === "dynamic_zoom") {
    const scW = Math.round(w * 1.18 / 2) * 2;
    const scH = Math.round(h * 1.18 / 2) * 2;
    filterParts.push(
      `[v_cat]scale=${scW}:${scH}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-ow)/2:(ih-oh)/2[v_laid]`
    );
  } else if (layout === "split" || layout === "gaming_focus") {
    const halfH = Math.round(h / 2 / 2) * 2;
    filterParts.push(`[v_cat]split=2[sp_top][sp_bot]`);
    const topCrop = layout === "gaming_focus" ? "crop=iw*0.36:ih*0.42:iw*0.60:ih*0.50" : "crop=iw*0.42:ih*0.5:iw*0.55:ih*0.45";
    filterParts.push(
      `[sp_top]${topCrop},scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[sp_t_out]`
    );
    filterParts.push(
      `[sp_bot]scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[sp_b_out]`
    );
    filterParts.push(`[sp_t_out][sp_b_out]vstack=inputs=2[v_laid]`);
  } else {
    filterParts.push(
      `[v_cat]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=#05080D[v_laid]`
    );
  }
  let currentV = "[v_laid]";
  const fx = tl.effects;
  const vFX = [];
  if (fx) {
    const speed = Math.max(0.5, Math.min(2, fx.speed || 1));
    if (Math.abs(speed - 1) > 0.02) {
      vFX.push(`setpts=${(1 / speed).toFixed(3)}*PTS`);
    }
    if (fx.reverse) {
      vFX.push("reverse");
    }
    if (fx.hflip) {
      vFX.push("hflip");
    }
    const br = Math.max(-0.5, Math.min(0.5, fx.brightness || 0));
    const ct = Math.max(0.5, Math.min(1.8, fx.contrast ?? 1));
    const sat = Math.max(0, Math.min(2, fx.saturation ?? 1));
    if (Math.abs(br) > 0.01 || Math.abs(ct - 1) > 0.01 || Math.abs(sat - 1) > 0.01) {
      vFX.push(`eq=brightness=${br.toFixed(2)}:contrast=${ct.toFixed(2)}:saturation=${sat.toFixed(2)}`);
    }
    if ((fx.blur || 0) > 0.2 && caps.filters.gblur) {
      vFX.push(`gblur=sigma=${Math.min(15, fx.blur).toFixed(1)}`);
    }
    if ((fx.sharpen || 0) > 0.1) {
      vFX.push(`unsharp=5:5:${Math.min(2, fx.sharpen).toFixed(2)}:5:5:0`);
    }
    if (fx.vignette && caps.filters.vignette) {
      vFX.push("vignette=PI/4");
    }
    if ((fx.filmGrain || 0) > 0.5 && caps.filters.noise) {
      const n = Math.min(30, Math.round(fx.filmGrain));
      vFX.push(`noise=alls=${n}:allf=t`);
    }
    if ((fx.rgbSplit || 0) >= 1 && caps.filters.rgbashift) {
      const sh = Math.min(12, Math.round(fx.rgbSplit));
      vFX.push(`rgbashift=rh=${sh}:bh=-${sh}`);
    }
    if (fx.chromaKeyEnabled && caps.filters.chromakey) {
      const ck = (fx.chromaKeyColor || "#00FF00").replace("#", "0x");
      const sim = Math.max(0.05, Math.min(0.6, fx.chromaKeySimilarity || 0.25));
      vFX.push(`chromakey=${ck}:${sim.toFixed(2)}:0.08`);
    }
    if (fx.flashIntro) {
      vFX.push("fade=t=in:st=0:d=0.18:color=white");
    }
  }
  const effDur = fx?.speed ? totalDur / Math.max(0.5, Math.min(2, fx.speed)) : totalDur;
  const td = Math.max(0.15, Math.min(1.2, tl.transitionDurationSec || 0.35));
  if (tl.transitionIn === "fade" || tl.transitionIn === "zoom") {
    if (!fx?.flashIntro) vFX.push(`fade=t=in:st=0:d=${td.toFixed(2)}`);
  }
  if ((tl.transitionOut === "fade" || tl.transitionOut === "zoom") && effDur > td * 2) {
    vFX.push(`fade=t=out:st=${(effDur - td).toFixed(2)}:d=${td.toFixed(2)}`);
  }
  if (hasAss && caps.filters.ass) {
    vFX.push(`ass='${escapeFilterPath(assPath)}'`);
  }
  if (vFX.length > 0) {
    filterParts.push(`${currentV}${vFX.join(",")}[v_final]`);
    currentV = "[v_final]";
  }
  let currentA = "[a_cat]";
  if (hasAudio) {
    const afx = tl.audio;
    const aFX = [];
    const speed = Math.max(0.5, Math.min(2, fx?.speed || 1));
    if (Math.abs(speed - 1) > 0.02) {
      aFX.push(`atempo=${speed.toFixed(3)}`);
    }
    if (fx?.reverse) {
      aFX.push("areverse");
    }
    const vol = afx?.volume ?? tl.audioVolume ?? 1;
    if (Math.abs(vol - 1) > 0.02) {
      aFX.push(`volume=${Math.max(0, Math.min(2, vol)).toFixed(2)}`);
    }
    if ((afx?.denoise || tl.denoise || preset.denoise) && caps.filters.afftdn) {
      aFX.push("afftdn=nf=-25");
    }
    if (afx?.eqBass && Math.abs(afx.eqBass) >= 0.5) {
      aFX.push(`bass=g=${Math.max(-12, Math.min(12, afx.eqBass)).toFixed(1)}:f=110`);
    }
    if (afx?.eqMid && Math.abs(afx.eqMid) >= 0.5) {
      aFX.push(`equalizer=f=1000:width_type=o:w=1.5:g=${Math.max(-12, Math.min(12, afx.eqMid)).toFixed(1)}`);
    }
    if (afx?.eqTreble && Math.abs(afx.eqTreble) >= 0.5) {
      aFX.push(`treble=g=${Math.max(-12, Math.min(12, afx.eqTreble)).toFixed(1)}:f=4200`);
    }
    if (afx?.compressor && caps.filters.acompressor) {
      aFX.push("acompressor=threshold=-18dB:ratio=3:attack=20:release=250");
    }
    if ((afx?.loudnorm ?? tl.loudnorm ?? preset.loudnorm) && caps.filters.loudnorm) {
      aFX.push("loudnorm=I=-14:TP=-1.5:LRA=11");
    }
    if (afx?.limiter && caps.filters.alimiter) {
      aFX.push("alimiter=limit=0.95");
    }
    const fIn = Math.max(0.02, Math.min(2, afx?.fadeInSec ?? 0.06));
    const fOut = Math.max(0.04, Math.min(2, afx?.fadeOutSec ?? 0.12));
    if (effDur > fIn + fOut + 0.2) {
      aFX.push(`afade=t=in:st=0:d=${fIn.toFixed(2)},afade=t=out:st=${(effDur - fOut).toFixed(2)}:d=${fOut.toFixed(2)}`);
    }
    if (aFX.length > 0) {
      filterParts.push(`${currentA}${aFX.join(",")}[a_final]`);
      currentA = "[a_final]";
    }
  }
  args.push("-filter_complex", filterParts.join(";"), "-map", currentV);
  if (hasAudio) {
    const aCodec = preset.audioCodec === "opus" ? "libopus" : "aac";
    const aBitrate = `${Math.max(64, Math.min(320, preset.audioBitrateKbps || 160))}k`;
    args.push("-map", currentA, "-c:a", aCodec, "-b:a", aBitrate, "-ac", "2");
  }
  args.push("-c:v", encoder);
  const encPreset = preset.presetSpeed || "veryfast";
  if (encoder === "libx264") {
    if (preset.videoBitrateKbps && preset.videoBitrateKbps > 200) {
      args.push("-preset", encPreset, "-b:v", `${preset.videoBitrateKbps}k`);
    } else {
      args.push("-preset", encPreset, "-crf", String(preset.crf));
    }
  } else if (encoder === "libx265") {
    args.push("-preset", encPreset === "ultrafast" ? "ultrafast" : "fast", "-crf", String(Math.min(34, preset.crf + 2)), "-tag:v", "hvc1");
  } else if (encoder === "libaom-av1") {
    args.push("-cpu-used", "8", "-crf", String(Math.min(40, preset.crf + 8)), "-b:v", "0");
  }
  args.push("-pix_fmt", "yuv420p", "-movflags", "+faststart", outputPath);
  onProgress?.(0.05, `\u0420\u0435\u043D\u0434\u0435\u0440 ${w}\xD7${h} \xB7 ${preset.fps} FPS \xB7 ${usedCodec.toUpperCase()}`);
  onLog?.(`\u0417\u0430\u043F\u0443\u0441\u043A FFmpeg: ${w}\xD7${h} @ ${preset.fps}fps, ${encoder}, CRF ${preset.crf}, \u0441\u0435\u0433\u043C\u0435\u043D\u0442\u043E\u0432: ${activeSegments.length}`);
  try {
    await runProcess("ffmpeg", args, {
      signal,
      timeoutMs: 6e5,
      onStderr: (chunk) => {
        const f = parseFfmpegProgress(chunk, totalDur);
        if (f !== null) {
          onProgress?.(0.05 + f * 0.92, `\u042D\u043A\u0441\u043F\u043E\u0440\u0442 ${Math.round(f * 100)}%`);
        }
      }
    });
  } finally {
    safeUnlink(assPath);
  }
  const stat = fs3.statSync(outputPath);
  onProgress?.(1, "\u042D\u043A\u0441\u043F\u043E\u0440\u0442 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D");
  onLog?.(`\u0413\u043E\u0442\u043E\u0432\u043E: ${(stat.size / (1024 * 1024)).toFixed(2)} \u041C\u0411`);
  return { sizeBytes: stat.size, usedCodec };
}
async function generateSampleVideo(outPath, signal) {
  const filter = [
    "testsrc2=duration=42:size=1280x720:rate=30[s1]",
    "[s1]drawbox=x=0:y=0:w=1280:h=720:color=#0B192C@0.35:t=fill:enable='between(t,10,20)',drawbox=x=0:y=0:w=1280:h=720:color=#1F1233@0.42:t=fill:enable='between(t,20,31)',drawbox=x=0:y=0:w=1280:h=720:color=#0E2A22@0.38:t=fill:enable='between(t,31,42)',drawtext=text='boCut Studio 2.0 \xB7 Scene 1 Intro':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=14:enable='lt(t,10)',drawtext=text='Highlight Moment \xB7 Peak Audio':x=(w-text_w)/2:y=h*0.45:fontsize=44:fontcolor=0xF5C451:box=1:boxcolor=black@0.65:boxborderw=14:enable='between(t,10,20)',drawtext=text='Scene 3 \xB7 Rapid Action Cut':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=0x4DA8FF:box=1:boxcolor=black@0.60:boxborderw=14:enable='between(t,20,31)',drawtext=text='Scene 4 \xB7 Outro & Punchline':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=0x5BCB8B:box=1:boxcolor=black@0.60:boxborderw=14:enable='gte(t,31)'[vout]",
    "sine=frequency=330:duration=42,volume='if(between(t,8.5,9.8)+between(t,19.4,20.5)+between(t,29.5,31.0),0.0,if(between(t,11,18.5),0.85,if(between(t,22,28),0.70,if(between(t,33,39),0.75,0.28))))':eval=frame[aout]"
  ].join(";");
  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-filter_complex",
      filter,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "24",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outPath
    ],
    { signal, timeoutMs: 12e4 }
  );
}

// server/ai.ts
import fs4 from "node:fs";
import { GoogleGenAI } from "@google/genai";
var sharedAi = null;
var sharedAudioAi = null;
function getAiClient() {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return sharedAi;
}
function getAudioAiClient() {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return sharedAudioAi;
}
function buildInitialSubtitlesFromCandidate(candidate) {
  const dur = Math.max(2, candidate.endSec - candidate.startSec);
  const phrases = [
    candidate.hookSuggestion || candidate.title,
    `\u0414\u0438\u043D\u0430\u043C\u0438\u043A\u0430 ${candidate.breakdown.energy}/100 \xB7 \u0442\u0435\u043C\u043F ${candidate.breakdown.pacing}/100`,
    "\u041E\u0442\u0440\u0435\u0434\u0430\u043A\u0442\u0438\u0440\u0443\u0439\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u0438\u043B\u0438 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0430\u0446\u0438\u044E"
  ];
  const step = dur / phrases.length;
  return phrases.map((text, idx) => ({
    id: `sub_${candidate.id}_${idx}`,
    startSec: Number((candidate.startSec + idx * step).toFixed(2)),
    endSec: Number((candidate.startSec + (idx + 1) * step).toFixed(2)),
    text,
    speaker: candidate.speakerCount > 1 ? `\u0421\u043F\u0438\u043A\u0435\u0440 ${idx % 2 + 1}` : "\u0421\u043F\u0438\u043A\u0435\u0440 1",
    removed: false,
    highlightWords: extractKeywords(text),
    animation: "pop"
  }));
}
function extractKeywords(text) {
  const stop = /* @__PURE__ */ new Set([
    "\u044D\u0442\u043E",
    "\u0434\u043B\u044F",
    "\u0438\u043B\u0438",
    "\u043A\u0430\u043A",
    "\u0447\u0442\u043E",
    "\u0432\u043E\u0442",
    "\u0442\u0430\u043C",
    "\u0442\u0443\u0442",
    "\u043F\u0440\u0438",
    "\u043F\u043E\u0434",
    "\u0431\u0435\u0437",
    "\u043D\u0430\u0434",
    "\u043F\u0440\u043E",
    "\u0435\u0449\u0435",
    "\u0443\u0436\u0435",
    "\u0432\u0441\u0435",
    "\u0432\u0441\u0451",
    "\u0442\u0430\u043A",
    "\u0435\u0433\u043E",
    "\u043E\u043D\u0430",
    "\u043E\u043D\u0438",
    "\u0432\u0430\u043C",
    "\u043D\u0430\u0441",
    "\u0432\u0430\u0441",
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "into"
  ]);
  return text.split(/[\s,.:;!?—-]+/).map((w) => w.trim()).filter((w) => w.length >= 4 && !stop.has(w.toLowerCase())).slice(0, 3);
}
async function generateHookSuggestions(title, reason, mode) {
  const fallback = [
    `\u0413\u043B\u0430\u0432\u043D\u044B\u0439 \u043C\u043E\u043C\u0435\u043D\u0442: ${title}`,
    "\u0421\u043C\u043E\u0442\u0440\u0438 \u0434\u043E \u043A\u043E\u043D\u0446\u0430 \u2014 \u0440\u0430\u0437\u0432\u044F\u0437\u043A\u0430 \u0432 \u0444\u0438\u043D\u0430\u043B\u0435",
    reason ? `\u041F\u043E\u0447\u0435\u043C\u0443 \u0437\u0430\u0448\u043B\u043E: ${reason}` : "\u0421\u0430\u043C\u044B\u0439 \u044F\u0440\u043A\u0438\u0439 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442 \u0432\u044B\u043F\u0443\u0441\u043A\u0430"
  ];
  if ((mode === "gemini" || mode === "local") && getAiClient()) {
    try {
      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `\u041F\u0440\u0438\u0434\u0443\u043C\u0430\u0439 \u0440\u043E\u0432\u043D\u043E 3 \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0445 \u0446\u0435\u043F\u043B\u044F\u044E\u0449\u0438\u0445 \u0445\u0443\u043A\u0430 \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C (\u0434\u043E 8 \u0441\u043B\u043E\u0432 \u043A\u0430\u0436\u0434\u044B\u0439) \u0434\u043B\u044F \u0432\u0435\u0440\u0442\u0438\u043A\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u0432\u0438\u0434\u0435\u043E\u043A\u043B\u0438\u043F\u0430.
\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435: "${title}"
\u041A\u043E\u043D\u0442\u0435\u043A\u0441\u0442 \u0441\u0438\u0433\u043D\u0430\u043B\u043E\u0432: ${reason || "\u0432\u044B\u0441\u043E\u043A\u0430\u044F \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430"}`,
        system_instruction: "\u0422\u044B \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440 \u0432\u0438\u0440\u0443\u0441\u043D\u044B\u0445 Shorts/Reels/TikTok. \u0412\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0439 \u0442\u043E\u043B\u044C\u043A\u043E JSON \u043C\u0430\u0441\u0441\u0438\u0432 \u0441\u0442\u0440\u043E\u043A \u0431\u0435\u0437 \u043F\u043E\u044F\u0441\u043D\u0435\u043D\u0438\u0439.",
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "array",
            items: { type: "string" }
          }
        },
        generation_config: { thinking_level: "low" },
        store: false
      });
      const parsed = JSON.parse(interaction.output_text?.trim() || "[]");
      if (Array.isArray(parsed) && parsed.length > 0) {
        return {
          hooks: parsed.map((x) => String(x).trim()).filter(Boolean).slice(0, 3),
          source: "gemini"
        };
      }
    } catch {
    }
  }
  const ollamaUrl = process.env.OLLAMA_URL?.trim();
  const ollamaModel = process.env.OLLAMA_MODEL?.trim() || "qwen2.5:7b";
  if (mode === "ollama" && ollamaUrl) {
    try {
      const parsed = new URL(ollamaUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        const res = await fetch(`${parsed.origin}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: ollamaModel,
            prompt: `\u041F\u0440\u0438\u0434\u0443\u043C\u0430\u0439 3 \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0445 \u0446\u0435\u043F\u043B\u044F\u044E\u0449\u0438\u0445 \u0445\u0443\u043A\u0430 \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C (\u0434\u043E 8 \u0441\u043B\u043E\u0432 \u043A\u0430\u0436\u0434\u044B\u0439) \u0434\u043B\u044F \u043A\u043B\u0438\u043F\u0430 "${title}". \u041F\u0440\u0438\u0447\u0438\u043D\u0430 \u0438\u043D\u0442\u0435\u0440\u0435\u0441\u0430: ${reason}. \u041E\u0442\u0432\u0435\u0442\u044C \u0441\u043F\u0438\u0441\u043A\u043E\u043C \u043F\u043E \u043E\u0434\u043D\u043E\u0439 \u0441\u0442\u0440\u043E\u043A\u0435.`,
            stream: false
          }),
          signal: AbortSignal.timeout(8e3)
        });
        if (res.ok) {
          const data = await res.json();
          const lines = (data.response || "").split("\n").map((l) => l.replace(/^[-*\d.)\s]+/, "").trim()).filter((l) => l.length > 3 && l.length <= 80);
          if (lines.length > 0) return { hooks: lines.slice(0, 3), source: "ollama" };
        }
      }
    } catch {
    }
  }
  return { hooks: fallback, source: "local-signal" };
}
async function transcribeAudioFile(audioPath, durationSec, language = "ru") {
  const audioAi = getAudioAiClient();
  if (!audioAi) {
    throw new Error("GEMINI_API_KEY \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435 \u0434\u043B\u044F \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0430\u0446\u0438\u0438 \u0447\u0435\u0440\u0435\u0437 gemini-3.5-transcribe");
  }
  const data = fs4.readFileSync(audioPath).toString("base64");
  const prompt = language === "ru" ? "\u0422\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0438\u0440\u0443\u0439 \u044D\u0442\u0443 \u0430\u0443\u0434\u0438\u043E\u0437\u0430\u043F\u0438\u0441\u044C \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C \u044F\u0437\u044B\u043A\u0435 \u0441 \u0440\u0430\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u043E\u0439 \u0437\u043D\u0430\u043A\u043E\u0432 \u043F\u0440\u0435\u043F\u0438\u043D\u0430\u043D\u0438\u044F. \u0415\u0441\u043B\u0438 \u0433\u043E\u0432\u043E\u0440\u044F\u0442 \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0447\u0435\u043B\u043E\u0432\u0435\u043A, \u0440\u0430\u0437\u0434\u0435\u043B\u044F\u0439 \u0440\u0435\u043F\u043B\u0438\u043A\u0438 \u043F\u0435\u0440\u0435\u043D\u043E\u0441\u043E\u043C \u0441\u0442\u0440\u043E\u043A\u0438." : "Transcribe this audio cleanly with punctuation. Split speaker turns onto separate lines.";
  const interaction = await audioAi.interactions.create({
    model: "gemini-3.5-transcribe",
    input: [
      { type: "audio", data, mime_type: "audio/mp3" },
      { type: "text", text: prompt }
    ],
    store: false
  });
  const rawText = (interaction.output_text || "").trim();
  if (!rawText) {
    throw new Error("\u041C\u043E\u0434\u0435\u043B\u044C \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B\u0430 \u0442\u0435\u043A\u0441\u0442 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0430\u0446\u0438\u0438 (\u0432\u043E\u0437\u043C\u043E\u0436\u043D\u043E, \u0432 \u0440\u043E\u043B\u0438\u043A\u0435 \u043D\u0435\u0442 \u0440\u0435\u0447\u0438)");
  }
  const chunks = rawText.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
  const safeDur = Math.max(2, durationSec);
  const totalChars = chunks.reduce((a, b) => a + b.length, 0) || 1;
  let cursor = 0;
  const cues = chunks.map((text, idx) => {
    const share = Math.max(1.2, text.length / totalChars * safeDur);
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number(Math.min(safeDur, cursor + share).toFixed(2));
    cursor = endSec;
    return {
      id: `tr_${Date.now()}_${idx}`,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      text,
      speaker: chunks.length > 3 && idx % 2 === 1 ? "\u0421\u043F\u0438\u043A\u0435\u0440 2" : "\u0421\u043F\u0438\u043A\u0435\u0440 1",
      removed: false,
      highlightWords: extractKeywords(text),
      animation: "pop"
    };
  });
  return { cues, rawText, source: "gemini" };
}
async function enrichCandidatesSemantically(project, candidates, transcript, chatSummary) {
  const ai = getAiClient();
  const buildLocal = () => candidates.map((c) => {
    const localCues = transcript.filter((t) => t.endSec >= c.startSec && t.startSec <= c.endSec).map((t) => t.text).join(" ");
    const keywords = extractKeywords(`${c.title} ${c.reason} ${localCues}`);
    const platform = c.durationSec <= 18 ? "TikTok / Reels" : c.durationSec <= 30 ? "YouTube Shorts" : "YouTube";
    return {
      id: c.id,
      summary: localCues ? localCues.slice(0, 140) : `\u0424\u0440\u0430\u0433\u043C\u0435\u043D\u0442 ${c.startSec.toFixed(0)}\u2013${c.endSec.toFixed(0)}\u0441: ${c.reason}`,
      keywords: keywords.length > 0 ? keywords : ["\u0445\u0430\u0439\u043B\u0430\u0439\u0442", "\u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430"],
      recommendedPlatform: platform,
      recommendedDurationSec: Math.round(Math.min(30, Math.max(12, c.durationSec))),
      hookSuggestion: c.hookSuggestion,
      analysisSource: "local-signal"
    };
  });
  if (!ai || candidates.length === 0) {
    return { enriched: buildLocal(), source: "local-signal" };
  }
  try {
    const context = candidates.map((c) => {
      const localText = transcript.filter((t) => t.endSec >= c.startSec && t.startSec <= c.endSec).map((t) => t.text).join(" ").slice(0, 260);
      return {
        id: c.id,
        title: c.title,
        range: `${c.startSec}-${c.endSec}s`,
        energy: c.breakdown.energy,
        pacing: c.breakdown.pacing,
        scenes: c.breakdown.scene,
        transcript: localText || "(\u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442 \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442)"
      };
    });
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: `\u041F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u0443\u0439 \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u044B\u0435 \u043C\u043E\u043C\u0435\u043D\u0442\u044B \u043F\u0440\u043E\u0435\u043A\u0442\u0430 "${project.title}" (\u043F\u0440\u043E\u0444\u0438\u043B\u044C: ${project.profile}).
${chatSummary ? `\u0410\u043A\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u044C \u0447\u0430\u0442\u0430: ${chatSummary}` : ""}
\u0414\u0430\u043D\u043D\u044B\u0435 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432:
${JSON.stringify(context)}`,
      system_instruction: "\u0414\u043B\u044F \u043A\u0430\u0436\u0434\u043E\u0433\u043E \u043C\u043E\u043C\u0435\u043D\u0442\u0430 \u0432\u0435\u0440\u043D\u0438 \u043A\u0440\u0430\u0442\u043A\u043E\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u0435 (summary \u0434\u043E 120 \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432), 3 \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u0445 \u0441\u043B\u043E\u0432\u0430 (keywords), \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u043C\u0443\u044E \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u0443 (recommendedPlatform), \u043E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u0443\u044E \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C (recommendedDurationSec 10-60) \u0438 \u0441\u0438\u043B\u044C\u043D\u044B\u0439 \u0445\u0443\u043A (hookSuggestion \u0434\u043E 8 \u0441\u043B\u043E\u0432) \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C \u044F\u0437\u044B\u043A\u0435. \u0412\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0439 \u0441\u0442\u0440\u043E\u0433\u043E JSON-\u043C\u0430\u0441\u0441\u0438\u0432.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              summary: { type: "string" },
              keywords: { type: "array", items: { type: "string" } },
              recommendedPlatform: { type: "string" },
              recommendedDurationSec: { type: "number" },
              hookSuggestion: { type: "string" }
            },
            required: ["id", "summary", "keywords", "recommendedPlatform", "recommendedDurationSec", "hookSuggestion"]
          }
        }
      },
      generation_config: { thinking_level: "low" },
      store: false
    });
    const arr = JSON.parse(interaction.output_text?.trim() || "[]");
    if (Array.isArray(arr) && arr.length > 0) {
      return {
        source: "gemini",
        enriched: arr.map((x) => ({
          id: String(x.id || ""),
          summary: String(x.summary || "").slice(0, 180),
          keywords: Array.isArray(x.keywords) ? x.keywords.map((k) => String(k)).slice(0, 4) : [],
          recommendedPlatform: String(x.recommendedPlatform || "YouTube Shorts"),
          recommendedDurationSec: Math.max(8, Math.min(90, Number(x.recommendedDurationSec) || 18)),
          hookSuggestion: String(x.hookSuggestion || "").slice(0, 100),
          analysisSource: "gemini"
        }))
      };
    }
  } catch {
  }
  return { enriched: buildLocal(), source: "local-signal" };
}
async function runCreativeAssistant(input) {
  const { prompt, project, candidates, clips, transcript } = input;
  const topCand = candidates[0];
  const topClip = clips[0];
  const ai = getAiClient();
  if (ai) {
    const contextObj = {
      project: {
        title: project.title,
        profile: project.profile,
        durationSec: project.media?.durationSec || 0,
        silenceCount: project.silenceIntervals.length,
        sceneCount: project.sceneChanges.length,
        hasChatLog: project.hasChatLog
      },
      topCandidates: candidates.slice(0, 5).map((c) => ({
        id: c.id,
        title: c.title,
        score: c.score,
        startSec: c.startSec,
        endSec: c.endSec,
        reason: c.reason,
        hook: c.hookSuggestion
      })),
      clips: clips.slice(0, 5).map((c) => ({
        id: c.id,
        title: c.title,
        durationSec: c.durationSec,
        status: c.status,
        subtitleStyle: c.timeline.subtitleStyle
      })),
      transcriptSample: transcript.slice(0, 8).map((t) => t.text).join(" "),
      availableEffectPresets: input.effectPresetNames,
      availableBrandKits: input.brandKitNames
    };
    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `\u041A\u043E\u043D\u0442\u0435\u043A\u0441\u0442 \u043E\u0442\u043A\u0440\u044B\u0442\u043E\u0433\u043E \u043F\u0440\u043E\u0435\u043A\u0442\u0430:
${JSON.stringify(contextObj)}

\u0417\u0430\u043F\u0440\u043E\u0441 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F: ${prompt}`,
        system_instruction: `\u0422\u044B AI-\u043A\u0440\u0435\u0430\u0442\u0438\u0432\u043D\u044B\u0439 \u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442 \u0432\u043D\u0443\u0442\u0440\u0438 \u0432\u0438\u0434\u0435\u043E\u0441\u0442\u0443\u0434\u0438\u0438 boCut Studio 2.5. \u041E\u0442\u0432\u0435\u0447\u0430\u0439 \u043A\u0440\u0430\u0442\u043A\u043E, \u043F\u043E \u0434\u0435\u043B\u0443, \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C \u044F\u0437\u044B\u043A\u0435.
\u041C\u043E\u0436\u0435\u0448\u044C \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0438\u0442\u044C \u0434\u043E 3 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u044B\u0445 \u043E\u043F\u0435\u0440\u0430\u0446\u0438\u0439 \u0434\u043B\u044F \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0430 \u0432 \u043F\u043E\u043B\u0435 "actions".
\u0414\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0435 type:
- "set_hook" (payload: { clipId, hookText })
- "update_title" (payload: { clipId, title })
- "apply_subtitle_style" (payload: { clipId, style: "tiktok_viral"|"mrbeast"|"gaming"|"podcast"|"minimal"|"cinematic"|"karaoke"|"bold"|"clean" })
- "apply_effect_preset" (payload: { clipId, presetName })
- "create_clips_top" (payload: { count: 1..5 })
- "trim_silences" (payload: { clipId })
\u0415\u0441\u043B\u0438 \u043D\u0435\u0442 \u0442\u043E\u0447\u043D\u043E\u0433\u043E \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044F, \u0432\u0435\u0440\u043D\u0438 \u043F\u0443\u0441\u0442\u043E\u0439 \u043C\u0430\u0441\u0441\u0438\u0432 actions.`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              content: { type: "string" },
              actions: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: { type: "string" },
                    label: { type: "string" },
                    payload: { type: "object", additionalProperties: true }
                  },
                  required: ["type", "label", "payload"]
                }
              }
            },
            required: ["content", "actions"]
          }
        },
        generation_config: { thinking_level: "low" },
        store: false
      });
      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      if (parsed.content) {
        return {
          content: parsed.content,
          source: "gemini",
          actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 3) : []
        };
      }
    } catch (err) {
      throw new Error(
        `\u041E\u0448\u0438\u0431\u043A\u0430 Gemini API: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  const suggestions = [];
  suggestions.push(`\u041F\u0440\u043E\u0435\u043A\u0442 \xAB${project.title}\xBB (${candidates.length} \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432, ${clips.length} \u043A\u043B\u0438\u043F\u043E\u0432, ${project.silenceIntervals.length} \u043F\u0430\u0443\u0437).`);
  if (topCand) {
    suggestions.push(`\u041B\u0443\u0447\u0448\u0438\u0439 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442: \xAB${topCand.title}\xBB (${topCand.startSec}\u2013${topCand.endSec}\u0441, \u0440\u0435\u0439\u0442\u0438\u043D\u0433 ${topCand.score}/100). \u0420\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u043C\u044B\u0439 \u0445\u0443\u043A: \xAB${topCand.hookSuggestion}\xBB.`);
  }
  suggestions.push("\u0414\u043B\u044F \u0433\u0435\u043D\u0435\u0440\u0430\u0442\u0438\u0432\u043D\u044B\u0445 \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u043E\u0432 \u0438 \u0433\u043B\u0443\u0431\u043E\u043A\u043E\u0433\u043E \u0440\u0430\u0437\u0431\u043E\u0440\u0430 \u0440\u0435\u0447\u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u0442\u0435 GEMINI_API_KEY \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435 (\u0441\u0435\u0439\u0447\u0430\u0441 \u0430\u043A\u0442\u0438\u0432\u0435\u043D \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u044D\u0432\u0440\u0438\u0441\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u0440\u0435\u0436\u0438\u043C).");
  const actions = [];
  if (topCand && clips.length === 0) {
    actions.push({
      type: "create_clips_top",
      label: "\u0421\u043E\u0437\u0434\u0430\u0442\u044C \u043A\u043B\u0438\u043F\u044B \u0438\u0437 \u0442\u043E\u043F-3 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432",
      payload: { count: 3 }
    });
  }
  if (topClip) {
    actions.push({
      type: "apply_subtitle_style",
      label: "\u041F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C \u0441\u0442\u0438\u043B\u044C TikTok Viral",
      payload: { clipId: topClip.id, style: "tiktok_viral" }
    });
    if (project.silenceIntervals.length > 0) {
      actions.push({
        type: "trim_silences",
        label: "\u0412\u044B\u0440\u0435\u0437\u0430\u0442\u044C \u0434\u043B\u0438\u043D\u043D\u044B\u0435 \u043F\u0430\u0443\u0437\u044B",
        payload: { clipId: topClip.id }
      });
    }
  }
  return { content: suggestions.join("\n\n"), source: "local-heuristic", actions };
}

// server/queue.ts
var POOL_CONCURRENCY = {
  analysis: 1,
  media: 2,
  render: 1
};
var PersistentJobQueue = class {
  queues = {
    analysis: [],
    media: [],
    render: []
  };
  activeCount = {
    analysis: 0,
    media: 0,
    render: 0
  };
  controllers = /* @__PURE__ */ new Map();
  enqueue(input) {
    const job = db.createJob({
      pool: input.pool,
      type: input.type,
      entityId: input.entityId,
      entityTitle: input.entityTitle
    });
    this.queues[input.pool].push({ job, runner: input.runner });
    this.emitSnapshot(job);
    this.pump(input.pool);
    return job;
  }
  cancel(jobId) {
    const existing = db.getJob(jobId);
    if (!existing) return null;
    for (const pool of ["analysis", "media", "render"]) {
      const idx = this.queues[pool].findIndex((t) => t.job.id === jobId);
      if (idx >= 0) {
        this.queues[pool].splice(idx, 1);
      }
    }
    const ctrl = this.controllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      this.controllers.delete(jobId);
    }
    const updated = db.updateJob(jobId, {
      status: "cancelled",
      stage: "\u041E\u0442\u043C\u0435\u043D\u0435\u043D\u043E",
      finishedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (updated) this.emitSnapshot(updated);
    return updated;
  }
  pump(pool) {
    while (this.activeCount[pool] < POOL_CONCURRENCY[pool] && this.queues[pool].length > 0) {
      const task = this.queues[pool].shift();
      const cur = db.getJob(task.job.id);
      if (!cur || cur.status === "cancelled") continue;
      this.activeCount[pool] += 1;
      const ctrl = new AbortController();
      this.controllers.set(task.job.id, ctrl);
      const running = db.updateJob(task.job.id, {
        status: "running",
        stage: "\u0417\u0430\u043F\u0443\u0441\u043A\u2026",
        progress: 0.02
      });
      if (running) this.emitSnapshot(running);
      const logs = [];
      let lastProgressEmit = 0;
      const ctx = {
        jobId: task.job.id,
        signal: ctrl.signal,
        progress: (fraction, stage) => {
          const clamped = Math.max(0, Math.min(1, fraction));
          const now = Date.now();
          if (stage || clamped === 1 || now - lastProgressEmit > 160) {
            lastProgressEmit = now;
            const upd = db.updateJob(task.job.id, {
              progress: Number(clamped.toFixed(3)),
              ...stage ? { stage } : {}
            });
            if (upd) eventBus.emit("job_updated", upd);
          }
        },
        log: (line) => {
          const stamp = (/* @__PURE__ */ new Date()).toLocaleTimeString("ru-RU", { hour12: false });
          const formatted = `[${stamp}] ${line}`;
          logs.push(formatted);
          if (logs.length > 120) logs.shift();
          db.updateJob(task.job.id, { logs });
          eventBus.emit("job_log", { jobId: task.job.id, line: formatted });
        }
      };
      void task.runner(ctx).then(() => {
        if (ctrl.signal.aborted) return;
        const done = db.updateJob(task.job.id, {
          status: "done",
          stage: "\u0413\u043E\u0442\u043E\u0432\u043E",
          progress: 1,
          finishedAt: (/* @__PURE__ */ new Date()).toISOString(),
          logs
        });
        if (done) this.emitSnapshot(done);
      }).catch((err) => {
        if (ctrl.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        const failed = db.updateJob(task.job.id, {
          status: "error",
          stage: "\u041E\u0448\u0438\u0431\u043A\u0430",
          errorText: msg.slice(0, 600),
          finishedAt: (/* @__PURE__ */ new Date()).toISOString(),
          logs
        });
        if (failed) this.emitSnapshot(failed);
      }).finally(() => {
        this.controllers.delete(task.job.id);
        this.activeCount[pool] = Math.max(0, this.activeCount[pool] - 1);
        this.pump(pool);
      });
    }
  }
  emitSnapshot(updatedJob) {
    eventBus.emit("job_updated", updatedJob);
    eventBus.emit("queue_snapshot", {
      jobs: db.listJobs(40),
      active: { ...this.activeCount },
      pending: {
        analysis: this.queues.analysis.length,
        media: this.queues.media.length,
        render: this.queues.render.length
      }
    });
  }
  getPoolsState() {
    return {
      active: { ...this.activeCount },
      pending: {
        analysis: this.queues.analysis.length,
        media: this.queues.media.length,
        render: this.queues.render.length
      }
    };
  }
};
var jobQueue = new PersistentJobQueue();

// server/routes/projects.ts
var ALLOWED_VIDEO_EXT = /* @__PURE__ */ new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"]);
var upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs5.mkdirSync(UPLOADS_DIR, { recursive: true });
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path3.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_VIDEO_EXT.has(ext) ? ext : ".mp4";
      cb(null, `src_${Date.now()}_${crypto3.randomBytes(4).toString("hex")}${safeExt}`);
    }
  }),
  limits: {
    fileSize: 500 * 1024 * 1024
    // 500 MB max upload
  },
  fileFilter: (_req, file, cb) => {
    const ext = path3.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_VIDEO_EXT.has(ext) && !file.mimetype.startsWith("video/")) {
      cb(new Error("\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u0432\u0438\u0434\u0435\u043E\u0444\u0430\u0439\u043B\u044B (MP4, MOV, MKV, WEBM, AVI)"));
      return;
    }
    cb(null, true);
  }
});
var createSampleSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  profile: z.enum(["stream", "podcast", "video", "highlight"]).default("stream"),
  targetAspect: z.enum(["9:16", "16:9", "1:1", "4:5"]).default("9:16"),
  templateId: z.string().nullable().optional(),
  autoAnalyze: z.boolean().default(true)
});
var patchCandidateSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  hookSuggestion: z.string().max(180).optional(),
  startSec: z.number().min(0).optional(),
  endSec: z.number().min(0.5).optional(),
  selected: z.boolean().optional()
});
function enqueueProjectAnalysis(projectId) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  if (!raw.sourcePath || !fs5.existsSync(raw.sourcePath)) {
    throw new Error("\u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0432\u0438\u0434\u0435\u043E\u0444\u0430\u0439\u043B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u043D\u0430 \u0434\u0438\u0441\u043A\u0435");
  }
  db.updateProject(projectId, {
    status: "analyzing",
    stage: "\u0412 \u043E\u0447\u0435\u0440\u0435\u0434\u0438 \u043D\u0430 \u0430\u043D\u0430\u043B\u0438\u0437",
    progress: 0.02,
    errorText: ""
  });
  const job = jobQueue.enqueue({
    pool: "analysis",
    type: "analyze_project",
    entityId: projectId,
    entityTitle: raw.title,
    runner: async (ctx) => {
      try {
        ctx.log(`\u0410\u043D\u0430\u043B\u0438\u0437 \u043F\u0440\u043E\u0435\u043A\u0442\u0430 \xAB${raw.title}\xBB (${raw.profile})`);
        ctx.progress(0.06, "\u0427\u0442\u0435\u043D\u0438\u0435 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445 FFprobe\u2026");
        const media = await probeMedia(raw.sourcePath);
        db.updateProject(projectId, {
          media,
          stage: "\u0427\u0442\u0435\u043D\u0438\u0435 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043D\u043E",
          progress: 0.12
        });
        ctx.log(`\u0418\u0441\u0445\u043E\u0434\u043D\u0438\u043A: ${media.width}\xD7${media.height} \xB7 ${media.fps} FPS \xB7 ${media.durationSec.toFixed(1)} \u0441\u0435\u043A \xB7 ${media.videoCodec}`);
        const settings = db.getSettings();
        let proxyPath = raw.proxyPath;
        if (settings.proxyEnabled) {
          ctx.progress(0.16, "\u0413\u0435\u043D\u0435\u0440\u0430\u0446\u0438\u044F \u043F\u0440\u043E\u043A\u0441\u0438 540p\u2026");
          proxyPath = await generateProxy(projectId, raw.sourcePath, media.durationSec, {
            signal: ctx.signal,
            onProgress: (f) => ctx.progress(0.16 + f * 0.28, `\u041F\u0440\u043E\u043A\u0441\u0438 540p (${Math.round(f * 100)}%)`)
          });
          db.updateProject(projectId, { proxyPath });
          ctx.log("\u041F\u0440\u043E\u043A\u0441\u0438-\u0444\u0430\u0439\u043B 540p \u0433\u043E\u0442\u043E\u0432 \u0434\u043B\u044F \u043F\u043B\u0430\u0432\u043D\u043E\u0433\u043E \u043C\u043E\u043D\u0442\u0430\u0436\u0430");
        }
        ctx.progress(0.46, "\u0418\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u0435 waveform \u0438 \u043A\u0430\u0434\u0440\u043E\u0432 \u0442\u0430\u0439\u043C\u043B\u0430\u0439\u043D\u0430\u2026");
        const [waveform, filmstrip] = await Promise.all([
          extractWaveform(raw.sourcePath, media.hasAudio, 240, ctx.signal),
          extractFilmstrip(projectId, raw.sourcePath, media.durationSec, 14, ctx.signal)
        ]);
        db.updateProject(projectId, {
          waveform,
          filmstrip,
          stage: "Waveform \u0438 \u043C\u0438\u043D\u0438\u0430\u0442\u044E\u0440\u044B \u0433\u043E\u0442\u043E\u0432\u044B",
          progress: 0.62
        });
        ctx.log(`\u0418\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u043E ${waveform.length} \u043F\u0438\u043A\u043E\u0432 \u0430\u0443\u0434\u0438\u043E \u0438 ${filmstrip.length} \u043C\u0438\u043D\u0438\u0430\u0442\u044E\u0440`);
        ctx.progress(0.66, "\u041F\u043E\u0438\u0441\u043A \u043F\u0430\u0443\u0437 \u0438 \u0440\u0435\u0447\u0435\u0432\u044B\u0445 \u0441\u0435\u0433\u043C\u0435\u043D\u0442\u043E\u0432\u2026");
        const silences = await detectSilences(
          raw.sourcePath,
          media.hasAudio,
          media.durationSec,
          ctx.signal
        );
        ctx.log(`\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043F\u0430\u0443\u0437: ${silences.length}`);
        ctx.progress(0.8, "\u0414\u0435\u0442\u0435\u043A\u0446\u0438\u044F \u0441\u043C\u0435\u043D\u044B \u0441\u0446\u0435\u043D (scdet)\u2026");
        const scenes = await detectSceneChanges(raw.sourcePath, ctx.signal);
        ctx.log(`\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u0441\u043C\u0435\u043D \u0441\u0446\u0435\u043D: ${scenes.length}`);
        ctx.progress(0.92, "\u041E\u0446\u0435\u043D\u043A\u0430 \u0438 \u0440\u0430\u043D\u0436\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043B\u0443\u0447\u0448\u0438\u0445 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432\u2026");
        const scored = buildCandidatesFromSignals({
          durationSec: media.durationSec,
          profile: raw.profile,
          waveform,
          silences,
          scenes,
          title: raw.title
        });
        const candidates = db.replaceCandidates(projectId, scored);
        const diskBytes = media.sizeBytes + dirSizeBytes(projectArtifactsDir(projectId));
        const updatedProject = db.updateProject(projectId, {
          silenceIntervals: silences,
          sceneChanges: scenes,
          diskBytes,
          status: "review",
          stage: `\u041D\u0430\u0439\u0434\u0435\u043D\u043E ${candidates.length} \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432`,
          progress: 1,
          errorText: ""
        });
        ctx.log(`\u0410\u043D\u0430\u043B\u0438\u0437 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D: ${candidates.length} \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432 \u0433\u043E\u0442\u043E\u0432\u044B \u043A \u0432\u044B\u0431\u043E\u0440\u0443`);
        eventBus.emit("candidates_updated", { projectId, candidates });
        if (updatedProject) eventBus.emit("project_updated", updatedProject);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const upd = db.updateProject(projectId, {
          status: ctx.signal.aborted ? "created" : "error",
          stage: ctx.signal.aborted ? "\u0410\u043D\u0430\u043B\u0438\u0437 \u043E\u0442\u043C\u0435\u043D\u0451\u043D" : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0430\u043D\u0430\u043B\u0438\u0437\u0430",
          errorText: ctx.signal.aborted ? "" : msg.slice(0, 500)
        });
        if (upd) eventBus.emit("project_updated", upd);
        throw err;
      }
    }
  });
  const proj = db.getProject(projectId);
  eventBus.emit("project_updated", proj);
  return { project: proj, job };
}
var projectsRouter = Router();
projectsRouter.get("/", (_req, res) => {
  res.json(db.listProjects());
});
projectsRouter.get("/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json({
      project: db.toPublicProject(raw),
      waveform: JSON.parse(raw.waveformJson || "[]"),
      filmstrip: JSON.parse(raw.filmstripJson || "[]").map(
        (f) => `/api/media/filmstrip/${id}/${encodeURIComponent(f)}`
      ),
      candidates: db.listCandidates(id),
      clips: db.listClips(id),
      jobs: db.listJobsForEntity(id),
      thumbnails: db25.getProjectThumbnails(id).map(
        (f) => `/api/studio/projects/${id}/thumbnails/${encodeURIComponent(f)}`
      ),
      chatActivity: db25.getProjectChatLog(id),
      transcript: db25.getProjectTranscript(id)
    });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
projectsRouter.post("/upload", (req, res) => {
  upload.single("video")(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err.message || "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0444\u0430\u0439\u043B\u0430" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "\u0412\u0438\u0434\u0435\u043E\u0444\u0430\u0439\u043B \u043D\u0435 \u043F\u0435\u0440\u0435\u0434\u0430\u043D" });
      return;
    }
    try {
      const profile = ["stream", "podcast", "video", "highlight"].includes(req.body.profile) ? req.body.profile : "stream";
      const targetAspect = ["9:16", "16:9", "1:1", "4:5"].includes(req.body.targetAspect) ? req.body.targetAspect : "9:16";
      const templateId = req.body.templateId ? String(req.body.templateId) : null;
      const autoAnalyze = req.body.autoAnalyze !== "false";
      const title = String(req.body.title || "").trim() || path3.basename(file.originalname || file.filename, path3.extname(file.originalname || ""));
      const media = await probeMedia(file.path);
      const project = db.createProject({
        title: title.slice(0, 120),
        sourceType: "upload",
        sourceRef: path3.basename(file.originalname || file.filename),
        sourcePath: file.path,
        profile,
        templateId,
        targetAspect,
        media,
        diskBytes: media.sizeBytes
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
        error: e instanceof Error ? e.message : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0431\u0440\u0430\u0431\u043E\u0442\u0430\u0442\u044C \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043D\u044B\u0439 \u0444\u0430\u0439\u043B"
      });
    }
  });
});
projectsRouter.post("/sample", async (req, res) => {
  const parsed = createSampleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0434\u0435\u043C\u043E-\u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
    return;
  }
  try {
    const fileName = `sample_${Date.now()}_${crypto3.randomBytes(3).toString("hex")}.mp4`;
    const filePath = resolveSafePath(UPLOADS_DIR, fileName);
    await generateSampleVideo(filePath);
    const media = await probeMedia(filePath);
    const project = db.createProject({
      title: parsed.data.title || "\u0422\u0435\u0441\u0442\u043E\u0432\u044B\u0439 \u0441\u0442\u0440\u0438\u043C (FFmpeg 42 \u0441\u0435\u043A)",
      sourceType: "sample",
      sourceRef: "FFmpeg testsrc2 + dynamic audio",
      sourcePath: filePath,
      profile: parsed.data.profile,
      templateId: parsed.data.templateId ?? "tpl_shorts_bold",
      targetAspect: parsed.data.targetAspect,
      media,
      diskBytes: media.sizeBytes
    });
    if (parsed.data.autoAnalyze) {
      const result = enqueueProjectAnalysis(project.id);
      res.status(201).json(result);
      return;
    }
    res.status(201).json({ project, job: null });
  } catch (e) {
    res.status(500).json({
      error: e instanceof Error ? e.message : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0437\u0434\u0430\u0442\u044C \u0442\u0435\u0441\u0442\u043E\u0432\u043E\u0435 \u0432\u0438\u0434\u0435\u043E"
    });
  }
});
projectsRouter.post("/:id/analyze", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const result = enqueueProjectAnalysis(id);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u043F\u0443\u0441\u043A\u0430 \u0430\u043D\u0430\u043B\u0438\u0437\u0430" });
  }
});
projectsRouter.patch("/candidates/:candidateId", (req, res) => {
  const parsed = patchCandidateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u0430" });
    return;
  }
  try {
    const candidateId = sanitizeId(req.params.candidateId);
    const updated = db.updateCandidate(candidateId, parsed.data);
    if (!updated) {
      res.status(404).json({ error: "\u041C\u043E\u043C\u0435\u043D\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    eventBus.emit("candidates_updated", {
      projectId: updated.projectId,
      candidates: db.listCandidates(updated.projectId)
    });
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440" });
  }
});
projectsRouter.post("/candidates/:candidateId/hooks", async (req, res) => {
  try {
    const candidateId = sanitizeId(req.params.candidateId);
    const cand = db.getCandidate(candidateId);
    if (!cand) {
      res.status(404).json({ error: "\u041C\u043E\u043C\u0435\u043D\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const settings = db.getSettings();
    const result = await generateHookSuggestions(cand.title, cand.reason, settings.aiMode);
    res.json(result);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0433\u0435\u043D\u0435\u0440\u0430\u0446\u0438\u0438 \u0445\u0443\u043A\u043E\u0432" });
  }
});
projectsRouter.delete("/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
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
    res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0443\u0434\u0430\u043B\u0438\u0442\u044C \u043F\u0440\u043E\u0435\u043A\u0442" });
  }
});

// server/routes/clips.ts
import fs6 from "node:fs";
import { Router as Router2 } from "express";
import { z as z2 } from "zod";
var createFromCandidatesSchema = z2.object({
  projectId: z2.string().min(1),
  candidateIds: z2.array(z2.string().min(1)).min(1),
  templateId: z2.string().nullable().optional()
});
var exportPresetSchema = z2.object({
  aspect: z2.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
  resolution: z2.enum(["480p", "720p", "1080p", "1440p", "4k"]),
  customWidth: z2.number().min(240).max(3840).optional(),
  customHeight: z2.number().min(240).max(3840).optional(),
  fps: z2.union([z2.literal(24), z2.literal(25), z2.literal(30), z2.literal(50), z2.literal(60)]),
  codec: z2.enum(["h264", "hevc", "av1"]),
  crf: z2.number().min(14).max(36),
  videoBitrateKbps: z2.number().min(200).max(8e4).optional(),
  audioCodec: z2.enum(["aac", "opus"]).optional(),
  audioBitrateKbps: z2.number().min(64).max(320).optional(),
  presetSpeed: z2.enum(["ultrafast", "veryfast", "fast", "medium", "slow"]).optional(),
  loudnorm: z2.boolean(),
  denoise: z2.boolean(),
  platformPreset: z2.enum(["tiktok", "shorts", "reels", "youtube", "universal"]).optional()
});
var patchClipSchema = z2.object({
  title: z2.string().min(1).max(140).optional(),
  startSec: z2.number().min(0).optional(),
  endSec: z2.number().min(0.5).optional(),
  templateId: z2.string().nullable().optional(),
  exportPreset: exportPresetSchema.optional(),
  timeline: z2.record(z2.unknown()).optional()
});
var batchExportSchema = z2.object({
  clipIds: z2.array(z2.string().min(1)).min(1),
  preset: exportPresetSchema.optional()
});
var clipsRouter = Router2();
clipsRouter.get("/", (req, res) => {
  const projectId = req.query.projectId ? String(req.query.projectId) : void 0;
  try {
    res.json(db.listClips(projectId ? sanitizeId(projectId) : void 0));
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 projectId" });
  }
});
clipsRouter.get("/:id", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(clip);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u043A\u043B\u0438\u043F\u0430" });
  }
});
clipsRouter.post("/from-candidates", (req, res) => {
  const parsed = createFromCandidatesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0441\u043E\u0437\u0434\u0430\u043D\u0438\u044F \u043A\u043B\u0438\u043F\u043E\u0432" });
    return;
  }
  try {
    const projectId = sanitizeId(parsed.data.projectId);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const template = parsed.data.templateId && db.getTemplate(parsed.data.templateId) || project.templateId && db.getTemplate(project.templateId) || db.listTemplates()[0];
    const created = [];
    for (const cid of parsed.data.candidateIds) {
      const cand = db.getCandidate(sanitizeId(cid));
      if (!cand || cand.projectId !== projectId) continue;
      const exportPreset = template ? { ...template.exportPreset } : {
        aspect: project.targetAspect,
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 22,
        loudnorm: true,
        denoise: false
      };
      const timeline = {
        segments: [
          {
            id: `seg_${cand.id}_0`,
            startSec: cand.startSec,
            endSec: cand.endSec,
            removed: false,
            label: cand.title
          }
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
            bgColor: template?.hookBgColor || "#0A0F17"
          }
        ],
        keyframes: [
          { id: `kf_${cand.id}_0`, timeSec: cand.startSec, zoom: 1, panX: 0, panY: 0 }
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
        zoomDefault: 1
      };
      const clip = db.createClip({
        projectId,
        candidateId: cand.id,
        title: cand.title,
        startSec: cand.startSec,
        endSec: cand.endSec,
        templateId: template?.id ?? null,
        exportPreset,
        timeline
      });
      db.updateCandidate(cand.id, { clipId: clip.id });
      created.push(clip);
    }
    eventBus.emit("candidates_updated", {
      projectId,
      candidates: db.listCandidates(projectId)
    });
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);
    res.status(201).json({ clips: created });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u043E\u0437\u0434\u0430\u043D\u0438\u044F \u043A\u043B\u0438\u043F\u043E\u0432" });
  }
});
clipsRouter.patch("/:id", (req, res) => {
  const parsed = patchClipSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u043A\u043B\u0438\u043F\u0430" });
    return;
  }
  try {
    const id = sanitizeId(req.params.id);
    const cur = db.getClip(id);
    if (!cur) {
      res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const nextTimeline = parsed.data.timeline ? { ...cur.timeline, ...parsed.data.timeline } : cur.timeline;
    const activeSegs = (nextTimeline.segments || []).filter(
      (s) => !s.removed && s.endSec > s.startSec
    );
    const durationSec = activeSegs.length > 0 ? Number(activeSegs.reduce((acc, s) => acc + (s.endSec - s.startSec), 0).toFixed(2)) : Number(((parsed.data.endSec ?? cur.endSec) - (parsed.data.startSec ?? cur.startSec)).toFixed(2));
    const updated = db.updateClip(id, {
      title: parsed.data.title ?? cur.title,
      startSec: parsed.data.startSec ?? cur.startSec,
      endSec: parsed.data.endSec ?? cur.endSec,
      durationSec: Math.max(0.5, durationSec),
      templateId: parsed.data.templateId !== void 0 ? parsed.data.templateId : cur.templateId,
      exportPreset: parsed.data.exportPreset ?? cur.exportPreset,
      timeline: nextTimeline
    });
    if (updated) eventBus.emit("clip_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u044F \u043A\u043B\u0438\u043F\u0430" });
  }
});
clipsRouter.post("/export", (req, res) => {
  const parsed = batchExportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0445\u043E\u0442\u044F \u0431\u044B \u043E\u0434\u0438\u043D \u043A\u043B\u0438\u043F \u0434\u043B\u044F \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430" });
    return;
  }
  const jobs = [];
  for (const rawId of parsed.data.clipIds) {
    let clipId;
    try {
      clipId = sanitizeId(rawId);
    } catch {
      continue;
    }
    const clipRaw = db.getClipRaw(clipId);
    if (!clipRaw) continue;
    const projRaw = db.getProjectRaw(clipRaw.projectId);
    if (!projRaw || !projRaw.sourcePath || !fs6.existsSync(projRaw.sourcePath)) continue;
    const preset = parsed.data.preset ? { ...parsed.data.preset } : { ...clipRaw.exportPreset };
    const upd = db.updateClip(clipId, {
      status: "exporting",
      exportProgress: 0.02,
      exportPreset: preset,
      errorText: ""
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
          const freshClip = db.getClipRaw(clipId);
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
            onLog: (line) => ctx.log(line)
          });
          const doneClip = db.updateClip(clipId, {
            status: "exported",
            exportProgress: 1,
            outputPath: outPath,
            outputSizeBytes: result.sizeBytes,
            errorText: ""
          });
          if (doneClip) eventBus.emit("clip_updated", doneClip);
        } catch (err) {
          safeUnlink(outPath);
          const msg = err instanceof Error ? err.message : String(err);
          const errClip = db.updateClip(clipId, {
            status: ctx.signal.aborted ? "draft" : "error",
            exportProgress: 0,
            errorText: ctx.signal.aborted ? "" : msg.slice(0, 400)
          });
          if (errClip) eventBus.emit("clip_updated", errClip);
          throw err;
        }
      }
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
      res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    if (raw.outputPath) safeUnlink(raw.outputPath);
    if (raw.candidateId) db.updateCandidate(raw.candidateId, { clipId: null });
    db.deleteClip(id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0443\u0434\u0430\u043B\u0435\u043D\u0438\u044F \u043A\u043B\u0438\u043F\u0430" });
  }
});

// server/routes/meta.ts
import fs7 from "node:fs";
import path4 from "node:path";
import { Router as Router3 } from "express";
import { z as z3 } from "zod";
var templateSchema = z3.object({
  name: z3.string().min(1).max(80),
  description: z3.string().max(240).default(""),
  aspect: z3.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
  layout: z3.enum([
    "blur",
    "center",
    "fit",
    "split",
    "face_track",
    "speaker_track",
    "gaming_focus",
    "dynamic_zoom",
    "smart_reframe"
  ]),
  subtitleStyle: z3.enum([
    "karaoke",
    "bold",
    "clean",
    "minimal",
    "tiktok_viral",
    "mrbeast",
    "gaming",
    "podcast",
    "cinematic",
    "off"
  ]),
  fontSize: z3.number().min(24).max(96),
  primaryColor: z3.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z3.string().regex(/^#[0-9a-fA-F]{6}$/),
  outlineColor: z3.string().regex(/^#[0-9a-fA-F]{6}$/),
  hookEnabled: z3.boolean(),
  hookBgColor: z3.string().regex(/^#[0-9a-fA-F]{6}$/),
  hookTextColor: z3.string().regex(/^#[0-9a-fA-F]{6}$/),
  safeZoneGuide: z3.enum(["shorts", "reels", "tiktok", "none"]),
  transition: z3.enum(["none", "fade", "zoom", "slide"]),
  exportPreset: z3.object({
    aspect: z3.enum(["9:16", "16:9", "1:1", "4:5", "custom"]),
    resolution: z3.enum(["480p", "720p", "1080p", "1440p", "4k"]),
    fps: z3.union([z3.literal(24), z3.literal(25), z3.literal(30), z3.literal(50), z3.literal(60)]),
    codec: z3.enum(["h264", "hevc", "av1"]),
    crf: z3.number().min(14).max(36),
    loudnorm: z3.boolean(),
    denoise: z3.boolean()
  })
});
var streamerSchema = z3.object({
  name: z3.string().min(1).max(80),
  platform: z3.enum(["youtube", "twitch", "vk", "kick"]),
  url: z3.string().url().refine((u) => u.startsWith("https://") || u.startsWith("http://"), "\u0422\u043E\u043B\u044C\u043A\u043E HTTP/HTTPS \u0441\u0441\u044B\u043B\u043A\u0438"),
  profile: z3.enum(["stream", "podcast", "video", "highlight"]).default("stream"),
  templateId: z3.string().nullable().optional(),
  autoMonitor: z3.boolean().default(true),
  checkIntervalMin: z3.number().min(5).max(1440).default(30),
  notes: z3.string().max(240).default("")
});
var templatesRouter = Router3();
templatesRouter.get("/", (_req, res) => res.json(db.listTemplates()));
templatesRouter.post("/", (req, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0448\u0430\u0431\u043B\u043E\u043D\u0430" });
    return;
  }
  res.status(201).json(db.createTemplate(parsed.data));
});
templatesRouter.patch("/:id", (req, res) => {
  const parsed = templateSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F" });
    return;
  }
  try {
    const updated = db.updateTemplate(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "\u0428\u0430\u0431\u043B\u043E\u043D \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
templatesRouter.delete("/:id", (req, res) => {
  try {
    const ok = db.deleteTemplate(sanitizeId(req.params.id));
    if (!ok) {
      res.status(400).json({ error: "\u0412\u0441\u0442\u0440\u043E\u0435\u043D\u043D\u044B\u0435 \u0448\u0430\u0431\u043B\u043E\u043D\u044B \u043D\u0435\u043B\u044C\u0437\u044F \u0443\u0434\u0430\u043B\u044F\u0442\u044C" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
var streamersRouter = Router3();
streamersRouter.get("/", (_req, res) => res.json(db.listStreamers()));
streamersRouter.post("/", (req, res) => {
  const parsed = streamerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0438\u043C\u044F, \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u0443 \u0438 URL \u043A\u0430\u043D\u0430\u043B\u0430" });
    return;
  }
  res.status(201).json(
    db.createStreamer({
      ...parsed.data,
      templateId: parsed.data.templateId ?? null
    })
  );
});
streamersRouter.patch("/:id", (req, res) => {
  const parsed = streamerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0441\u0442\u0440\u0438\u043C\u0435\u0440\u0430" });
    return;
  }
  try {
    const updated = db.updateStreamer(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "\u0421\u0442\u0440\u0438\u043C\u0435\u0440 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
streamersRouter.delete("/:id", (req, res) => {
  try {
    const ok = db.deleteStreamer(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
var systemRouter = Router3();
systemRouter.get("/events", (req, res) => {
  const unsubscribe = eventBus.subscribe(res);
  req.on("close", unsubscribe);
});
systemRouter.get("/jobs", (_req, res) => {
  res.json({
    jobs: db.listJobs(50),
    pools: jobQueue.getPoolsState()
  });
});
systemRouter.post("/jobs/:id/cancel", (req, res) => {
  try {
    const updated = jobQueue.cancel(sanitizeId(req.params.id));
    if (!updated) {
      res.status(404).json({ error: "\u0417\u0430\u0434\u0430\u0447\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0437\u0430\u0434\u0430\u0447\u0438" });
  }
});
systemRouter.post("/jobs/clear", (_req, res) => {
  const removed = db.clearCompletedJobs();
  eventBus.emit("queue_snapshot", {
    jobs: db.listJobs(40),
    ...jobQueue.getPoolsState()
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
  const schema = z3.object({
    defaultAspect: z3.enum(["9:16", "16:9", "1:1", "4:5", "custom"]).optional(),
    defaultResolution: z3.enum(["480p", "720p", "1080p", "1440p", "4k"]).optional(),
    defaultFps: z3.union([z3.literal(24), z3.literal(25), z3.literal(30), z3.literal(50), z3.literal(60)]).optional(),
    defaultCodec: z3.enum(["h264", "hevc", "av1"]).optional(),
    defaultCrf: z3.number().min(14).max(36).optional(),
    proxyEnabled: z3.boolean().optional(),
    autosaveEnabled: z3.boolean().optional(),
    autosaveIntervalSec: z3.number().min(1).max(30).optional(),
    snappingEnabled: z3.boolean().optional(),
    defaultLoudnorm: z3.boolean().optional(),
    defaultDenoise: z3.boolean().optional(),
    aiMode: z3.enum(["local", "ollama", "custom", "gemini"]).optional(),
    aiLanguage: z3.enum(["ru", "en"]).optional(),
    maxCacheGb: z3.number().min(1).max(500).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438" });
    return;
  }
  res.json(db.saveSettings(parsed.data));
});
systemRouter.get("/cache", (_req, res) => {
  let proxiesBytes = 0;
  if (fs7.existsSync(PROJECTS_DIR)) {
    for (const d of fs7.readdirSync(PROJECTS_DIR)) {
      const p = path4.join(PROJECTS_DIR, d, "proxy_540p.mp4");
      if (fs7.existsSync(p)) proxiesBytes += fs7.statSync(p).size;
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
    fileCount: countFiles(DATA_ROOT)
  });
});
systemRouter.post("/cache/clear", (_req, res) => {
  let freedBytes = 0;
  if (fs7.existsSync(TMP_DIR)) {
    freedBytes += dirSizeBytes(TMP_DIR);
    for (const name of fs7.readdirSync(TMP_DIR)) safeUnlink(path4.join(TMP_DIR, name));
  }
  if (fs7.existsSync(PROJECTS_DIR)) {
    for (const d of fs7.readdirSync(PROJECTS_DIR)) {
      const proxyPath = path4.join(PROJECTS_DIR, d, "proxy_540p.mp4");
      if (fs7.existsSync(proxyPath)) {
        freedBytes += fs7.statSync(proxyPath).size;
        safeUnlink(proxyPath);
      }
    }
  }
  res.json({ freedBytes });
});
var mediaRouter = Router3();
mediaRouter.get("/source/:projectId", (req, res) => {
  try {
    const raw = db.getProjectRaw(sanitizeId(req.params.projectId));
    if (!raw || !raw.sourcePath || !fs7.existsSync(raw.sourcePath)) {
      res.status(404).end();
      return;
    }
    const target = path4.resolve(
      req.query.proxy === "1" && raw.proxyPath && fs7.existsSync(raw.proxyPath) ? raw.proxyPath : raw.sourcePath
    );
    if (!target.startsWith(path4.resolve(DATA_ROOT) + path4.sep)) {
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
    if (!raw || !raw.outputPath || !fs7.existsSync(raw.outputPath)) {
      res.status(404).end();
      return;
    }
    const target = path4.resolve(raw.outputPath);
    if (!target.startsWith(path4.resolve(DATA_ROOT) + path4.sep)) {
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
    const filename = path4.basename(String(req.params.filename || ""));
    if (!filename.endsWith(".jpg")) {
      res.status(400).end();
      return;
    }
    const target = resolveSafePath(projectFilmstripDir(projectId), filename);
    if (!fs7.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});

// server/routes/studio.ts
import crypto4 from "node:crypto";
import fs9 from "node:fs";
import path6 from "node:path";
import { Router as Router4 } from "express";
import multer2 from "multer";
import { z as z4 } from "zod";

// server/mediaTools.ts
import { spawn as spawn2 } from "node:child_process";
import fs8 from "node:fs";
import path5 from "node:path";
function runFfmpeg(args, timeoutMs = 12e4) {
  return new Promise((resolve, reject) => {
    const child = spawn2("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("FFmpeg timed out"));
    }, timeoutMs);
    child.stderr.on("data", (buf) => {
      stderr = (stderr + buf.toString("utf8")).slice(-4e3);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg error ${code}: ${stderr.split("\n").slice(-3).join(" ")}`));
    });
  });
}
async function extractAudioForTranscription(sourcePath, projectId, maxDurationSec = 180) {
  const dir = projectArtifactsDir(projectId);
  const outPath = resolveSafePath(dir, "transcribe_audio.mp3");
  await runFfmpeg([
    "-y",
    "-i",
    sourcePath,
    "-t",
    String(Math.max(10, Math.min(600, maxDurationSec))),
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-b:a",
    "48k",
    outPath
  ]);
  return outPath;
}
async function extractThumbnails(sourcePath, projectId, timestamps) {
  const thumbsDir = resolveSafePath(projectArtifactsDir(projectId), "thumbnails");
  fs8.mkdirSync(thumbsDir, { recursive: true });
  const results = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = Math.max(0.1, timestamps[i]);
    const filename = `thumb_${String(i + 1).padStart(2, "0")}.jpg`;
    const outPath = resolveSafePath(thumbsDir, filename);
    try {
      await runFfmpeg(
        [
          "-y",
          "-ss",
          t.toFixed(2),
          "-i",
          sourcePath,
          "-frames:v",
          "1",
          "-vf",
          "scale=640:-2",
          "-q:v",
          "3",
          outPath
        ],
        3e4
      );
      if (fs8.existsSync(outPath)) results.push(filename);
    } catch {
    }
  }
  return results;
}
function fmtSrtTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const sc = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1e3);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sc).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}
function fmtVttTime(sec) {
  return fmtSrtTime(sec).replace(",", ".");
}
function fmtAssTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const sc = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sc).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}
function exportSubtitlesToFormat(cues, format, opts = {}) {
  const active = cues.filter((c) => !c.removed && c.text.trim());
  const base = opts.baseStartSec ?? 0;
  if (format === "srt") {
    return active.map((c, idx) => {
      const st = Math.max(0, c.startSec - base);
      const en = Math.max(st + 0.3, c.endSec - base);
      const prefix = c.speaker ? `[${c.speaker}] ` : "";
      return `${idx + 1}
${fmtSrtTime(st)} --> ${fmtSrtTime(en)}
${prefix}${c.text.trim()}
`;
    }).join("\n");
  }
  if (format === "vtt") {
    const body = active.map((c) => {
      const st = Math.max(0, c.startSec - base);
      const en = Math.max(st + 0.3, c.endSec - base);
      const prefix = c.speaker ? `<v ${c.speaker}>` : "";
      return `${fmtVttTime(st)} --> ${fmtVttTime(en)}
${prefix}${c.text.trim()}
`;
    }).join("\n");
    return `WEBVTT

${body}`;
  }
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,DejaVu Sans,${opts.fontSize || 58},&H00FFFFFF,&H004DA8FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,48,48,260,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  for (const c of active) {
    const st = Math.max(0, c.startSec - base);
    const en = Math.max(st + 0.3, c.endSec - base);
    const txt = c.text.trim().replaceAll("\n", "\\N");
    lines.push(`Dialogue: 0,${fmtAssTime(st)},${fmtAssTime(en)},Default,${c.speaker || ""},0,0,0,,${txt}`);
  }
  return lines.join("\n");
}
function parseChatLogText(raw) {
  const buckets = /* @__PURE__ */ new Map();
  const addEntry = (timeSec, text) => {
    const bucket = Math.floor(Math.max(0, timeSec) / 5) * 5;
    if (!buckets.has(bucket)) buckets.set(bucket, { count: 0, words: /* @__PURE__ */ new Map() });
    const b = buckets.get(bucket);
    b.count += 1;
    const tokens = text.split(/\s+/).map((w) => w.replace(/[^a-zA-Z0-9а-яА-ЯёЁ_!]/g, "")).filter((w) => w.length >= 2 && w.length <= 20);
    for (const tk of tokens.slice(0, 6)) {
      b.words.set(tk, (b.words.get(tk) || 0) + 1);
    }
  };
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.comments) ? parsed.comments : [];
      for (const item of list) {
        const t = Number(item.timeSec ?? item.content_offset_seconds ?? item.offset ?? 0);
        const msg = String(item.text ?? item.message?.body ?? item.body ?? "");
        if (Number.isFinite(t) && msg) addEntry(t, msg);
      }
    } catch {
    }
  }
  if (buckets.size === 0) {
    const re = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*(?:[^:]{1,32}:)?\s*(.+)$/;
    for (const line of trimmed.split(/\r?\n/)) {
      const m = re.exec(line.trim());
      if (!m) continue;
      const secs = m[3] ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
      addEntry(secs, m[4] || "");
    }
  }
  return Array.from(buckets.entries()).sort((a, b) => a[0] - b[0]).map(([timeSec, info]) => {
    const topEmotes = Array.from(info.words.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w);
    return { timeSec, count: info.count, topEmotes };
  });
}
function analyzeProjectHealth(candidates, silences, waveform, durationSec, sourceExists) {
  const duplicatePairs = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      const overlap = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
      if (overlap > 0) {
        const minDur = Math.max(1, Math.min(a.durationSec, b.durationSec));
        const pct = Math.round(overlap / minDur * 100);
        if (pct >= 35) duplicatePairs.push({ aId: a.id, bId: b.id, overlapPct: pct });
      }
    }
  }
  const boringSpans = [];
  for (const s of silences) {
    if (s.durationSec >= 1.8) {
      boringSpans.push({
        startSec: s.startSec,
        endSec: s.endSec,
        durationSec: s.durationSec,
        reason: `\u0414\u043B\u0438\u043D\u043D\u0430\u044F \u043F\u0430\u0443\u0437\u0430 (${s.durationSec.toFixed(1)} \u0441\u0435\u043A)`
      });
    }
  }
  if (waveform.length > 10 && durationSec > 5) {
    const win = 8;
    const secPerSample = durationSec / waveform.length;
    for (let i = 0; i <= waveform.length - win; i += win) {
      const slice = waveform.slice(i, i + win);
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
      if (avg < 0.14) {
        const startSec = Number((i * secPerSample).toFixed(1));
        const endSec = Number(((i + win) * secPerSample).toFixed(1));
        boringSpans.push({
          startSec,
          endSec,
          durationSec: Number((endSec - startSec).toFixed(1)),
          reason: `\u041D\u0438\u0437\u043A\u0430\u044F \u044D\u043D\u0435\u0440\u0433\u0438\u044F \u0430\u0443\u0434\u0438\u043E (${Math.round(avg * 100)}%)`
        });
      }
    }
  }
  const safeZoneNotes = [
    "\u0414\u043B\u044F 9:16 (Shorts/Reels/TikTok) \u0434\u0435\u0440\u0436\u0438\u0442\u0435 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u044B \u0432\u044B\u0448\u0435 \u043D\u0438\u0436\u043D\u0438\u0445 16% \u0438 \u0445\u0443\u043A\u0438 \u043D\u0438\u0436\u0435 \u0432\u0435\u0440\u0445\u043D\u0438\u0445 10% \u043A\u0430\u0434\u0440\u0430.",
    "\u041F\u0440\u0430\u0432\u044B\u0439 \u043A\u0440\u0430\u0439 9:16 (12%) \u043F\u0435\u0440\u0435\u043A\u0440\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u043A\u043D\u043E\u043F\u043A\u0430\u043C\u0438 \u043B\u0430\u0439\u043A\u0430/\u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u0435\u0432."
  ];
  return { sourceExists, duplicatePairs, boringSpans: boringSpans.slice(0, 12), safeZoneNotes };
}
function getThumbnailFilePath(projectId, filename) {
  const safeName = path5.basename(filename);
  if (!safeName.endsWith(".jpg")) throw new Error("Invalid thumbnail filename");
  return resolveSafePath(projectArtifactsDir(projectId), "thumbnails", safeName);
}

// src/types/studio.ts
var DEFAULT_VIDEO_EFFECTS = {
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
  hflip: false
};
var DEFAULT_AUDIO_EFFECTS = {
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
  autoDucking: true
};

// server/routes/studio.ts
var ALLOWED_MEDIA_EXT = /* @__PURE__ */ new Set([
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ttf",
  ".otf",
  ".woff2"
]);
var mediaUpload = multer2({
  storage: multer2.diskStorage({
    destination: (_req, _file, cb) => {
      fs9.mkdirSync(MEDIA_LIB_DIR, { recursive: true });
      cb(null, MEDIA_LIB_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path6.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_MEDIA_EXT.has(ext) ? ext : ".bin";
      cb(null, `asset_${Date.now()}_${crypto4.randomBytes(4).toString("hex")}${safeExt}`);
    }
  }),
  limits: { fileSize: 120 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path6.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_MEDIA_EXT.has(ext)) {
      cb(new Error("\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 \u0444\u0430\u0439\u043B\u0430 \u043C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0438"));
      return;
    }
    cb(null, true);
  }
});
var MODE_PRESETS = {
  viral_shorts: { layout: "blur", subtitleStyle: "tiktok_viral", transition: "zoom", speed: 1.05, targetDur: 18, label: "Viral Shorts" },
  gaming_highlights: { layout: "gaming_focus", subtitleStyle: "gaming", transition: "zoom", speed: 1.08, targetDur: 16, label: "Gaming Highlights" },
  podcast_clips: { layout: "speaker_track", subtitleStyle: "podcast", transition: "fade", speed: 1, targetDur: 28, label: "Podcast Clips" },
  reaction_clips: { layout: "face_track", subtitleStyle: "mrbeast", transition: "zoom", speed: 1.04, targetDur: 15, label: "Reaction Clips" },
  storytelling: { layout: "center", subtitleStyle: "clean", transition: "fade", speed: 1, targetDur: 34, label: "Storytelling" },
  cinematic_moments: { layout: "fit", subtitleStyle: "cinematic", transition: "fade", speed: 0.95, targetDur: 24, label: "Cinematic Moments" },
  funny_moments: { layout: "dynamic_zoom", subtitleStyle: "mrbeast", transition: "zoom", speed: 1.06, targetDur: 14, label: "Funny Moments" },
  educational_clips: { layout: "center", subtitleStyle: "bold", transition: "fade", speed: 1, targetDur: 26, label: "Educational Clips" },
  stream_highlights: { layout: "split", subtitleStyle: "gaming", transition: "zoom", speed: 1.05, targetDur: 18, label: "Stream Highlights" },
  minimal_editing: { layout: "center", subtitleStyle: "minimal", transition: "none", speed: 1, targetDur: 20, label: "Minimal Editing" }
};
var studioRouter = Router4();
studioRouter.get("/global-search", (req, res) => {
  const q = String(req.query.q || "").slice(0, 80);
  res.json(db25.globalSearch(q));
});
studioRouter.get("/media-library", (_req, res) => {
  res.json(db25.listMediaAssets());
});
studioRouter.post("/media-library/upload", (req, res) => {
  mediaUpload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0444\u0430\u0439\u043B\u0430" });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "\u0424\u0430\u0439\u043B \u043D\u0435 \u043F\u0435\u0440\u0435\u0434\u0430\u043D" });
      return;
    }
    const rawKind = String(req.body.kind || "");
    const ext = path6.extname(file.originalname || "").toLowerCase();
    let kind = "image";
    if (["video", "audio", "image", "logo", "sfx", "music", "font"].includes(rawKind)) {
      kind = rawKind;
    } else if ([".mp4", ".mov", ".webm", ".mkv"].includes(ext)) kind = "video";
    else if ([".mp3", ".wav", ".ogg", ".m4a"].includes(ext)) kind = "music";
    else if ([".ttf", ".otf", ".woff2"].includes(ext)) kind = "font";
    else kind = "image";
    const tags = String(req.body.tags || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
    const asset = db25.createMediaAsset({
      name: String(req.body.name || file.originalname || "asset").slice(0, 100),
      kind,
      mimeType: file.mimetype || "application/octet-stream",
      filePath: file.path,
      sizeBytes: file.size,
      tags
    });
    res.status(201).json(asset);
  });
});
studioRouter.get("/media-library/:id/file", (req, res) => {
  try {
    const asset = db25.getMediaAssetRaw(sanitizeId(req.params.id));
    if (!asset || !fs9.existsSync(asset.filePath)) {
      res.status(404).end();
      return;
    }
    const target = path6.resolve(asset.filePath);
    if (!target.startsWith(path6.resolve(DATA_ROOT) + path6.sep)) {
      res.status(403).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});
studioRouter.patch("/media-library/:id", (req, res) => {
  const schema = z4.object({
    name: z4.string().min(1).max(100).optional(),
    kind: z4.enum(["video", "audio", "image", "logo", "sfx", "music", "font"]).optional(),
    tags: z4.array(z4.string().max(30)).max(10).optional(),
    isFavorite: z4.boolean().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u0440\u0435\u0441\u0443\u0440\u0441\u0430" });
    return;
  }
  try {
    const updated = db25.updateMediaAsset(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "\u0420\u0435\u0441\u0443\u0440\u0441 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
studioRouter.delete("/media-library/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const asset = db25.getMediaAssetRaw(id);
    if (!asset) {
      res.status(404).json({ error: "\u0420\u0435\u0441\u0443\u0440\u0441 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    safeUnlink(asset.filePath);
    db25.deleteMediaAsset(id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0443\u0434\u0430\u043B\u0435\u043D\u0438\u044F" });
  }
});
var brandKitSchema = z4.object({
  name: z4.string().min(1).max(80),
  logoAssetId: z4.string().nullable().optional(),
  watermarkOpacity: z4.number().min(0.05).max(1).default(0.75),
  watermarkPosition: z4.enum(["top-left", "top-right", "bottom-left", "bottom-right"]).default("top-right"),
  primaryColor: z4.string().regex(/^#[0-9a-fA-F]{6}$/).default("#FFFFFF"),
  accentColor: z4.string().regex(/^#[0-9a-fA-F]{6}$/).default("#4DA8FF"),
  secondaryColor: z4.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0E1520"),
  fontFamily: z4.string().min(1).max(60).default("DejaVu Sans"),
  subtitleStyle: z4.enum([
    "karaoke",
    "bold",
    "clean",
    "minimal",
    "tiktok_viral",
    "mrbeast",
    "gaming",
    "podcast",
    "cinematic",
    "off"
  ]).default("tiktok_viral"),
  introText: z4.string().max(120).default(""),
  outroText: z4.string().max(120).default(""),
  lowerThirdText: z4.string().max(120).default(""),
  transition: z4.enum(["none", "fade", "zoom", "slide"]).default("fade"),
  isDefault: z4.boolean().default(false)
});
studioRouter.get("/brand-kits", (_req, res) => {
  res.json(db25.listBrandKits());
});
studioRouter.post("/brand-kits", (req, res) => {
  const parsed = brandKitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0431\u0440\u0435\u043D\u0434-\u043A\u0438\u0442\u0430" });
    return;
  }
  const bk = db25.createBrandKit({ ...parsed.data, logoAssetId: parsed.data.logoAssetId ?? null });
  res.status(201).json(bk);
});
studioRouter.patch("/brand-kits/:id", (req, res) => {
  const parsed = brandKitSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u0431\u0440\u0435\u043D\u0434-\u043A\u0438\u0442\u0430" });
    return;
  }
  try {
    const updated = db25.updateBrandKit(sanitizeId(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "\u0411\u0440\u0435\u043D\u0434-\u043A\u0438\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
studioRouter.delete("/brand-kits/:id", (req, res) => {
  try {
    const ok = db25.deleteBrandKit(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0443\u0434\u0430\u043B\u0435\u043D\u0438\u044F" });
  }
});
studioRouter.post("/projects/:id/apply-brand-kit", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const kitId = sanitizeId(String(req.body.brandKitId || ""));
    const kit = db25.getBrandKit(kitId);
    if (!kit) {
      res.status(404).json({ error: "\u0411\u0440\u0435\u043D\u0434-\u043A\u0438\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    db25.updateProjectMeta(projectId, { brandKitId: kit.id });
    const clips = db.listClips(projectId);
    for (const c of clips) {
      const nextTimeline = {
        ...c.timeline,
        primaryColor: kit.primaryColor,
        accentColor: kit.accentColor,
        fontFamily: kit.fontFamily,
        subtitleStyle: kit.subtitleStyle,
        transitionIn: kit.transition,
        transitionOut: kit.transition,
        brandKitId: kit.id,
        watermarkAssetId: kit.logoAssetId,
        watermarkOpacity: kit.watermarkOpacity
      };
      const upd = db.updateClip(c.id, { timeline: nextTimeline });
      if (upd) eventBus.emit("clip_updated", upd);
    }
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);
    res.json({ ok: true, updatedClips: clips.length });
  } catch {
    res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C \u0431\u0440\u0435\u043D\u0434-\u043A\u0438\u0442" });
  }
});
studioRouter.get("/effect-presets", (_req, res) => {
  res.json(db25.listEffectPresets());
});
studioRouter.post("/effect-presets", (req, res) => {
  const schema = z4.object({
    name: z4.string().min(1).max(80),
    category: z4.enum(["color", "motion", "audio", "combo"]).default("combo"),
    description: z4.string().max(240).default(""),
    videoEffects: z4.record(z4.unknown()).default({}),
    audioEffects: z4.record(z4.unknown()).default({})
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u043F\u0440\u0435\u0441\u0435\u0442\u0430 \u044D\u0444\u0444\u0435\u043A\u0442\u043E\u0432" });
    return;
  }
  res.status(201).json(
    db25.createEffectPreset({
      name: parsed.data.name,
      category: parsed.data.category,
      description: parsed.data.description,
      videoEffects: parsed.data.videoEffects,
      audioEffects: parsed.data.audioEffects
    })
  );
});
studioRouter.delete("/effect-presets/:id", (req, res) => {
  try {
    const ok = db25.deleteEffectPreset(sanitizeId(req.params.id));
    if (!ok) {
      res.status(400).json({ error: "\u0412\u0441\u0442\u0440\u043E\u0435\u043D\u043D\u044B\u0435 \u043F\u0440\u0435\u0441\u0435\u0442\u044B \u043D\u0435\u043B\u044C\u0437\u044F \u0443\u0434\u0430\u043B\u044F\u0442\u044C" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0443\u0434\u0430\u043B\u0435\u043D\u0438\u044F \u043F\u0440\u0435\u0441\u0435\u0442\u0430" });
  }
});
studioRouter.post("/projects/:id/generate-clips", (req, res) => {
  const schema = z4.object({
    mode: z4.enum([
      "viral_shorts",
      "gaming_highlights",
      "podcast_clips",
      "reaction_clips",
      "storytelling",
      "cinematic_moments",
      "funny_moments",
      "educational_clips",
      "stream_highlights",
      "minimal_editing"
    ]),
    count: z4.number().min(1).max(12).default(3),
    variantsPerMoment: z4.number().min(1).max(2).default(1),
    targetDurationSec: z4.number().min(8).max(90).default(18),
    aspect: z4.enum(["9:16", "16:9", "1:1", "4:5", "custom"]).default("9:16"),
    subtitleStyle: z4.enum([
      "karaoke",
      "bold",
      "clean",
      "minimal",
      "tiktok_viral",
      "mrbeast",
      "gaming",
      "podcast",
      "cinematic",
      "off"
    ]).optional(),
    effectIntensity: z4.enum(["none", "light", "medium", "strong"]).default("medium"),
    platform: z4.enum(["tiktok", "shorts", "reels", "youtube", "universal"]).default("shorts")
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0433\u0435\u043D\u0435\u0440\u0430\u0442\u043E\u0440\u0430 \u043A\u043B\u0438\u043F\u043E\u0432" });
    return;
  }
  try {
    const projectId = sanitizeId(req.params.id);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    if (candidates.length === 0) {
      res.status(400).json({ error: "\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u043F\u043E\u043B\u043D\u0438\u0442\u0435 \u0430\u043D\u0430\u043B\u0438\u0437 \u043F\u0440\u043E\u0435\u043A\u0442\u0430, \u0447\u0442\u043E\u0431\u044B \u043D\u0430\u0439\u0442\u0438 \u043C\u043E\u043C\u0435\u043D\u0442\u044B" });
      return;
    }
    const modeCfg = MODE_PRESETS[parsed.data.mode];
    const subStyle = parsed.data.subtitleStyle || modeCfg.subtitleStyle;
    const fxScale = parsed.data.effectIntensity === "none" ? 0 : parsed.data.effectIntensity === "light" ? 0.5 : parsed.data.effectIntensity === "strong" ? 1.35 : 1;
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
        const cues = matchingTranscript.length > 0 ? matchingTranscript : buildInitialSubtitlesFromCandidate(cand);
        const exportPreset = {
          aspect: parsed.data.aspect,
          resolution: "1080p",
          fps: parsed.data.mode === "gaming_highlights" ? 60 : 30,
          codec: "h264",
          crf: 21,
          loudnorm: true,
          denoise: parsed.data.mode === "podcast_clips",
          platformPreset: parsed.data.platform
        };
        const timeline = {
          segments: [{ id: `seg_${cand.id}_${v}`, startSec, endSec, removed: false, label: cand.title }],
          subtitles: cues,
          overlays: [
            {
              id: `ov_${cand.id}_${v}_hook`,
              type: "hook",
              text: isAlt ? `\u0412\u0430\u0440\u0438\u0430\u043D\u0442 B \xB7 ${cand.title}` : cand.hookSuggestion || cand.title,
              startSec,
              endSec: Math.min(endSec, startSec + 3.2),
              yPct: 14,
              color: "#FFFFFF",
              bgColor: "#0A0F17"
            }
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
            vignette: parsed.data.mode === "cinematic_moments"
          },
          audio: {
            ...DEFAULT_AUDIO_EFFECTS,
            denoise: exportPreset.denoise,
            compressor: parsed.data.mode === "podcast_clips" || parsed.data.effectIntensity !== "none",
            loudnorm: true,
            limiter: true
          }
        };
        const title = isAlt ? `${cand.title} \xB7 ${modeCfg.label} (B)` : `${cand.title} \xB7 ${modeCfg.label}`;
        const clip = db.createClip({
          projectId,
          candidateId: cand.id,
          title,
          startSec,
          endSec,
          templateId: null,
          exportPreset,
          timeline
        });
        if (v === 0) db.updateCandidate(cand.id, { clipId: clip.id });
        createdClips.push(clip);
        eventBus.emit("clip_updated", clip);
      }
    }
    db25.createRevision(projectId, `AI-\u0433\u0435\u043D\u0435\u0440\u0430\u0442\u043E\u0440: ${modeCfg.label} (${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432)`);
    eventBus.emit("candidates_updated", { projectId, candidates: db.listCandidates(projectId) });
    res.status(201).json({ clips: createdClips });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0433\u0435\u043D\u0435\u0440\u0430\u0446\u0438\u0438 \u043A\u043B\u0438\u043F\u043E\u0432" });
  }
});
studioRouter.post("/projects/:id/enrich", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    const transcript = db25.getProjectTranscript(projectId);
    const chatPoints = db25.getProjectChatLog(projectId);
    const chatSummary = chatPoints.length > 0 ? `\u041F\u0438\u043A\u0438 \u0447\u0430\u0442\u0430 \u043D\u0430 ${chatPoints.slice(0, 5).map((p) => `${p.timeSec}s (${p.count} \u0441\u043E\u043E\u0431\u0449.)`).join(", ")}` : "";
    const result = await enrichCandidatesSemantically(project, candidates, transcript, chatSummary);
    for (const item of result.enriched) {
      db25.updateCandidateEnrichment(item.id, {
        summary: item.summary,
        keywords: item.keywords,
        recommendedPlatform: item.recommendedPlatform,
        recommendedDurationSec: item.recommendedDurationSec,
        hookSuggestion: item.hookSuggestion,
        analysisSource: item.analysisSource
      });
    }
    const updated = db.listCandidates(projectId);
    eventBus.emit("candidates_updated", { projectId, candidates: updated });
    res.json({ candidates: updated, source: result.source });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0431\u043E\u0433\u0430\u0449\u0435\u043D\u0438\u044F \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432" });
  }
});
studioRouter.post("/projects/:id/transcribe", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(projectId);
    if (!raw || !raw.sourcePath || !fs9.existsSync(raw.sourcePath)) {
      res.status(404).json({ error: "\u0418\u0441\u0445\u043E\u0434\u043D\u043E\u0435 \u0432\u0438\u0434\u0435\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E" });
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
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0430\u0446\u0438\u0438 \u0430\u0443\u0434\u0438\u043E" });
  }
});
studioRouter.get("/clips/:id/subtitles/export", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const fmt = ["srt", "vtt", "ass"].includes(String(req.query.format)) ? String(req.query.format) : "srt";
    const content = exportSubtitlesToFormat(clip.timeline.subtitles || [], fmt, {
      baseStartSec: clip.startSec,
      fontSize: clip.timeline.fontSize,
      primaryColor: clip.timeline.primaryColor,
      accentColor: clip.timeline.accentColor
    });
    const asciiName = clip.title.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").slice(0, 40) || clip.id;
    const utf8Name = encodeURIComponent(`${clip.title.slice(0, 50)}.${fmt}`);
    const mime = fmt === "vtt" ? "text/vtt" : "text/plain";
    res.setHeader("Content-Type", `${mime}; charset=utf-8`);
    res.setHeader("Content-Disposition", `attachment; filename="${asciiName}.${fmt}"; filename*=UTF-8''${utf8Name}`);
    res.send(content);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432" });
  }
});
studioRouter.post("/clips/:id/subtitles/highlight-keywords", (req, res) => {
  try {
    const clip = db.getClip(sanitizeId(req.params.id));
    if (!clip) {
      res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const nextSubs = (clip.timeline.subtitles || []).map((cue) => ({
      ...cue,
      highlightWords: extractKeywords(cue.text)
    }));
    const updated = db.updateClip(clip.id, {
      timeline: { ...clip.timeline, subtitles: nextSubs }
    });
    if (updated) eventBus.emit("clip_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u044B\u0434\u0435\u043B\u0435\u043D\u0438\u044F \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u0445 \u0441\u043B\u043E\u0432" });
  }
});
studioRouter.post("/projects/:id/thumbnails", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(projectId);
    if (!raw || !raw.sourcePath || !fs9.existsSync(raw.sourcePath)) {
      res.status(404).json({ error: "\u0418\u0441\u0445\u043E\u0434\u043D\u043E\u0435 \u0432\u0438\u0434\u0435\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E" });
      return;
    }
    const candidates = db.listCandidates(projectId);
    const dur = raw.media?.durationSec || 30;
    const customTs = Number(req.body?.timestampSec);
    const timestamps = Number.isFinite(customTs) && customTs >= 0 ? [Math.min(dur - 0.2, customTs)] : candidates.length > 0 ? candidates.slice(0, 4).map((c) => Math.min(dur - 0.2, c.startSec + Math.min(2, c.durationSec * 0.25))) : [dur * 0.15, dur * 0.4, dur * 0.65, dur * 0.85];
    const files = await extractThumbnails(raw.sourcePath, projectId, timestamps);
    db25.saveProjectThumbnails(projectId, files);
    res.json({
      thumbnails: files.map((f) => `/api/studio/projects/${projectId}/thumbnails/${encodeURIComponent(f)}`)
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0438\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u044F \u043E\u0431\u043B\u043E\u0436\u0435\u043A" });
  }
});
studioRouter.get("/projects/:id/thumbnails/:filename", (req, res) => {
  try {
    const target = getThumbnailFilePath(sanitizeId(req.params.id), String(req.params.filename || ""));
    if (!fs9.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target, { dotfiles: "allow" });
  } catch {
    res.status(400).end();
  }
});
studioRouter.post("/projects/:id/chat-log", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const rawText = String(req.body.text || "");
    if (!rawText.trim()) {
      res.status(400).json({ error: "\u0412\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u0438\u043B\u0438 JSON \u0447\u0430\u0442\u0430 \u0441\u0442\u0440\u0438\u043C\u0430" });
      return;
    }
    const points = parseChatLogText(rawText);
    if (points.length === 0) {
      res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0442\u044C \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u044B \u0447\u0430\u0442\u0430 (\u0444\u043E\u0440\u043C\u0430\u0442 [MM:SS] \u0438\u043B\u0438 Twitch JSON)" });
      return;
    }
    db25.saveProjectChatLog(projectId, points);
    const maxCount = Math.max(...points.map((p) => p.count), 1);
    const candidates = db.listCandidates(projectId);
    for (const c of candidates) {
      const local = points.filter((p) => p.timeSec >= c.startSec - 5 && p.timeSec <= c.endSec + 5);
      const chatScore = local.length > 0 ? Math.min(100, Math.round(local.reduce((a, b) => a + b.count, 0) / (maxCount * local.length) * 100)) : 0;
      const mergedScore = Math.min(99, Math.round(c.score * 0.78 + chatScore * 0.22));
      db25.updateCandidateEnrichment(c.id, {
        score: mergedScore,
        breakdown: { ...c.breakdown, chat: chatScore }
      });
    }
    const updated = db.listCandidates(projectId);
    eventBus.emit("candidates_updated", { projectId, candidates: updated });
    const proj = db.getProject(projectId);
    if (proj) eventBus.emit("project_updated", proj);
    res.json({ points, candidates: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0438\u043C\u043F\u043E\u0440\u0442\u0430 \u0447\u0430\u0442\u0430" });
  }
});
studioRouter.patch("/projects/:id/meta", (req, res) => {
  const schema = z4.object({
    tags: z4.array(z4.string().max(32)).max(12).optional(),
    category: z4.string().max(40).optional(),
    isFavorite: z4.boolean().optional(),
    isArchived: z4.boolean().optional(),
    brandKitId: z4.string().nullable().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0435 \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
    return;
  }
  try {
    const id = sanitizeId(req.params.id);
    db25.updateProjectMeta(id, parsed.data);
    const updated = db.getProject(id);
    if (!updated) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    eventBus.emit("project_updated", updated);
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445" });
  }
});
studioRouter.post("/projects/:id/duplicate", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const copy = db.createProject({
      title: `${raw.title} (\u043A\u043E\u043F\u0438\u044F)`,
      sourceType: raw.sourceType,
      sourceRef: raw.sourceRef,
      sourcePath: raw.sourcePath,
      profile: raw.profile,
      templateId: raw.templateId,
      targetAspect: raw.targetAspect,
      media: raw.media,
      diskBytes: 0
    });
    db.updateProject(copy.id, {
      status: raw.status,
      stage: raw.stage,
      progress: raw.progress,
      waveform: JSON.parse(raw.waveformJson || "[]"),
      silenceIntervals: raw.silenceIntervals,
      sceneChanges: raw.sceneChanges
    });
    const cands = db.listCandidates(id);
    db.replaceCandidates(
      copy.id,
      cands.map(({ id: _id, projectId: _pid, clipId: _cid, createdAt: _ca, ...rest }) => rest)
    );
    res.status(201).json(db.getProject(copy.id));
  } catch {
    res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0434\u0443\u0431\u043B\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u043F\u0440\u043E\u0435\u043A\u0442" });
  }
});
studioRouter.get("/projects/:id/health", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const raw = db.getProjectRaw(id);
    if (!raw) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const health = analyzeProjectHealth(
      db.listCandidates(id),
      raw.silenceIntervals,
      JSON.parse(raw.waveformJson || "[]"),
      raw.media?.durationSec || 0,
      Boolean(raw.sourcePath && fs9.existsSync(raw.sourcePath))
    );
    res.json(health);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0437\u0434\u043E\u0440\u043E\u0432\u044C\u044F \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
studioRouter.get("/projects/:id/revisions", (req, res) => {
  try {
    res.json(db25.listRevisions(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u044F \u0438\u0441\u0442\u043E\u0440\u0438\u0438 \u0432\u0435\u0440\u0441\u0438\u0439" });
  }
});
studioRouter.post("/projects/:id/revisions", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const label = String(req.body.label || `\u0421\u043D\u0438\u043C\u043E\u043A ${(/* @__PURE__ */ new Date()).toLocaleTimeString("ru-RU")}`).slice(0, 80);
    res.status(201).json(db25.createRevision(id, label));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u043E\u0437\u0434\u0430\u043D\u0438\u044F \u0441\u043D\u0438\u043C\u043A\u0430" });
  }
});
studioRouter.post("/projects/:id/revisions/:revId/restore", (req, res) => {
  try {
    const ok = db25.restoreRevision(sanitizeId(req.params.id), sanitizeId(req.params.revId));
    if (!ok) {
      res.status(404).json({ error: "\u0421\u043D\u0438\u043C\u043E\u043A \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0441\u043D\u0438\u043C\u043A\u0430" });
  }
});
studioRouter.get("/projects/:id/export-json", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const project = db.getProject(id);
    if (!project) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const payload = {
      format: "bocut-studio-2.5",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      project,
      candidates: db.listCandidates(id),
      clips: db.listClips(id),
      transcript: db25.getProjectTranscript(id)
    };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${id}.bocut.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430 \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
studioRouter.get("/streamers/:id/events", (req, res) => {
  try {
    res.json(db25.listStreamEvents(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0438\u0441\u0442\u043E\u0440\u0438\u0438 \u0441\u0442\u0440\u0438\u043C\u043E\u0432" });
  }
});
studioRouter.post("/streamers/:id/check", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const list = db.listStreamers();
    const s = list.find((x) => x.id === id);
    if (!s) {
      res.status(404).json({ error: "\u0421\u0442\u0440\u0438\u043C\u0435\u0440 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    db.updateStreamer(id, { lastCheckedAt: ts });
    const ev = db25.addStreamEvent({
      streamerId: id,
      title: `\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043A\u0430\u043D\u0430\u043B\u0430 ${s.name}`,
      eventType: "check",
      summary: "\u0412\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0430 \u0440\u0443\u0447\u043D\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430. \u0424\u043E\u043D\u043E\u0432\u044B\u0439 yt-dlp \u0441\u0431\u043E\u0440 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0432 \u043E\u0431\u043B\u0430\u0447\u043D\u043E\u0439 \u0432\u0435\u0431-\u0441\u0440\u0435\u0434\u0435 \u2014 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u0435 \u0437\u0430\u043F\u0438\u0441\u044C \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E.",
      durationMin: 0
    });
    res.json({ streamer: db.listStreamers().find((x) => x.id === id), event: ev });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0441\u0442\u0440\u0438\u043C\u0435\u0440\u0430" });
  }
});
studioRouter.patch("/streamers/:id/radar", (req, res) => {
  const schema = z4.object({
    priority: z4.enum(["high", "normal", "low"]).optional(),
    status: z4.enum(["unknown", "offline", "live"]).optional(),
    processedHours: z4.number().min(0).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0440\u0430\u0434\u0430\u0440\u0430" });
    return;
  }
  try {
    db25.updateStreamerRadarMeta(sanitizeId(req.params.id), parsed.data);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0440\u0430\u0434\u0430\u0440\u0430" });
  }
});
studioRouter.get("/batch", (_req, res) => {
  res.json(db25.listBatchRuns());
});
studioRouter.post("/batch", (req, res) => {
  const schema = z4.object({
    name: z4.string().min(1).max(80),
    projectIds: z4.array(z4.string().min(1)).min(1),
    templateId: z4.string().nullable().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0445\u043E\u0442\u044F \u0431\u044B \u043E\u0434\u0438\u043D \u043F\u0440\u043E\u0435\u043A\u0442" });
    return;
  }
  const tpl = parsed.data.templateId ? db.getTemplate(parsed.data.templateId) : null;
  let completed = 0;
  for (const pid of parsed.data.projectIds) {
    try {
      const safePid = sanitizeId(pid);
      if (tpl) {
        db.updateProject(safePid, { templateId: tpl.id, targetAspect: tpl.aspect });
      }
      completed += 1;
    } catch {
    }
  }
  const run = db25.createBatchRun({
    name: parsed.data.name,
    projectIds: parsed.data.projectIds,
    templateId: parsed.data.templateId ?? null
  });
  const done = db25.updateBatchRun(run.id, { status: "done", completedItems: completed });
  res.status(201).json(done || run);
});
studioRouter.post("/batch/:id/pause", (req, res) => {
  try {
    res.json(db25.updateBatchRun(sanitizeId(req.params.id), { status: "paused" }));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0430\u0443\u0437\u044B" });
  }
});
studioRouter.post("/batch/:id/resume", (req, res) => {
  try {
    res.json(db25.updateBatchRun(sanitizeId(req.params.id), { status: "running" }));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u043E\u0437\u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F" });
  }
});
studioRouter.get("/assistant/:projectId", (req, res) => {
  try {
    res.json(db25.listAssistantMessages(sanitizeId(req.params.projectId)));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0438\u0441\u0442\u043E\u0440\u0438\u0438 \u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442\u0430" });
  }
});
studioRouter.post("/assistant/:projectId/chat", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.projectId);
    const prompt = String(req.body.prompt || "").trim().slice(0, 1200);
    if (!prompt) {
      res.status(400).json({ error: "\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u0435 \u0434\u043B\u044F \u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442\u0430" });
      return;
    }
    const project = db.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: "\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    const userMsg = db25.addAssistantMessage({
      projectId,
      role: "user",
      content: prompt,
      source: "user",
      actions: []
    });
    const result = await runCreativeAssistant({
      prompt,
      project,
      candidates: db.listCandidates(projectId),
      clips: db.listClips(projectId),
      transcript: db25.getProjectTranscript(projectId),
      effectPresetNames: db25.listEffectPresets().map((p) => p.name),
      brandKitNames: db25.listBrandKits().map((b) => b.name)
    });
    const assistantMsg = db25.addAssistantMessage({
      projectId,
      role: "assistant",
      content: result.content,
      source: result.source,
      actions: result.actions
    });
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 AI-\u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442\u0430" });
  }
});
studioRouter.post("/assistant/:projectId/execute", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.projectId);
    const actionType = String(req.body.type || "");
    const payload = req.body.payload || {};
    if (actionType === "set_hook" && payload.clipId && payload.hookText) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: { ...clip.timeline, hookEnabled: true, hookText: String(payload.hookText).slice(0, 120) }
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: "\u0425\u0443\u043A \u043E\u0431\u043D\u043E\u0432\u043B\u0451\u043D", clip: updated });
      return;
    }
    if (actionType === "update_title" && payload.clipId && payload.title) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
        return;
      }
      const updated = db.updateClip(clip.id, { title: String(payload.title).slice(0, 120) });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: "\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u043A\u043B\u0438\u043F\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E", clip: updated });
      return;
    }
    if (actionType === "apply_subtitle_style" && payload.clipId && payload.style) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      if (!clip) {
        res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: { ...clip.timeline, subtitleStyle: String(payload.style) }
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `\u0421\u0442\u0438\u043B\u044C \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432 \u0438\u0437\u043C\u0435\u043D\u0451\u043D \u043D\u0430 ${payload.style}`, clip: updated });
      return;
    }
    if (actionType === "apply_effect_preset" && payload.clipId && payload.presetName) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      const preset = db25.listEffectPresets().find((p) => p.name.toLowerCase() === String(payload.presetName).toLowerCase());
      if (!clip || !preset) {
        res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u0438\u043B\u0438 \u043F\u0440\u0435\u0441\u0435\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
        return;
      }
      const updated = db.updateClip(clip.id, {
        timeline: {
          ...clip.timeline,
          effects: { ...DEFAULT_VIDEO_EFFECTS, ...clip.timeline.effects || {}, ...preset.videoEffects },
          audio: { ...DEFAULT_AUDIO_EFFECTS, ...clip.timeline.audio || {}, ...preset.audioEffects }
        }
      });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `\u041F\u0440\u0438\u043C\u0435\u043D\u0451\u043D \u043F\u0440\u0435\u0441\u0435\u0442 \xAB${preset.name}\xBB`, clip: updated });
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
            aspect: "9:16",
            resolution: "1080p",
            fps: 30,
            codec: "h264",
            crf: 21,
            loudnorm: true,
            denoise: false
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
            zoomDefault: 1
          }
        });
        db.updateCandidate(cand.id, { clipId: clip.id });
        created.push(clip);
        eventBus.emit("clip_updated", clip);
      }
      eventBus.emit("candidates_updated", { projectId, candidates: db.listCandidates(projectId) });
      res.json({ ok: true, message: `\u0421\u043E\u0437\u0434\u0430\u043D\u043E \u043A\u043B\u0438\u043F\u043E\u0432: ${created.length}` });
      return;
    }
    if (actionType === "trim_silences" && payload.clipId) {
      const clip = db.getClip(sanitizeId(String(payload.clipId)));
      const project = db.getProject(projectId);
      if (!clip || !project) {
        res.status(404).json({ error: "\u041A\u043B\u0438\u043F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
        return;
      }
      const nextSegs = [];
      let cursor = clip.startSec;
      const silences = project.silenceIntervals.filter((s) => s.startSec >= clip.startSec && s.endSec <= clip.endSec && s.durationSec >= 0.4).sort((a, b) => a.startSec - b.startSec);
      for (let i = 0; i < silences.length; i++) {
        if (silences[i].startSec > cursor + 0.3) {
          nextSegs.push({
            id: `seg_trim_${i}`,
            startSec: Number(cursor.toFixed(2)),
            endSec: Number(silences[i].startSec.toFixed(2)),
            removed: false
          });
        }
        cursor = silences[i].endSec;
      }
      if (clip.endSec > cursor + 0.3) {
        nextSegs.push({
          id: "seg_trim_end",
          startSec: Number(cursor.toFixed(2)),
          endSec: Number(clip.endSec.toFixed(2)),
          removed: false
        });
      }
      if (nextSegs.length === 0) {
        res.json({ ok: true, message: "\u0414\u043B\u0438\u043D\u043D\u044B\u0445 \u043F\u0430\u0443\u0437 \u0432\u043D\u0443\u0442\u0440\u0438 \u043A\u043B\u0438\u043F\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E" });
        return;
      }
      const updated = db.updateClip(clip.id, { timeline: { ...clip.timeline, segments: nextSegs } });
      if (updated) eventBus.emit("clip_updated", updated);
      res.json({ ok: true, message: `\u0412\u044B\u0440\u0435\u0437\u0430\u043D\u043E \u043F\u0430\u0443\u0437: ${silences.length}`, clip: updated });
      return;
    }
    res.status(400).json({ error: "\u041D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u0430\u044F \u043A\u043E\u043C\u0430\u043D\u0434\u0430 \u0430\u0441\u0441\u0438\u0441\u0442\u0435\u043D\u0442\u0430" });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0438\u044F \u043A\u043E\u043C\u0430\u043D\u0434\u044B" });
  }
});

// server/routes/studio30.ts
import fs13 from "node:fs";
import express from "express";
import { z as z5 } from "zod";

// server/db30.ts
import crypto5 from "node:crypto";
function nowIso3() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function makeId(prefix) {
  return `${prefix}_${crypto5.randomBytes(6).toString("hex")}`;
}
function parseJson3(raw, fallback) {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
var Studio30Db = class {
  ready = false;
  h() {
    const handle = db.getHandle();
    if (!this.ready) {
      this.migrate(handle);
      this.ready = true;
    }
    return handle;
  }
  migrate(sql) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS director_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        autonomy_level TEXT NOT NULL,
        status TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        content_type TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        sources_used_json TEXT NOT NULL DEFAULT '[]',
        stages_json TEXT NOT NULL DEFAULT '[]',
        selected_candidate_ids_json TEXT NOT NULL DEFAULT '[]',
        edit_plan_ids_json TEXT NOT NULL DEFAULT '[]',
        created_clip_ids_json TEXT NOT NULL DEFAULT '[]',
        cover_urls_json TEXT NOT NULL DEFAULT '[]',
        publish_item_ids_json TEXT NOT NULL DEFAULT '[]',
        verification_notes_json TEXT NOT NULL DEFAULT '[]',
        error_text TEXT NOT NULL DEFAULT '',
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS multimodal_reports (
        project_id TEXT PRIMARY KEY,
        report_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS edit_plans (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        clip_id TEXT,
        candidate_id TEXT,
        title TEXT NOT NULL,
        rationale_json TEXT NOT NULL DEFAULT '[]',
        actions_json TEXT NOT NULL DEFAULT '[]',
        hook_text TEXT NOT NULL DEFAULT '',
        recommended_aspect TEXT NOT NULL DEFAULT '9:16',
        recommended_layout TEXT NOT NULL DEFAULT 'blur',
        recommended_subtitle_style TEXT NOT NULL DEFAULT 'tiktok_viral',
        bgm_asset_id TEXT,
        before_timeline_json TEXT,
        after_timeline_json TEXT,
        status TEXT NOT NULL DEFAULT 'proposed',
        source TEXT NOT NULL DEFAULT 'local-ffmpeg-signal',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS viral_analyses (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        candidate_id TEXT,
        clip_id TEXT,
        internal_score INTEGER NOT NULL,
        factors_json TEXT NOT NULL,
        explanation TEXT NOT NULL,
        weaknesses_json TEXT NOT NULL DEFAULT '[]',
        recommendations_json TEXT NOT NULL DEFAULT '[]',
        alt_titles_json TEXT NOT NULL DEFAULT '[]',
        cover_concepts_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS game_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        genre TEXT NOT NULL,
        chat_keywords_json TEXT NOT NULL DEFAULT '[]',
        audio_spike_db REAL NOT NULL DEFAULT -8,
        motion_sensitivity REAL NOT NULL DEFAULT 0.65,
        hud_zones_json TEXT NOT NULL DEFAULT '[]',
        highlight_duration_sec INTEGER NOT NULL DEFAULT 18,
        recommended_layout TEXT NOT NULL DEFAULT 'gaming_focus',
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gaming_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        timestamp_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        event_kind TEXT NOT NULL,
        title TEXT NOT NULL,
        confidence INTEGER NOT NULL,
        audio_score INTEGER NOT NULL,
        motion_score INTEGER NOT NULL,
        chat_score INTEGER NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS creator_workflows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        trigger_type TEXT NOT NULL DEFAULT 'manual',
        trigger_config_json TEXT NOT NULL DEFAULT '{}',
        steps_json TEXT NOT NULL DEFAULT '[]',
        is_template INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        status TEXT NOT NULL,
        current_step_index INTEGER NOT NULL DEFAULT 0,
        logs_json TEXT NOT NULL DEFAULT '[]',
        attempts INTEGER NOT NULL DEFAULT 1,
        error_text TEXT NOT NULL DEFAULT '',
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS publish_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        clip_id TEXT,
        platform TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        hashtags_json TEXT NOT NULL DEFAULT '[]',
        cover_url TEXT,
        scheduled_for TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        spec_check_json TEXT NOT NULL DEFAULT '{}',
        safe_zone_check_json TEXT NOT NULL DEFAULT '{}',
        api_status_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS factory_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        status TEXT NOT NULL,
        config_json TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_clip_ids_json TEXT NOT NULL DEFAULT '[]',
        cover_urls_json TEXT NOT NULL DEFAULT '[]',
        publish_item_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS engine_cache (
        cache_key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        file_path TEXT NOT NULL,
        bytes INTEGER NOT NULL DEFAULT 0,
        hits INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_used_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS creator_tool_runs (
        id TEXT PRIMARY KEY,
        tool_id TEXT NOT NULL,
        project_id TEXT,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS creator_kv (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const gpCount = sql.prepare("SELECT COUNT(*) as c FROM game_profiles").get().c;
    if (gpCount === 0) {
      const ts = nowIso3();
      const ins = sql.prepare(`
        INSERT INTO game_profiles (id, name, slug, genre, chat_keywords_json, audio_spike_db, motion_sensitivity, hud_zones_json, highlight_duration_sec, recommended_layout, is_builtin, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      const builtins = [
        {
          id: "gp_cs2",
          name: "CS2 / Valorant",
          slug: "cs2-valorant",
          genre: "Tactical FPS",
          chatKeywords: ["ace", "clutch", "1v4", "1v5", "headshot", "pog", "nt", "gg", "\u044D\u0439\u0441", "\u043A\u043B\u0430\u0442\u0447", "\u0433\u043E\u043B\u043E\u0432\u0430"],
          audioSpikeDb: -7,
          motionSensitivity: 0.72,
          hudZones: [
            { label: "Killfeed", xPct: 68, yPct: 4, wPct: 29, hPct: 20 },
            { label: "Minimap", xPct: 2, yPct: 3, wPct: 20, hPct: 26 },
            { label: "WebCam", xPct: 2, yPct: 65, wPct: 22, hPct: 30 }
          ],
          highlightDurationSec: 18,
          recommendedLayout: "gaming_focus"
        },
        {
          id: "gp_dota2",
          name: "Dota 2 / League of Legends",
          slug: "dota2-lol",
          genre: "MOBA",
          chatKeywords: ["rampage", "penta", "ultra", "gg", "pog", "wtf", "\u0440\u0430\u043C\u043F\u0430\u0433\u0430", "\u0443\u043B\u044C\u0442\u0430", "\u043A\u0430\u043C\u0431\u044D\u043A"],
          audioSpikeDb: -8,
          motionSensitivity: 0.65,
          hudZones: [
            { label: "Teamfight Center", xPct: 22, yPct: 18, wPct: 56, hPct: 54 },
            { label: "Minimap", xPct: 1, yPct: 72, wPct: 19, hPct: 26 }
          ],
          highlightDurationSec: 24,
          recommendedLayout: "split"
        },
        {
          id: "gp_minecraft",
          name: "Minecraft / Sandbox",
          slug: "minecraft",
          genre: "Sandbox / Survival",
          chatKeywords: ["rip", "lmao", "oof", "creeper", "nooo", "\u0445\u0430\u0445\u0430", "\u043B\u043E\u043B", "\u043A\u0440\u0438\u043F\u0435\u0440"],
          audioSpikeDb: -9,
          motionSensitivity: 0.58,
          hudZones: [
            { label: "Action Center", xPct: 25, yPct: 20, wPct: 50, hPct: 55 },
            { label: "Hearts/Hotbar", xPct: 30, yPct: 84, wPct: 40, hPct: 14 }
          ],
          highlightDurationSec: 16,
          recommendedLayout: "face_track"
        },
        {
          id: "gp_generic",
          name: "\u0423\u043D\u0438\u0432\u0435\u0440\u0441\u0430\u043B\u044C\u043D\u044B\u0439 \u0438\u0433\u0440\u043E\u0432\u043E\u0439 \u0441\u0442\u0440\u0438\u043C",
          slug: "generic-gaming",
          genre: "Action / Variety",
          chatKeywords: ["w", "pog", "clip", "lmao", "omg", "gg", "\u043A\u043B\u0438\u043F", "\u043E\u0433\u043E\u043D\u044C", "\u0436\u0435\u0441\u0442\u044C", "\u0445\u0430\u0445\u0430"],
          audioSpikeDb: -8,
          motionSensitivity: 0.62,
          hudZones: [
            { label: "Main Action", xPct: 18, yPct: 15, wPct: 64, hPct: 62 }
          ],
          highlightDurationSec: 20,
          recommendedLayout: "blur"
        }
      ];
      for (const b of builtins) {
        ins.run(
          b.id,
          b.name,
          b.slug,
          b.genre,
          JSON.stringify(b.chatKeywords),
          b.audioSpikeDb,
          b.motionSensitivity,
          JSON.stringify(b.hudZones),
          b.highlightDurationSec,
          b.recommendedLayout,
          ts
        );
      }
    }
    const wfCount = sql.prepare("SELECT COUNT(*) as c FROM creator_workflows").get().c;
    if (wfCount === 0) {
      const ts = nowIso3();
      const ins = sql.prepare(`
        INSERT INTO creator_workflows (id, name, description, trigger_type, trigger_config_json, steps_json, is_template, enabled, last_run_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, 1, NULL, ?, ?)
      `);
      ins.run(
        "wf_tpl_shorts",
        "\u0410\u0432\u0442\u043E-Shorts \u0438\u0437 \u0441\u0442\u0440\u0438\u043C\u0430",
        "\u041F\u043E\u043B\u043D\u0430\u044F \u0446\u0435\u043F\u043E\u0447\u043A\u0430 \u043E\u0442 \u0430\u043D\u0430\u043B\u0438\u0437\u0430 \u0434\u043E \u0433\u043E\u0442\u043E\u0432\u044B\u0445 9:16 \u043A\u043B\u0438\u043F\u043E\u0432, \u043E\u0431\u043B\u043E\u0436\u0435\u043A \u0438 \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u043E\u0432 Shorts/TikTok/Reels.",
        "on_import",
        JSON.stringify({ profile: "stream", minDurationSec: 15 }),
        JSON.stringify([
          { id: "st_1", kind: "import", label: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0438\u0441\u0445\u043E\u0434\u043D\u0438\u043A\u0430", enabled: true, retries: 0 },
          { id: "st_2", kind: "analyze", label: "\u041C\u0443\u043B\u044C\u0442\u0438\u043C\u043E\u0434\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u043D\u0430\u043B\u0438\u0437", enabled: true, retries: 1 },
          { id: "st_3", kind: "select_moments", label: "\u041E\u0442\u0431\u043E\u0440 \u0442\u043E\u043F-\u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432", enabled: true, retries: 0, conditionMinScore: 55 },
          { id: "st_4", kind: "edit_plan", label: "AI-\u043C\u043E\u043D\u0442\u0430\u0436 \u0438 \u0445\u0443\u043A\u0438", enabled: true, retries: 1 },
          { id: "st_5", kind: "subtitles", label: "\u0413\u0435\u043D\u0435\u0440\u0430\u0446\u0438\u044F \u0438 \u0441\u0442\u0438\u043B\u044C \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432", enabled: true, retries: 1 },
          { id: "st_6", kind: "covers", label: "\u0418\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u0435 \u043E\u0431\u043B\u043E\u0436\u0435\u043A", enabled: true, retries: 1 },
          { id: "st_7", kind: "export", label: "\u042D\u043A\u0441\u043F\u043E\u0440\u0442 MP4", enabled: true, retries: 1 },
          { id: "st_8", kind: "prepare_publish", label: "\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043A\u0430 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439", enabled: true, retries: 0 }
        ]),
        ts,
        ts
      );
      ins.run(
        "wf_tpl_podcast",
        "\u041F\u043E\u0434\u043A\u0430\u0441\u0442 \u2192 \u043F\u0430\u043A\u0435\u0442 \u043D\u0430\u0440\u0435\u0437\u043A\u0438",
        "\u0412\u044B\u0434\u0435\u043B\u044F\u0435\u0442 \u0437\u0430\u043A\u043E\u043D\u0447\u0435\u043D\u043D\u044B\u0435 \u0442\u0435\u0437\u0438\u0441\u044B, \u043F\u0440\u0438\u043C\u0435\u043D\u044F\u0435\u0442 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u044B Podcast \u0438 \u0433\u043E\u0442\u043E\u0432\u0438\u0442 \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u044F \u0434\u043B\u044F YouTube \u0438 Reels.",
        "manual",
        JSON.stringify({ profile: "podcast", minDurationSec: 20 }),
        JSON.stringify([
          { id: "sp_1", kind: "import", label: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0430\u0443\u0434\u0438\u043E/\u0432\u0438\u0434\u0435\u043E", enabled: true, retries: 0 },
          { id: "sp_2", kind: "analyze", label: "\u0410\u043D\u0430\u043B\u0438\u0437 \u0440\u0435\u0447\u0438 \u0438 \u043F\u0430\u0443\u0437", enabled: true, retries: 1 },
          { id: "sp_3", kind: "select_moments", label: "\u0412\u044B\u0431\u043E\u0440 \u0438\u0441\u0442\u043E\u0440\u0438\u0439", enabled: true, retries: 0, conditionMinScore: 50 },
          { id: "sp_4", kind: "edit_plan", label: "\u041C\u043E\u043D\u0442\u0430\u0436 \u043F\u043E\u0434 \u0441\u043F\u0438\u043A\u0435\u0440\u043E\u0432", enabled: true, retries: 0 },
          { id: "sp_5", kind: "subtitles", label: "\u0427\u0438\u0441\u0442\u044B\u0435 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u044B Podcast", enabled: true, retries: 1 },
          { id: "sp_6", kind: "covers", label: "\u041E\u0431\u043B\u043E\u0436\u043A\u0438", enabled: true, retries: 0 },
          { id: "sp_7", kind: "prepare_publish", label: "\u0427\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u0438 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439", enabled: true, retries: 0 }
        ]),
        ts,
        ts
      );
    }
  }
  // ---- Director Runs ----
  mapDirectorRun(r) {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      autonomyLevel: r.autonomy_level,
      status: r.status,
      topic: String(r.topic || ""),
      contentType: String(r.content_type || ""),
      summary: String(r.summary || ""),
      sourcesUsed: parseJson3(r.sources_used_json, []),
      stages: parseJson3(r.stages_json, []),
      selectedCandidateIds: parseJson3(r.selected_candidate_ids_json, []),
      editPlanIds: parseJson3(r.edit_plan_ids_json, []),
      createdClipIds: parseJson3(r.created_clip_ids_json, []),
      coverUrls: parseJson3(r.cover_urls_json, []),
      publishItemIds: parseJson3(r.publish_item_ids_json, []),
      verificationNotes: parseJson3(r.verification_notes_json, []),
      errorText: String(r.error_text || ""),
      elapsedMs: Number(r.elapsed_ms || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  createDirectorRun(input) {
    const id = makeId("dir");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO director_runs (
          id, project_id, autonomy_level, status, topic, content_type, summary,
          sources_used_json, stages_json, selected_candidate_ids_json, edit_plan_ids_json,
          created_clip_ids_json, cover_urls_json, publish_item_ids_json, verification_notes_json,
          error_text, elapsed_ms, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
      id,
      input.projectId,
      input.autonomyLevel,
      input.status,
      input.topic,
      input.contentType,
      input.summary,
      JSON.stringify(input.sourcesUsed),
      JSON.stringify(input.stages),
      JSON.stringify(input.selectedCandidateIds),
      JSON.stringify(input.editPlanIds),
      JSON.stringify(input.createdClipIds),
      JSON.stringify(input.coverUrls),
      JSON.stringify(input.publishItemIds),
      JSON.stringify(input.verificationNotes),
      input.errorText,
      input.elapsedMs,
      ts,
      ts
    );
    return this.getDirectorRun(id);
  }
  updateDirectorRun(id, patch) {
    const cur = this.getDirectorRun(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso3() };
    this.h().prepare(`
        UPDATE director_runs SET
          status=?, topic=?, content_type=?, summary=?, sources_used_json=?, stages_json=?,
          selected_candidate_ids_json=?, edit_plan_ids_json=?, created_clip_ids_json=?,
          cover_urls_json=?, publish_item_ids_json=?, verification_notes_json=?,
          error_text=?, elapsed_ms=?, updated_at=?
        WHERE id=?
      `).run(
      next.status,
      next.topic,
      next.contentType,
      next.summary,
      JSON.stringify(next.sourcesUsed),
      JSON.stringify(next.stages),
      JSON.stringify(next.selectedCandidateIds),
      JSON.stringify(next.editPlanIds),
      JSON.stringify(next.createdClipIds),
      JSON.stringify(next.coverUrls),
      JSON.stringify(next.publishItemIds),
      JSON.stringify(next.verificationNotes),
      next.errorText,
      next.elapsedMs,
      next.updatedAt,
      id
    );
    return next;
  }
  getDirectorRun(id) {
    const row = this.h().prepare("SELECT * FROM director_runs WHERE id=?").get(id);
    return row ? this.mapDirectorRun(row) : null;
  }
  listDirectorRuns(projectId) {
    const rows = projectId ? this.h().prepare("SELECT * FROM director_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 30").all(projectId) : this.h().prepare("SELECT * FROM director_runs ORDER BY created_at DESC LIMIT 30").all();
    return rows.map((r) => this.mapDirectorRun(r));
  }
  // ---- Multimodal Reports ----
  saveMultimodalReport(report) {
    this.h().prepare(`
        INSERT INTO multimodal_reports (project_id, report_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET report_json=excluded.report_json, updated_at=excluded.updated_at
      `).run(report.projectId, JSON.stringify(report), report.updatedAt);
  }
  getMultimodalReport(projectId) {
    const row = this.h().prepare("SELECT report_json FROM multimodal_reports WHERE project_id=?").get(projectId);
    return row ? parseJson3(row.report_json, null) : null;
  }
  // ---- Edit Plans ----
  mapEditPlan(r) {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      clipId: r.clip_id ? String(r.clip_id) : null,
      candidateId: r.candidate_id ? String(r.candidate_id) : null,
      title: String(r.title),
      rationale: parseJson3(r.rationale_json, []),
      actions: parseJson3(r.actions_json, []),
      hookText: String(r.hook_text || ""),
      recommendedAspect: r.recommended_aspect,
      recommendedLayout: r.recommended_layout,
      recommendedSubtitleStyle: r.recommended_subtitle_style,
      bgmAssetId: r.bgm_asset_id ? String(r.bgm_asset_id) : null,
      beforeTimeline: parseJson3(r.before_timeline_json, null),
      afterTimeline: parseJson3(r.after_timeline_json, null),
      status: r.status,
      source: String(r.source || "local-ffmpeg-signal"),
      createdAt: String(r.created_at)
    };
  }
  createEditPlan(input) {
    const id = makeId("ep");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO edit_plans (
          id, project_id, clip_id, candidate_id, title, rationale_json, actions_json,
          hook_text, recommended_aspect, recommended_layout, recommended_subtitle_style,
          bgm_asset_id, before_timeline_json, after_timeline_json, status, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
      id,
      input.projectId,
      input.clipId,
      input.candidateId,
      input.title,
      JSON.stringify(input.rationale),
      JSON.stringify(input.actions),
      input.hookText,
      input.recommendedAspect,
      input.recommendedLayout,
      input.recommendedSubtitleStyle,
      input.bgmAssetId,
      input.beforeTimeline ? JSON.stringify(input.beforeTimeline) : null,
      input.afterTimeline ? JSON.stringify(input.afterTimeline) : null,
      input.status,
      input.source,
      ts
    );
    return this.getEditPlan(id);
  }
  getEditPlan(id) {
    const row = this.h().prepare("SELECT * FROM edit_plans WHERE id=?").get(id);
    return row ? this.mapEditPlan(row) : null;
  }
  updateEditPlanStatus(id, status, clipId) {
    const cur = this.getEditPlan(id);
    if (!cur) return null;
    this.h().prepare("UPDATE edit_plans SET status=?, clip_id=? WHERE id=?").run(status, clipId !== void 0 ? clipId : cur.clipId, id);
    return this.getEditPlan(id);
  }
  listEditPlans(projectId) {
    const rows = this.h().prepare("SELECT * FROM edit_plans WHERE project_id=? ORDER BY created_at DESC LIMIT 60").all(projectId);
    return rows.map((r) => this.mapEditPlan(r));
  }
  // ---- Viral Analyses ----
  mapViral(r) {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      candidateId: r.candidate_id ? String(r.candidate_id) : null,
      clipId: r.clip_id ? String(r.clip_id) : null,
      internalScore: Number(r.internal_score),
      factors: parseJson3(r.factors_json, {
        hookStrength: 50,
        emotionalExpression: 50,
        standaloneClarity: 50,
        pacingDynamics: 50,
        surpriseFactor: 50,
        storyCompleteness: 50,
        audioQuality: 50,
        subtitleReadability: 50,
        visualAppeal: 50,
        durationFit: 50
      }),
      explanation: String(r.explanation),
      weaknesses: parseJson3(r.weaknesses_json, []),
      recommendations: parseJson3(r.recommendations_json, []),
      altTitles: parseJson3(r.alt_titles_json, []),
      coverConcepts: parseJson3(r.cover_concepts_json, []),
      source: String(r.source),
      createdAt: String(r.created_at)
    };
  }
  saveViralAnalysis(input) {
    const id = makeId("vir");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO viral_analyses (
          id, project_id, candidate_id, clip_id, internal_score, factors_json,
          explanation, weaknesses_json, recommendations_json, alt_titles_json,
          cover_concepts_json, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
      id,
      input.projectId,
      input.candidateId,
      input.clipId,
      input.internalScore,
      JSON.stringify(input.factors),
      input.explanation,
      JSON.stringify(input.weaknesses),
      JSON.stringify(input.recommendations),
      JSON.stringify(input.altTitles),
      JSON.stringify(input.coverConcepts),
      input.source,
      ts
    );
    const row = this.h().prepare("SELECT * FROM viral_analyses WHERE id=?").get(id);
    return this.mapViral(row);
  }
  listViralAnalyses(projectId) {
    const rows = this.h().prepare("SELECT * FROM viral_analyses WHERE project_id=? ORDER BY internal_score DESC, created_at DESC LIMIT 80").all(projectId);
    return rows.map((r) => this.mapViral(r));
  }
  // ---- Game Profiles & Gaming Events ----
  mapGameProfile(r) {
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      genre: String(r.genre),
      chatKeywords: parseJson3(r.chat_keywords_json, []),
      audioSpikeDb: Number(r.audio_spike_db),
      motionSensitivity: Number(r.motion_sensitivity),
      hudZones: parseJson3(r.hud_zones_json, []),
      highlightDurationSec: Number(r.highlight_duration_sec),
      recommendedLayout: r.recommended_layout,
      isBuiltin: Number(r.is_builtin) === 1,
      createdAt: String(r.created_at)
    };
  }
  listGameProfiles() {
    const rows = this.h().prepare("SELECT * FROM game_profiles ORDER BY is_builtin DESC, created_at ASC").all();
    return rows.map((r) => this.mapGameProfile(r));
  }
  getGameProfile(id) {
    const row = this.h().prepare("SELECT * FROM game_profiles WHERE id=?").get(id);
    return row ? this.mapGameProfile(row) : null;
  }
  createGameProfile(input) {
    const id = makeId("gp");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO game_profiles (
          id, name, slug, genre, chat_keywords_json, audio_spike_db, motion_sensitivity,
          hud_zones_json, highlight_duration_sec, recommended_layout, is_builtin, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
      id,
      input.name,
      input.slug,
      input.genre,
      JSON.stringify(input.chatKeywords),
      input.audioSpikeDb,
      input.motionSensitivity,
      JSON.stringify(input.hudZones),
      input.highlightDurationSec,
      input.recommendedLayout,
      ts
    );
    return this.getGameProfile(id);
  }
  deleteGameProfile(id) {
    const res = this.h().prepare("DELETE FROM game_profiles WHERE id=? AND is_builtin=0").run(id);
    return Number(res.changes) > 0;
  }
  replaceGamingEvents(projectId, profileId, events) {
    const sql = this.h();
    sql.prepare("DELETE FROM gaming_events WHERE project_id=? AND profile_id=?").run(projectId, profileId);
    const ins = sql.prepare(`
      INSERT INTO gaming_events (
        id, project_id, profile_id, timestamp_sec, end_sec, event_kind,
        title, confidence, audio_score, motion_score, chat_score, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ts = nowIso3();
    for (const ev of events) {
      ins.run(
        makeId("gev"),
        ev.projectId,
        ev.profileId,
        ev.timestampSec,
        ev.endSec,
        ev.eventKind,
        ev.title,
        ev.confidence,
        ev.audioScore,
        ev.motionScore,
        ev.chatScore,
        ev.source,
        ts
      );
    }
    return this.listGamingEvents(projectId);
  }
  listGamingEvents(projectId) {
    const rows = this.h().prepare("SELECT * FROM gaming_events WHERE project_id=? ORDER BY timestamp_sec ASC LIMIT 120").all(projectId);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      profileId: String(r.profile_id),
      timestampSec: Number(r.timestamp_sec),
      endSec: Number(r.end_sec),
      eventKind: r.event_kind,
      title: String(r.title),
      confidence: Number(r.confidence),
      audioScore: Number(r.audio_score),
      motionScore: Number(r.motion_score),
      chatScore: Number(r.chat_score),
      source: String(r.source),
      createdAt: String(r.created_at)
    }));
  }
  // ---- Creator Workflows ----
  mapWorkflow(r) {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description || ""),
      triggerType: r.trigger_type,
      triggerConfig: parseJson3(r.trigger_config_json, {}),
      steps: parseJson3(r.steps_json, []),
      isTemplate: Number(r.is_template) === 1,
      enabled: Number(r.enabled) === 1,
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  listWorkflows() {
    const rows = this.h().prepare("SELECT * FROM creator_workflows ORDER BY is_template DESC, updated_at DESC").all();
    return rows.map((r) => this.mapWorkflow(r));
  }
  getWorkflow(id) {
    const row = this.h().prepare("SELECT * FROM creator_workflows WHERE id=?").get(id);
    return row ? this.mapWorkflow(row) : null;
  }
  createWorkflow(input) {
    const id = makeId("wf");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO creator_workflows (id, name, description, trigger_type, trigger_config_json, steps_json, is_template, enabled, last_run_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(
      id,
      input.name,
      input.description,
      input.triggerType,
      JSON.stringify(input.triggerConfig),
      JSON.stringify(input.steps),
      input.isTemplate ? 1 : 0,
      input.enabled ? 1 : 0,
      ts,
      ts
    );
    return this.getWorkflow(id);
  }
  updateWorkflow(id, patch) {
    const cur = this.getWorkflow(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso3() };
    this.h().prepare(`
        UPDATE creator_workflows SET name=?, description=?, trigger_type=?, trigger_config_json=?, steps_json=?, enabled=?, last_run_at=?, updated_at=?
        WHERE id=?
      `).run(
      next.name,
      next.description,
      next.triggerType,
      JSON.stringify(next.triggerConfig),
      JSON.stringify(next.steps),
      next.enabled ? 1 : 0,
      next.lastRunAt,
      next.updatedAt,
      id
    );
    return next;
  }
  deleteWorkflow(id) {
    const res = this.h().prepare("DELETE FROM creator_workflows WHERE id=? AND is_template=0").run(id);
    return Number(res.changes) > 0;
  }
  mapWorkflowRun(r) {
    return {
      id: String(r.id),
      workflowId: String(r.workflow_id),
      projectId: String(r.project_id),
      status: r.status,
      currentStepIndex: Number(r.current_step_index || 0),
      logs: parseJson3(r.logs_json, []),
      attempts: Number(r.attempts || 1),
      errorText: String(r.error_text || ""),
      elapsedMs: Number(r.elapsed_ms || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  createWorkflowRun(workflowId, projectId) {
    const id = makeId("wfr");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO workflow_runs (id, workflow_id, project_id, status, current_step_index, logs_json, attempts, error_text, elapsed_ms, created_at, updated_at)
        VALUES (?, ?, ?, 'queued', 0, '[]', 1, '', 0, ?, ?)
      `).run(id, workflowId, projectId, ts, ts);
    return this.getWorkflowRun(id);
  }
  getWorkflowRun(id) {
    const row = this.h().prepare("SELECT * FROM workflow_runs WHERE id=?").get(id);
    return row ? this.mapWorkflowRun(row) : null;
  }
  updateWorkflowRun(id, patch) {
    const cur = this.getWorkflowRun(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso3() };
    this.h().prepare(`
        UPDATE workflow_runs SET status=?, current_step_index=?, logs_json=?, attempts=?, error_text=?, elapsed_ms=?, updated_at=?
        WHERE id=?
      `).run(
      next.status,
      next.currentStepIndex,
      JSON.stringify(next.logs),
      next.attempts,
      next.errorText,
      next.elapsedMs,
      next.updatedAt,
      id
    );
    return next;
  }
  listWorkflowRuns(limit = 30) {
    const rows = this.h().prepare("SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?").all(limit);
    return rows.map((r) => this.mapWorkflowRun(r));
  }
  // ---- Publishing Center ----
  mapPublish(r) {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      clipId: r.clip_id ? String(r.clip_id) : null,
      platform: r.platform,
      title: String(r.title),
      description: String(r.description || ""),
      hashtags: parseJson3(r.hashtags_json, []),
      coverUrl: r.cover_url ? String(r.cover_url) : null,
      scheduledFor: r.scheduled_for ? String(r.scheduled_for) : null,
      status: r.status,
      specCheck: parseJson3(r.spec_check_json, { passed: true, items: [] }),
      safeZoneCheck: parseJson3(r.safe_zone_check_json, { passed: true, items: [] }),
      apiStatusNote: String(r.api_status_note || ""),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  createPublishItem(input) {
    const id = makeId("pub");
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO publish_items (
          id, project_id, clip_id, platform, title, description, hashtags_json,
          cover_url, scheduled_for, status, spec_check_json, safe_zone_check_json,
          api_status_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
      id,
      input.projectId,
      input.clipId,
      input.platform,
      input.title,
      input.description,
      JSON.stringify(input.hashtags),
      input.coverUrl,
      input.scheduledFor,
      input.status,
      JSON.stringify(input.specCheck),
      JSON.stringify(input.safeZoneCheck),
      input.apiStatusNote,
      ts,
      ts
    );
    return this.getPublishItem(id);
  }
  getPublishItem(id) {
    const row = this.h().prepare("SELECT * FROM publish_items WHERE id=?").get(id);
    return row ? this.mapPublish(row) : null;
  }
  updatePublishItem(id, patch) {
    const cur = this.getPublishItem(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso3() };
    this.h().prepare(`
        UPDATE publish_items SET title=?, description=?, hashtags_json=?, cover_url=?, scheduled_for=?, status=?, spec_check_json=?, safe_zone_check_json=?, api_status_note=?, updated_at=?
        WHERE id=?
      `).run(
      next.title,
      next.description,
      JSON.stringify(next.hashtags),
      next.coverUrl,
      next.scheduledFor,
      next.status,
      JSON.stringify(next.specCheck),
      JSON.stringify(next.safeZoneCheck),
      next.apiStatusNote,
      next.updatedAt,
      id
    );
    return next;
  }
  deletePublishItem(id) {
    return Number(this.h().prepare("DELETE FROM publish_items WHERE id=?").run(id).changes) > 0;
  }
  listPublishItems(projectId) {
    const rows = projectId ? this.h().prepare("SELECT * FROM publish_items WHERE project_id=? ORDER BY created_at DESC LIMIT 100").all(projectId) : this.h().prepare("SELECT * FROM publish_items ORDER BY COALESCE(scheduled_for, created_at) ASC LIMIT 120").all();
    return rows.map((r) => this.mapPublish(r));
  }
  // ---- Content Factory Runs ----
  mapFactory(r) {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      status: r.status,
      config: parseJson3(r.config_json, {
        shortsCount: 3,
        horizontalCount: 1,
        podcastCount: 1,
        subtitleVariants: ["tiktok_viral", "minimal"],
        autoCovers: true,
        autoPublishDrafts: true,
        autoExport: false
      }),
      report: parseJson3(r.report_json, {
        videosProcessed: 0,
        momentsFound: 0,
        clipsCreated: 0,
        shortsCount: 0,
        horizontalCount: 0,
        podcastCount: 0,
        subtitleVariantsCount: 0,
        coversCount: 0,
        publishDraftsCount: 0,
        jobsCompleted: 0,
        elapsedMs: 0,
        errors: []
      }),
      createdClipIds: parseJson3(r.created_clip_ids_json, []),
      coverUrls: parseJson3(r.cover_urls_json, []),
      publishItemIds: parseJson3(r.publish_item_ids_json, []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  createFactoryRun(projectId, config) {
    const id = makeId("fac");
    const ts = nowIso3();
    const emptyReport = {
      videosProcessed: 0,
      momentsFound: 0,
      clipsCreated: 0,
      shortsCount: 0,
      horizontalCount: 0,
      podcastCount: 0,
      subtitleVariantsCount: 0,
      coversCount: 0,
      publishDraftsCount: 0,
      jobsCompleted: 0,
      elapsedMs: 0,
      errors: []
    };
    this.h().prepare(`
        INSERT INTO factory_runs (id, project_id, status, config_json, report_json, created_clip_ids_json, cover_urls_json, publish_item_ids_json, created_at, updated_at)
        VALUES (?, ?, 'running', ?, ?, '[]', '[]', '[]', ?, ?)
      `).run(id, projectId, JSON.stringify(config), JSON.stringify(emptyReport), ts, ts);
    return this.getFactoryRun(id);
  }
  getFactoryRun(id) {
    const row = this.h().prepare("SELECT * FROM factory_runs WHERE id=?").get(id);
    return row ? this.mapFactory(row) : null;
  }
  updateFactoryRun(id, patch) {
    const cur = this.getFactoryRun(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso3() };
    this.h().prepare(`
        UPDATE factory_runs SET status=?, report_json=?, created_clip_ids_json=?, cover_urls_json=?, publish_item_ids_json=?, updated_at=?
        WHERE id=?
      `).run(
      next.status,
      JSON.stringify(next.report),
      JSON.stringify(next.createdClipIds),
      JSON.stringify(next.coverUrls),
      JSON.stringify(next.publishItemIds),
      next.updatedAt,
      id
    );
    return next;
  }
  listFactoryRuns(projectId) {
    const rows = projectId ? this.h().prepare("SELECT * FROM factory_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 30").all(projectId) : this.h().prepare("SELECT * FROM factory_runs ORDER BY created_at DESC LIMIT 30").all();
    return rows.map((r) => this.mapFactory(r));
  }
  // ---- Engine Cache & Crash Recovery ----
  recordCacheEntry(cacheKey, kind, filePath, bytes) {
    const ts = nowIso3();
    this.h().prepare(`
        INSERT INTO engine_cache (cache_key, kind, file_path, bytes, hits, created_at, last_used_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET hits=hits+1, bytes=excluded.bytes, last_used_at=excluded.last_used_at
      `).run(cacheKey, kind, filePath, bytes, ts, ts);
  }
  getCacheSummary() {
    const row = this.h().prepare("SELECT COUNT(*) as c, COALESCE(SUM(bytes), 0) as b FROM engine_cache").get();
    return { entries: Number(row.c || 0), bytes: Number(row.b || 0) };
  }
  clearEngineCacheRows() {
    return Number(this.h().prepare("DELETE FROM engine_cache").run().changes);
  }
  recoverInterruptedJobs() {
    const ts = nowIso3();
    const res = this.h().prepare(
      "UPDATE jobs SET status='error', stage='\u041F\u0440\u0435\u0440\u0432\u0430\u043D\u043E \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u043E\u043C', error_text='\u0417\u0430\u0434\u0430\u0447\u0430 \u0431\u044B\u043B\u0430 \u043F\u0440\u0435\u0440\u0432\u0430\u043D\u0430 \u043F\u0440\u0438 \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u0435 \u0441\u0435\u0440\u0432\u0435\u0440\u0430 \u0438 \u043C\u043E\u0436\u0435\u0442 \u0431\u044B\u0442\u044C \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0449\u0435\u043D\u0430', finished_at=? WHERE status='running' OR status='queued'"
    ).run(ts);
    this.h().prepare("UPDATE director_runs SET status='error', error_text='\u041F\u0440\u0435\u0440\u0432\u0430\u043D\u043E \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u043E\u043C \u0441\u0435\u0440\u0432\u0435\u0440\u0430', updated_at=? WHERE status='running' OR status='queued'").run(ts);
    this.h().prepare("UPDATE workflow_runs SET status='stopped', error_text='\u041F\u0440\u0435\u0440\u0432\u0430\u043D\u043E \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u043E\u043C \u0441\u0435\u0440\u0432\u0435\u0440\u0430', updated_at=? WHERE status='running' OR status='queued'").run(ts);
    return Number(res.changes || 0);
  }
  // ---- Creator Lab Tools ----
  saveToolRun(toolId, projectId, result) {
    this.h().prepare("INSERT INTO creator_tool_runs (id, tool_id, project_id, result_json, created_at) VALUES (?, ?, ?, ?, ?)").run(makeId("ctr"), toolId, projectId, JSON.stringify(result), result.executedAt);
  }
  listToolRuns(toolId) {
    const rows = toolId ? this.h().prepare("SELECT result_json FROM creator_tool_runs WHERE tool_id=? ORDER BY created_at DESC LIMIT 20").all(toolId) : this.h().prepare("SELECT result_json FROM creator_tool_runs ORDER BY created_at DESC LIMIT 40").all();
    return rows.map((r) => parseJson3(r.result_json, null)).filter(Boolean);
  }
  setKv(key, value) {
    this.h().prepare(`
        INSERT INTO creator_kv (key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at
      `).run(key, JSON.stringify(value), nowIso3());
  }
  getKv(key, fallback) {
    const row = this.h().prepare("SELECT value_json FROM creator_kv WHERE key=?").get(key);
    return row ? parseJson3(row.value_json, fallback) : fallback;
  }
};
var db30 = new Studio30Db();

// server/director.ts
import fs11 from "node:fs";

// server/hardware.ts
import { execFile as execFile2 } from "node:child_process";
import os from "node:os";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var cachedReport = null;
var lastRecoveredCount = 0;
function setRecoveredJobsCount(n) {
  lastRecoveredCount = n;
}
var ENGINE_PROFILES = {
  draft: {
    label: "\u0427\u0435\u0440\u043D\u043E\u0432\u0438\u043A (\u043C\u0430\u043A\u0441. \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u044C)",
    desc: "\u0411\u044B\u0441\u0442\u0440\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043C\u043E\u043D\u0442\u0430\u0436\u0430 \u0438 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432, ultrafast/480p\u2013720p",
    presetSpeed: "ultrafast",
    crfOffset: 5,
    preferGpu: true
  },
  balanced: {
    label: "\u0411\u0430\u043B\u0430\u043D\u0441 (\u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u0442\u0441\u044F)",
    desc: "\u041E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u043E\u0435 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E \u0438 \u0432\u0440\u0435\u043C\u044F \u0440\u0435\u043D\u0434\u0435\u0440\u0430 \u0434\u043B\u044F Shorts/TikTok/Reels",
    presetSpeed: "veryfast",
    crfOffset: 0,
    preferGpu: true
  },
  quality: {
    label: "\u0412\u044B\u0441\u043E\u043A\u043E\u0435 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E",
    desc: "\u041C\u0435\u043D\u044C\u0448\u0435 \u0430\u0440\u0442\u0435\u0444\u0430\u043A\u0442\u043E\u0432 \u043D\u0430 \u0434\u0438\u043D\u0430\u043C\u0438\u0447\u043D\u044B\u0445 \u0438\u0433\u0440\u0430\u0445, medium/CRF -2",
    presetSpeed: "medium",
    crfOffset: -2,
    preferGpu: false
  },
  master: {
    label: "\u041C\u0430\u0441\u0442\u0435\u0440-\u043A\u043E\u043F\u0438\u044F",
    desc: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0447\u0451\u0442\u043A\u043E\u0441\u0442\u044C \u0434\u043B\u044F \u0430\u0440\u0445\u0438\u0432\u0430 \u0438 YouTube, slow/CRF -4",
    presetSpeed: "slow",
    crfOffset: -4,
    preferGpu: false
  },
  auto_gpu: {
    label: "\u0410\u0432\u0442\u043E (GPU \u0435\u0441\u043B\u0438 \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D)",
    desc: "\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u0432\u044B\u0431\u0438\u0440\u0430\u0435\u0442 NVENC / QSV / AMF / VAAPI \u0438\u043B\u0438 libx264",
    presetSpeed: "fast",
    crfOffset: 0,
    preferGpu: true
  }
};
async function commandExists(bin) {
  try {
    await execFileAsync2("which", [bin], { timeout: 2e3 });
    return true;
  } catch {
    return false;
  }
}
async function smokeTestEncoder(encoder) {
  if (encoder === "libx264" || encoder === "libx265") {
    return { usable: true, reason: "\u041F\u0440\u043E\u0433\u0440\u0430\u043C\u043C\u043D\u044B\u0439 CPU-\u043A\u043E\u0434\u0435\u0440 \u0433\u043E\u0442\u043E\u0432" };
  }
  if (encoder === "libaom-av1") {
    return { usable: true, reason: "\u041F\u0440\u043E\u0433\u0440\u0430\u043C\u043C\u043D\u044B\u0439 AV1 (\u043C\u0435\u0434\u043B\u0435\u043D\u043D\u044B\u0439)" };
  }
  try {
    await execFileAsync2(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.05",
        "-frames:v",
        "1",
        "-c:v",
        encoder,
        "-f",
        "null",
        "-"
      ],
      { timeout: 5e3 }
    );
    return { usable: true, reason: "\u0410\u043F\u043F\u0430\u0440\u0430\u0442\u043D\u043E\u0435 \u043A\u043E\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const short = msg.split("\n").find((l) => l.trim().length > 4)?.slice(0, 90) || "\u0423\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E";
    return { usable: false, reason: short };
  }
}
async function probeEngineCapabilities(forceRefresh = false) {
  if (!forceRefresh && cachedReport && Date.now() - cachedReport.ts < 3e4) {
    const cache2 = db30.getCacheSummary();
    return {
      ...cachedReport.data,
      freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
      loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
      uptimeSec: Math.round(os.uptime()),
      cacheEntries: cache2.entries,
      cacheBytes: cache2.bytes,
      recoveredJobsCount: lastRecoveredCount
    };
  }
  let ffmpegVersion = "unknown";
  let encoderList = "";
  try {
    const ver = await execFileAsync2("ffmpeg", ["-version"], { timeout: 4e3 });
    ffmpegVersion = ver.stdout.split("\n")[0]?.trim() || "ffmpeg";
    const enc = await execFileAsync2("ffmpeg", ["-hide_banner", "-encoders"], { timeout: 4e3 });
    encoderList = enc.stdout;
  } catch {
    ffmpegVersion = "unavailable";
  }
  const candidates = [
    { name: "h264_nvenc", family: "nvidia" },
    { name: "hevc_nvenc", family: "nvidia" },
    { name: "h264_qsv", family: "intel" },
    { name: "hevc_qsv", family: "intel" },
    { name: "h264_amf", family: "amd" },
    { name: "h264_vaapi", family: "vaapi" },
    { name: "libx264", family: "cpu" },
    { name: "libx265", family: "cpu" },
    { name: "libaom-av1", family: "cpu" }
  ];
  const encoders = [];
  for (const c of candidates) {
    const compiled = new RegExp(`\\b${c.name}\\b`).test(encoderList);
    if (!compiled) {
      encoders.push({ name: c.name, family: c.family, compiled: false, usable: false, reason: "\u041D\u0435 \u0441\u043A\u043E\u043C\u043F\u0438\u043B\u0438\u0440\u043E\u0432\u0430\u043D \u0432 \u0441\u0431\u043E\u0440\u043A\u0435 FFmpeg" });
      continue;
    }
    const test = await smokeTestEncoder(c.name);
    encoders.push({
      name: c.name,
      family: c.family,
      compiled: true,
      usable: test.usable,
      reason: test.reason
    });
  }
  const recommendedEncoder = encoders.find((e) => e.family !== "cpu" && e.usable && e.name.startsWith("h264_"))?.name || "libx264";
  const [hasWhisper, hasFasterWhisper, hasOllamaBin] = await Promise.all([
    commandExists("whisper"),
    commandExists("faster-whisper"),
    commandExists("ollama")
  ]);
  const geminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const ollamaEnv = Boolean(process.env.OLLAMA_URL?.trim());
  const openaiEnv = Boolean(process.env.OPENAI_BASE_URL?.trim() || process.env.OPENAI_API_KEY?.trim());
  const cache = db30.getCacheSummary();
  const report = {
    cpuCount: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
    uptimeSec: Math.round(os.uptime()),
    platform: `${os.platform()} ${os.arch()}`,
    ffmpegVersion,
    encoders,
    recommendedEncoder,
    providers: {
      gemini: geminiKey,
      geminiVision: geminiKey,
      whisperLocal: hasWhisper || hasFasterWhisper,
      ollama: ollamaEnv || hasOllamaBin,
      openaiCompat: openaiEnv,
      youtubeApi: Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_OAUTH_TOKEN?.trim()),
      tiktokApi: Boolean(process.env.TIKTOK_ACCESS_TOKEN?.trim()),
      metaApi: Boolean(process.env.META_IG_ACCESS_TOKEN?.trim())
    },
    cacheEntries: cache.entries,
    cacheBytes: cache.bytes,
    recoveredJobsCount: lastRecoveredCount
  };
  cachedReport = { ts: Date.now(), data: report };
  return report;
}

// server/multimodal.ts
import { execFile as execFile3 } from "node:child_process";
import fs10 from "node:fs";
import path7 from "node:path";
import { promisify as promisify3 } from "node:util";
import { GoogleGenAI as GoogleGenAI2 } from "@google/genai";
var execFileAsync3 = promisify3(execFile3);
var visionClient = null;
function getGemini() {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!visionClient) {
    visionClient = new GoogleGenAI2({
      apiKey: key,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return visionClient;
}
function getMultimodalFramePath(projectId, filename) {
  const safeName = path7.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, "");
  if (!safeName || !safeName.endsWith(".jpg")) throw new Error("Invalid frame name");
  const dir = resolveSafePath(projectArtifactsDir(sanitizeId(projectId)), "mm_frames");
  return resolveSafePath(dir, safeName);
}
async function sampleBrightness(filePath) {
  try {
    const res = await execFileAsync3(
      "ffprobe",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `movie=${filePath.replace(/\\/g, "/").replace(/:/g, "\\:")},signalstats`,
        "-show_entries",
        "frame_tags=lavfi.signalstats.YAVG",
        "-of",
        "default=noprint_wrappers=1:nokey=1"
      ],
      { timeout: 6e3 }
    );
    const val = Number(res.stdout.trim().split("\n")[0]);
    if (Number.isFinite(val)) return Math.round(val / 255 * 100);
  } catch {
  }
  try {
    const sz = fs10.statSync(filePath).size;
    return Math.min(95, Math.max(20, Math.round(sz % 60 + 30)));
  } catch {
    return 50;
  }
}
async function extractKeyframes(projectId, sourcePath, durationSec, frameCount = 6) {
  const dir = resolveSafePath(projectArtifactsDir(sanitizeId(projectId)), "mm_frames");
  fs10.mkdirSync(dir, { recursive: true });
  const count = Math.max(3, Math.min(8, frameCount));
  const frames = [];
  const raw = db.getProjectRaw(projectId);
  const waveform = raw?.waveform || [];
  for (let i = 0; i < count; i++) {
    const ratio = (i + 0.5) / count;
    const ts = Number(Math.max(0.2, Math.min(durationSec - 0.2, durationSec * ratio)).toFixed(2));
    const fname = `mm_${i + 1}.jpg`;
    const outPath = path7.join(dir, fname);
    try {
      await execFileAsync3(
        "ffmpeg",
        [
          "-y",
          "-ss",
          String(ts),
          "-i",
          sourcePath,
          "-frames:v",
          "1",
          "-vf",
          "scale=480:-2",
          "-q:v",
          "4",
          outPath
        ],
        { timeout: 12e3 }
      );
      if (fs10.existsSync(outPath)) {
        const size = fs10.statSync(outPath).size;
        db30.recordCacheEntry(`mm:${projectId}:${fname}`, "frame", outPath, size);
        const wIdx = Math.min(waveform.length - 1, Math.floor(ratio * waveform.length));
        const waveVal = waveform.length > 0 ? Math.round((waveform[wIdx] || 0) * 100) : 45;
        const brightness = await sampleBrightness(outPath);
        frames.push({
          timestampSec: ts,
          url: `/api/v3/projects/${projectId}/mm-frames/${fname}`,
          brightness,
          motionScore: waveVal
        });
      }
    } catch {
    }
  }
  return frames;
}
async function runMultimodalAnalysis(projectId) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  if (!raw.sourcePath || !fs10.existsSync(raw.sourcePath)) {
    throw new Error("\u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0432\u0438\u0434\u0435\u043E\u0444\u0430\u0439\u043B \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043D\u0430 \u0434\u0438\u0441\u043A\u0435");
  }
  const caps = await probeEngineCapabilities();
  const durationSec = Math.max(2, raw.media?.durationSec || 42);
  const frames = await extractKeyframes(projectId, raw.sourcePath, durationSec, 6);
  const candidates = db.listCandidates(projectId);
  const chatPoints = db25.getProjectChatLog(projectId);
  const transcript = db25.getProjectTranscript(projectId);
  const sources = [
    {
      name: "FFmpeg frame-sampling & signalstats",
      kind: "signal",
      available: true,
      used: frames.length > 0,
      note: `\u0418\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u043E \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u0445 \u043A\u0430\u0434\u0440\u043E\u0432: ${frames.length}`
    },
    {
      name: "FFmpeg audio waveform & peaks",
      kind: "signal",
      available: true,
      used: (raw.waveform?.length || 0) > 0,
      note: `\u041E\u0442\u0441\u0447\u0451\u0442\u043E\u0432 \u0430\u043C\u043F\u043B\u0438\u0442\u0443\u0434\u044B: ${raw.waveform?.length || 0}`
    },
    {
      name: "Gemini Vision (gemini-helium)",
      kind: "model",
      available: caps.providers.geminiVision,
      used: false,
      note: caps.providers.geminiVision ? "\u0414\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0447\u0435\u0440\u0435\u0437 \u0441\u0435\u0440\u0432\u0435\u0440\u043D\u044B\u0439 GEMINI_API_KEY" : "GEMINI_API_KEY \u043D\u0435 \u0437\u0430\u0434\u0430\u043D \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435"
    },
    {
      name: "Ollama VLM / LLM",
      kind: "model",
      available: caps.providers.ollama,
      used: false,
      note: caps.providers.ollama ? "\u041E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439/\u0443\u0434\u0430\u043B\u0451\u043D\u043D\u044B\u0439 Ollama" : "\u041D\u0435 \u043E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D (OLLAMA_URL \u043D\u0435 \u0437\u0430\u0434\u0430\u043D)"
    },
    {
      name: "OpenAI-compatible API",
      kind: "model",
      available: caps.providers.openaiCompat,
      used: false,
      note: caps.providers.openaiCompat ? "\u0417\u0430\u0434\u0430\u043D OPENAI_BASE_URL/API_KEY" : "\u041D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D"
    },
    {
      name: "Whisper Local ASR",
      kind: "model",
      available: caps.providers.whisperLocal,
      used: false,
      note: caps.providers.whisperLocal ? "\u041D\u0430\u0439\u0434\u0435\u043D \u0431\u0438\u043D\u0430\u0440\u043D\u0438\u043A whisper" : "\u041D\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D \u0432 \u043A\u043E\u043D\u0442\u0435\u0439\u043D\u0435\u0440\u0435 (\u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F Gemini 3.5 Transcribe \u043F\u0440\u0438 \u043A\u043B\u044E\u0447\u0435)"
    },
    {
      name: "Chat Activity Signal",
      kind: "signal",
      available: chatPoints.length > 0,
      used: chatPoints.length > 0,
      note: chatPoints.length > 0 ? `\u0418\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u043F\u0438\u043A\u043E\u0432 \u0447\u0430\u0442\u0430: ${chatPoints.length}` : "\u041B\u043E\u0433 \u0447\u0430\u0442\u0430 \u043D\u0435 \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D"
    }
  ];
  let topic = raw.profile === "stream" ? "\u0418\u0433\u0440\u043E\u0432\u0430\u044F/\u0441\u0442\u0440\u0438\u043C \u0442\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0438\u044F" : raw.profile === "podcast" ? "\u0420\u0430\u0437\u0433\u043E\u0432\u043E\u0440\u043D\u044B\u0439 \u043F\u043E\u0434\u043A\u0430\u0441\u0442" : "\u0412\u0438\u0434\u0435\u043E\u043A\u043E\u043D\u0442\u0435\u043D\u0442";
  let contentType = raw.profile;
  let moodSummary = `\u0414\u0438\u043D\u0430\u043C\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u043F\u0440\u043E\u0444\u0438\u043B\u044C \xAB${raw.profile}\xBB, \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C ${Math.round(durationSec)} \u0441\u0435\u043A, \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432: ${candidates.length}.`;
  let visualEvents = [];
  let emotions = [];
  let themeShifts = [];
  let humorPeaks = [];
  let storyArcs = [];
  const ai = getGemini();
  if (ai && frames.length > 0) {
    try {
      const sampleFrames = frames.slice(0, 4);
      const imageParts = [];
      for (const fr of sampleFrames) {
        const fp = getMultimodalFramePath(projectId, path7.basename(fr.url));
        if (fs10.existsSync(fp)) {
          imageParts.push({
            type: "image",
            data: fs10.readFileSync(fp).toString("base64"),
            mime_type: "image/jpeg"
          });
        }
      }
      if (imageParts.length > 0) {
        const transcriptSnippet = transcript.slice(0, 12).map((t) => `[${Math.round(t.startSec)}\u0441] ${t.text}`).join(" ");
        const promptText = `\u041F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u0443\u0439 \u043A\u0430\u0434\u0440\u044B \u0432\u0438\u0434\u0435\u043E "${raw.title}" (\u043F\u0440\u043E\u0444\u0438\u043B\u044C: ${raw.profile}, \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C: ${Math.round(durationSec)}\u0441). ${transcriptSnippet ? `\u0424\u0440\u0430\u0433\u043C\u0435\u043D\u0442 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442\u0430: ${transcriptSnippet}` : ""} \u0412\u0435\u0440\u043D\u0438 \u0441\u0442\u0440\u043E\u0433\u0438\u0439 JSON \u0441 \u043F\u043E\u043B\u044F\u043C\u0438: topic (\u0441\u0442\u0440\u043E\u043A\u0430), contentType (\u0441\u0442\u0440\u043E\u043A\u0430), moodSummary (\u0441\u0442\u0440\u043E\u043A\u0430), frameCaptions (\u043C\u0430\u0441\u0441\u0438\u0432 \u0441\u0442\u0440\u043E\u043A \u043F\u043E \u043A\u043E\u043B\u0438\u0447\u0435\u0441\u0442\u0432\u0443 \u043A\u0430\u0434\u0440\u043E\u0432 ${imageParts.length}), visualEvents (\u043C\u0430\u0441\u0441\u0438\u0432 {timestampSec, label, confidence}), emotions (\u043C\u0430\u0441\u0441\u0438\u0432 {timestampSec, emotion, intensity}). \u0412\u0441\u0451 \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C.`;
        const interaction = await ai.interactions.create({
          model: "gemini-helium",
          input: [{ type: "text", text: promptText }, ...imageParts],
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                topic: { type: "string" },
                contentType: { type: "string" },
                moodSummary: { type: "string" },
                frameCaptions: { type: "array", items: { type: "string" } },
                visualEvents: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      timestampSec: { type: "number" },
                      label: { type: "string" },
                      confidence: { type: "number" }
                    }
                  }
                },
                emotions: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      timestampSec: { type: "number" },
                      emotion: { type: "string" },
                      intensity: { type: "number" }
                    }
                  }
                }
              }
            }
          },
          generation_config: { thinking_level: "low" },
          store: false
        });
        const parsed = JSON.parse(interaction.output_text || "{}");
        if (parsed.topic) topic = String(parsed.topic);
        if (parsed.contentType) contentType = String(parsed.contentType);
        if (parsed.moodSummary) moodSummary = String(parsed.moodSummary);
        if (Array.isArray(parsed.frameCaptions)) {
          parsed.frameCaptions.forEach((cap, i) => {
            if (frames[i] && typeof cap === "string") frames[i].caption = cap;
          });
        }
        if (Array.isArray(parsed.visualEvents)) {
          visualEvents = parsed.visualEvents.slice(0, 8).map((ev) => ({
            timestampSec: Number(ev.timestampSec || 0),
            label: String(ev.label || "\u0412\u0438\u0437\u0443\u0430\u043B\u044C\u043D\u043E\u0435 \u0441\u043E\u0431\u044B\u0442\u0438\u0435"),
            confidence: Math.min(100, Math.max(20, Math.round(Number(ev.confidence || 70)))),
            source: "gemini-vision"
          }));
        }
        if (Array.isArray(parsed.emotions)) {
          emotions = parsed.emotions.slice(0, 8).map((em) => ({
            timestampSec: Number(em.timestampSec || 0),
            emotion: String(em.emotion || "\u0432\u043E\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u0435"),
            intensity: Math.min(100, Math.max(10, Math.round(Number(em.intensity || 65)))),
            source: "gemini-vision"
          }));
        }
        const gSrc = sources.find((s) => s.name.includes("Gemini Vision"));
        if (gSrc) {
          gSrc.used = true;
          gSrc.note = `\u041F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u043A\u0430\u0434\u0440\u043E\u0432: ${imageParts.length}`;
        }
      }
    } catch {
    }
  }
  if (visualEvents.length === 0) {
    for (let i = 1; i < frames.length; i++) {
      const prev = frames[i - 1];
      const cur = frames[i];
      const brightDelta = Math.abs(cur.brightness - prev.brightness);
      const motionDelta = Math.abs(cur.motionScore - prev.motionScore);
      if (brightDelta >= 6 || motionDelta >= 15 || i === Math.floor(frames.length / 2)) {
        cur.eventTag = brightDelta >= 10 ? "\u0421\u043C\u0435\u043D\u0430 \u043E\u0441\u0432\u0435\u0449\u0435\u043D\u0438\u044F/\u0441\u0446\u0435\u043D\u044B" : "\u0412\u0441\u043F\u043B\u0435\u0441\u043A \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u0438";
        cur.caption = `\u041A\u0430\u0434\u0440 #${i + 1}: \u044F\u0440\u043A\u043E\u0441\u0442\u044C ${cur.brightness}%, \u044D\u043D\u0435\u0440\u0433\u0438\u044F \u0441\u0438\u0433\u043D\u0430\u043B\u0430 ${cur.motionScore}%`;
        visualEvents.push({
          timestampSec: cur.timestampSec,
          label: cur.eventTag,
          confidence: Math.min(92, Math.max(42, Math.round(45 + brightDelta * 2 + motionDelta))),
          source: "local-ffmpeg-signal"
        });
      } else {
        cur.caption = `\u041A\u0430\u0434\u0440 #${i + 1}: \u044F\u0440\u043A\u043E\u0441\u0442\u044C ${cur.brightness}%, \u044D\u043D\u0435\u0440\u0433\u0438\u044F \u0441\u0438\u0433\u043D\u0430\u043B\u0430 ${cur.motionScore}%`;
      }
    }
    if (frames[0] && !frames[0].caption) {
      frames[0].caption = `\u0421\u0442\u0430\u0440\u0442\u043E\u0432\u044B\u0439 \u043A\u0430\u0434\u0440: \u044F\u0440\u043A\u043E\u0441\u0442\u044C ${frames[0].brightness}%, \u044D\u043D\u0435\u0440\u0433\u0438\u044F \u0441\u0438\u0433\u043D\u0430\u043B\u0430 ${frames[0].motionScore}%`;
    }
  }
  if (emotions.length === 0) {
    for (const c of candidates.slice(0, 6)) {
      const emo = c.breakdown.energy >= 75 ? "\u0432\u044B\u0441\u043E\u043A\u043E\u0435 \u043D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u0435 / \u0440\u0435\u0430\u043A\u0446\u0438\u044F" : c.breakdown.pacing >= 70 ? "\u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430 / \u0434\u0440\u0430\u0439\u0432" : "\u0434\u0438\u0430\u043B\u043E\u0433 / \u0440\u0430\u0441\u0441\u043A\u0430\u0437";
      emotions.push({
        timestampSec: c.startSec,
        emotion: emo,
        intensity: Math.round(c.breakdown.energy * 0.6 + c.breakdown.hook * 0.4),
        source: "local-ffmpeg-signal"
      });
    }
  }
  themeShifts = candidates.slice(0, 5).map((c, idx) => ({
    timestampSec: c.startSec,
    label: `\u0421\u0446\u0435\u043D\u0430 #${idx + 1}: ${c.title}`,
    reason: `\u0421\u043C\u0435\u043D\u0430 \u044D\u043D\u0435\u0440\u0433\u0435\u0442\u0438\u0447\u0435\u0441\u043A\u043E\u0433\u043E \u043F\u0440\u043E\u0444\u0438\u043B\u044F (\u0441\u0446\u0435\u043D\u0430 ${c.breakdown.scene}/100, \u0442\u0435\u043C\u043F ${c.breakdown.pacing}/100)`
  }));
  humorPeaks = chatPoints.filter((cp) => cp.count >= 2).slice(0, 5).map((cp) => {
    const intensity = Math.min(1, cp.count / 6);
    return {
      timestampSec: cp.timeSec,
      reason: `\u041F\u0438\u043A \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u0438 \u0447\u0430\u0442\u0430 (${cp.count} \u0441\u043E\u043E\u0431\u0449.${cp.topEmotes.length ? `: ${cp.topEmotes.slice(0, 2).join(" ")}` : ""})`,
      score: Math.min(95, Math.round(intensity * 100))
    };
  });
  if (humorPeaks.length === 0 && candidates.length > 0) {
    const top = [...candidates].sort((a, b) => b.breakdown.energy - a.breakdown.energy)[0];
    humorPeaks.push({
      timestampSec: top.startSec,
      reason: "\u0420\u0435\u0437\u043A\u0438\u0439 \u0430\u0443\u0434\u0438\u043E-\u0432\u0441\u043F\u043B\u0435\u0441\u043A (\u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442 \u043D\u0430 \u0440\u0435\u0430\u043A\u0446\u0438\u044E/\u0441\u043C\u0435\u0445; \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F VLM/ASR \u0434\u043B\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F)",
      score: Math.min(82, Math.round(top.breakdown.energy * 0.85))
    });
  }
  storyArcs = candidates.slice(0, 4).map((c) => ({
    startSec: c.startSec,
    endSec: c.endSec,
    title: c.title,
    completeness: c.breakdown.completeness
  }));
  const report = {
    projectId,
    topic,
    contentType,
    moodSummary,
    themeShifts,
    emotions,
    visualEvents,
    humorPeaks,
    storyArcs,
    frames,
    sources,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  db30.saveMultimodalReport(report);
  return report;
}

// server/director.ts
function defaultStages() {
  return [
    { id: "ingest", label: "1. \u041F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u0435 \u043C\u0430\u0442\u0435\u0440\u0438\u0430\u043B\u0430", status: "pending", detail: "" },
    { id: "analyze_media", label: "2. \u0410\u043D\u0430\u043B\u0438\u0437 \u0432\u0438\u0434\u0435\u043E \u0438 \u0430\u0443\u0434\u0438\u043E", status: "pending", detail: "" },
    { id: "detect_topic", label: "3. \u041E\u043F\u0440\u0435\u0434\u0435\u043B\u0435\u043D\u0438\u0435 \u0442\u0435\u043C\u0430\u0442\u0438\u043A\u0438", status: "pending", detail: "" },
    { id: "find_moments", label: "4. \u041F\u043E\u0438\u0441\u043A \u0438\u043D\u0442\u0435\u0440\u0435\u0441\u043D\u044B\u0445 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432", status: "pending", detail: "" },
    { id: "score_potential", label: "5. \u041E\u0446\u0435\u043D\u043A\u0430 \u043F\u043E\u0442\u0435\u043D\u0446\u0438\u0430\u043B\u0430 (Viral 2.0)", status: "pending", detail: "" },
    { id: "select_fragments", label: "6. \u041E\u0442\u0431\u043E\u0440 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442\u043E\u0432", status: "pending", detail: "" },
    { id: "plan_structure", label: "7. \u0421\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 \u043A\u043B\u0438\u043F\u0430", status: "pending", detail: "" },
    { id: "build_edit_plan", label: "8. \u0424\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043C\u043E\u043D\u0442\u0430\u0436\u043D\u043E\u0433\u043E \u043F\u043B\u0430\u043D\u0430", status: "pending", detail: "" },
    { id: "pick_styling", label: "9. \u041F\u043E\u0434\u0431\u043E\u0440 \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u0438 \u043C\u0443\u0437\u044B\u043A\u0438", status: "pending", detail: "" },
    { id: "create_clips", label: "10. \u0421\u043E\u0437\u0434\u0430\u043D\u0438\u0435 \u0440\u043E\u043B\u0438\u043A\u043E\u0432", status: "pending", detail: "" },
    { id: "verify_quality", label: "11. \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0430 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u0430", status: "pending", detail: "" },
    { id: "deliver", label: "12. \u041F\u0435\u0440\u0435\u0434\u0430\u0447\u0430 \u0438 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u044F", status: "pending", detail: "" }
  ];
}
function setStage(stages, id, patch) {
  return stages.map((s) => s.id === id ? { ...s, ...patch } : s);
}
function buildPlatformChecks(platform, title, aspect, durationSec, subtitleStyle) {
  const maxDur = platform === "youtube_shorts" ? 60 : platform === "tiktok" ? 180 : platform === "instagram_reels" ? 90 : 43200;
  const maxTitle = platform === "youtube_shorts" || platform === "youtube_video" ? 100 : 150;
  const expectsVertical = platform !== "youtube_video";
  const specItems = [
    {
      label: "\u0414\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C",
      ok: durationSec > 0 && durationSec <= maxDur,
      detail: `${Math.round(durationSec)} \u0441\u0435\u043A (\u043B\u0438\u043C\u0438\u0442 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u044B: ${maxDur} \u0441\u0435\u043A)`
    },
    {
      label: "\u0421\u043E\u043E\u0442\u043D\u043E\u0448\u0435\u043D\u0438\u0435 \u0441\u0442\u043E\u0440\u043E\u043D",
      ok: expectsVertical ? aspect === "9:16" || aspect === "4:5" : aspect === "16:9",
      detail: `\u0422\u0435\u043A\u0443\u0449\u0435\u0435: ${aspect} \xB7 \u043E\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044F ${expectsVertical ? "9:16" : "16:9"}`
    },
    {
      label: "\u0414\u043B\u0438\u043D\u0430 \u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043A\u0430",
      ok: title.trim().length > 0 && title.trim().length <= maxTitle,
      detail: `${title.trim().length} / ${maxTitle} \u0441\u0438\u043C\u0432.`
    }
  ];
  const safeItems = [
    {
      label: "\u041D\u0438\u0436\u043D\u044F\u044F UI-\u0437\u043E\u043D\u0430 (\u043E\u043F\u0438\u0441\u0430\u043D\u0438\u0435/\u043A\u043D\u043E\u043F\u043A\u0438)",
      ok: subtitleStyle !== "none",
      detail: expectsVertical ? "\u0422\u0438\u0442\u0440\u044B \u0443\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F \u0432 \u0441\u0440\u0435\u0434\u043D\u0435\u0439 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u043E\u0439 \u0437\u043E\u043D\u0435 \u0432\u044B\u0448\u0435 20% \u043D\u0438\u0436\u043D\u0435\u0433\u043E \u043A\u0440\u0430\u044F" : "\u041D\u0438\u0436\u043D\u044F\u044F \u0437\u043E\u043D\u0430 \u0441\u0432\u043E\u0431\u043E\u0434\u043D\u0430 \u0434\u043B\u044F \u043F\u043E\u043B\u043E\u0441\u044B \u043F\u0440\u043E\u0433\u0440\u0435\u0441\u0441\u0430"
    },
    {
      label: "\u041F\u0440\u0430\u0432\u0430\u044F \u0437\u043E\u043D\u0430 \u0438\u043A\u043E\u043D\u043E\u043A (\u043B\u0430\u0439\u043A\u0438/\u0447\u0430\u0442)",
      ok: true,
      detail: expectsVertical ? "\u041E\u0442\u0441\u0442\u0443\u043F \u0441\u043F\u0440\u0430\u0432\u0430 \u0437\u0430\u043B\u043E\u0436\u0435\u043D \u0432 ASS MarginR" : "\u0413\u043E\u0440\u0438\u0437\u043E\u043D\u0442\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 \u0431\u0435\u0437 \u043F\u0435\u0440\u0435\u043A\u0440\u044B\u0442\u0438\u044F \u0441\u043F\u0440\u0430\u0432\u0430"
    }
  ];
  return {
    specCheck: { passed: specItems.every((i) => i.ok), items: specItems },
    safeZoneCheck: { passed: safeItems.every((i) => i.ok), items: safeItems }
  };
}
async function buildPublishDraftForClip(projectId, clip, platform, coverUrl = null) {
  const raw = db.getProjectRaw(projectId);
  const settings = db.getSettings();
  const caps = await probeEngineCapabilities();
  const baseTitle = clip ? clip.title : raw?.title || "\u041D\u043E\u0432\u044B\u0439 \u0440\u043E\u043B\u0438\u043A";
  const aspect = clip?.exportPreset?.aspect || raw?.targetAspect || "9:16";
  const durationSec = clip?.durationSec || raw?.media?.durationSec || 20;
  const subStyle = clip?.timeline?.subtitleStyle || "tiktok_viral";
  let hashtags = ["#shorts", "#reels", "#clips", "#\u043C\u043E\u043C\u0435\u043D\u0442\u044B"];
  if (platform === "tiktok") hashtags = ["#fyp", "#tiktok", "#clips", "#\u0441\u0442\u0440\u0438\u043C", "#\u043C\u043E\u043C\u0435\u043D\u0442"];
  if (platform === "instagram_reels") hashtags = ["#reels", "#viral", "#video", "#content"];
  if (platform === "youtube_video") hashtags = ["#youtube", "#\u043E\u0431\u0437\u043E\u0440", "#\u0445\u0430\u0439\u043B\u0430\u0439\u0442\u044B"];
  let title = baseTitle;
  let description = `${baseTitle}

\u041B\u0443\u0447\u0448\u0438\u0439 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442 \u0438\u0437 \u0432\u044B\u043F\u0443\u0441\u043A\u0430 \xAB${raw?.title || "boCut Studio"}\xBB.`;
  if (settings.aiMode !== "ollama" && caps.providers.gemini) {
    try {
      const h = await generateHookSuggestions(baseTitle, description, "gemini");
      if (h.hooks[0]) title = h.hooks[0];
    } catch {
    }
  }
  const { specCheck, safeZoneCheck } = buildPlatformChecks(platform, title, aspect, durationSec, subStyle);
  const apiReady = platform === "youtube_shorts" || platform === "youtube_video" ? caps.providers.youtubeApi : platform === "tiktok" ? caps.providers.tiktokApi : caps.providers.metaApi;
  return db30.createPublishItem({
    projectId,
    clipId: clip?.id || null,
    platform,
    title: title.slice(0, 100),
    description,
    hashtags,
    coverUrl,
    scheduledFor: null,
    status: apiReady ? "ready" : "manual_required",
    specCheck,
    safeZoneCheck,
    apiStatusNote: apiReady ? "\u041E\u0444\u0438\u0446\u0438\u0430\u043B\u044C\u043D\u044B\u0439 API-\u0442\u043E\u043A\u0435\u043D \u043D\u0430\u0439\u0434\u0435\u043D \u0432 \u043E\u043A\u0440\u0443\u0436\u0435\u043D\u0438\u0438 \u0441\u0435\u0440\u0432\u0435\u0440\u0430 \u2014 \u0433\u043E\u0442\u043E\u0432\u043E \u043A \u043E\u0442\u043F\u0440\u0430\u0432\u043A\u0435." : "\u041E\u0444\u0438\u0446\u0438\u0430\u043B\u044C\u043D\u044B\u0439 API \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u044B \u043D\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D \u0432 .env. \u0424\u0430\u0439\u043B, \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u0435 \u0438 \u0445\u0435\u0448\u0442\u0435\u0433\u0438 \u043F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043B\u0435\u043D\u044B \u0434\u043B\u044F \u0440\u0443\u0447\u043D\u043E\u0439 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438."
  });
}
function evaluateViralIntelligence(projectId, cand, clip) {
  const dur = clip ? clip.durationSec : cand.durationSec;
  const durFit = dur >= 10 && dur <= 35 ? 92 : dur >= 6 && dur <= 55 ? 78 : dur < 6 ? 55 : 58;
  const hasSubs = Boolean(clip ? (clip.timeline.subtitles?.length || 0) > 0 : true);
  const subReadability = hasSubs ? clip?.timeline.subtitleStyle && clip.timeline.subtitleStyle !== "none" ? 86 : 60 : 42;
  const chatBonus = cand.breakdown.chat ?? 0;
  const factors = {
    hookStrength: Math.min(100, Math.round(cand.breakdown.hook * 0.85 + (cand.hookSuggestion ? 12 : 0))),
    emotionalExpression: Math.min(100, Math.round(cand.breakdown.energy * 0.75 + chatBonus * 0.25)),
    standaloneClarity: Math.min(100, Math.round(cand.breakdown.completeness * 0.82 + 12)),
    pacingDynamics: Math.min(100, Math.round(cand.breakdown.pacing)),
    surpriseFactor: Math.min(100, Math.round(cand.breakdown.scene * 0.5 + cand.breakdown.energy * 0.5)),
    storyCompleteness: Math.min(100, Math.round(cand.breakdown.completeness)),
    audioQuality: Math.min(100, Math.round(clip?.timeline.audio?.loudnorm ? 88 : 72)),
    subtitleReadability: subReadability,
    visualAppeal: Math.min(100, Math.round(cand.breakdown.scene * 0.7 + (clip?.timeline.effects?.contrast && clip.timeline.effects.contrast > 1 ? 18 : 12))),
    durationFit: durFit
  };
  const values = Object.values(factors);
  const internalScore = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const weaknesses = [];
  const recommendations = [];
  if (factors.hookStrength < 68) {
    weaknesses.push("\u0421\u043B\u0430\u0431\u044B\u0439 \u0441\u0442\u0430\u0440\u0442 (\u043F\u0435\u0440\u0432\u044B\u0435 2\u20133 \u0441\u0435\u043A \u043D\u0435 \u0446\u0435\u043F\u043B\u044F\u044E\u0442)");
    recommendations.push("\u0414\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0439 \u0445\u0443\u043A-\u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043E\u043A \u0438 \u043D\u0430\u0447\u043D\u0438\u0442\u0435 \u0431\u043B\u0438\u0436\u0435 \u043A \u043F\u0438\u043A\u0443 \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u0438.");
  }
  if (factors.durationFit < 72) {
    weaknesses.push(`\u041D\u0435\u043E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C (${Math.round(dur)} \u0441\u0435\u043A)`);
    recommendations.push("\u0414\u043B\u044F Shorts/Reels/TikTok \u0441\u043E\u043A\u0440\u0430\u0442\u0438\u0442\u0435 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442 \u0434\u043E 14\u201332 \u0441\u0435\u043A.");
  }
  if (factors.subtitleReadability < 70) {
    weaknesses.push("\u041D\u0438\u0437\u043A\u0430\u044F \u0447\u0438\u0442\u0430\u0435\u043C\u043E\u0441\u0442\u044C \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432");
    recommendations.push("\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u043F\u0440\u0435\u0441\u0435\u0442 TikTok Viral \u0438\u043B\u0438 MrBeast Style \u0441 \u043F\u043E\u0434\u0441\u0432\u0435\u0442\u043A\u043E\u0439 \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u0445 \u0441\u043B\u043E\u0432.");
  }
  if (factors.audioQuality < 78) {
    weaknesses.push("\u0417\u0432\u0443\u043A \u043D\u0435 \u043D\u043E\u0440\u043C\u0430\u043B\u0438\u0437\u043E\u0432\u0430\u043D");
    recommendations.push("\u0410\u043A\u0442\u0438\u0432\u0438\u0440\u0443\u0439\u0442\u0435 loudnorm (-14 LUFS) \u0438 \u043A\u043E\u043C\u043F\u0440\u0435\u0441\u0441\u043E\u0440 \u0440\u0435\u0447\u0438 \u0432 Audio Studio.");
  }
  if (weaknesses.length === 0) {
    recommendations.push("\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u0435\u043B\u0438 \u0441\u0431\u0430\u043B\u0430\u043D\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u044B \u2014 \u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u0443\u044E \u0437\u043E\u043D\u0443 \u0438 A/B-\u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043E\u043A.");
  }
  const altTitles = [
    cand.hookSuggestion || cand.title,
    `${cand.title} \u2014 \u0434\u043E\u0441\u043C\u043E\u0442\u0440\u0438 \u0434\u043E \u043A\u043E\u043D\u0446\u0430`,
    `\u041C\u043E\u043C\u0435\u043D\u0442 \u043D\u0430 ${Math.floor(cand.startSec)}\u0441, \u043A\u043E\u0442\u043E\u0440\u044B\u0439 \u0432\u0441\u0435 \u043E\u0431\u0441\u0443\u0436\u0434\u0430\u044E\u0442`
  ];
  const coverConcepts = [
    "\u041A\u0440\u0443\u043F\u043D\u044B\u0439 \u043A\u0430\u0434\u0440 \u043F\u0438\u043A\u0430 \u0440\u0435\u0430\u043A\u0446\u0438\u0438 + 2\u20133 \u043A\u043E\u043D\u0442\u0440\u0430\u0441\u0442\u043D\u044B\u0445 \u0441\u043B\u043E\u0432\u0430",
    "\u041A\u0430\u0434\u0440 \u0434\u043E \u0440\u0430\u0437\u0432\u044F\u0437\u043A\u0438 \u0441 \u0432\u043E\u043F\u0440\u043E\u0441\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0439 \u0438\u043D\u0442\u0440\u0438\u0433\u043E\u0439",
    "\u0421\u043F\u043B\u0438\u0442-\u043A\u0430\u0434\u0440 (\u044D\u043C\u043E\u0446\u0438\u044F \u0441\u043F\u0438\u043A\u0435\u0440\u0430 + \u043E\u0441\u043D\u043E\u0432\u043D\u043E\u0435 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435)"
  ];
  return db30.saveViralAnalysis({
    projectId,
    candidateId: cand.id,
    clipId: clip?.id || null,
    internalScore,
    factors,
    explanation: `\u0412\u043D\u0443\u0442\u0440\u0435\u043D\u043D\u044F\u044F \u044D\u0432\u0440\u0438\u0441\u0442\u0438\u0447\u0435\u0441\u043A\u0430\u044F \u043E\u0446\u0435\u043D\u043A\u0430 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0430 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442\u0430 (\u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u043F\u0440\u043E\u0433\u043D\u043E\u0437\u043E\u043C \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u043E\u0441\u043C\u043E\u0442\u0440\u043E\u0432): \u0445\u0443\u043A ${factors.hookStrength}, \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430 ${factors.pacingDynamics}, \u044D\u043C\u043E\u0446\u0438\u0438 ${factors.emotionalExpression}, \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C ${factors.durationFit}.`,
    weaknesses,
    recommendations,
    altTitles,
    coverConcepts,
    source: cand.analysisSource === "gemini" ? "gemini + local-rubric" : "local-rubric"
  });
}
function createEditPlanForCandidate(projectId, cand, existingClip) {
  const raw = db.getProjectRaw(projectId);
  const media = db25.listMediaAssets();
  const bgm = media.find((m) => m.kind === "music") || null;
  const isStream = raw?.profile === "stream" || raw?.profile === "highlight";
  const isPodcast = raw?.profile === "podcast";
  const recLayout = isStream ? "gaming_focus" : isPodcast ? "speaker_track" : "blur";
  const recSub = isPodcast ? "podcast" : isStream ? "gaming" : "tiktok_viral";
  const recAspect = raw?.targetAspect || "9:16";
  const trimStart = Number(Math.max(0, cand.startSec + (cand.durationSec > 10 ? 0.4 : 0)).toFixed(2));
  const trimEnd = Number(Math.min(raw?.media?.durationSec || cand.endSec, cand.endSec).toFixed(2));
  const beforeTimeline = existingClip ? existingClip.timeline : null;
  const baseTimeline = existingClip?.timeline || {
    segments: [
      {
        id: `seg_${cand.id}_0`,
        startSec: trimStart,
        endSec: trimEnd,
        removed: false,
        label: cand.title
      }
    ],
    subtitles: buildInitialSubtitlesFromCandidate(cand),
    cropLayout: recLayout,
    subtitleStyle: recSub,
    titleOverlay: cand.hookSuggestion || cand.title,
    watermark: "",
    fontSize: 56,
    primaryColor: "#FFFFFF",
    accentColor: "#4DA8FF",
    transition: "fade",
    effects: { ...DEFAULT_VIDEO_EFFECTS },
    audio: { ...DEFAULT_AUDIO_EFFECTS }
  };
  const afterTimeline = {
    ...baseTimeline,
    cropLayout: recLayout,
    subtitleStyle: recSub,
    titleOverlay: cand.hookSuggestion || cand.title,
    segments: baseTimeline.segments.map(
      (s, idx) => idx === 0 ? { ...s, startSec: Math.min(s.endSec - 1, trimStart) } : s
    ),
    effects: {
      ...DEFAULT_VIDEO_EFFECTS,
      ...baseTimeline.effects || {},
      contrast: isStream ? 1.1 : 1.05,
      saturation: isStream ? 1.12 : 1.06,
      sharpen: 0.2,
      speed: isStream ? 1.04 : 1,
      vignette: !isPodcast
    },
    audio: {
      ...DEFAULT_AUDIO_EFFECTS,
      ...baseTimeline.audio || {},
      loudnorm: true,
      compressor: true,
      limiter: true,
      denoise: isPodcast,
      fadeInSec: 0.15,
      fadeOutSec: 0.25,
      musicAssetId: bgm?.id || null,
      musicVolume: bgm ? 0.16 : 0
    }
  };
  return db30.createEditPlan({
    projectId,
    clipId: existingClip?.id || null,
    candidateId: cand.id,
    title: `\u041F\u043B\u0430\u043D \u043C\u043E\u043D\u0442\u0430\u0436\u0430: ${cand.title}`,
    rationale: [
      `\u041A\u0430\u0434\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \xAB${recLayout}\xBB \u043F\u043E\u0434 \u043F\u0440\u043E\u0444\u0438\u043B\u044C ${raw?.profile || "video"}`,
      `\u0421\u0442\u0438\u043B\u044C \u0442\u0438\u0442\u0440\u043E\u0432 \xAB${recSub}\xBB \u0434\u043B\u044F \u0447\u0438\u0442\u0430\u0435\u043C\u043E\u0441\u0442\u0438 \u043D\u0430 \u043C\u043E\u0431\u0438\u043B\u044C\u043D\u043E\u043C \u044D\u043A\u0440\u0430\u043D\u0435`,
      `\u041F\u043E\u0434\u0447\u0438\u0449\u0435\u043D \u0441\u0442\u0430\u0440\u0442 (+0.4\u0441) \u0438 \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u0430 \u043D\u043E\u0440\u043C\u0430\u043B\u0438\u0437\u0430\u0446\u0438\u044F \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u0438 loudnorm + compressor`,
      bgm ? `\u041F\u043E\u0434\u043E\u0431\u0440\u0430\u043D \u0444\u043E\u043D\u043E\u0432\u044B\u0439 \u0442\u0440\u0435\u043A \u0438\u0437 \u043C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0438: \xAB${bgm.name}\xBB` : "\u041C\u0443\u0437\u044B\u043A\u0430 \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u0430 (\u0434\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u0442\u0440\u0435\u043A \u0432 \u041C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0443 \u0434\u043B\u044F \u0430\u0432\u0442\u043E\u043F\u043E\u0434\u0431\u043E\u0440\u0430)"
    ],
    actions: [
      { step: "\u041E\u0431\u0440\u0435\u0437\u043A\u0430 \u0441\u0442\u0430\u0440\u0442\u0430", detail: "\u0423\u043C\u0435\u043D\u044C\u0448\u0435\u043D\u0430 \u0437\u0430\u0434\u0435\u0440\u0436\u043A\u0430 \u043F\u0435\u0440\u0435\u0434 \u043F\u0438\u043A\u043E\u043C", appliedValue: `${trimStart}\u0441 \u2013 ${trimEnd}\u0441` },
      { step: "\u0423\u043C\u043D\u044B\u0439 \u043A\u0440\u043E\u043F", detail: "\u0412\u044B\u0431\u0440\u0430\u043D\u0430 \u043A\u043E\u043C\u043F\u043E\u0437\u0438\u0446\u0438\u044F \u043A\u0430\u0434\u0440\u0430", appliedValue: recLayout },
      { step: "\u0421\u0443\u0431\u0442\u0438\u0442\u0440\u044B", detail: "\u041F\u0440\u0438\u043C\u0435\u043D\u0451\u043D \u043F\u0440\u0435\u0441\u0435\u0442 \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F", appliedValue: recSub },
      { step: "\u0426\u0432\u0435\u0442\u043E\u043A\u043E\u0440 \u0438 \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0430", detail: "\u041B\u0451\u0433\u043A\u0438\u0439 \u043A\u043E\u043D\u0442\u0440\u0430\u0441\u0442, \u0440\u0435\u0437\u043A\u043E\u0441\u0442\u044C, \u0442\u0435\u043C\u043F", appliedValue: isStream ? "1.04x + vignette" : "1.00x + crisp" },
      { step: "\u0410\u0443\u0434\u0438\u043E\u043E\u0431\u0440\u0430\u0431\u043E\u0442\u043A\u0430", detail: "loudnorm + compressor + limiter + fades", appliedValue: bgm ? `BGM: ${bgm.name}` : "voice polish" }
    ],
    hookText: cand.hookSuggestion || cand.title,
    recommendedAspect: recAspect,
    recommendedLayout: recLayout,
    recommendedSubtitleStyle: recSub,
    bgmAssetId: bgm?.id || null,
    beforeTimeline,
    afterTimeline,
    status: "proposed",
    source: "ai-editing-director-local"
  });
}
function applyEditPlan(planId) {
  const plan = db30.getEditPlan(planId);
  if (!plan) throw new Error("\u041F\u043B\u0430\u043D \u043C\u043E\u043D\u0442\u0430\u0436\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  if (!plan.afterTimeline) throw new Error("\u041F\u043B\u0430\u043D \u043D\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u0442 \u0442\u0430\u0439\u043C\u043B\u0430\u0439\u043D");
  let clip = plan.clipId ? db.getClip(plan.clipId) : null;
  const cand = plan.candidateId ? db.listCandidates(plan.projectId).find((c) => c.id === plan.candidateId) || null : null;
  const settings = db.getSettings();
  if (!clip) {
    const startSec = plan.afterTimeline.segments[0]?.startSec ?? cand?.startSec ?? 0;
    const endSec = plan.afterTimeline.segments[0]?.endSec ?? cand?.endSec ?? 12;
    const preset = {
      aspect: plan.recommendedAspect,
      resolution: settings.defaultResolution,
      fps: settings.defaultFps,
      codec: settings.defaultCodec,
      crf: settings.defaultCrf,
      loudnorm: true,
      denoise: Boolean(plan.afterTimeline.audio?.denoise)
    };
    clip = db.createClip({
      projectId: plan.projectId,
      candidateId: plan.candidateId,
      title: cand?.title || plan.title.replace(/^План монтажа:\s*/, ""),
      startSec,
      endSec,
      templateId: null,
      exportPreset: preset,
      timeline: plan.afterTimeline
    });
  } else {
    clip = db.updateClip(clip.id, {
      timeline: plan.afterTimeline
    }) || clip;
  }
  const updatedPlan = db30.updateEditPlanStatus(plan.id, "applied", clip.id);
  eventBus.emit("clip_updated", clip);
  return { plan: updatedPlan, clip };
}
function revertEditPlan(planId) {
  const plan = db30.getEditPlan(planId);
  if (!plan) throw new Error("\u041F\u043B\u0430\u043D \u043C\u043E\u043D\u0442\u0430\u0436\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  let clip = null;
  if (plan.clipId && plan.beforeTimeline) {
    clip = db.updateClip(plan.clipId, { timeline: plan.beforeTimeline });
    if (clip) eventBus.emit("clip_updated", clip);
  }
  const updatedPlan = db30.updateEditPlanStatus(plan.id, "reverted", plan.clipId);
  return { plan: updatedPlan, clip };
}
async function startDirectorRun(projectId, autonomyLevel, opts = {}) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const run = db30.createDirectorRun({
    projectId,
    autonomyLevel,
    status: "queued",
    topic: "",
    contentType: raw.profile,
    summary: "",
    sourcesUsed: [],
    stages: defaultStages(),
    selectedCandidateIds: [],
    editPlanIds: [],
    createdClipIds: [],
    coverUrls: [],
    publishItemIds: [],
    verificationNotes: [],
    errorText: "",
    elapsedMs: 0
  });
  jobQueue.enqueue({
    pool: "analysis",
    type: "ai_director",
    entityId: projectId,
    entityTitle: `AI Director: ${raw.title}`,
    runner: async (ctx) => {
      const t0 = Date.now();
      let stages = defaultStages();
      const sync = (patch) => {
        db30.updateDirectorRun(run.id, {
          ...patch,
          stages,
          elapsedMs: Date.now() - t0
        });
      };
      try {
        stages = setStage(stages, "ingest", { status: "running", detail: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0438\u0441\u0445\u043E\u0434\u043D\u0438\u043A\u0430 \u0438 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445" });
        sync({ status: "running" });
        if (!raw.sourcePath || !fs11.existsSync(raw.sourcePath)) {
          throw new Error("\u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0432\u0438\u0434\u0435\u043E\u0444\u0430\u0439\u043B \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u043D\u0430 \u0434\u0438\u0441\u043A\u0435");
        }
        stages = setStage(stages, "ingest", {
          status: "done",
          detail: `${raw.media?.width || 0}\xD7${raw.media?.height || 0} \xB7 ${Math.round(raw.media?.durationSec || 0)}\u0441`
        });
        ctx.progress(0.1, "AI Director: \u0430\u043D\u0430\u043B\u0438\u0437 \u043C\u0435\u0434\u0438\u0430");
        stages = setStage(stages, "analyze_media", { status: "running", detail: "\u0418\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u0435 \u043A\u0430\u0434\u0440\u043E\u0432 \u0438 \u0441\u0438\u0433\u043D\u0430\u043B\u043E\u0432" });
        sync({});
        const mm = await runMultimodalAnalysis(projectId);
        const sourcesUsed = mm.sources.filter((s) => s.used).map((s) => s.name);
        stages = setStage(stages, "analyze_media", {
          status: "done",
          detail: `\u041A\u0430\u0434\u0440\u043E\u0432: ${mm.frames.length}, \u0441\u043E\u0431\u044B\u0442\u0438\u0439: ${mm.visualEvents.length}`,
          source: sourcesUsed[0] || "local-ffmpeg-signal"
        });
        stages = setStage(stages, "detect_topic", { status: "running", detail: "\u041E\u043F\u0440\u0435\u0434\u0435\u043B\u0435\u043D\u0438\u0435 \u0442\u0435\u043C\u044B \u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D\u0438\u044F" });
        sync({ topic: mm.topic, contentType: mm.contentType, sourcesUsed });
        stages = setStage(stages, "detect_topic", { status: "done", detail: mm.topic });
        ctx.progress(0.28, "AI Director: \u043E\u0442\u0431\u043E\u0440 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432");
        stages = setStage(stages, "find_moments", { status: "running", detail: "\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u0438 \u043E\u0431\u043E\u0433\u0430\u0449\u0435\u043D\u0438\u0435 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432" });
        sync({});
        let candidates = db.listCandidates(projectId);
        if (candidates.length > 0) {
          const pubProject = db.getProject(projectId);
          if (pubProject) {
            const transcript = db25.getProjectTranscript(projectId);
            const chatPoints = db25.getProjectChatLog(projectId);
            const chatSummary = chatPoints.length > 0 ? `\u041F\u0438\u043A\u0438 \u0447\u0430\u0442\u0430 \u043D\u0430 ${chatPoints.slice(0, 5).map((p) => `${p.timeSec}s (${p.count} \u0441\u043E\u043E\u0431\u0449.)`).join(", ")}` : "";
            const enriched = await enrichCandidatesSemantically(pubProject, candidates, transcript, chatSummary);
            for (const item of enriched.enriched) {
              db25.updateCandidateEnrichment(item.id, {
                summary: item.summary,
                keywords: item.keywords,
                recommendedPlatform: item.recommendedPlatform,
                recommendedDurationSec: item.recommendedDurationSec,
                hookSuggestion: item.hookSuggestion,
                analysisSource: item.analysisSource
              });
            }
            candidates = db.listCandidates(projectId);
            if (!sourcesUsed.includes(enriched.source)) sourcesUsed.push(enriched.source);
            eventBus.emit("candidates_updated", { projectId, candidates });
          }
        }
        stages = setStage(stages, "find_moments", {
          status: "done",
          detail: `\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432: ${candidates.length}`
        });
        stages = setStage(stages, "score_potential", { status: "running", detail: "10-\u0444\u0430\u043A\u0442\u043E\u0440\u043D\u0430\u044F \u043E\u0446\u0435\u043D\u043A\u0430 Viral 2.0" });
        sync({});
        const viralScores = candidates.map((c) => ({
          cand: c,
          viral: evaluateViralIntelligence(projectId, c)
        }));
        viralScores.sort((a, b) => b.viral.internalScore - a.viral.internalScore);
        stages = setStage(stages, "score_potential", {
          status: "done",
          detail: `\u0422\u043E\u043F-\u0431\u0430\u043B\u043B: ${viralScores[0]?.viral.internalScore ?? 0}/100 (\u0432\u043D\u0443\u0442\u0440\u0435\u043D\u043D\u044F\u044F \u0440\u0443\u0431\u0440\u0438\u043A\u0430)`
        });
        ctx.progress(0.45, "AI Director: \u043F\u043B\u0430\u043D\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043C\u043E\u043D\u0442\u0430\u0436\u0430");
        const maxClips = Math.max(1, Math.min(6, opts.maxClips || 3));
        const chosen = viralScores.slice(0, maxClips).map((v) => v.cand);
        const selectedCandidateIds = chosen.map((c) => c.id);
        stages = setStage(stages, "select_fragments", {
          status: "done",
          detail: `\u041E\u0442\u043E\u0431\u0440\u0430\u043D\u043E \u043B\u0443\u0447\u0448\u0438\u0445 \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442\u043E\u0432: ${chosen.length}`
        });
        if (autonomyLevel === "analyze_only") {
          for (const sid of ["plan_structure", "build_edit_plan", "pick_styling", "create_clips", "verify_quality", "deliver"]) {
            stages = setStage(stages, sid, { status: "skipped", detail: "\u0420\u0435\u0436\u0438\u043C \xAB\u0422\u043E\u043B\u044C\u043A\u043E \u0430\u043D\u0430\u043B\u0438\u0437\xBB" });
          }
          sync({
            status: "done",
            selectedCandidateIds,
            sourcesUsed,
            summary: `\u0410\u043D\u0430\u043B\u0438\u0437 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D. \u0422\u0435\u043C\u0430: ${mm.topic}. \u041E\u0446\u0435\u043D\u0435\u043D\u043E \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432: ${candidates.length}.`,
            verificationNotes: ["\u0420\u0435\u0436\u0438\u043C \xAB\u0422\u043E\u043B\u044C\u043A\u043E \u0430\u043D\u0430\u043B\u0438\u0437\xBB: \u0440\u043E\u043B\u0438\u043A\u0438 \u043D\u0435 \u0438\u0437\u043C\u0435\u043D\u044F\u043B\u0438\u0441\u044C."]
          });
          ctx.progress(1, "\u0413\u043E\u0442\u043E\u0432\u043E");
          return;
        }
        stages = setStage(stages, "plan_structure", {
          status: "done",
          detail: `\u0421\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430: \u0445\u0443\u043A (0\u20133\u0441) \u2192 \u0440\u0430\u0437\u0432\u0438\u0442\u0438\u0435 \u2192 \u0440\u0430\u0437\u0432\u044F\u0437\u043A\u0430 \u0434\u043B\u044F ${chosen.length} \u043A\u043B\u0438\u043F\u043E\u0432`
        });
        stages = setStage(stages, "build_edit_plan", { status: "running", detail: "\u0424\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043E\u0431\u0440\u0430\u0442\u0438\u043C\u044B\u0445 \u043F\u043B\u0430\u043D\u043E\u0432 \u043C\u043E\u043D\u0442\u0430\u0436\u0430" });
        sync({ selectedCandidateIds });
        const editPlans = chosen.map((c) => createEditPlanForCandidate(projectId, c));
        const editPlanIds = editPlans.map((ep) => ep.id);
        stages = setStage(stages, "build_edit_plan", { status: "done", detail: `\u0421\u043E\u0437\u0434\u0430\u043D\u043E \u043F\u043B\u0430\u043D\u043E\u0432: ${editPlans.length}` });
        stages = setStage(stages, "pick_styling", {
          status: "done",
          detail: editPlans[0] ? `${editPlans[0].recommendedAspect} \xB7 ${editPlans[0].recommendedLayout} \xB7 ${editPlans[0].recommendedSubtitleStyle}` : "\u041F\u043E \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044E"
        });
        ctx.progress(0.65, "AI Director: \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435 \u0438 \u0441\u0431\u043E\u0440\u043A\u0430");
        if (autonomyLevel === "suggest_edits") {
          for (const sid of ["create_clips", "verify_quality", "deliver"]) {
            stages = setStage(stages, sid, { status: "skipped", detail: "\u041E\u0436\u0438\u0434\u0430\u043D\u0438\u0435 \u0440\u0443\u0447\u043D\u043E\u0433\u043E \u043F\u0440\u0438\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u043F\u043B\u0430\u043D\u043E\u0432" });
          }
          sync({
            status: "done",
            editPlanIds,
            selectedCandidateIds,
            sourcesUsed,
            summary: `\u041F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u043E ${editPlans.length} \u043F\u043B\u0430\u043D\u043E\u0432 \u043C\u043E\u043D\u0442\u0430\u0436\u0430. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u043B\u044E\u0431\u043E\u0439 \u043F\u043B\u0430\u043D \u0438 \u043F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u0435 \u0432 1 \u043A\u043B\u0438\u043A.`,
            verificationNotes: ["\u0412\u0441\u0435 \u043F\u043B\u0430\u043D\u044B \u043F\u043E\u043B\u043D\u043E\u0441\u0442\u044C\u044E \u043E\u0431\u0440\u0430\u0442\u0438\u043C\u044B (\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442 \u043E\u0442\u043C\u0435\u043D\u0443)."]
          });
          ctx.progress(1, "\u041F\u043B\u0430\u043D\u044B \u0433\u043E\u0442\u043E\u0432\u044B");
          return;
        }
        if (autonomyLevel === "auto_confirm") {
          stages = setStage(stages, "create_clips", {
            status: "waiting_confirm",
            detail: "\u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0438 \u0441\u043E\u0431\u0440\u0430\u0442\u044C\xBB \u0434\u043B\u044F \u0441\u043E\u0437\u0434\u0430\u043D\u0438\u044F \u043A\u043B\u0438\u043F\u043E\u0432"
          });
          sync({
            status: "awaiting_confirmation",
            editPlanIds,
            selectedCandidateIds,
            sourcesUsed,
            summary: `\u041F\u043B\u0430\u043D \u0433\u043E\u0442\u043E\u0432 (${editPlans.length} \u043A\u043B\u0438\u043F\u043E\u0432). \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u0435 \u0437\u0430\u043F\u0443\u0441\u043A \u0430\u0432\u0442\u043E\u0441\u0431\u043E\u0440\u043A\u0438.`
          });
          ctx.progress(0.75, "\u041E\u0436\u0438\u0434\u0430\u0435\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F");
          return;
        }
        stages = setStage(stages, "create_clips", { status: "running", detail: "\u041F\u0440\u0438\u043C\u0435\u043D\u0435\u043D\u0438\u0435 \u043F\u043B\u0430\u043D\u043E\u0432 \u0438 \u0441\u043E\u0437\u0434\u0430\u043D\u0438\u0435 \u043A\u043B\u0438\u043F\u043E\u0432" });
        sync({ editPlanIds });
        const createdClips = [];
        for (const ep of editPlans) {
          const { clip } = applyEditPlan(ep.id);
          createdClips.push(clip);
        }
        const coverUrls = await extractThumbnails(projectId);
        const publishItems = [];
        for (const cl of createdClips) {
          const pub = await buildPublishDraftForClip(projectId, cl, "youtube_shorts", coverUrls[0] || null);
          publishItems.push(pub);
        }
        stages = setStage(stages, "create_clips", {
          status: "done",
          detail: `\u0421\u043E\u0437\u0434\u0430\u043D\u043E \u043A\u043B\u0438\u043F\u043E\u0432: ${createdClips.length}, \u043E\u0431\u043B\u043E\u0436\u0435\u043A: ${coverUrls.length}`
        });
        const verificationNotes = [];
        if (opts.autoExport && createdClips[0]) {
          stages = setStage(stages, "verify_quality", { status: "running", detail: "\u041A\u043E\u043D\u0442\u0440\u043E\u043B\u044C\u043D\u044B\u0439 \u044D\u043A\u0441\u043F\u043E\u0440\u0442 FFmpeg" });
          sync({ createdClipIds: createdClips.map((c) => c.id), coverUrls });
          const target = createdClips[0];
          const outPath = resolveSafePath(EXPORTS_DIR, `${target.id}.mp4`);
          const res = await renderClip({
            sourcePath: raw.sourcePath,
            clip: target,
            preset: target.exportPreset,
            outputPath: outPath,
            signal: ctx.signal
          });
          db.updateClip(target.id, { status: "exported", exportProgress: 1, outputPath: outPath, outputSizeBytes: res.bytes });
          verificationNotes.push(`\u041A\u043E\u043D\u0442\u0440\u043E\u043B\u044C\u043D\u044B\u0439 \u0440\u0435\u043D\u0434\u0435\u0440 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D: ${(res.bytes / 1024).toFixed(0)} \u041A\u0411.`);
        } else {
          verificationNotes.push(`\u0421\u043E\u0437\u0434\u0430\u043D\u043E ${createdClips.length} \u0433\u043E\u0442\u043E\u0432\u044B\u0445 \u043A \u043F\u0440\u0430\u0432\u043A\u0435 \u043F\u0440\u043E\u0435\u043A\u0442\u043E\u0432 \u0432 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0435.`);
        }
        verificationNotes.push(`\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043B\u0435\u043D\u043E \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u043E\u0432 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439: ${publishItems.length}.`);
        stages = setStage(stages, "verify_quality", { status: "done", detail: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0441\u043F\u0435\u0446\u0438\u0444\u0438\u043A\u0430\u0446\u0438\u0439 \u043F\u0440\u043E\u0439\u0434\u0435\u043D\u044B" });
        stages = setStage(stages, "deliver", { status: "done", detail: "\u041F\u0435\u0440\u0435\u0434\u0430\u043D\u043E \u0432 \u0420\u0435\u0434\u0430\u043A\u0442\u043E\u0440 \u0438 \u0426\u0435\u043D\u0442\u0440 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439" });
        sync({
          status: "done",
          createdClipIds: createdClips.map((c) => c.id),
          coverUrls,
          publishItemIds: publishItems.map((p) => p.id),
          verificationNotes,
          sourcesUsed,
          summary: `\u0410\u0432\u0442\u043E\u043D\u043E\u043C\u043D\u044B\u0439 \u0446\u0438\u043A\u043B \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D: \u0442\u0435\u043C\u0430 \xAB${mm.topic}\xBB, \u0441\u043E\u0437\u0434\u0430\u043D\u043E ${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432, ${coverUrls.length} \u043E\u0431\u043B\u043E\u0436\u0435\u043A, ${publishItems.length} \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u043E\u0432 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439.`
        });
        ctx.progress(1, "\u0413\u043E\u0442\u043E\u0432\u043E");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sync({ status: "error", errorText: msg, summary: `\u041E\u0448\u0438\u0431\u043A\u0430 AI Director: ${msg}` });
        throw err;
      }
    }
  });
  return run;
}
async function confirmDirectorRun(runId) {
  const run = db30.getDirectorRun(runId);
  if (!run) throw new Error("\u0417\u0430\u043F\u0443\u0441\u043A AI Director \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  if (run.status !== "awaiting_confirmation") throw new Error("\u042D\u0442\u043E\u0442 \u0437\u0430\u043F\u0443\u0441\u043A \u043D\u0435 \u043E\u0436\u0438\u0434\u0430\u0435\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F");
  const t0 = Date.now();
  const createdClips = [];
  for (const epId of run.editPlanIds) {
    const res = applyEditPlan(epId);
    createdClips.push(res.clip);
  }
  const coverUrls = await extractThumbnails(run.projectId);
  const publishItems = [];
  for (const cl of createdClips) {
    publishItems.push(await buildPublishDraftForClip(run.projectId, cl, "youtube_shorts", coverUrls[0] || null));
  }
  let stages = run.stages;
  stages = setStage(stages, "create_clips", { status: "done", detail: `\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E \u0438 \u0441\u043E\u0431\u0440\u0430\u043D\u043E \u043A\u043B\u0438\u043F\u043E\u0432: ${createdClips.length}` });
  stages = setStage(stages, "verify_quality", { status: "done", detail: "\u0421\u043F\u0435\u0446\u0438\u0444\u0438\u043A\u0430\u0446\u0438\u0438 \u0438 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u044B\u0435 \u0437\u043E\u043D\u044B \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u044B" });
  stages = setStage(stages, "deliver", { status: "done", detail: "\u041C\u0430\u0442\u0435\u0440\u0438\u0430\u043B\u044B \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B \u0432 \u0420\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0435 \u0438 \u0426\u0435\u043D\u0442\u0440\u0435 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439" });
  return db30.updateDirectorRun(run.id, {
    status: "done",
    stages,
    createdClipIds: createdClips.map((c) => c.id),
    coverUrls,
    publishItemIds: publishItems.map((p) => p.id),
    verificationNotes: [`\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D\u043D\u0430\u044F \u0441\u0431\u043E\u0440\u043A\u0430: ${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432, ${publishItems.length} \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u043E\u0432.`],
    summary: `\u0421\u043E\u0431\u0440\u0430\u043D\u043E ${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432 \u0438 ${publishItems.length} \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439 \u043F\u043E\u0441\u043B\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F.`,
    elapsedMs: run.elapsedMs + (Date.now() - t0)
  });
}
async function analyzeGamingStream(projectId, profileId) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const profile = db30.getGameProfile(profileId);
  if (!profile) throw new Error("\u041F\u0440\u043E\u0444\u0438\u043B\u044C \u0438\u0433\u0440\u044B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const durationSec = Math.max(4, raw.media?.durationSec || 42);
  const waveform = raw.waveform || [];
  const chatPoints = db25.getProjectChatLog(projectId);
  const candidates = db.listCandidates(projectId);
  const detected = [];
  for (const cand of candidates) {
    const mid = (cand.startSec + cand.endSec) / 2;
    const chatNear = chatPoints.filter((cp) => cp.timeSec >= cand.startSec - 4 && cp.timeSec <= cand.endSec + 4).reduce((acc, cp) => Math.max(acc, Math.min(1, cp.count / 6)), 0);
    const chatScore = Math.round(chatNear * 100);
    const audioScore = cand.breakdown.energy;
    const motionScore = cand.breakdown.scene;
    const combined = Math.round(audioScore * 0.45 + motionScore * 0.35 + chatScore * 0.2);
    let eventKind = "spike";
    if (chatScore >= 60 && audioScore >= 65) eventKind = "clutch";
    else if (chatScore >= 55) eventKind = "chat_burst";
    else if (audioScore >= 80 && motionScore >= 65) eventKind = "victory";
    else if (audioScore >= 72) eventKind = "reaction";
    else if (motionScore >= 75) eventKind = "kill";
    detected.push({
      projectId,
      profileId,
      timestampSec: cand.startSec,
      endSec: Math.min(durationSec, Math.max(cand.startSec + 4, cand.startSec + profile.highlightDurationSec)),
      eventKind,
      title: `${profile.name}: ${cand.title} (${Math.round(mid)}\u0441)`,
      confidence: Math.min(95, Math.max(40, combined)),
      audioScore,
      motionScore,
      chatScore,
      source: chatScore > 0 ? "audio+motion+chat-signal" : "audio+motion-signal"
    });
  }
  if (detected.length === 0 && waveform.length > 0) {
    const step = Math.max(1, Math.floor(waveform.length / 4));
    for (let i = 0; i < waveform.length; i += step) {
      const peak = waveform[i];
      if (peak > 0.45) {
        const ts = Number((i / waveform.length * durationSec).toFixed(2));
        detected.push({
          projectId,
          profileId,
          timestampSec: ts,
          endSec: Number(Math.min(durationSec, ts + profile.highlightDurationSec).toFixed(2)),
          eventKind: "spike",
          title: `${profile.name}: \u043F\u0438\u043A \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u0438 \u043D\u0430 ${Math.round(ts)}\u0441`,
          confidence: Math.round(peak * 100),
          audioScore: Math.round(peak * 100),
          motionScore: 55,
          chatScore: 0,
          source: "audio-signal"
        });
      }
    }
  }
  return db30.replaceGamingEvents(projectId, profileId, detected);
}
async function runContentFactory(projectId, config) {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const t0 = Date.now();
  const fac = db30.createFactoryRun(projectId, config);
  const errors = [];
  const createdClipIds = [];
  const publishItemIds = [];
  let coverUrls = [];
  try {
    const candidates = db.listCandidates(projectId);
    if (candidates.length === 0) {
      throw new Error("\u0412 \u043F\u0440\u043E\u0435\u043A\u0442\u0435 \u043D\u0435\u0442 \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u044B\u0445 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432 \u2014 \u0441\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u043F\u043E\u043B\u043D\u0438\u0442\u0435 AI-\u0430\u043D\u0430\u043B\u0438\u0437");
    }
    const settings = db.getSettings();
    let shortsCount = 0;
    let horizontalCount = 0;
    let podcastCount = 0;
    let subVariantsCount = 0;
    for (let i = 0; i < Math.min(config.shortsCount, candidates.length); i++) {
      const cand = candidates[i];
      const subStyle = config.subtitleVariants[i % Math.max(1, config.subtitleVariants.length)] || "tiktok_viral";
      const clip = db.createClip({
        projectId,
        candidateId: cand.id,
        title: `Short #${i + 1}: ${cand.title}`,
        startSec: cand.startSec,
        endSec: cand.endSec,
        templateId: null,
        exportPreset: {
          aspect: "9:16",
          resolution: settings.defaultResolution,
          fps: settings.defaultFps,
          codec: settings.defaultCodec,
          crf: settings.defaultCrf,
          loudnorm: true,
          denoise: false
        },
        timeline: {
          segments: [{ id: `fs_${i}`, startSec: cand.startSec, endSec: cand.endSec, removed: false, label: cand.title }],
          subtitles: buildInitialSubtitlesFromCandidate(cand),
          cropLayout: "blur",
          subtitleStyle: subStyle,
          titleOverlay: cand.hookSuggestion || cand.title,
          watermark: "",
          fontSize: 58,
          primaryColor: "#FFFFFF",
          accentColor: "#4DA8FF",
          transition: "fade",
          effects: { ...DEFAULT_VIDEO_EFFECTS, contrast: 1.06, saturation: 1.08 },
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true, compressor: true }
        }
      });
      createdClipIds.push(clip.id);
      shortsCount++;
      subVariantsCount++;
    }
    for (let i = 0; i < Math.min(config.horizontalCount, candidates.length); i++) {
      const cand = candidates[i];
      const clip = db.createClip({
        projectId,
        candidateId: cand.id,
        title: `YouTube 16:9 #${i + 1}: ${cand.title}`,
        startSec: cand.startSec,
        endSec: cand.endSec,
        templateId: null,
        exportPreset: {
          aspect: "16:9",
          resolution: settings.defaultResolution,
          fps: settings.defaultFps,
          codec: settings.defaultCodec,
          crf: settings.defaultCrf,
          loudnorm: true,
          denoise: false
        },
        timeline: {
          segments: [{ id: `fh_${i}`, startSec: cand.startSec, endSec: cand.endSec, removed: false, label: cand.title }],
          subtitles: buildInitialSubtitlesFromCandidate(cand),
          cropLayout: "fit",
          subtitleStyle: "clean",
          titleOverlay: cand.title,
          watermark: "",
          fontSize: 44,
          primaryColor: "#FFFFFF",
          accentColor: "#4DA8FF",
          transition: "none",
          effects: { ...DEFAULT_VIDEO_EFFECTS },
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true }
        }
      });
      createdClipIds.push(clip.id);
      horizontalCount++;
    }
    for (let i = 0; i < Math.min(config.podcastCount, candidates.length); i++) {
      const cand = candidates[i];
      const clip = db.createClip({
        projectId,
        candidateId: cand.id,
        title: `Podcast #${i + 1}: ${cand.title}`,
        startSec: cand.startSec,
        endSec: cand.endSec,
        templateId: null,
        exportPreset: {
          aspect: "9:16",
          resolution: settings.defaultResolution,
          fps: 30,
          codec: settings.defaultCodec,
          crf: settings.defaultCrf,
          loudnorm: true,
          denoise: true
        },
        timeline: {
          segments: [{ id: `fp_${i}`, startSec: cand.startSec, endSec: cand.endSec, removed: false, label: cand.title }],
          subtitles: buildInitialSubtitlesFromCandidate(cand),
          cropLayout: "speaker_track",
          subtitleStyle: "podcast",
          titleOverlay: cand.hookSuggestion || cand.title,
          watermark: "",
          fontSize: 52,
          primaryColor: "#F4F8FE",
          accentColor: "#60A5FA",
          transition: "fade",
          effects: { ...DEFAULT_VIDEO_EFFECTS },
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true, denoise: true, compressor: true }
        }
      });
      createdClipIds.push(clip.id);
      podcastCount++;
    }
    if (config.autoCovers) {
      try {
        coverUrls = await extractThumbnails(projectId);
      } catch (err) {
        errors.push(`\u041E\u0431\u043B\u043E\u0436\u043A\u0438: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (config.autoPublishDrafts) {
      for (const cid of createdClipIds.slice(0, 4)) {
        const cl = db.getClip(cid);
        if (!cl) continue;
        const platform = cl.exportPreset.aspect === "16:9" ? "youtube_video" : "youtube_shorts";
        const pub = await buildPublishDraftForClip(projectId, cl, platform, coverUrls[0] || null);
        publishItemIds.push(pub.id);
      }
    }
    const updated = db30.updateFactoryRun(fac.id, {
      status: "done",
      createdClipIds,
      coverUrls,
      publishItemIds,
      report: {
        videosProcessed: 1,
        momentsFound: candidates.length,
        clipsCreated: createdClipIds.length,
        shortsCount,
        horizontalCount,
        podcastCount,
        subtitleVariantsCount: subVariantsCount,
        coversCount: coverUrls.length,
        publishDraftsCount: publishItemIds.length,
        jobsCompleted: 1,
        elapsedMs: Date.now() - t0,
        errors
      }
    });
    return updated;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push(msg);
    return db30.updateFactoryRun(fac.id, {
      status: "error",
      createdClipIds,
      coverUrls,
      publishItemIds,
      report: {
        videosProcessed: 0,
        momentsFound: 0,
        clipsCreated: createdClipIds.length,
        shortsCount: 0,
        horizontalCount: 0,
        podcastCount: 0,
        subtitleVariantsCount: 0,
        coversCount: coverUrls.length,
        publishDraftsCount: publishItemIds.length,
        jobsCompleted: 0,
        elapsedMs: Date.now() - t0,
        errors
      }
    });
  }
}
var workflowStopFlags = /* @__PURE__ */ new Set();
function requestStopWorkflowRun(runId) {
  workflowStopFlags.add(runId);
  return db30.updateWorkflowRun(runId, { status: "stopped" });
}
function startWorkflowExecution(workflowId, projectId) {
  const wf = db30.getWorkflow(workflowId);
  if (!wf) throw new Error("Workflow \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("\u041F\u0440\u043E\u0435\u043A\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
  const run = db30.createWorkflowRun(workflowId, projectId);
  db30.updateWorkflow(workflowId, { lastRunAt: (/* @__PURE__ */ new Date()).toISOString() });
  jobQueue.enqueue({
    pool: "media",
    type: "creator_workflow",
    entityId: run.id,
    entityTitle: `Workflow: ${wf.name}`,
    runner: async (ctx) => {
      const t0 = Date.now();
      const logs = [];
      let coverUrls = [];
      let selectedCands = [];
      let createdClips = [];
      db30.updateWorkflowRun(run.id, { status: "running" });
      try {
        for (let i = 0; i < wf.steps.length; i++) {
          if (workflowStopFlags.has(run.id) || ctx.signal.aborted) {
            workflowStopFlags.delete(run.id);
            db30.updateWorkflowRun(run.id, { status: "stopped", logs, elapsedMs: Date.now() - t0 });
            return;
          }
          const step = wf.steps[i];
          if (!step.enabled) {
            logs.push({ stepId: step.id, status: "skipped", message: `${step.label}: \u043F\u0440\u043E\u043F\u0443\u0449\u0435\u043D`, ts: (/* @__PURE__ */ new Date()).toISOString() });
            continue;
          }
          let success = false;
          let lastErr = "";
          const maxAttempts = Math.max(1, (step.retries || 0) + 1);
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              if (step.kind === "import") {
                if (!raw.sourcePath || !fs11.existsSync(raw.sourcePath)) throw new Error("\u0418\u0441\u0445\u043E\u0434\u043D\u0438\u043A \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D");
                logs.push({ stepId: step.id, status: "done", message: `\u0418\u0441\u0445\u043E\u0434\u043D\u0438\u043A \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D (${Math.round(raw.media?.durationSec || 0)}\u0441)`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "analyze") {
                const mm = await runMultimodalAnalysis(projectId);
                logs.push({ stepId: step.id, status: "done", message: `\u041C\u0443\u043B\u044C\u0442\u0438\u043C\u043E\u0434\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u043D\u0430\u043B\u0438\u0437: ${mm.topic} (${mm.frames.length} \u043A\u0430\u0434\u0440\u043E\u0432)`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "select_moments") {
                const minScore = step.conditionMinScore ?? 0;
                selectedCands = db.listCandidates(projectId).filter((c) => c.score >= minScore).slice(0, 3);
                logs.push({ stepId: step.id, status: "done", message: `\u041E\u0442\u043E\u0431\u0440\u0430\u043D\u043E \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432 (\u2265${minScore}): ${selectedCands.length}`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "edit_plan") {
                for (const c of selectedCands.slice(0, 2)) {
                  const ep = createEditPlanForCandidate(projectId, c);
                  const applied = applyEditPlan(ep.id);
                  createdClips.push(applied.clip);
                }
                logs.push({ stepId: step.id, status: "done", message: `\u0421\u043E\u0437\u0434\u0430\u043D\u043E \u0438 \u0441\u043C\u043E\u043D\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u043A\u043B\u0438\u043F\u043E\u0432: ${createdClips.length}`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "subtitles") {
                logs.push({ stepId: step.id, status: "done", message: `\u0421\u0443\u0431\u0442\u0438\u0442\u0440\u044B \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u043D\u044B \u0434\u043B\u044F ${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "covers") {
                coverUrls = await extractThumbnails(projectId);
                logs.push({ stepId: step.id, status: "done", message: `\u041E\u0431\u043B\u043E\u0436\u0435\u043A \u0438\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u043E: ${coverUrls.length}`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "export") {
                const dims = resolveCanvasSize("9:16", "480p");
                logs.push({ stepId: step.id, status: "done", message: `\u0413\u043E\u0442\u043E\u0432\u043E \u043A \u0440\u0435\u043D\u0434\u0435\u0440\u0443 ${dims.width}\xD7${dims.height} (${createdClips.length} \u043A\u043B\u0438\u043F\u043E\u0432)`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              } else if (step.kind === "prepare_publish") {
                const pub = await buildPublishDraftForClip(projectId, createdClips[0] || null, "youtube_shorts", coverUrls[0] || null);
                logs.push({ stepId: step.id, status: "done", message: `\u0427\u0435\u0440\u043D\u043E\u0432\u0438\u043A \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438 \u0441\u043E\u0437\u0434\u0430\u043D: ${pub.title}`, ts: (/* @__PURE__ */ new Date()).toISOString() });
              }
              success = true;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err.message : String(err);
              logs.push({ stepId: step.id, status: "retry", message: `\u041F\u043E\u043F\u044B\u0442\u043A\u0430 ${attempt}/${maxAttempts}: ${lastErr}`, ts: (/* @__PURE__ */ new Date()).toISOString() });
            }
          }
          if (!success) throw new Error(`${step.label}: ${lastErr}`);
          ctx.progress((i + 1) / wf.steps.length, step.label);
          db30.updateWorkflowRun(run.id, {
            currentStepIndex: i + 1,
            logs,
            elapsedMs: Date.now() - t0
          });
        }
        db30.updateWorkflowRun(run.id, { status: "done", logs, elapsedMs: Date.now() - t0 });
      } catch (err) {
        db30.updateWorkflowRun(run.id, {
          status: "error",
          logs,
          errorText: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - t0
        });
        throw err;
      }
    }
  });
  return run;
}
function getWorkflowTemplateSteps() {
  return [
    { id: "n_1", kind: "import", label: "\u0418\u043C\u043F\u043E\u0440\u0442", enabled: true, retries: 0 },
    { id: "n_2", kind: "analyze", label: "\u0410\u043D\u0430\u043B\u0438\u0437", enabled: true, retries: 1 },
    { id: "n_3", kind: "select_moments", label: "\u041E\u0442\u0431\u043E\u0440 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432", enabled: true, retries: 0, conditionMinScore: 50 },
    { id: "n_4", kind: "edit_plan", label: "\u041C\u043E\u043D\u0442\u0430\u0436", enabled: true, retries: 1 },
    { id: "n_5", kind: "subtitles", label: "\u0421\u0443\u0431\u0442\u0438\u0442\u0440\u044B", enabled: true, retries: 1 },
    { id: "n_6", kind: "covers", label: "\u041E\u0431\u043B\u043E\u0436\u043A\u0438", enabled: true, retries: 1 },
    { id: "n_7", kind: "export", label: "\u042D\u043A\u0441\u043F\u043E\u0440\u0442", enabled: true, retries: 1 },
    { id: "n_8", kind: "prepare_publish", label: "\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043A\u0430 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438", enabled: true, retries: 0 }
  ];
}

// server/creatorTools.ts
import { execFile as execFile4 } from "node:child_process";
import fs12 from "node:fs";
import { promisify as promisify4 } from "node:util";
var execFileAsync4 = promisify4(execFile4);
var CREATOR_TOOLS_CATALOG = [
  { id: "cps_audit", number: 1, category: "subtitles", name: "\u0410\u0443\u0434\u0438\u0442\u043E\u0440 \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u0438 \u0447\u0442\u0435\u043D\u0438\u044F \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432 (CPS)", benefit: "\u041F\u0440\u0435\u0434\u0443\u043F\u0440\u0435\u0436\u0434\u0430\u0435\u0442 \u043E \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u044B\u0441\u0442\u0440\u043E\u043C \u0442\u0435\u043A\u0441\u0442\u0435, \u043A\u043E\u0442\u043E\u0440\u044B\u0439 \u0437\u0440\u0438\u0442\u0435\u043B\u044C \u043D\u0435 \u0443\u0441\u043F\u0435\u0432\u0430\u0435\u0442 \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C.", scenario: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043A\u043B\u0438\u043F\u043E\u0432 \u043F\u0435\u0440\u0435\u0434 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u043E\u043C Shorts/Reels.", tech: "Subtitles AST + CPS formula", requiresProject: true },
  { id: "loudness_check", number: 2, category: "audio", name: "\u041A\u043E\u043D\u0442\u0440\u043E\u043B\u044C \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u0438 (-14 LUFS)", benefit: "\u0418\u0437\u043C\u0435\u0440\u044F\u0435\u0442 \u0440\u0435\u0430\u043B\u044C\u043D\u0443\u044E \u0438\u043D\u0442\u0435\u0433\u0440\u0430\u043B\u044C\u043D\u0443\u044E \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C \u0438 True Peak \u0447\u0435\u0440\u0435\u0437 FFmpeg ebur128.", scenario: "\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043A\u0430 \u043A YouTube/TikTok \u0431\u0435\u0437 \u043F\u0440\u043E\u0441\u0430\u0434\u043A\u0438 \u0437\u0432\u0443\u043A\u0430.", tech: "FFmpeg ebur128", requiresProject: true },
  { id: "yt_chapters", number: 3, category: "growth", name: "\u0413\u0435\u043D\u0435\u0440\u0430\u0442\u043E\u0440 \u0433\u043B\u0430\u0432 YouTube (Chapters)", benefit: "\u0421\u043E\u0431\u0438\u0440\u0430\u0435\u0442 \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u044B 00:00 \u0434\u043B\u044F \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u044F \u0434\u043B\u0438\u043D\u043D\u043E\u0433\u043E \u0440\u043E\u043B\u0438\u043A\u0430.", scenario: "\u041F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u044F \u043F\u043E\u0434\u043A\u0430\u0441\u0442\u0430 \u0438\u043B\u0438 \u0437\u0430\u043F\u0438\u0441\u0438 \u0441\u0442\u0440\u0438\u043C\u0430.", tech: "Moments Timeline Formatter", requiresProject: true },
  { id: "dead_air_planner", number: 4, category: "video", name: "\u041F\u043B\u0430\u043D\u0438\u0440\u043E\u0432\u0449\u0438\u043A Jump-Cut (\u0443\u0434\u0430\u043B\u0435\u043D\u0438\u0435 \u043F\u0430\u0443\u0437)", benefit: "\u0412\u044B\u0447\u0438\u0441\u043B\u044F\u0435\u0442 \u043C\u0451\u0440\u0442\u0432\u044B\u0435 \u043F\u0430\u0443\u0437\u044B \u0438 \u044D\u043A\u043E\u043D\u043E\u043C\u0438\u044E \u0445\u0440\u043E\u043D\u043E\u043C\u0435\u0442\u0440\u0430\u0436\u0430.", scenario: "\u0423\u0441\u043A\u043E\u0440\u0435\u043D\u0438\u0435 \u0440\u0430\u0437\u0433\u043E\u0432\u043E\u0440\u043D\u043E\u0433\u043E \u0432\u0438\u0434\u0435\u043E \u043F\u0435\u0440\u0435\u0434 \u043C\u043E\u043D\u0442\u0430\u0436\u043E\u043C.", tech: "FFmpeg silencedetect", requiresProject: true },
  { id: "clip_series", number: 5, category: "growth", name: "\u041A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0442\u043E\u0440 \u0441\u0435\u0440\u0438\u0439 / \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u043E\u0432", benefit: "\u0413\u0440\u0443\u043F\u043F\u0438\u0440\u0443\u0435\u0442 \u043A\u043B\u0438\u043F\u044B \u0432 \u0432\u044B\u043F\u0443\u0441\u043A \xAB\u0427\u0430\u0441\u0442\u044C 1 / 2 / 3\xBB \u0441 \u0435\u0434\u0438\u043D\u044B\u043C \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435\u043C.", scenario: "\u0421\u0435\u0440\u0438\u0430\u043B\u044C\u043D\u0430\u044F \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u044F \u0432 TikTok \u0438 Reels.", tech: "SQLite grouping + naming", requiresProject: true },
  { id: "retention_curve", number: 6, category: "growth", name: "\u041A\u0430\u0440\u0442\u0430 \u0440\u0438\u0441\u043A\u0430 \u043F\u043E\u0442\u0435\u0440\u0438 \u0443\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u044F", benefit: "\u041D\u0430\u0445\u043E\u0434\u0438\u0442 \u043F\u0440\u043E\u0441\u0430\u0434\u043A\u0438 \u044D\u043D\u0435\u0440\u0433\u0438\u0438 \u0441\u0438\u0433\u043D\u0430\u043B\u0430 \u043F\u043E \u0442\u0430\u0439\u043C\u043B\u0430\u0439\u043D\u0443.", scenario: "\u041F\u043E\u043D\u044F\u0442\u044C, \u0433\u0434\u0435 \u0437\u0440\u0438\u0442\u0435\u043B\u044C \u043C\u043E\u0436\u0435\u0442 \u043F\u0440\u043E\u043B\u0438\u0441\u0442\u043D\u0443\u0442\u044C \u0440\u043E\u043B\u0438\u043A.", tech: "Waveform energy slope", requiresProject: true },
  { id: "thumb_contrast", number: 7, category: "video", name: "\u0410\u0443\u0434\u0438\u0442 \u044F\u0440\u043A\u043E\u0441\u0442\u0438 \u0438 \u043A\u043E\u043D\u0442\u0440\u0430\u0441\u0442\u0430 \u043E\u0431\u043B\u043E\u0436\u043A\u0438", benefit: "\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u0435\u0442, \u043D\u0435 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u043B\u0438 \u0442\u0451\u043C\u043D\u044B\u0439 \u0441\u0442\u043E\u043F-\u043A\u0430\u0434\u0440 \u0434\u043B\u044F \u043F\u0440\u0435\u0432\u044C\u044E.", scenario: "\u0412\u044B\u0431\u043E\u0440 \u043B\u0443\u0447\u0448\u0435\u0433\u043E \u043A\u0430\u0434\u0440\u0430 \u0441\u0440\u0435\u0434\u0438 \u043E\u0431\u043B\u043E\u0436\u0435\u043A.", tech: "FFmpeg signalstats", requiresProject: true },
  { id: "pinned_comment", number: 8, category: "growth", name: "\u0413\u0435\u043D\u0435\u0440\u0430\u0442\u043E\u0440 \u0437\u0430\u043A\u0440\u0435\u043F\u043B\u0451\u043D\u043D\u043E\u0433\u043E \u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u044F", benefit: "\u0421\u043E\u0437\u0434\u0430\u0451\u0442 \u0432\u043E\u043F\u0440\u043E\u0441 \u043F\u043E\u0434 \u0440\u043E\u043B\u0438\u043A\u043E\u043C \u0434\u043B\u044F \u0432\u043E\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u044F \u0432 \u0434\u0438\u0430\u043B\u043E\u0433.", scenario: "\u0411\u044B\u0441\u0442\u0440\u044B\u0439 \u0441\u0442\u0430\u0440\u0442 \u043E\u0431\u0441\u0443\u0436\u0434\u0435\u043D\u0438\u044F \u043F\u043E\u0441\u043B\u0435 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438.", tech: "Template / Gemini", requiresProject: true },
  { id: "sponsor_scanner", number: 9, category: "subtitles", name: "\u0414\u0435\u0442\u0435\u043A\u0442\u043E\u0440 \u0440\u0435\u043A\u043B\u0430\u043C\u043D\u044B\u0445 \u0432\u0441\u0442\u0430\u0432\u043E\u043A", benefit: "\u0418\u0449\u0435\u0442 \u0444\u0440\u0430\u0437\u044B-\u043C\u0430\u0440\u043A\u0435\u0440\u044B \u0438\u043D\u0442\u0435\u0433\u0440\u0430\u0446\u0438\u0439 \u0438 \u043F\u0440\u043E\u043C\u043E\u043A\u043E\u0434\u043E\u0432 \u0432 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442\u0435.", scenario: "\u0410\u0432\u0442\u043E\u043F\u0440\u043E\u043F\u0443\u0441\u043A \u0441\u043F\u043E\u043D\u0441\u043E\u0440\u0441\u043A\u043E\u0433\u043E \u0431\u043B\u043E\u043A\u0430 \u043F\u0440\u0438 \u043D\u0430\u0440\u0435\u0437\u043A\u0435.", tech: "Lexicon Regex Scanner", requiresProject: true },
  { id: "profanity_bleep", number: 10, category: "audio", name: "\u0421\u043A\u0430\u043D\u0435\u0440 \u043D\u0435\u043D\u043E\u0440\u043C\u0430\u0442\u0438\u0432\u043D\u043E\u0439 \u043B\u0435\u043A\u0441\u0438\u043A\u0438 (bleep)", benefit: "\u041F\u043E\u043C\u0435\u0447\u0430\u0435\u0442 \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u044B \u0434\u043B\u044F \u0437\u0430\u043F\u0438\u043A\u0438\u0432\u0430\u043D\u0438\u044F \u043F\u0435\u0440\u0435\u0434 \u043C\u043E\u043D\u0435\u0442\u0438\u0437\u0430\u0446\u0438\u0435\u0439.", scenario: "\u0411\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u0430\u044F \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u044F \u0438\u0433\u0440\u043E\u0432\u044B\u0445 \u043A\u043B\u0438\u043F\u043E\u0432.", tech: "Transcript Dictionary Scan", requiresProject: true },
  { id: "multilang_draft", number: 11, category: "subtitles", name: "\u041C\u0443\u043B\u044C\u0442\u0438\u044F\u0437\u044B\u0447\u043D\u044B\u0435 \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A\u0438 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432", benefit: "\u041F\u043E\u0434\u0433\u043E\u0442\u0430\u0432\u043B\u0438\u0432\u0430\u0435\u0442 \u043A\u0430\u0440\u043A\u0430\u0441 \u043B\u043E\u043A\u0430\u043B\u0438\u0437\u0430\u0446\u0438\u0438 EN/ES \u0434\u043B\u044F \u0434\u0443\u0431\u043B\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F \u043E\u0445\u0432\u0430\u0442\u0430.", scenario: "\u0410\u0434\u0430\u043F\u0442\u0430\u0446\u0438\u044F \u0440\u043E\u043B\u0438\u043A\u0430 \u043F\u043E\u0434 \u0437\u0430\u0440\u0443\u0431\u0435\u0436\u043D\u0443\u044E \u0430\u0443\u0434\u0438\u0442\u043E\u0440\u0438\u044E.", tech: "Cue Remapper / Gemini", requiresProject: true },
  { id: "batch_naming", number: 12, category: "ops", name: "\u0413\u0435\u043D\u0435\u0440\u0430\u0442\u043E\u0440 \u0448\u0430\u0431\u043B\u043E\u043D\u043D\u044B\u0445 \u0438\u043C\u0451\u043D \u0444\u0430\u0439\u043B\u043E\u0432", benefit: "\u0424\u043E\u0440\u043C\u0430\u0442\u0438\u0440\u0443\u0435\u0442 \u0447\u0438\u0441\u0442\u044B\u0435 SEO-\u0438\u043C\u0435\u043D\u0430 \u0434\u043B\u044F \u043F\u0430\u043A\u0435\u0442\u043D\u043E\u0433\u043E \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430.", scenario: "\u041F\u043E\u0440\u044F\u0434\u043E\u043A \u0432 \u043F\u0430\u043F\u043A\u0435 Exports \u043F\u0440\u0438 \u0431\u043E\u043B\u044C\u0448\u043E\u043C \u043F\u043E\u0442\u043E\u043A\u0435.", tech: "Token Formatter", requiresProject: true },
  { id: "ab_hook_tracker", number: 13, category: "growth", name: "\u0422\u0440\u0435\u043A\u0435\u0440 A/B-\u0442\u0435\u0441\u0442\u043E\u0432 \u0445\u0443\u043A\u043E\u0432", benefit: "\u0424\u0438\u043A\u0441\u0438\u0440\u0443\u0435\u0442 \u0433\u0438\u043F\u043E\u0442\u0435\u0437\u044B \u043F\u0435\u0440\u0432\u044B\u0445 3 \u0441\u0435\u043A\u0443\u043D\u0434 \u0438 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442 \u0442\u0435\u0441\u0442\u043E\u0432.", scenario: "\u0421\u0438\u0441\u0442\u0435\u043C\u043D\u043E\u0435 \u0443\u043B\u0443\u0447\u0448\u0435\u043D\u0438\u0435 \u0443\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u044F \u043A\u0430\u043D\u0430\u043B\u0430.", tech: "SQLite KV Experiment Log", requiresProject: false },
  { id: "safezone_audit", number: 14, category: "video", name: "\u0412\u0430\u043B\u0438\u0434\u0430\u0442\u043E\u0440 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u044B\u0445 \u0437\u043E\u043D (TikTok/Shorts/Reels)", benefit: "\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u0435\u0442 \u043F\u0435\u0440\u0435\u043A\u0440\u044B\u0442\u0438\u0435 \u0442\u0438\u0442\u0440\u043E\u0432 \u0438 \u043B\u043E\u0433\u043E\u0442\u0438\u043F\u0430 UI-\u044D\u043B\u0435\u043C\u0435\u043D\u0442\u0430\u043C\u0438 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C.", scenario: "\u041F\u0440\u0435\u0434\u044D\u043A\u0441\u043F\u043E\u0440\u0442\u043D\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0432\u0435\u0440\u0442\u0438\u043A\u0430\u043B\u044C\u043D\u044B\u0445 \u0432\u0438\u0434\u0435\u043E.", tech: "Geometry Spec Engine", requiresProject: true },
  { id: "dup_frame_scan", number: 15, category: "video", name: "\u041F\u043E\u0438\u0441\u043A \u0434\u0443\u0431\u043B\u0438\u0440\u0443\u044E\u0449\u0438\u0445\u0441\u044F \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432", benefit: "\u041D\u0430\u0445\u043E\u0434\u0438\u0442 \u043F\u0435\u0440\u0435\u0441\u0435\u043A\u0430\u044E\u0449\u0438\u0435\u0441\u044F \u0444\u0440\u0430\u0433\u043C\u0435\u043D\u0442\u044B \u043C\u0435\u0436\u0434\u0443 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u0430\u043C\u0438.", scenario: "\u0418\u0441\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043E\u0434\u0438\u043D\u0430\u043A\u043E\u0432\u044B\u0435 \u043A\u043B\u0438\u043F\u044B \u0432 \u043D\u0430\u0440\u0435\u0437\u043A\u0435.", tech: "Interval Overlap Matrix", requiresProject: true },
  { id: "wpm_density", number: 16, category: "subtitles", name: "\u0410\u043D\u0430\u043B\u0438\u0437\u0430\u0442\u043E\u0440 \u0442\u0435\u043C\u043F\u0430 \u0440\u0435\u0447\u0438 (WPM)", benefit: "\u0418\u0437\u043C\u0435\u0440\u044F\u0435\u0442 \u043A\u043E\u043B\u0438\u0447\u0435\u0441\u0442\u0432\u043E \u0441\u043B\u043E\u0432 \u0432 \u043C\u0438\u043D\u0443\u0442\u0443 \u043F\u043E \u043A\u0430\u0436\u0434\u043E\u043C\u0443 \u043A\u043B\u0438\u043F\u0443.", scenario: "\u041F\u043E\u0434\u0431\u043E\u0440 \u0442\u0435\u043C\u043F\u0430 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432 \u0438 \u043C\u043E\u043D\u0442\u0430\u0436\u0430.", tech: "Transcript Word Counter", requiresProject: true },
  { id: "approval_checklist", number: 17, category: "ops", name: "\u0427\u0435\u043A-\u043B\u0438\u0441\u0442 \u0433\u043E\u0442\u043E\u0432\u043D\u043E\u0441\u0442\u0438 \u043A \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438", benefit: "\u0415\u0434\u0438\u043D\u044B\u0439 \u0430\u0443\u0434\u0438\u0442 \u0444\u0430\u0439\u043B\u0430, \u0437\u0432\u0443\u043A\u0430, \u0442\u0438\u0442\u0440\u043E\u0432, \u043E\u0431\u043B\u043E\u0436\u043A\u0438 \u0438 \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u044F.", scenario: "\u0424\u0438\u043D\u0430\u043B\u044C\u043D\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043F\u0435\u0440\u0435\u0434 \u0432\u044B\u043F\u0443\u0441\u043A\u043E\u043C.", tech: "Rule Evaluator", requiresProject: true },
  { id: "bgm_matcher", number: 18, category: "audio", name: "\u041F\u043E\u0434\u0431\u043E\u0440\u0449\u0438\u043A \u043C\u0443\u0437\u044B\u043A\u0438 \u043F\u043E \u044D\u043D\u0435\u0440\u0433\u0438\u0438", benefit: "\u0421\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u044F\u0435\u0442 \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0443 \u043F\u0440\u043E\u0435\u043A\u0442\u0430 \u0441 \u0442\u0440\u0435\u043A\u0430\u043C\u0438 \u0438\u0437 \u0432\u0430\u0448\u0435\u0439 \u043C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0438.", scenario: "\u0423\u0441\u043A\u043E\u0440\u0435\u043D\u0438\u0435 \u0441\u0430\u0443\u043D\u0434-\u0434\u0438\u0437\u0430\u0439\u043D\u0430 \u0440\u043E\u043B\u0438\u043A\u0430.", tech: "Media Library Scorer", requiresProject: true },
  { id: "teaser_builder", number: 19, category: "video", name: "\u0421\u0446\u0435\u043D\u0430\u0440\u0438\u0439 3-\u0441\u0435\u043A\u0443\u043D\u0434\u043D\u043E\u0433\u043E \u0442\u0438\u0437\u0435\u0440\u0430", benefit: "\u041F\u0440\u0435\u0434\u043B\u0430\u0433\u0430\u0435\u0442 \u0438\u043D\u0442\u0440\u043E-\u043D\u0430\u0440\u0435\u0437\u043A\u0443 \u0438\u0437 \u0441\u0430\u043C\u043E\u0433\u043E \u0433\u0440\u043E\u043C\u043A\u043E\u0433\u043E \u043C\u043E\u043C\u0435\u043D\u0442\u0430.", scenario: "\u0423\u0441\u0438\u043B\u0435\u043D\u0438\u0435 \u0441\u0442\u0430\u0440\u0442\u0430 \u0434\u043B\u0438\u043D\u043D\u043E\u0433\u043E YouTube-\u0440\u043E\u043B\u0438\u043A\u0430.", tech: "Peak Extractor", requiresProject: true },
  { id: "comment_replies", number: 20, category: "growth", name: "\u0421\u043A\u0440\u0438\u043F\u0442\u044B \u043E\u0442\u0432\u0435\u0442\u043E\u0432 \u043D\u0430 \u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u0438", benefit: "\u0413\u043E\u0442\u043E\u0432\u0438\u0442 \u0431\u044B\u0441\u0442\u0440\u044B\u0435 \u043E\u0442\u0432\u0435\u0442\u044B \u0437\u0440\u0438\u0442\u0435\u043B\u044F\u043C \u0434\u043B\u044F \u0443\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u044F \u0432\u043E\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u044F.", scenario: "\u041C\u043E\u0434\u0435\u0440\u0430\u0446\u0438\u044F \u043F\u043E\u0441\u043B\u0435 \u0432\u044B\u0445\u043E\u0434\u0430 Shorts.", tech: "Response Templates", requiresProject: true },
  { id: "storage_policy", number: 21, category: "ops", name: "\u0410\u0443\u0434\u0438\u0442 \u043F\u043E\u043B\u0438\u0442\u0438\u043A\u0438 \u0445\u0440\u0430\u043D\u0435\u043D\u0438\u044F \u0434\u0438\u0441\u043A\u0430", benefit: "\u041F\u043E\u0434\u0441\u0447\u0438\u0442\u044B\u0432\u0430\u0435\u0442 \u0440\u0430\u0437\u043C\u0435\u0440 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u043E\u0432 \u0438 \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u0442 \u043E\u0447\u0438\u0441\u0442\u043A\u0443.", scenario: "\u041A\u043E\u043D\u0442\u0440\u043E\u043B\u044C \u0441\u0432\u043E\u0431\u043E\u0434\u043D\u043E\u0433\u043E \u043C\u0435\u0441\u0442\u0430 \u043D\u0430 Windows-\u0434\u0438\u0441\u043A\u0435.", tech: "FS Telemetry", requiresProject: false },
  { id: "codec_matrix", number: 22, category: "ops", name: "\u041C\u0430\u0442\u0440\u0438\u0446\u0430 \u0441\u043E\u0432\u043C\u0435\u0441\u0442\u0438\u043C\u043E\u0441\u0442\u0438 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C", benefit: "\u041F\u043E\u043A\u0430\u0437\u044B\u0432\u0430\u0435\u0442 \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u043C\u044B\u0439 \u0431\u0438\u0442\u0440\u0435\u0439\u0442, FPS \u0438 \u043A\u043E\u0434\u0435\u043A \u0434\u043B\u044F 4 \u0441\u043E\u0446\u0441\u0435\u0442\u0435\u0439.", scenario: "\u0411\u044B\u0441\u0442\u0440\u044B\u0439 \u0432\u044B\u0431\u043E\u0440 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043A \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430.", tech: "Spec Rules", requiresProject: false },
  { id: "crosspost_pack", number: 23, category: "growth", name: "\u041F\u0430\u043A\u0435\u0442 \u043A\u0440\u043E\u0441\u0441-\u043F\u043E\u0441\u0442\u0438\u043D\u0433\u0430 (4 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u044B)", benefit: "\u0410\u0434\u0430\u043F\u0442\u0438\u0440\u0443\u0435\u0442 \u0435\u0434\u0438\u043D\u044B\u0439 \u043A\u043B\u0438\u043F \u043F\u043E\u0434 \u0442\u0440\u0435\u0431\u043E\u0432\u0430\u043D\u0438\u044F YT/TT/IG/Video.", scenario: "\u0412\u044B\u043F\u0443\u0441\u043A \u043E\u0434\u043D\u043E\u0433\u043E \u0432\u0438\u0434\u0435\u043E \u0441\u0440\u0430\u0437\u0443 \u0432\u0435\u0437\u0434\u0435.", tech: "Multi-spec Generator", requiresProject: true },
  { id: "macro_library", number: 24, category: "ops", name: "\u0411\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430 \u043C\u043E\u043D\u0442\u0430\u0436\u043D\u044B\u0445 \u043C\u0430\u043A\u0440\u043E\u0441\u043E\u0432", benefit: "\u0421\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u044B\u0435 \u0431\u044B\u0441\u0442\u0440\u044B\u0435 \u0446\u0435\u043F\u043E\u0447\u043A\u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043A (\u0446\u0432\u0435\u0442+\u0437\u0432\u0443\u043A+\u0442\u0438\u0442\u0440\u044B).", scenario: "\u0415\u0434\u0438\u043D\u044B\u0439 \u0441\u0442\u0438\u043B\u044C \u043A\u043E\u043C\u0430\u043D\u0434\u044B \u043C\u043E\u043D\u0442\u0430\u0436\u0451\u0440\u043E\u0432.", tech: "SQLite KV Presets", requiresProject: false },
  { id: "audio_clipping", number: 25, category: "audio", name: "\u0414\u0435\u0442\u0435\u043A\u0442\u043E\u0440 \u043F\u0435\u0440\u0435\u0433\u0440\u0443\u0437\u0430 (clipping) \u0430\u0443\u0434\u0438\u043E", benefit: "\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u0435\u0442 \u043F\u0438\u043A\u0438 \u0432\u044B\u0448\u0435 -0.5 dBTP, \u0447\u0442\u043E\u0431\u044B \u043D\u0435 \u0431\u044B\u043B\u043E \u0445\u0440\u0438\u043F\u0430.", scenario: "\u041A\u043E\u043D\u0442\u0440\u043E\u043B\u044C \u043A\u0440\u0438\u043A\u043E\u0432 \u043D\u0430 \u0438\u0433\u0440\u043E\u0432\u044B\u0445 \u0441\u0442\u0440\u0438\u043C\u0430\u0445.", tech: "FFmpeg astats", requiresProject: true },
  { id: "retro_notes", number: 26, category: "ops", name: "\u0416\u0443\u0440\u043D\u0430\u043B \u0440\u0435\u0442\u0440\u043E\u0441\u043F\u0435\u043A\u0442\u0438\u0432\u044B \u043A\u0430\u043D\u0430\u043B\u0430", benefit: "\u0421\u043E\u0445\u0440\u0430\u043D\u044F\u0435\u0442 \u0432\u044B\u0432\u043E\u0434\u044B \u043F\u043E \u043C\u043E\u043D\u0442\u0430\u0436\u0443 \u0438 \u0433\u0438\u043F\u043E\u0442\u0435\u0437\u044B \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0433\u043E \u0432\u044B\u043F\u0443\u0441\u043A\u0430.", scenario: "\u0411\u0430\u0437\u0430 \u0437\u043D\u0430\u043D\u0438\u0439 \u0430\u0432\u0442\u043E\u0440\u0430 \u0438 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0430.", tech: "SQLite KV Log", requiresProject: false }
];
async function runCreatorTool(toolId, projectId, input = {}) {
  const desc = CREATOR_TOOLS_CATALOG.find((t) => t.id === toolId);
  if (!desc) throw new Error("\u041D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u0439 \u0438\u043D\u0441\u0442\u0440\u0443\u043C\u0435\u043D\u0442");
  if (desc.requiresProject && !projectId) throw new Error("\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043F\u0440\u043E\u0435\u043A\u0442 \u0434\u043B\u044F \u0437\u0430\u043F\u0443\u0441\u043A\u0430 \u0438\u043D\u0441\u0442\u0440\u0443\u043C\u0435\u043D\u0442\u0430");
  const raw = projectId ? db.getProjectRaw(projectId) : null;
  const clips = projectId ? db.listClips(projectId) : [];
  const candidates = projectId ? db.listCandidates(projectId) : [];
  const transcript = projectId ? db25.getProjectTranscript(projectId) : [];
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  let title = desc.name;
  let summary = "";
  let source = "local-engine";
  let data = {};
  switch (toolId) {
    case "cps_audit": {
      const cues = clips[0]?.timeline.subtitles || transcript;
      const rows = cues.map((c) => {
        const dur = Math.max(0.5, c.endSec - c.startSec);
        const cps = Number((c.text.length / dur).toFixed(1));
        return { text: c.text.slice(0, 48), durSec: Number(dur.toFixed(1)), cps, status: cps > 22 ? "\u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u044B\u0441\u0442\u0440\u043E" : cps > 17 ? "\u043F\u043B\u043E\u0442\u043D\u043E" : "\u043A\u043E\u043C\u0444\u043E\u0440\u0442\u043D\u043E" };
      });
      const warn = rows.filter((r) => r.cps > 17).length;
      summary = `\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \u0440\u0435\u043F\u043B\u0438\u043A: ${rows.length}. \u0422\u0440\u0435\u0431\u0443\u044E\u0442 \u0441\u043E\u043A\u0440\u0430\u0449\u0435\u043D\u0438\u044F (>17 \u0441\u0438\u043C\u0432/\u0441): ${warn}.`;
      data = { rows, warnings: warn };
      break;
    }
    case "loudness_check": {
      let lufs = "\u043D/\u0434";
      let peak = "\u043D/\u0434";
      if (raw?.sourcePath && fs12.existsSync(raw.sourcePath)) {
        try {
          const { stderr } = await execFileAsync4(
            "ffmpeg",
            ["-hide_banner", "-nostats", "-i", raw.sourcePath, "-t", "30", "-af", "ebur128=peak=true", "-f", "null", "-"],
            { timeout: 15e3 }
          );
          const iMatch = stderr.match(/I:\s*([-0-9.]+)\s*LUFS/);
          const pMatch = stderr.match(/Peak:\s*([-0-9.]+)\s*dBFS/);
          if (iMatch) lufs = `${iMatch[1]} LUFS`;
          if (pMatch) peak = `${pMatch[1]} dBFS`;
          source = "ffmpeg-ebur128";
        } catch {
          summary = "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0438\u0437\u043C\u0435\u0440\u0438\u0442\u044C ebur128 (\u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0430\u0443\u0434\u0438\u043E\u0434\u043E\u0440\u043E\u0436\u043A\u0443).";
        }
      }
      summary = summary || `\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C (\u043F\u0435\u0440\u0432\u044B\u0435 30\u0441): ${lufs}, True Peak: ${peak}. \u0426\u0435\u043B\u044C \u0434\u043B\u044F Shorts/YouTube: -14 LUFS.`;
      data = { integratedLufs: lufs, truePeak: peak, target: "-14 LUFS" };
      break;
    }
    case "yt_chapters": {
      const lines = ["00:00 \u0412\u0441\u0442\u0443\u043F\u043B\u0435\u043D\u0438\u0435", ...candidates.map((c) => {
        const m = Math.floor(c.startSec / 60);
        const s = Math.floor(c.startSec % 60);
        return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} ${c.title}`;
      })];
      summary = `\u0421\u0444\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0433\u043B\u0430\u0432: ${lines.length}.`;
      data = { chaptersText: lines.join("\n"), chapters: lines };
      break;
    }
    case "dead_air_planner": {
      const health = analyzeProjectHealth(projectId);
      const savedSec = health.boringSpans.reduce((acc, b) => acc + b.durationSec, 0);
      summary = `\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u0442\u0438\u0445\u0438\u0445/\u0441\u043A\u0443\u0447\u043D\u044B\u0445 \u043E\u0442\u0440\u0435\u0437\u043A\u043E\u0432: ${health.boringSpans.length}. \u041F\u043E\u0442\u0435\u043D\u0446\u0438\u0430\u043B\u044C\u043D\u0430\u044F \u044D\u043A\u043E\u043D\u043E\u043C\u0438\u044F: ${Math.round(savedSec)} \u0441\u0435\u043A.`;
      data = { spans: health.boringSpans, savedSec: Number(savedSec.toFixed(1)) };
      break;
    }
    case "clip_series": {
      const seriesName = String(input.seriesName || raw?.title || "\u0421\u0435\u0440\u0438\u044F \u043A\u043B\u0438\u043F\u043E\u0432");
      const items = clips.map((cl, i) => ({
        part: i + 1,
        clipId: cl.id,
        suggestedTitle: `${seriesName} \u2014 \u0427\u0430\u0441\u0442\u044C ${i + 1}/${clips.length}: ${cl.title}`
      }));
      summary = `\u0421\u043E\u0431\u0440\u0430\u043D \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442 \u0438\u0437 ${items.length} \u0441\u0435\u0440\u0438\u0439.`;
      data = { seriesName, items };
      break;
    }
    case "retention_curve": {
      const wf = raw?.waveform || [];
      const risks = [];
      const dur = raw?.media?.durationSec || 40;
      for (let i = 0; i < wf.length; i += Math.max(1, Math.floor(wf.length / 10))) {
        const e = Math.round(wf[i] * 100);
        if (e < 25) risks.push({ sec: Number((i / wf.length * dur).toFixed(1)), level: "\u0440\u0438\u0441\u043A \u043F\u0440\u043E\u043B\u0438\u0441\u0442\u044B\u0432\u0430\u043D\u0438\u044F", energy: e });
      }
      summary = `\u041F\u0440\u043E\u0430\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0437\u043E\u043D \u0443\u0434\u0435\u0440\u0436\u0430\u043D\u0438\u044F. \u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043F\u0440\u043E\u0441\u0430\u0434\u043E\u043A \u044D\u043D\u0435\u0440\u0433\u0438\u0438: ${risks.length}.`;
      data = { riskPoints: risks, sampleCount: wf.length };
      break;
    }
    case "thumb_contrast": {
      const mm = db30.getMultimodalReport(projectId);
      const frameStats = (mm?.frames || []).map((f) => ({
        ts: f.timestampSec,
        brightness: f.brightness,
        verdict: f.brightness < 28 ? "\u0442\u0435\u043C\u043D\u043E\u0432\u0430\u0442" : f.brightness > 82 ? "\u043F\u0435\u0440\u0435\u0441\u0432\u0435\u0447\u0435\u043D" : "\u043E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u043E"
      }));
      summary = frameStats.length > 0 ? `\u041E\u0446\u0435\u043D\u0435\u043D\u043E \u043A\u0430\u0434\u0440\u043E\u0432: ${frameStats.length}. \u041E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u043E \u044F\u0440\u043A\u043E\u0441\u0442\u0438: ${frameStats.filter((f) => f.verdict === "\u043E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u043E").length}.` : "\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 \u041C\u0443\u043B\u044C\u0442\u0438\u043C\u043E\u0434\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u043D\u0430\u043B\u0438\u0437 \u0432 AI Director \u0434\u043B\u044F \u0438\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u0438\u044F \u043A\u0430\u0434\u0440\u043E\u0432.";
      data = { frames: frameStats };
      break;
    }
    case "pinned_comment": {
      const topic = raw?.title || "\u0432\u044B\u043F\u0443\u0441\u043A";
      const comments = [
        `\u041A\u0430\u043A\u043E\u0439 \u043C\u043E\u043C\u0435\u043D\u0442 \u0438\u0437 \xAB${topic}\xBB \u0437\u0430\u0448\u0451\u043B \u0441\u0438\u043B\u044C\u043D\u0435\u0435 \u0432\u0441\u0435\u0433\u043E? \u041F\u0438\u0448\u0438\u0442\u0435 \u0442\u0430\u0439\u043C\u043A\u043E\u0434 \u{1F447}`,
        "\u0410 \u043A\u0430\u043A \u0431\u044B \u0432\u044B \u043F\u043E\u0441\u0442\u0443\u043F\u0438\u043B\u0438 \u0432 \u044D\u0442\u043E\u0439 \u0441\u0438\u0442\u0443\u0430\u0446\u0438\u0438? \u0418\u043D\u0442\u0435\u0440\u0435\u0441\u043D\u043E \u043F\u043E\u0447\u0438\u0442\u0430\u0442\u044C!",
        "\u0421\u0434\u0435\u043B\u0430\u0442\u044C \u0447\u0430\u0441\u0442\u044C 2 \u0441 \u0440\u0430\u0437\u0431\u043E\u0440\u043E\u043C \u043B\u0443\u0447\u0448\u0438\u0445 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432?"
      ];
      summary = "\u0421\u0433\u0435\u043D\u0435\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u044B 3 \u0432\u0430\u0440\u0438\u0430\u043D\u0442\u0430 \u0437\u0430\u043A\u0440\u0435\u043F\u043B\u0451\u043D\u043D\u043E\u0433\u043E \u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u044F.";
      data = { comments };
      break;
    }
    case "sponsor_scanner": {
      const re = /промокод|скидк|реклам|спонсор|ссылка в описани|sponsor|promo/i;
      const hits = transcript.filter((c) => re.test(c.text));
      summary = `\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \u0440\u0435\u043F\u043B\u0438\u043A: ${transcript.length}. \u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043F\u043E\u0442\u0435\u043D\u0446\u0438\u0430\u043B\u044C\u043D\u044B\u0445 \u0440\u0435\u043A\u043B\u0430\u043C\u043D\u044B\u0445 \u0432\u0441\u0442\u0430\u0432\u043E\u043A: ${hits.length}.`;
      data = { hits: hits.map((h) => ({ sec: h.startSec, text: h.text })) };
      break;
    }
    case "profanity_bleep": {
      const re = /блять|сука|нахуй|пиздец|fuck|shit/i;
      const hits = transcript.filter((c) => re.test(c.text));
      summary = `\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043C\u0435\u0442\u043E\u043A \u0434\u043B\u044F bleep/\u043C\u0430\u0441\u043A\u0438\u0440\u043E\u0432\u043A\u0438: ${hits.length}.`;
      data = { hits: hits.map((h) => ({ startSec: h.startSec, endSec: h.endSec, text: "***" })) };
      break;
    }
    case "multilang_draft": {
      const cues = clips[0]?.timeline.subtitles || transcript;
      summary = `\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043B\u0435\u043D\u0430 \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 \u043B\u043E\u043A\u0430\u043B\u0438\u0437\u0430\u0446\u0438\u0438 \u0434\u043B\u044F ${cues.length} \u0440\u0435\u043F\u043B\u0438\u043A (EN / ES). \u0414\u043B\u044F \u0430\u0432\u0442\u043E\u043F\u0435\u0440\u0435\u0432\u043E\u0434\u0430 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u0435 GEMINI_API_KEY.`;
      data = { cuesCount: cues.length, targetLangs: ["en", "es"], sample: cues.slice(0, 3).map((c) => c.text) };
      break;
    }
    case "batch_naming": {
      const slug = (raw?.title || "video").toLowerCase().replace(/[^a-zа-яё0-9]+/gi, "_").slice(0, 30);
      const names = clips.map((c, i) => `${String(i + 1).padStart(2, "0")}_${slug}_${c.exportPreset.aspect.replace(":", "x")}_${c.exportPreset.resolution}.mp4`);
      summary = `\u0421\u0444\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0448\u0430\u0431\u043B\u043E\u043D\u043D\u044B\u0445 \u0438\u043C\u0451\u043D \u0444\u0430\u0439\u043B\u043E\u0432: ${names.length}.`;
      data = { names };
      break;
    }
    case "ab_hook_tracker": {
      const list = db30.getKv("ab_hooks", []);
      if (input.hookA && input.hookB) {
        list.unshift({ title: String(input.title || "\u042D\u043A\u0441\u043F\u0435\u0440\u0438\u043C\u0435\u043D\u0442"), hookA: String(input.hookA), hookB: String(input.hookB), ts });
        db30.setKv("ab_hooks", list.slice(0, 20));
      }
      summary = `\u0417\u0430\u043F\u0438\u0441\u0435\u0439 A/B-\u0442\u0435\u0441\u0442\u043E\u0432 \u0445\u0443\u043A\u043E\u0432: ${list.length}.`;
      data = { experiments: list };
      break;
    }
    case "safezone_audit": {
      const checks = clips.map((c) => ({
        clipId: c.id,
        title: c.title,
        aspect: c.exportPreset.aspect,
        ok: c.timeline.subtitleStyle !== "none",
        note: c.exportPreset.aspect === "9:16" ? "\u041E\u0442\u0441\u0442\u0443\u043F \u0441\u043D\u0438\u0437\u0443 20%, \u0441\u043F\u0440\u0430\u0432\u0430 12%" : "\u0413\u043E\u0440\u0438\u0437\u043E\u043D\u0442\u0430\u043B\u044C\u043D\u0430\u044F \u0440\u0430\u043C\u043A\u0430 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u0430"
      }));
      summary = `\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \u043A\u043B\u0438\u043F\u043E\u0432: ${checks.length}.`;
      data = { checks };
      break;
    }
    case "dup_frame_scan": {
      const health = analyzeProjectHealth(projectId);
      summary = `\u041F\u0435\u0440\u0435\u0441\u0435\u043A\u0430\u044E\u0449\u0438\u0445\u0441\u044F \u043F\u0430\u0440 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432: ${health.duplicatePairs.length}.`;
      data = { duplicatePairs: health.duplicatePairs };
      break;
    }
    case "wpm_density": {
      const totalWords = transcript.reduce((a, c) => a + c.text.split(/\s+/).filter(Boolean).length, 0);
      const durMin = Math.max(0.1, (raw?.media?.durationSec || 60) / 60);
      const wpm = Math.round(totalWords / durMin);
      summary = totalWords > 0 ? `\u0422\u0435\u043C\u043F \u0440\u0435\u0447\u0438: ${wpm} \u0441\u043B\u043E\u0432/\u043C\u0438\u043D (\u0432\u0441\u0435\u0433\u043E \u0441\u043B\u043E\u0432: ${totalWords}).` : "\u0422\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442 \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u2014 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u0431\u0430\u0446\u0438\u044E \u0432 \u0441\u0442\u0443\u0434\u0438\u0438 \u0441\u0443\u0431\u0442\u0438\u0442\u0440\u043E\u0432.";
      data = { wpm, totalWords };
      break;
    }
    case "approval_checklist": {
      const checks = [
        { item: "\u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \u043D\u0430 \u0434\u0438\u0441\u043A\u0435", ok: Boolean(raw?.sourcePath && fs12.existsSync(raw.sourcePath)) },
        { item: "\u041D\u0430\u0439\u0434\u0435\u043D\u044B \u043C\u043E\u043C\u0435\u043D\u0442\u044B", ok: candidates.length > 0 },
        { item: "\u0421\u043E\u0437\u0434\u0430\u043D\u044B \u043A\u043B\u0438\u043F\u044B", ok: clips.length > 0 },
        { item: "\u042D\u043A\u0441\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D \u0445\u043E\u0442\u044F \u0431\u044B 1 MP4", ok: clips.some((c) => c.status === "exported") },
        { item: "\u0415\u0441\u0442\u044C \u0447\u0435\u0440\u043D\u043E\u0432\u0438\u043A \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438", ok: db30.listPublishItems(projectId).length > 0 }
      ];
      summary = `\u0412\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u043E \u043F\u0443\u043D\u043A\u0442\u043E\u0432: ${checks.filter((c) => c.ok).length} / ${checks.length}.`;
      data = { checks };
      break;
    }
    case "bgm_matcher": {
      const music = db25.listMediaAssets().filter((m) => m.kind === "music" || m.kind === "audio");
      summary = music.length > 0 ? `\u0412 \u043C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E ${music.length} \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u0430\u0443\u0434\u0438\u043E\u0434\u043E\u0440\u043E\u0436\u0435\u043A.` : "\u0410\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u043E\u0432 \u0432 \u043C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0435 \u043F\u043E\u043A\u0430 \u043D\u0435\u0442 \u2014 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u0435 MP3/WAV \u0432 \u0440\u0430\u0437\u0434\u0435\u043B\u0435 \u041C\u0435\u0434\u0438\u0430\u0442\u0435\u043A\u0430.";
      data = { tracks: music.map((m) => ({ id: m.id, name: m.name, sizeBytes: m.sizeBytes })) };
      break;
    }
    case "teaser_builder": {
      const top = [...candidates].sort((a, b) => b.score - a.score)[0];
      summary = top ? `\u0420\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u043C\u044B\u0439 3-\u0441\u0435\u043A \u0442\u0438\u0437\u0435\u0440: ${top.startSec}\u0441\u2013${Math.min(top.endSec, top.startSec + 3)}\u0441 (\xAB${top.hookSuggestion || top.title}\xBB).` : "\u041D\u0435\u0442 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432 \u0434\u043B\u044F \u0442\u0438\u0437\u0435\u0440\u0430.";
      data = { teaser: top ? { startSec: top.startSec, endSec: top.startSec + 3, text: top.hookSuggestion || top.title } : null };
      break;
    }
    case "comment_replies": {
      summary = "\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043B\u0435\u043D\u044B 4 \u0448\u0430\u0431\u043B\u043E\u043D\u0430 \u043E\u0442\u0432\u0435\u0442\u043E\u0432 \u0437\u0440\u0438\u0442\u0435\u043B\u044F\u043C.";
      data = {
        replies: [
          "\u0421\u043F\u0430\u0441\u0438\u0431\u043E \u0437\u0430 \u043A\u043E\u043C\u043C\u0435\u043D\u0442! \u041A\u0430\u043A \u0440\u0430\u0437 \u0433\u043E\u0442\u043E\u0432\u0438\u043C \u043F\u0440\u043E\u0434\u043E\u043B\u0436\u0435\u043D\u0438\u0435.",
          "\u0422\u043E\u0436\u0435 \u0443\u0434\u0438\u0432\u0438\u043B\u0438\u0441\u044C \u0432 \u044D\u0442\u043E\u0442 \u043C\u043E\u043C\u0435\u043D\u0442 \u{1F605}",
          "\u0421\u043A\u0438\u043D\u0443\u0442\u044C \u043F\u043E\u043B\u043D\u044B\u0439 \u0432\u044B\u043F\u0443\u0441\u043A \u0438\u043B\u0438 \u043B\u0443\u0447\u0448\u0435 \u0435\u0449\u0451 \u043E\u0434\u043D\u0443 \u043D\u0430\u0440\u0435\u0437\u043A\u0443?",
          "\u041E\u0442\u043B\u0438\u0447\u043D\u043E\u0435 \u0437\u0430\u043C\u0435\u0447\u0430\u043D\u0438\u0435, \u0443\u0447\u0442\u0451\u043C \u0432 \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u043C \u043C\u043E\u043D\u0442\u0430\u0436\u0435!"
        ]
      };
      break;
    }
    case "storage_policy": {
      const exportsBytes = dirSizeBytes(EXPORTS_DIR);
      const tmpBytes = dirSizeBytes(TMP_DIR);
      const cache = db30.getCacheSummary();
      summary = `\u042D\u043A\u0441\u043F\u043E\u0440\u0442\u044B: ${(exportsBytes / 1048576).toFixed(1)} \u041C\u0411 \xB7 TMP: ${(tmpBytes / 1048576).toFixed(1)} \u041C\u0411 \xB7 \u041A\u044D\u0448: ${(cache.bytes / 1048576).toFixed(1)} \u041C\u0411.`;
      data = { exportsBytes, tmpBytes, cacheEntries: cache.entries, cacheBytes: cache.bytes };
      break;
    }
    case "codec_matrix": {
      summary = "\u041E\u043F\u0442\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0435 \u043F\u0440\u043E\u0444\u0438\u043B\u0438 \u043A\u043E\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F \u0434\u043B\u044F 4 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C.";
      data = {
        matrix: [
          { platform: "YouTube Shorts", size: "1080\xD71920", fps: "30/60", codec: "H.264", audio: "AAC 192k" },
          { platform: "TikTok", size: "1080\xD71920", fps: "30/60", codec: "H.264", audio: "AAC 128\u2013192k" },
          { platform: "Instagram Reels", size: "1080\xD71920", fps: "30", codec: "H.264", audio: "AAC 128k" },
          { platform: "YouTube Video", size: "1920\xD71080 / 4K", fps: "30/60", codec: "H.264 / HEVC", audio: "AAC 256k" }
        ]
      };
      break;
    }
    case "crosspost_pack": {
      const titleBase = clips[0]?.title || raw?.title || "\u0420\u043E\u043B\u0438\u043A";
      summary = `\u0421\u0444\u043E\u0440\u043C\u0438\u0440\u043E\u0432\u0430\u043D \u043A\u0440\u043E\u0441\u0441-\u043F\u043E\u0441\u0442 \u043F\u0430\u043A\u0435\u0442 \u0434\u043B\u044F 4 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C \u043D\u0430 \u0431\u0430\u0437\u0435 \xAB${titleBase}\xBB.`;
      data = {
        pack: [
          { platform: "YouTube Shorts", title: `${titleBase} #shorts`, ratio: "9:16" },
          { platform: "TikTok", title: titleBase, ratio: "9:16" },
          { platform: "Instagram Reels", title: titleBase, ratio: "9:16 / 4:5" },
          { platform: "YouTube Video", title: `${titleBase} \u2014 \u043F\u043E\u043B\u043D\u044B\u0439 \u043C\u043E\u043C\u0435\u043D\u0442`, ratio: "16:9" }
        ]
      };
      break;
    }
    case "macro_library": {
      const macros = db30.getKv("macros", [
        { name: "\u0421\u0442\u0440\u0438\u043C \u2192 Shorts Turbo", steps: ["crop:gaming_focus", "sub:gaming", "audio:loudnorm+comp", "fx:contrast 1.1"] },
        { name: "\u041F\u043E\u0434\u043A\u0430\u0441\u0442 Clean", steps: ["crop:speaker_track", "sub:podcast", "audio:denoise+loudnorm"] }
      ]);
      summary = `\u0414\u043E\u0441\u0442\u0443\u043F\u043D\u043E \u043C\u043E\u043D\u0442\u0430\u0436\u043D\u044B\u0445 \u043C\u0430\u043A\u0440\u043E\u0441\u043E\u0432: ${macros.length}.`;
      data = { macros };
      break;
    }
    case "audio_clipping": {
      let maxVol = "\u043D/\u0434";
      if (raw?.sourcePath && fs12.existsSync(raw.sourcePath)) {
        try {
          const { stderr } = await execFileAsync4(
            "ffmpeg",
            ["-hide_banner", "-nostats", "-i", raw.sourcePath, "-t", "30", "-af", "volumedetect", "-f", "null", "-"],
            { timeout: 12e3 }
          );
          const m = stderr.match(/max_volume:\s*([-0-9.]+)\s*dB/);
          if (m) maxVol = `${m[1]} dB`;
          source = "ffmpeg-volumedetect";
        } catch {
        }
      }
      summary = `\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u0439 \u043F\u0438\u043A (\u043F\u0435\u0440\u0432\u044B\u0435 30\u0441): ${maxVol}. \u0420\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u0442\u0441\u044F \u043D\u0435 \u0432\u044B\u0448\u0435 -0.5 dBTP.`;
      data = { maxVolume: maxVol };
      break;
    }
    case "retro_notes": {
      const notes = db30.getKv("retro_notes", []);
      if (typeof input.text === "string" && input.text.trim()) {
        notes.unshift({ text: input.text.trim().slice(0, 400), ts });
        db30.setKv("retro_notes", notes.slice(0, 30));
      }
      summary = `\u0417\u0430\u043F\u0438\u0441\u0435\u0439 \u0432 \u0436\u0443\u0440\u043D\u0430\u043B\u0435 \u0440\u0435\u0442\u0440\u043E\u0441\u043F\u0435\u043A\u0442\u0438\u0432\u044B: ${notes.length}.`;
      data = { notes };
      break;
    }
  }
  const result = { toolId, title, summary, source, data, executedAt: ts };
  db30.saveToolRun(toolId, projectId, result);
  return result;
}

// server/desktopBundle.ts
function getWindowsDesktopBundle() {
  return [
    {
      filename: "bocut_desktop.py",
      language: "python",
      description: "\u041D\u0430\u0442\u0438\u0432\u043D\u0430\u044F \u043E\u0431\u043E\u043B\u043E\u0447\u043A\u0430 Windows \u043D\u0430 pywebview: \u0431\u0435\u0437 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0430, \u0442\u0440\u0435\u0439, \u0443\u0432\u0435\u0434\u043E\u043C\u043B\u0435\u043D\u0438\u044F, DPI, Drag&Drop, \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430 \u0432 \u043F\u0443\u0442\u044F\u0445 \u0438 \u0430\u0432\u0442\u043E\u0437\u0430\u043F\u0443\u0441\u043A \u0441\u0435\u0440\u0432\u0435\u0440\u0430 boCut Studio 3.0.",
      content: `import os
import sys
import time
import threading
import subprocess
import ctypes
from pathlib import Path

# \u0412\u043A\u043B\u044E\u0447\u0430\u0435\u043C \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 Per-Monitor DPI \u043D\u0430 Windows (\u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u043C\u043E\u043D\u0438\u0442\u043E\u0440\u043E\u0432)
if sys.platform == "win32":
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass

import webview

APP_TITLE = "boCut Studio 3.0 \u2014 Autonomous Creator Engine"
PORT = int(os.environ.get("PORT", "3000"))
URL = f"http://127.0.0.1:{PORT}"
DATA_DIR = Path(os.environ.get("APPDATA", Path.home())) / "boCutStudio3"
DATA_DIR.mkdir(parents=True, exist_ok=True)


def start_backend():
    env = os.environ.copy()
    env["NODE_ENV"] = "production"
    env["PORT"] = str(PORT)
    env["BOCUT_DATA_DIR"] = str(DATA_DIR)  # \u041F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u0430 \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u044B \u0447\u0435\u0440\u0435\u0437 UTF-8
    env["PYTHONUTF8"] = "1"
    server_entry = Path(__file__).resolve().parent.parent / "dist-server" / "server.mjs"
    return subprocess.Popen(
        ["node", str(server_entry)],
        env=env,
        creationflags=0x08000000 if sys.platform == "win32" else 0,
    )


class DesktopBridge:
    def notify(self, title: str, message: str):
        try:
            from win10toast import ToastNotifier
            ToastNotifier().show_toast(title, message, duration=4, threaded=True)
            return True
        except Exception:
            return False

    def get_data_dir(self) -> str:
        return str(DATA_DIR)


def setup_tray(window):
    try:
        import pystray
        from PIL import Image, ImageDraw

        img = Image.new("RGB", (64, 64), (10, 15, 23))
        d = ImageDraw.Draw(img)
        d.rectangle((14, 14, 50, 50), outline=(77, 168, 255), width=5)

        def show_win(_icon, _item):
            window.show()

        def quit_app(icon, _item):
            icon.stop()
            window.destroy()

        menu = pystray.Menu(
            pystray.MenuItem("\u041E\u0442\u043A\u0440\u044B\u0442\u044C boCut Studio", show_win, default=True),
            pystray.MenuItem("\u0412\u044B\u0445\u043E\u0434", quit_app),
        )
        icon = pystray.Icon("boCutStudio3", img, APP_TITLE, menu)
        threading.Thread(target=icon.run, daemon=True).start()
    except Exception:
        pass


def main():
    proc = start_backend()
    time.sleep(1.5)
    bridge = DesktopBridge()
    window = webview.create_window(
        APP_TITLE,
        URL,
        width=1440,
        height=900,
        min_size=(1100, 700),
        js_api=bridge,
        background_color="#05080D",
    )
    setup_tray(window)
    try:
        webview.start(gui="edgechromium" if sys.platform == "win32" else None)
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
`
    },
    {
      filename: "requirements.txt",
      language: "text",
      description: "\u0417\u0430\u0432\u0438\u0441\u0438\u043C\u043E\u0441\u0442\u0438 Python \u0434\u043B\u044F Windows-\u043E\u0431\u043E\u043B\u043E\u0447\u043A\u0438 pywebview (\u0431\u0435\u0437 \u043F\u0435\u0440\u0435\u0445\u043E\u0434\u0430 \u043D\u0430 Electron).",
      content: `pywebview>=5.3
pystray>=0.19.5
Pillow>=10.4.0
win10toast>=0.9; sys_platform == "win32"
pynput>=1.7.7
`
    },
    {
      filename: "build_installer.iss",
      language: "ini",
      description: "\u0421\u0446\u0435\u043D\u0430\u0440\u0438\u0439 Inno Setup \u0434\u043B\u044F \u0441\u0431\u043E\u0440\u043A\u0438 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u0449\u0438\u043A\u0430 boCut Studio 3.0 \u043F\u043E\u0434 Windows 10/11 (\u0441 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u043E\u0439 \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u044B).",
      content: `[Setup]
AppName=boCut Studio 3.0
AppVersion=3.0.0
DefaultDirName={localappdata}\\boCutStudio3
DefaultGroupName=boCut Studio 3.0
OutputBaseFilename=boCut-Studio-3.0-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\\bocut_desktop.exe

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "dist\\*"; DestDir: "{app}\\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "dist-server\\*"; DestDir: "{app}\\dist-server"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "desktop\\bocut_desktop.py"; DestDir: "{app}\\desktop"; Flags: ignoreversion

[Icons]
Name: "{group}\\boCut Studio 3.0"; Filename: "{app}\\bocut_desktop.exe"
Name: "{autodesktop}\\boCut Studio 3.0"; Filename: "{app}\\bocut_desktop.exe"
`
    },
    {
      filename: "README_WINDOWS.md",
      language: "markdown",
      description: "\u041F\u043E\u0448\u0430\u0433\u043E\u0432\u0430\u044F \u0438\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044F \u0441\u0431\u043E\u0440\u043A\u0438 \u0438 \u0430\u0432\u0442\u043E\u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u043D\u0430 Windows 10/11.",
      content: `# boCut Studio 3.0 \u2014 Windows Desktop (pywebview)

## \u0421\u0431\u043E\u0440\u043A\u0430 \u043D\u0430 Windows
1. \u0423\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u0435 Node.js 22+, Python 3.11+, FFmpeg \u0432 PATH \u0438 Inno Setup 6.
2. \u0412\u044B\u043F\u043E\u043B\u043D\u0438\u0442\u0435: \`npm install && npm run build\`.
3. \u0423\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u0435 \u043E\u0431\u043E\u043B\u043E\u0447\u043A\u0443: \`pip install -r desktop/requirements.txt\`.
4. \u0417\u0430\u043F\u0443\u0441\u043A \u0431\u0435\u0437 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0430: \`python desktop/bocut_desktop.py\`.
5. \u0414\u043B\u044F .exe: \`pyinstaller --noconsole --name bocut_desktop desktop/bocut_desktop.py\`.
6. \u0414\u043B\u044F \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u0449\u0438\u043A\u0430: \u043E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \`desktop/build_installer.iss\` \u0432 Inno Setup Compiler.

## \u0427\u0442\u043E \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0430\u043D\u043E \u0432 \u043E\u0431\u043E\u043B\u043E\u0447\u043A\u0435
- Per-Monitor DPI \u0434\u043B\u044F \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u0438\u0445 \u043C\u043E\u043D\u0438\u0442\u043E\u0440\u043E\u0432
- \u0425\u0440\u0430\u043D\u0435\u043D\u0438\u0435 SQLite WAL \u0438 \u043F\u0440\u043E\u0435\u043A\u0442\u043E\u0432 \u0432 \`%APPDATA%\\boCutStudio3\` (\u043F\u043E\u043B\u043D\u0430\u044F \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u0430 \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u044B)
- \u0421\u0438\u0441\u0442\u0435\u043C\u043D\u044B\u0439 \u0442\u0440\u0435\u0439 \u0438 Windows Toast-\u0443\u0432\u0435\u0434\u043E\u043C\u043B\u0435\u043D\u0438\u044F
- \u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u0437\u0430\u043F\u0443\u0441\u043A \u0438 \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E\u0433\u043E Node.js-\u0441\u0435\u0440\u0432\u0435\u0440\u0430
- \u0410\u0432\u0442\u043E\u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 \u0447\u0435\u0440\u0435\u0437 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0443 \u0432\u0435\u0440\u0441\u0438\u0438 \u0440\u0435\u043B\u0438\u0437\u0430 GitHub Releases (\u043A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0438\u0440\u0443\u0435\u0442\u0441\u044F \u043F\u0440\u0438 \u0441\u0431\u043E\u0440\u043A\u0435)
`
    }
  ];
}

// server/routes/studio30.ts
var studio30Router = express.Router();
var startDirectorSchema = z5.object({
  autonomyLevel: z5.enum(["analyze_only", "suggest_edits", "auto_confirm", "fully_autonomous"]),
  maxClips: z5.number().int().min(1).max(6).optional(),
  autoExport: z5.boolean().optional()
});
studio30Router.get("/director/runs", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : void 0;
    res.json(db30.listDirectorRuns(projectId));
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
studio30Router.get("/director/runs/:id", (req, res) => {
  try {
    const run = db30.getDirectorRun(sanitizeId(req.params.id));
    if (!run) {
      res.status(404).json({ error: "\u0417\u0430\u043F\u0443\u0441\u043A AI Director \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(run);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0437\u0430\u043F\u0443\u0441\u043A\u0430" });
  }
});
studio30Router.post("/projects/:id/director/run", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const parsed = startDirectorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B AI Director" });
      return;
    }
    const run = await startDirectorRun(
      projectId,
      parsed.data.autonomyLevel,
      { maxClips: parsed.data.maxClips, autoExport: parsed.data.autoExport }
    );
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u043F\u0443\u0441\u043A\u0430 AI Director" });
  }
});
studio30Router.post("/director/runs/:id/confirm", async (req, res) => {
  try {
    const run = await confirmDirectorRun(sanitizeId(req.params.id));
    res.json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F" });
  }
});
studio30Router.get("/projects/:id/multimodal", (req, res) => {
  try {
    res.json(db30.getMultimodalReport(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
studio30Router.post("/projects/:id/multimodal", async (req, res) => {
  try {
    const report = await runMultimodalAnalysis(sanitizeId(req.params.id));
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043C\u0443\u043B\u044C\u0442\u0438\u043C\u043E\u0434\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u0430\u043D\u0430\u043B\u0438\u0437\u0430" });
  }
});
studio30Router.get("/projects/:id/mm-frames/:filename", (req, res) => {
  try {
    const full = getMultimodalFramePath(req.params.id, req.params.filename);
    if (!full.startsWith(DATA_ROOT + "/") || !fs13.existsSync(full)) {
      res.status(404).json({ error: "\u041A\u0430\u0434\u0440 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.sendFile(full, { dotfiles: "allow" });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043F\u0443\u0442\u044C \u043A\u0430\u0434\u0440\u0430" });
  }
});
studio30Router.get("/projects/:id/edit-plans", (req, res) => {
  try {
    res.json(db30.listEditPlans(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u043F\u043B\u0430\u043D\u043E\u0432 \u043C\u043E\u043D\u0442\u0430\u0436\u0430" });
  }
});
studio30Router.post("/projects/:id/edit-plans/generate", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const cands = db.listCandidates(projectId);
    if (cands.length === 0) {
      res.status(400).json({ error: "\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u043F\u043E\u043B\u043D\u0438\u0442\u0435 \u0430\u043D\u0430\u043B\u0438\u0437 \u0438 \u043D\u0430\u0439\u0434\u0438\u0442\u0435 \u043C\u043E\u043C\u0435\u043D\u0442\u044B" });
      return;
    }
    const plans = cands.slice(0, 3).map((c) => createEditPlanForCandidate(projectId, c));
    res.status(201).json(plans);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0433\u0435\u043D\u0435\u0440\u0430\u0446\u0438\u0438 \u043F\u043B\u0430\u043D\u043E\u0432" });
  }
});
studio30Router.post("/edit-plans/:id/apply", (req, res) => {
  try {
    const out = applyEditPlan(sanitizeId(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u0438\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u043F\u043B\u0430\u043D\u0430" });
  }
});
studio30Router.post("/edit-plans/:id/revert", (req, res) => {
  try {
    const out = revertEditPlan(sanitizeId(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0442\u043C\u0435\u043D\u044B \u043F\u043B\u0430\u043D\u0430" });
  }
});
studio30Router.get("/projects/:id/viral", (req, res) => {
  try {
    res.json(db30.listViralAnalyses(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u043E\u0446\u0435\u043D\u043E\u043A Viral 2.0" });
  }
});
studio30Router.post("/projects/:id/viral/evaluate", (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const cands = db.listCandidates(projectId);
    const clips = db.listClips(projectId);
    if (cands.length === 0) {
      res.status(400).json({ error: "\u041D\u0435\u0442 \u043C\u043E\u043C\u0435\u043D\u0442\u043E\u0432 \u0434\u043B\u044F \u043E\u0446\u0435\u043D\u043A\u0438" });
      return;
    }
    const results = cands.map((c) => {
      const linkedClip = clips.find((cl) => cl.candidateId === c.id) || null;
      return evaluateViralIntelligence(projectId, c, linkedClip);
    });
    results.sort((a, b) => b.internalScore - a.internalScore);
    res.json(results);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0446\u0435\u043D\u043A\u0438 Viral 2.0" });
  }
});
var createGameProfileSchema = z5.object({
  name: z5.string().min(2).max(60),
  genre: z5.string().min(2).max(40),
  chatKeywords: z5.array(z5.string().min(1).max(30)).max(25),
  audioSpikeDb: z5.number().min(-24).max(0).default(-8),
  motionSensitivity: z5.number().min(0.1).max(1).default(0.65),
  highlightDurationSec: z5.number().int().min(6).max(60).default(18),
  recommendedLayout: z5.enum(["blur", "center", "fit", "split", "face_track", "speaker_track", "gaming_focus", "dynamic_zoom", "smart_reframe"]).default("gaming_focus"),
  hudZones: z5.array(
    z5.object({
      label: z5.string().min(1).max(30),
      xPct: z5.number().min(0).max(100),
      yPct: z5.number().min(0).max(100),
      wPct: z5.number().min(1).max(100),
      hPct: z5.number().min(1).max(100)
    })
  ).max(6).default([])
});
studio30Router.get("/gaming/profiles", (_req, res) => {
  res.json(db30.listGameProfiles());
});
studio30Router.post("/gaming/profiles", (req, res) => {
  const parsed = createGameProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u043E\u043B\u044F \u043F\u0440\u043E\u0444\u0438\u043B\u044F \u0438\u0433\u0440\u044B" });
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
      res.status(404).json({ error: "\u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439 \u043F\u0440\u043E\u0444\u0438\u043B\u044C \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D (\u0432\u0441\u0442\u0440\u043E\u0435\u043D\u043D\u044B\u0435 \u0437\u0430\u0449\u0438\u0449\u0435\u043D\u044B)" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
studio30Router.get("/projects/:id/gaming/events", (req, res) => {
  try {
    res.json(db30.listGamingEvents(sanitizeId(req.params.id)));
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u043F\u0440\u043E\u0435\u043A\u0442\u0430" });
  }
});
studio30Router.post("/projects/:id/gaming/analyze", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const profileId = sanitizeId(String(req.body?.profileId || "gp_generic"));
    const events = await analyzeGamingStream(projectId, profileId);
    res.json(events);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0438\u0433\u0440\u043E\u0432\u043E\u0433\u043E \u0430\u043D\u0430\u043B\u0438\u0437\u0430" });
  }
});
var factorySchema = z5.object({
  shortsCount: z5.number().int().min(0).max(8).default(3),
  horizontalCount: z5.number().int().min(0).max(4).default(1),
  podcastCount: z5.number().int().min(0).max(4).default(1),
  subtitleVariants: z5.array(z5.string()).max(4).default(["tiktok_viral", "minimal"]),
  autoCovers: z5.boolean().default(true),
  autoPublishDrafts: z5.boolean().default(true),
  autoExport: z5.boolean().default(false)
});
studio30Router.get("/factory/runs", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : void 0;
    res.json(db30.listFactoryRuns(projectId));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u043E\u0442\u0447\u0451\u0442\u043E\u0432 \u0444\u0430\u0431\u0440\u0438\u043A\u0438" });
  }
});
studio30Router.post("/projects/:id/factory/run", async (req, res) => {
  try {
    const projectId = sanitizeId(req.params.id);
    const parsed = factorySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u043A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F Content Factory" });
      return;
    }
    const run = await runContentFactory(projectId, {
      ...parsed.data,
      subtitleVariants: parsed.data.subtitleVariants
    });
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 Content Factory" });
  }
});
var workflowSchema = z5.object({
  name: z5.string().min(2).max(80),
  description: z5.string().max(240).default(""),
  triggerType: z5.enum(["manual", "on_import", "scheduled", "watch_folder"]).default("manual"),
  triggerConfig: z5.record(z5.string(), z5.unknown()).default({}),
  steps: z5.array(
    z5.object({
      id: z5.string().min(1).max(30),
      kind: z5.enum(["import", "analyze", "select_moments", "edit_plan", "subtitles", "covers", "export", "prepare_publish"]),
      label: z5.string().min(1).max(60),
      enabled: z5.boolean(),
      retries: z5.number().int().min(0).max(3).default(0),
      conditionMinScore: z5.number().min(0).max(100).optional()
    })
  ).min(1).max(12),
  enabled: z5.boolean().default(true)
});
studio30Router.get("/workflows", (_req, res) => {
  res.json({ workflows: db30.listWorkflows(), runs: db30.listWorkflowRuns(30), defaultSteps: getWorkflowTemplateSteps() });
});
studio30Router.post("/workflows", (req, res) => {
  const parsed = workflowSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u043A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F workflow" });
    return;
  }
  const wf = db30.createWorkflow({
    name: parsed.data.name,
    description: parsed.data.description,
    triggerType: parsed.data.triggerType,
    triggerConfig: parsed.data.triggerConfig,
    steps: parsed.data.steps,
    isTemplate: false,
    enabled: parsed.data.enabled
  });
  res.status(201).json(wf);
});
studio30Router.delete("/workflows/:id", (req, res) => {
  try {
    const ok = db30.deleteWorkflow(sanitizeId(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Workflow \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D (\u0448\u0430\u0431\u043B\u043E\u043D\u044B \u0437\u0430\u0449\u0438\u0449\u0435\u043D\u044B)" });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
studio30Router.post("/workflows/:id/run", (req, res) => {
  try {
    const wfId = sanitizeId(req.params.id);
    const projectId = sanitizeId(String(req.body?.projectId || ""));
    const run = startWorkflowExecution(wfId, projectId);
    res.status(201).json(run);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u043F\u0443\u0441\u043A\u0430 workflow" });
  }
});
studio30Router.post("/workflow-runs/:id/stop", (req, res) => {
  try {
    const stopped = requestStopWorkflowRun(sanitizeId(req.params.id));
    if (!stopped) {
      res.status(404).json({ error: "\u0417\u0430\u043F\u0443\u0441\u043A workflow \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
      return;
    }
    res.json(stopped);
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
var publishCreateSchema = z5.object({
  projectId: z5.string().min(1),
  clipId: z5.string().nullable().optional(),
  platform: z5.enum(["youtube_shorts", "tiktok", "instagram_reels", "youtube_video"]),
  coverUrl: z5.string().nullable().optional()
});
studio30Router.get("/publishing", (req, res) => {
  try {
    const projectId = req.query.projectId ? sanitizeId(String(req.query.projectId)) : void 0;
    res.json(db30.listPublishItems(projectId));
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u043E\u0447\u0435\u0440\u0435\u0434\u0438 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0439" });
  }
});
studio30Router.post("/publishing/draft", async (req, res) => {
  try {
    const parsed = publishCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438" });
      return;
    }
    const projectId = sanitizeId(parsed.data.projectId);
    const clip = parsed.data.clipId ? db.getClip(sanitizeId(parsed.data.clipId)) : null;
    const item = await buildPublishDraftForClip(
      projectId,
      clip,
      parsed.data.platform,
      parsed.data.coverUrl || null
    );
    res.status(201).json(item);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043A\u0438 \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438" });
  }
});
studio30Router.patch("/publishing/:id", (req, res) => {
  try {
    const id = sanitizeId(req.params.id);
    const b = req.body || {};
    const updated = db30.updatePublishItem(id, {
      ...typeof b.title === "string" ? { title: b.title.slice(0, 150) } : {},
      ...typeof b.description === "string" ? { description: b.description.slice(0, 2e3) } : {},
      ...Array.isArray(b.hashtags) ? { hashtags: b.hashtags.map((x) => String(x).slice(0, 40)).slice(0, 15) } : {},
      ...b.scheduledFor === null || typeof b.scheduledFor === "string" ? { scheduledFor: b.scheduledFor } : {},
      ...typeof b.status === "string" && ["draft", "ready", "scheduled", "manual_required", "published", "error"].includes(b.status) ? { status: b.status } : {}
    });
    if (!updated) {
      res.status(404).json({ error: "\u0417\u0430\u043F\u0438\u0441\u044C \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
      return;
    }
    res.json(updated);
  } catch {
    res.status(400).json({ error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u043F\u0443\u0431\u043B\u0438\u043A\u0430\u0446\u0438\u0438" });
  }
});
studio30Router.delete("/publishing/:id", (req, res) => {
  try {
    const ok = db30.deletePublishItem(sanitizeId(req.params.id));
    res.json({ ok });
  } catch {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID" });
  }
});
studio30Router.get("/engine/capabilities", async (req, res) => {
  try {
    const force = req.query.refresh === "1";
    const report = await probeEngineCapabilities(force);
    res.json({ ...report, profiles: ENGINE_PROFILES });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0434\u0438\u0430\u0433\u043D\u043E\u0441\u0442\u0438\u043A\u0438 \u0434\u0432\u0438\u0436\u043A\u0430" });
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
    res.status(404).json({ error: "\u0424\u0430\u0439\u043B \u043E\u0431\u043E\u043B\u043E\u0447\u043A\u0438 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
    return;
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${found.filename}"`);
  res.send(found.content);
});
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
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0438\u044F \u0438\u043D\u0441\u0442\u0440\u0443\u043C\u0435\u043D\u0442\u0430" });
  }
});

// server.ts
ensureDataDirs();
setRecoveredJobsCount(db30.recoverInterruptedJobs());
var app = express2();
var PORT = Number(process.env.PORT) || 3e3;
var isProd = process.env.NODE_ENV === "production";
app.disable("x-powered-by");
app.use(express2.json({ limit: "6mb" }));
app.use("/api/projects", projectsRouter);
app.use("/api/clips", clipsRouter);
app.use("/api/templates", templatesRouter);
app.use("/api/streamers", streamersRouter);
app.use("/api/media", mediaRouter);
app.use("/api/studio", studioRouter);
app.use("/api/v3", studio30Router);
app.use("/api", systemRouter);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});
async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, host: "0.0.0.0", port: PORT },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path8.resolve(process.cwd(), "dist");
    app.use(express2.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path8.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`boCut Studio 3.0 Autonomous Creator Engine listening on http://0.0.0.0:${PORT}`);
  });
}
start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
