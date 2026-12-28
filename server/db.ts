import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH, ensureDataDirs } from "./paths.ts";
import type {
  AnalysisProfile,
  AspectRatio,
  Clip,
  ClipTimeline,
  ExportPreset,
  JobPool,
  JobRecord,
  MediaProbe,
  MomentCandidate,
  Project,
  SceneChange,
  ScoreBreakdown,
  SilenceInterval,
  Streamer,
  StudioSettings,
  Template,
} from "../src/types/studio.ts";

export const DEFAULT_SETTINGS: StudioSettings = {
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
  maxCacheGb: Number(process.env.BOCUT_MAX_CACHE_GB) || 20,
};

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface ProjectRowRaw extends Project {
  sourcePath: string;
  proxyPath: string;
  waveformJson: string;
  filmstripJson: string;
}

export interface ClipRowRaw extends Clip {
  outputPath: string;
}

class StudioDatabase {
  private db: DatabaseSync;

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

  public getHandle(): DatabaseSync {
    return this.db;
  }

  private migrate(): void {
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
        stage TEXT NOT NULL DEFAULT 'Создан',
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
        stage TEXT NOT NULL DEFAULT 'В очереди',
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

    const applied = this.db
      .prepare("SELECT version FROM schema_migrations WHERE version = 1")
      .get();
    if (!applied) {
      this.db
        .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)")
        .run(nowIso());
    }
  }

  private seedBuiltinTemplates(): void {
    const existing = this.db
      .prepare("SELECT COUNT(*) as cnt FROM templates WHERE is_builtin = 1")
      .get() as { cnt: number };
    if (existing.cnt > 0) return;

    const ts = nowIso();
    const builtins: Array<Omit<Template, "createdAt" | "updatedAt">> = [
      {
        id: "tpl_shorts_bold",
        name: "Shorts Bold",
        description: "Вертикальный 9:16 с блюр-фоном, выразительными субтитрами и хуком сверху.",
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
          denoise: false,
        },
        isBuiltin: true,
      },
      {
        id: "tpl_reels_clean",
        name: "Reels Clean",
        description: "Минималистичный 9:16 для экспертного контента и интервью с чистым шрифтом.",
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
          denoise: true,
        },
        isBuiltin: true,
      },
      {
        id: "tpl_stream_split",
        name: "Stream Split 9:16",
        description: "Сплит-экран 9:16 (веб-камера сверху, игровой экран снизу) с быстрым темпом.",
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
          denoise: false,
        },
        isBuiltin: true,
      },
      {
        id: "tpl_square_feed",
        name: "Square Feed 1:1",
        description: "Квадратный формат 1:1 для лент Telegram, VK и X с аккуратной композицией.",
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
          denoise: false,
        },
        isBuiltin: true,
      },
      {
        id: "tpl_podcast_16x9",
        name: "Podcast 16:9",
        description: "Горизонтальный мастер-клип 16:9 для YouTube и подкаст-хайлайтов.",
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
          denoise: true,
        },
        isBuiltin: true,
      },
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

  private recoverZombies(): void {
    const ts = nowIso();
    this.db
      .prepare(
        "UPDATE jobs SET status = 'error', stage = 'Прервано перезапуском', error_text = 'Сервер был перезапущен во время выполнения задачи', updated_at = ?, finished_at = ? WHERE status IN ('queued', 'running')"
      )
      .run(ts, ts);
    this.db
      .prepare(
        "UPDATE projects SET status = 'created', stage = 'Ожидает повторного анализа', updated_at = ? WHERE status = 'analyzing'"
      )
      .run(ts);
    this.db
      .prepare(
        "UPDATE clips SET status = 'draft', export_progress = 0, updated_at = ? WHERE status = 'exporting'"
      )
      .run(ts);
  }

  // ---- Projects ----

  private mapProject(row: Record<string, unknown>): ProjectRowRaw {
    const id = String(row.id);
    const counts = this.db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM candidates WHERE project_id = ?) as cand_cnt,
          (SELECT COUNT(*) FROM clips WHERE project_id = ?) as clip_cnt`
      )
      .get(id, id) as { cand_cnt: number; clip_cnt: number };

    const waveform = parseJson<number[]>(String(row.waveform_json || "[]"), []);
    const filmstrip = parseJson<string[]>(String(row.filmstrip_json || "[]"), []);
    const proxyPath = String(row.proxy_path || "");

    return {
      id,
      title: String(row.title),
      sourceType: (row.source_type as Project["sourceType"]) || "upload",
      sourceRef: String(row.source_ref || ""),
      sourcePath: String(row.source_path || ""),
      proxyPath,
      profile: (row.profile as AnalysisProfile) || "stream",
      status: (row.status as Project["status"]) || "created",
      stage: String(row.stage || "Создан"),
      progress: Number(row.progress || 0),
      errorText: String(row.error_text || ""),
      templateId: row.template_id ? String(row.template_id) : null,
      targetAspect: (row.target_aspect as AspectRatio) || "9:16",
      media: row.media_json ? parseJson<MediaProbe | null>(String(row.media_json), null) : null,
      hasProxy: Boolean(proxyPath && fs.existsSync(proxyPath)),
      waveformCount: waveform.length,
      filmstripCount: filmstrip.length,
      waveformJson: String(row.waveform_json || "[]"),
      filmstripJson: String(row.filmstrip_json || "[]"),
      silenceIntervals: parseJson<SilenceInterval[]>(String(row.silence_json || "[]"), []),
      sceneChanges: parseJson<SceneChange[]>(String(row.scenes_json || "[]"), []),
      candidateCount: counts.cand_cnt,
      clipCount: counts.clip_cnt,
      diskBytes: Number(row.disk_bytes || 0),
      tags: parseJson<string[]>(String(row.tags_json || "[]"), []),
      category: String(row.category || "Общее"),
      isFavorite: Boolean(row.is_favorite),
      isArchived: Boolean(row.is_archived),
      hasChatLog: Boolean(row.chat_log_json && String(row.chat_log_json).length > 4),
      hasTranscript: Boolean(row.transcript_json && String(row.transcript_json).length > 4),
      brandKitId: row.brand_kit_id ? String(row.brand_kit_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public toPublicProject(raw: ProjectRowRaw): Project {
    const { sourcePath: _s, proxyPath: _p, waveformJson: _w, filmstripJson: _f, ...pub } = raw;
    return pub;
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.toPublicProject(this.mapProject(r)));
  }

  getProjectRaw(id: string): ProjectRowRaw | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProject(row) : null;
  }

  getProject(id: string): Project | null {
    const raw = this.getProjectRaw(id);
    return raw ? this.toPublicProject(raw) : null;
  }

  createProject(input: {
    id?: string;
    title: string;
    sourceType: Project["sourceType"];
    sourceRef: string;
    sourcePath: string;
    profile: AnalysisProfile;
    templateId: string | null;
    targetAspect: AspectRatio;
    media: MediaProbe | null;
    diskBytes?: number;
  }): Project {
    const id = input.id || uid("prj");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO projects (
          id, title, source_type, source_ref, source_path, profile, status, stage,
          progress, template_id, target_aspect, media_json, disk_bytes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'created', 'Готов к анализу', 0, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
    return this.getProject(id)!;
  }

  updateProject(
    id: string,
    fields: Partial<{
      title: string;
      status: Project["status"];
      stage: string;
      progress: number;
      errorText: string;
      templateId: string | null;
      targetAspect: AspectRatio;
      profile: AnalysisProfile;
      sourcePath: string;
      proxyPath: string;
      media: MediaProbe | null;
      waveform: number[];
      filmstrip: string[];
      silenceIntervals: SilenceInterval[];
      sceneChanges: SceneChange[];
      diskBytes: number;
    }>
  ): Project | null {
    const sets: string[] = [];
    const params: unknown[] = [];

    const assign = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };

    if (fields.title !== undefined) assign("title", fields.title);
    if (fields.status !== undefined) assign("status", fields.status);
    if (fields.stage !== undefined) assign("stage", fields.stage);
    if (fields.progress !== undefined) assign("progress", fields.progress);
    if (fields.errorText !== undefined) assign("error_text", fields.errorText);
    if (fields.templateId !== undefined) assign("template_id", fields.templateId);
    if (fields.targetAspect !== undefined) assign("target_aspect", fields.targetAspect);
    if (fields.profile !== undefined) assign("profile", fields.profile);
    if (fields.sourcePath !== undefined) assign("source_path", fields.sourcePath);
    if (fields.proxyPath !== undefined) assign("proxy_path", fields.proxyPath);
    if (fields.media !== undefined) assign("media_json", fields.media ? JSON.stringify(fields.media) : null);
    if (fields.waveform !== undefined) assign("waveform_json", JSON.stringify(fields.waveform));
    if (fields.filmstrip !== undefined) assign("filmstrip_json", JSON.stringify(fields.filmstrip));
    if (fields.silenceIntervals !== undefined) assign("silence_json", JSON.stringify(fields.silenceIntervals));
    if (fields.sceneChanges !== undefined) assign("scenes_json", JSON.stringify(fields.sceneChanges));
    if (fields.diskBytes !== undefined) assign("disk_bytes", fields.diskBytes);

    if (sets.length === 0) return this.getProject(id);
    assign("updated_at", nowIso());
    params.push(id);

    this.db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
    return this.getProject(id);
  }

  deleteProject(id: string): boolean {
    const res = this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  // ---- Candidates ----

  private mapCandidate(row: Record<string, unknown>): MomentCandidate {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      hookSuggestion: String(row.hook_suggestion || ""),
      startSec: Number(row.start_sec),
      endSec: Number(row.end_sec),
      durationSec: Number(row.duration_sec),
      score: Number(row.score),
      breakdown: parseJson<ScoreBreakdown>(String(row.breakdown_json), {
        hook: 0,
        energy: 0,
        scene: 0,
        pacing: 0,
        completeness: 0,
      }),
      tags: parseJson<string[]>(String(row.tags_json || "[]"), []),
      reason: String(row.reason || ""),
      speakerCount: Number(row.speaker_count || 1),
      selected: Boolean(row.selected),
      clipId: row.clip_id ? String(row.clip_id) : null,
      summary: row.summary ? String(row.summary) : undefined,
      keywords: parseJson<string[]>(String(row.keywords_json || "[]"), []),
      recommendedPlatform: row.recommended_platform ? String(row.recommended_platform) : undefined,
      recommendedDurationSec: row.recommended_duration_sec ? Number(row.recommended_duration_sec) : undefined,
      analysisSource: (row.analysis_source as MomentCandidate["analysisSource"]) || "local-signal",
      createdAt: String(row.created_at),
    };
  }

  listCandidates(projectId: string): MomentCandidate[] {
    const rows = this.db
      .prepare("SELECT * FROM candidates WHERE project_id = ? ORDER BY score DESC, start_sec ASC")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCandidate(r));
  }

  getCandidate(id: string): MomentCandidate | null {
    const row = this.db
      .prepare("SELECT * FROM candidates WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCandidate(row) : null;
  }

  replaceCandidates(
    projectId: string,
    items: Array<Omit<MomentCandidate, "id" | "projectId" | "clipId" | "createdAt">>
  ): MomentCandidate[] {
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

  updateCandidate(
    id: string,
    fields: Partial<{
      title: string;
      hookSuggestion: string;
      startSec: number;
      endSec: number;
      selected: boolean;
      clipId: string | null;
    }>
  ): MomentCandidate | null {
    const cur = this.getCandidate(id);
    if (!cur) return null;
    const startSec = fields.startSec ?? cur.startSec;
    const endSec = fields.endSec ?? cur.endSec;
    const durationSec = Math.max(0.5, Number((endSec - startSec).toFixed(2)));
    this.db
      .prepare(
        `UPDATE candidates SET
          title = ?, hook_suggestion = ?, start_sec = ?, end_sec = ?, duration_sec = ?, selected = ?, clip_id = ?
         WHERE id = ?`
      )
      .run(
        fields.title ?? cur.title,
        fields.hookSuggestion ?? cur.hookSuggestion,
        startSec,
        endSec,
        durationSec,
        (fields.selected ?? cur.selected) ? 1 : 0,
        fields.clipId !== undefined ? fields.clipId : cur.clipId,
        id
      );
    return this.getCandidate(id);
  }

  // ---- Clips ----

  private mapClip(row: Record<string, unknown>): ClipRowRaw {
    const outputPath = String(row.output_path || "");
    const hasOutput = Boolean(outputPath && fs.existsSync(outputPath));
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      candidateId: row.candidate_id ? String(row.candidate_id) : null,
      title: String(row.title),
      startSec: Number(row.start_sec),
      endSec: Number(row.end_sec),
      durationSec: Number(row.duration_sec),
      templateId: row.template_id ? String(row.template_id) : null,
      status: (row.status as Clip["status"]) || "draft",
      exportProgress: Number(row.export_progress || 0),
      exportPreset: parseJson<ExportPreset>(String(row.export_preset_json), {
        aspect: "9:16",
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 22,
        loudnorm: true,
        denoise: false,
      }),
      timeline: parseJson<ClipTimeline>(String(row.timeline_json), {} as ClipTimeline),
      outputPath,
      outputSizeBytes: Number(row.output_size_bytes || 0),
      errorText: String(row.error_text || ""),
      hasOutput,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  toPublicClip(raw: ClipRowRaw): Clip {
    const { outputPath: _o, ...pub } = raw;
    return pub;
  }

  listClips(projectId?: string): Clip[] {
    const rows = (projectId
      ? this.db
          .prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY created_at DESC")
          .all(projectId)
      : this.db.prepare("SELECT * FROM clips ORDER BY updated_at DESC").all()) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.toPublicClip(this.mapClip(r)));
  }

  getClipRaw(id: string): ClipRowRaw | null {
    const row = this.db
      .prepare("SELECT * FROM clips WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapClip(row) : null;
  }

  getClip(id: string): Clip | null {
    const raw = this.getClipRaw(id);
    return raw ? this.toPublicClip(raw) : null;
  }

  createClip(input: {
    projectId: string;
    candidateId?: string | null;
    title: string;
    startSec: number;
    endSec: number;
    templateId?: string | null;
    exportPreset: ExportPreset;
    timeline: ClipTimeline;
  }): Clip {
    const id = uid("clp");
    const ts = nowIso();
    const durationSec = Math.max(0.5, Number((input.endSec - input.startSec).toFixed(2)));
    this.db
      .prepare(
        `INSERT INTO clips (
          id, project_id, candidate_id, title, start_sec, end_sec, duration_sec,
          template_id, status, export_progress, export_preset_json, timeline_json,
          output_path, output_size_bytes, error_text, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, '', 0, '', ?, ?)`
      )
      .run(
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
    return this.getClip(id)!;
  }

  updateClip(
    id: string,
    fields: Partial<{
      title: string;
      startSec: number;
      endSec: number;
      durationSec: number;
      templateId: string | null;
      status: Clip["status"];
      exportProgress: number;
      exportPreset: ExportPreset;
      timeline: ClipTimeline;
      outputPath: string;
      outputSizeBytes: number;
      errorText: string;
    }>
  ): Clip | null {
    const sets: string[] = [];
    const params: unknown[] = [];
    const assign = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (fields.title !== undefined) assign("title", fields.title);
    if (fields.startSec !== undefined) assign("start_sec", fields.startSec);
    if (fields.endSec !== undefined) assign("end_sec", fields.endSec);
    if (fields.durationSec !== undefined) assign("duration_sec", fields.durationSec);
    if (fields.templateId !== undefined) assign("template_id", fields.templateId);
    if (fields.status !== undefined) assign("status", fields.status);
    if (fields.exportProgress !== undefined) assign("export_progress", fields.exportProgress);
    if (fields.exportPreset !== undefined) assign("export_preset_json", JSON.stringify(fields.exportPreset));
    if (fields.timeline !== undefined) assign("timeline_json", JSON.stringify(fields.timeline));
    if (fields.outputPath !== undefined) assign("output_path", fields.outputPath);
    if (fields.outputSizeBytes !== undefined) assign("output_size_bytes", fields.outputSizeBytes);
    if (fields.errorText !== undefined) assign("error_text", fields.errorText);

    if (sets.length === 0) return this.getClip(id);
    assign("updated_at", nowIso());
    params.push(id);
    this.db.prepare(`UPDATE clips SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
    return this.getClip(id);
  }

  deleteClip(id: string): boolean {
    const res = this.db.prepare("DELETE FROM clips WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  // ---- Templates ----

  private mapTemplate(row: Record<string, unknown>): Template {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description || ""),
      aspect: (row.aspect as AspectRatio) || "9:16",
      layout: row.layout as Template["layout"],
      subtitleStyle: row.subtitle_style as Template["subtitleStyle"],
      fontSize: Number(row.font_size || 56),
      primaryColor: String(row.primary_color || "#FFFFFF"),
      accentColor: String(row.accent_color || "#4DA8FF"),
      outlineColor: String(row.outline_color || "#000000"),
      hookEnabled: Boolean(row.hook_enabled),
      hookBgColor: String(row.hook_bg_color || "#0A0F17"),
      hookTextColor: String(row.hook_text_color || "#FFFFFF"),
      safeZoneGuide: (row.safe_zone_guide as Template["safeZoneGuide"]) || "shorts",
      transition: (row.transition as Template["transition"]) || "none",
      exportPreset: parseJson<ExportPreset>(String(row.export_preset_json), {
        aspect: "9:16",
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 22,
        loudnorm: true,
        denoise: false,
      }),
      isBuiltin: Boolean(row.is_builtin),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listTemplates(): Template[] {
    const rows = this.db
      .prepare("SELECT * FROM templates ORDER BY is_builtin DESC, updated_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTemplate(r));
  }

  getTemplate(id: string): Template | null {
    const row = this.db
      .prepare("SELECT * FROM templates WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapTemplate(row) : null;
  }

  createTemplate(input: Omit<Template, "id" | "isBuiltin" | "createdAt" | "updatedAt">): Template {
    const id = uid("tpl");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO templates (
          id, name, description, aspect, layout, subtitle_style, font_size,
          primary_color, accent_color, outline_color, hook_enabled, hook_bg_color,
          hook_text_color, safe_zone_guide, transition, export_preset_json,
          is_builtin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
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
    return this.getTemplate(id)!;
  }

  updateTemplate(
    id: string,
    input: Partial<Omit<Template, "id" | "isBuiltin" | "createdAt" | "updatedAt">>
  ): Template | null {
    const cur = this.getTemplate(id);
    if (!cur) return null;
    this.db
      .prepare(
        `UPDATE templates SET
          name = ?, description = ?, aspect = ?, layout = ?, subtitle_style = ?,
          font_size = ?, primary_color = ?, accent_color = ?, outline_color = ?,
          hook_enabled = ?, hook_bg_color = ?, hook_text_color = ?, safe_zone_guide = ?,
          transition = ?, export_preset_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name ?? cur.name,
        input.description ?? cur.description,
        input.aspect ?? cur.aspect,
        input.layout ?? cur.layout,
        input.subtitleStyle ?? cur.subtitleStyle,
        input.fontSize ?? cur.fontSize,
        input.primaryColor ?? cur.primaryColor,
        input.accentColor ?? cur.accentColor,
        input.outlineColor ?? cur.outlineColor,
        (input.hookEnabled ?? cur.hookEnabled) ? 1 : 0,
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

  deleteTemplate(id: string): boolean {
    const res = this.db
      .prepare("DELETE FROM templates WHERE id = ? AND is_builtin = 0")
      .run(id);
    return Number(res.changes) > 0;
  }

  // ---- Jobs ----

  private mapJob(row: Record<string, unknown>): JobRecord {
    return {
      id: String(row.id),
      pool: (row.pool as JobPool) || "analysis",
      type: String(row.type),
      entityId: String(row.entity_id),
      entityTitle: String(row.entity_title),
      status: (row.status as JobRecord["status"]) || "queued",
      stage: String(row.stage || "В очереди"),
      progress: Number(row.progress || 0),
      errorText: String(row.error_text || ""),
      logs: parseJson<string[]>(String(row.logs_json || "[]"), []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
    };
  }

  listJobs(limit = 50): JobRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapJob(r));
  }

  listJobsForEntity(entityId: string): JobRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM jobs WHERE entity_id = ? ORDER BY created_at DESC LIMIT 20")
      .all(entityId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapJob(r));
  }

  getJob(id: string): JobRecord | null {
    const row = this.db
      .prepare("SELECT * FROM jobs WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapJob(row) : null;
  }

  createJob(input: {
    pool: JobPool;
    type: string;
    entityId: string;
    entityTitle: string;
  }): JobRecord {
    const id = uid("job");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO jobs (id, pool, type, entity_id, entity_title, status, stage, progress, logs_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'queued', 'В очереди', 0, '[]', ?, ?)`
      )
      .run(id, input.pool, input.type, input.entityId, input.entityTitle, ts, ts);
    return this.getJob(id)!;
  }

  updateJob(
    id: string,
    fields: Partial<{
      status: JobRecord["status"];
      stage: string;
      progress: number;
      errorText: string;
      finishedAt: string | null;
      logs: string[];
    }>
  ): JobRecord | null {
    const sets: string[] = [];
    const params: unknown[] = [];
    const assign = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (fields.status !== undefined) assign("status", fields.status);
    if (fields.stage !== undefined) assign("stage", fields.stage);
    if (fields.progress !== undefined) assign("progress", fields.progress);
    if (fields.errorText !== undefined) assign("error_text", fields.errorText);
    if (fields.finishedAt !== undefined) assign("finished_at", fields.finishedAt);
    if (fields.logs !== undefined) assign("logs_json", JSON.stringify(fields.logs.slice(-120)));

    if (sets.length === 0) return this.getJob(id);
    assign("updated_at", nowIso());
    params.push(id);
    this.db.prepare(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
    return this.getJob(id);
  }

  clearCompletedJobs(): number {
    const res = this.db
      .prepare("DELETE FROM jobs WHERE status IN ('done', 'error', 'cancelled')")
      .run();
    return Number(res.changes);
  }

  // ---- Streamers ----

  private mapStreamer(row: Record<string, unknown>): Streamer {
    return {
      id: String(row.id),
      name: String(row.name),
      platform: (row.platform as Streamer["platform"]) || "twitch",
      url: String(row.url),
      profile: (row.profile as AnalysisProfile) || "stream",
      templateId: row.template_id ? String(row.template_id) : null,
      autoMonitor: Boolean(row.auto_monitor),
      checkIntervalMin: Number(row.check_interval_min || 30),
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      notes: String(row.notes || ""),
      priority: (row.priority as Streamer["priority"]) || "normal",
      status: (row.status as Streamer["status"]) || "unknown",
      processedHours: Number(row.processed_hours || 0),
      createdAt: String(row.created_at),
    };
  }

  listStreamers(): Streamer[] {
    const rows = this.db
      .prepare("SELECT * FROM streamers ORDER BY created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapStreamer(r));
  }

  createStreamer(input: Omit<Streamer, "id" | "lastCheckedAt" | "createdAt">): Streamer {
    const id = uid("str");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO streamers (id, name, platform, url, profile, template_id, auto_monitor, check_interval_min, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
    const row = this.db
      .prepare("SELECT * FROM streamers WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return this.mapStreamer(row);
  }

  updateStreamer(
    id: string,
    fields: Partial<Omit<Streamer, "id" | "createdAt">>
  ): Streamer | null {
    const row = this.db
      .prepare("SELECT * FROM streamers WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const cur = this.mapStreamer(row);
    this.db
      .prepare(
        `UPDATE streamers SET
          name = ?, platform = ?, url = ?, profile = ?, template_id = ?,
          auto_monitor = ?, check_interval_min = ?, last_checked_at = ?, notes = ?
         WHERE id = ?`
      )
      .run(
        fields.name ?? cur.name,
        fields.platform ?? cur.platform,
        fields.url ?? cur.url,
        fields.profile ?? cur.profile,
        fields.templateId !== undefined ? fields.templateId : cur.templateId,
        (fields.autoMonitor ?? cur.autoMonitor) ? 1 : 0,
        fields.checkIntervalMin ?? cur.checkIntervalMin,
        fields.lastCheckedAt !== undefined ? fields.lastCheckedAt : cur.lastCheckedAt,
        fields.notes ?? cur.notes,
        id
      );
    const updated = this.db
      .prepare("SELECT * FROM streamers WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return this.mapStreamer(updated);
  }

  deleteStreamer(id: string): boolean {
    const res = this.db.prepare("DELETE FROM streamers WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  // ---- Settings ----

  getSettings(): StudioSettings {
    const rows = this.db
      .prepare("SELECT key, value_json FROM settings")
      .all() as Array<{ key: string; value_json: string }>;
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      merged[r.key] = parseJson(r.value_json, merged[r.key]);
    }
    return merged as unknown as StudioSettings;
  }

  saveSettings(patch: Partial<StudioSettings>): StudioSettings {
    const stmt = this.db.prepare(
      "INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json"
    );
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined && k in DEFAULT_SETTINGS) {
        stmt.run(k, JSON.stringify(v));
      }
    }
    return this.getSettings();
  }
}

export const db = new StudioDatabase();
