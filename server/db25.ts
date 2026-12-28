import crypto from "node:crypto";
import { db } from "./db.ts";
import type {
  AssistantAction,
  AssistantMessage,
  BatchRun,
  BrandKit,
  ChatActivityPoint,
  EffectPreset,
  GlobalSearchResult,
  MediaAsset,
  ProjectRevision,
  StreamEvent,
  SubtitleCue,
} from "../src/types/studio.ts";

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

class StudioDatabase25 {
  private handle = db.getHandle();

  constructor() {
    this.migrateV2();
    this.seedEffectPresets();
    this.seedDefaultBrandKit();
  }

  private addColumnIfMissing(table: string, col: string, def: string): void {
    const cols = this.handle.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      this.handle.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  }

  private migrateV2(): void {
    // Non-destructive column additions on existing tables
    this.addColumnIfMissing("projects", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing("projects", "category", "TEXT NOT NULL DEFAULT 'Общее'");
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

    const applied = this.handle
      .prepare("SELECT version FROM schema_migrations WHERE version = 2")
      .get();
    if (!applied) {
      this.handle
        .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)")
        .run(nowIso());
    }
  }

  private seedEffectPresets(): void {
    const row = this.handle
      .prepare("SELECT COUNT(*) as cnt FROM effect_presets WHERE is_builtin = 1")
      .get() as { cnt: number };
    if (row.cnt > 0) return;
    const ts = nowIso();
    const presets: Array<Omit<EffectPreset, "createdAt">> = [
      {
        id: "efx_viral_punch",
        name: "Viral Punch",
        category: "combo",
        description: "Повышенный контраст, лёгкая резкость, вспышка в начале и плотный звук.",
        videoEffects: { contrast: 1.12, saturation: 1.18, sharpen: 0.6, flashIntro: true, speed: 1.05 },
        audioEffects: { loudnorm: true, compressor: true, limiter: true, eqBass: 2, eqTreble: 2 },
        isBuiltin: true,
      },
      {
        id: "efx_cinematic_film",
        name: "Cinematic Film",
        category: "color",
        description: "Мягкая виньетка, плёночное зерно, глубокий контраст и тёплый баланс.",
        videoEffects: { brightness: -0.02, contrast: 1.14, saturation: 0.9, vignette: true, filmGrain: 8 },
        audioEffects: { loudnorm: true, fadeInSec: 0.25, fadeOutSec: 0.4 },
        isBuiltin: true,
      },
      {
        id: "efx_gaming_glitch",
        name: "Gaming Glitch",
        category: "motion",
        description: "Смещение RGB, насыщенные цвета, микро-тряска и чёткий игровой звук.",
        videoEffects: { saturation: 1.24, contrast: 1.1, rgbSplit: 4, sharpen: 0.8, shakeIntensity: 3 },
        audioEffects: { loudnorm: true, compressor: true, eqTreble: 3, limiter: true },
        isBuiltin: true,
      },
      {
        id: "efx_podcast_studio",
        name: "Podcast Voice Pro",
        category: "audio",
        description: "Шумоподавление, компрессор голоса, лёгкий подъём середины и лимитер пиков.",
        videoEffects: { contrast: 1.04, saturation: 1.02 },
        audioEffects: { denoise: true, loudnorm: true, compressor: true, limiter: true, eqBass: 1.5, eqMid: 2.5, eqTreble: 1 },
        isBuiltin: true,
      },
      {
        id: "efx_speed_ramp",
        name: "Fast Highlight 1.25x",
        category: "motion",
        description: "Ускоренная динамичная подача для коротких хайлайтов и обзоров.",
        videoEffects: { speed: 1.25, contrast: 1.08, saturation: 1.1 },
        audioEffects: { loudnorm: true, limiter: true },
        isBuiltin: true,
      },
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

  private seedDefaultBrandKit(): void {
    const row = this.handle
      .prepare("SELECT COUNT(*) as cnt FROM brand_kits")
      .get() as { cnt: number };
    if (row.cnt > 0) return;
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO brand_kits (
          id, name, logo_asset_id, watermark_opacity, watermark_position,
          primary_color, accent_color, secondary_color, font_family, subtitle_style,
          intro_text, outro_text, lower_third_text, transition, is_default, created_at, updated_at
        ) VALUES (?, ?, NULL, 0.72, 'top-right', '#FFFFFF', '#4DA8FF', '#0E1520', 'DejaVu Sans', 'tiktok_viral', '', 'Подписывайтесь на канал', '', 'fade', 1, ?, ?)`
      )
      .run("bk_default", "boCut Default", ts, ts);
  }

  // ---- Project Metadata / Health / Chat / Transcript / Thumbnails ----

  updateProjectMeta(
    id: string,
    fields: Partial<{
      tags: string[];
      category: string;
      isFavorite: boolean;
      isArchived: boolean;
      brandKitId: string | null;
    }>
  ): void {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.tags !== undefined) {
      sets.push("tags_json = ?");
      params.push(JSON.stringify(fields.tags));
    }
    if (fields.category !== undefined) {
      sets.push("category = ?");
      params.push(fields.category);
    }
    if (fields.isFavorite !== undefined) {
      sets.push("is_favorite = ?");
      params.push(fields.isFavorite ? 1 : 0);
    }
    if (fields.isArchived !== undefined) {
      sets.push("is_archived = ?");
      params.push(fields.isArchived ? 1 : 0);
    }
    if (fields.brandKitId !== undefined) {
      sets.push("brand_kit_id = ?");
      params.push(fields.brandKitId);
    }
    if (sets.length === 0) return;
    sets.push("updated_at = ?");
    params.push(nowIso());
    params.push(id);
    this.handle.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
  }

  saveProjectChatLog(projectId: string, points: ChatActivityPoint[]): void {
    this.handle
      .prepare("UPDATE projects SET chat_log_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(points), nowIso(), projectId);
  }

  getProjectChatLog(projectId: string): ChatActivityPoint[] {
    const row = this.handle
      .prepare("SELECT chat_log_json FROM projects WHERE id = ?")
      .get(projectId) as { chat_log_json?: string } | undefined;
    return parseJson<ChatActivityPoint[]>(row?.chat_log_json, []);
  }

  saveProjectTranscript(projectId: string, cues: SubtitleCue[]): void {
    this.handle
      .prepare("UPDATE projects SET transcript_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(cues), nowIso(), projectId);
  }

  getProjectTranscript(projectId: string): SubtitleCue[] {
    const row = this.handle
      .prepare("SELECT transcript_json FROM projects WHERE id = ?")
      .get(projectId) as { transcript_json?: string } | undefined;
    return parseJson<SubtitleCue[]>(row?.transcript_json, []);
  }

  saveProjectThumbnails(projectId: string, files: string[]): void {
    this.handle
      .prepare("UPDATE projects SET thumbnails_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(files), nowIso(), projectId);
  }

  getProjectThumbnails(projectId: string): string[] {
    const row = this.handle
      .prepare("SELECT thumbnails_json FROM projects WHERE id = ?")
      .get(projectId) as { thumbnails_json?: string } | undefined;
    return parseJson<string[]>(row?.thumbnails_json, []);
  }

  updateCandidateEnrichment(
    id: string,
    fields: {
      summary?: string;
      keywords?: string[];
      recommendedPlatform?: string;
      recommendedDurationSec?: number;
      analysisSource?: "gemini" | "ollama" | "local-signal";
      score?: number;
      hookSuggestion?: string;
      reason?: string;
      title?: string;
      breakdown?: Record<string, number>;
    }
  ): void {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.summary !== undefined) {
      sets.push("summary = ?");
      params.push(fields.summary);
    }
    if (fields.keywords !== undefined) {
      sets.push("keywords_json = ?");
      params.push(JSON.stringify(fields.keywords));
    }
    if (fields.recommendedPlatform !== undefined) {
      sets.push("recommended_platform = ?");
      params.push(fields.recommendedPlatform);
    }
    if (fields.recommendedDurationSec !== undefined) {
      sets.push("recommended_duration_sec = ?");
      params.push(fields.recommendedDurationSec);
    }
    if (fields.analysisSource !== undefined) {
      sets.push("analysis_source = ?");
      params.push(fields.analysisSource);
    }
    if (fields.score !== undefined) {
      sets.push("score = ?");
      params.push(fields.score);
    }
    if (fields.hookSuggestion !== undefined) {
      sets.push("hook_suggestion = ?");
      params.push(fields.hookSuggestion);
    }
    if (fields.reason !== undefined) {
      sets.push("reason = ?");
      params.push(fields.reason);
    }
    if (fields.title !== undefined) {
      sets.push("title = ?");
      params.push(fields.title);
    }
    if (fields.breakdown !== undefined) {
      sets.push("breakdown_json = ?");
      params.push(JSON.stringify(fields.breakdown));
    }
    if (sets.length === 0) return;
    params.push(id);
    this.handle.prepare(`UPDATE candidates SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
  }

  // ---- Media Library ----

  private mapAsset(row: Record<string, unknown>): MediaAsset & { filePath: string } {
    return {
      id: String(row.id),
      name: String(row.name),
      kind: (row.kind as MediaAsset["kind"]) || "image",
      mimeType: String(row.mime_type || "application/octet-stream"),
      filePath: String(row.file_path || ""),
      sizeBytes: Number(row.size_bytes || 0),
      durationSec: Number(row.duration_sec || 0),
      tags: parseJson<string[]>(String(row.tags_json || "[]"), []),
      isFavorite: Boolean(row.is_favorite),
      createdAt: String(row.created_at),
    };
  }

  listMediaAssets(): MediaAsset[] {
    const rows = this.handle
      .prepare("SELECT * FROM media_library ORDER BY is_favorite DESC, created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const { filePath: _fp, ...pub } = this.mapAsset(r);
      return pub;
    });
  }

  getMediaAssetRaw(id: string): (MediaAsset & { filePath: string }) | null {
    const row = this.handle
      .prepare("SELECT * FROM media_library WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAsset(row) : null;
  }

  createMediaAsset(input: {
    name: string;
    kind: MediaAsset["kind"];
    mimeType: string;
    filePath: string;
    sizeBytes: number;
    durationSec?: number;
    tags?: string[];
  }): MediaAsset {
    const id = uid("med");
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO media_library (id, name, kind, mime_type, file_path, size_bytes, duration_sec, tags_json, is_favorite, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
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
    const { filePath: _fp, ...pub } = this.getMediaAssetRaw(id)!;
    return pub;
  }

  updateMediaAsset(
    id: string,
    fields: Partial<{ name: string; kind: MediaAsset["kind"]; tags: string[]; isFavorite: boolean }>
  ): MediaAsset | null {
    const cur = this.getMediaAssetRaw(id);
    if (!cur) return null;
    this.handle
      .prepare(
        "UPDATE media_library SET name = ?, kind = ?, tags_json = ?, is_favorite = ? WHERE id = ?"
      )
      .run(
        fields.name ?? cur.name,
        fields.kind ?? cur.kind,
        JSON.stringify(fields.tags ?? cur.tags),
        (fields.isFavorite ?? cur.isFavorite) ? 1 : 0,
        id
      );
    const { filePath: _fp, ...pub } = this.getMediaAssetRaw(id)!;
    return pub;
  }

  deleteMediaAsset(id: string): boolean {
    const res = this.handle.prepare("DELETE FROM media_library WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  // ---- Brand Kits ----

  private mapBrandKit(row: Record<string, unknown>): BrandKit {
    return {
      id: String(row.id),
      name: String(row.name),
      logoAssetId: row.logo_asset_id ? String(row.logo_asset_id) : null,
      watermarkOpacity: Number(row.watermark_opacity ?? 0.75),
      watermarkPosition: (row.watermark_position as BrandKit["watermarkPosition"]) || "top-right",
      primaryColor: String(row.primary_color || "#FFFFFF"),
      accentColor: String(row.accent_color || "#4DA8FF"),
      secondaryColor: String(row.secondary_color || "#0E1520"),
      fontFamily: String(row.font_family || "DejaVu Sans"),
      subtitleStyle: (row.subtitle_style as BrandKit["subtitleStyle"]) || "tiktok_viral",
      introText: String(row.intro_text || ""),
      outroText: String(row.outro_text || ""),
      lowerThirdText: String(row.lower_third_text || ""),
      transition: (row.transition as BrandKit["transition"]) || "fade",
      isDefault: Boolean(row.is_default),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listBrandKits(): BrandKit[] {
    const rows = this.handle
      .prepare("SELECT * FROM brand_kits ORDER BY is_default DESC, created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBrandKit(r));
  }

  getBrandKit(id: string): BrandKit | null {
    const row = this.handle
      .prepare("SELECT * FROM brand_kits WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapBrandKit(row) : null;
  }

  createBrandKit(input: Omit<BrandKit, "id" | "createdAt" | "updatedAt">): BrandKit {
    const id = uid("bk");
    const ts = nowIso();
    if (input.isDefault) {
      this.handle.prepare("UPDATE brand_kits SET is_default = 0").run();
    }
    this.handle
      .prepare(
        `INSERT INTO brand_kits (
          id, name, logo_asset_id, watermark_opacity, watermark_position,
          primary_color, accent_color, secondary_color, font_family, subtitle_style,
          intro_text, outro_text, lower_third_text, transition, is_default, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
    return this.getBrandKit(id)!;
  }

  updateBrandKit(id: string, input: Partial<Omit<BrandKit, "id" | "createdAt" | "updatedAt">>): BrandKit | null {
    const cur = this.getBrandKit(id);
    if (!cur) return null;
    if (input.isDefault) {
      this.handle.prepare("UPDATE brand_kits SET is_default = 0").run();
    }
    this.handle
      .prepare(
        `UPDATE brand_kits SET
          name = ?, logo_asset_id = ?, watermark_opacity = ?, watermark_position = ?,
          primary_color = ?, accent_color = ?, secondary_color = ?, font_family = ?,
          subtitle_style = ?, intro_text = ?, outro_text = ?, lower_third_text = ?,
          transition = ?, is_default = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name ?? cur.name,
        input.logoAssetId !== undefined ? input.logoAssetId : cur.logoAssetId,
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
        (input.isDefault ?? cur.isDefault) ? 1 : 0,
        nowIso(),
        id
      );
    return this.getBrandKit(id);
  }

  deleteBrandKit(id: string): boolean {
    const res = this.handle.prepare("DELETE FROM brand_kits WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  // ---- Effect Presets ----

  private mapEffectPreset(row: Record<string, unknown>): EffectPreset {
    return {
      id: String(row.id),
      name: String(row.name),
      category: (row.category as EffectPreset["category"]) || "combo",
      description: String(row.description || ""),
      videoEffects: parseJson(String(row.video_effects_json || "{}"), {}),
      audioEffects: parseJson(String(row.audio_effects_json || "{}"), {}),
      isBuiltin: Boolean(row.is_builtin),
      createdAt: String(row.created_at),
    };
  }

  listEffectPresets(): EffectPreset[] {
    const rows = this.handle
      .prepare("SELECT * FROM effect_presets ORDER BY is_builtin DESC, created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapEffectPreset(r));
  }

  getEffectPreset(id: string): EffectPreset | null {
    const row = this.handle
      .prepare("SELECT * FROM effect_presets WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapEffectPreset(row) : null;
  }

  createEffectPreset(input: Omit<EffectPreset, "id" | "isBuiltin" | "createdAt">): EffectPreset {
    const id = uid("efx");
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO effect_presets (id, name, category, description, video_effects_json, audio_effects_json, is_builtin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        id,
        input.name,
        input.category,
        input.description,
        JSON.stringify(input.videoEffects),
        JSON.stringify(input.audioEffects),
        ts
      );
    return this.getEffectPreset(id)!;
  }

  deleteEffectPreset(id: string): boolean {
    const res = this.handle
      .prepare("DELETE FROM effect_presets WHERE id = ? AND is_builtin = 0")
      .run(id);
    return Number(res.changes) > 0;
  }

  // ---- Streamer Radar Events ----

  listStreamEvents(streamerId: string): StreamEvent[] {
    const rows = this.handle
      .prepare("SELECT * FROM stream_events WHERE streamer_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(streamerId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      streamerId: String(r.streamer_id),
      title: String(r.title),
      eventType: (r.event_type as StreamEvent["eventType"]) || "check",
      summary: String(r.summary || ""),
      durationMin: Number(r.duration_min || 0),
      createdAt: String(r.created_at),
    }));
  }

  addStreamEvent(input: Omit<StreamEvent, "id" | "createdAt">): StreamEvent {
    const id = uid("sev");
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO stream_events (id, streamer_id, title, event_type, summary, duration_min, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.streamerId, input.title, input.eventType, input.summary, input.durationMin, ts);
    return { ...input, id, createdAt: ts };
  }

  updateStreamerRadarMeta(
    id: string,
    fields: Partial<{ priority: string; status: string; processedHours: number }>
  ): void {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.priority !== undefined) {
      sets.push("priority = ?");
      params.push(fields.priority);
    }
    if (fields.status !== undefined) {
      sets.push("status = ?");
      params.push(fields.status);
    }
    if (fields.processedHours !== undefined) {
      sets.push("processed_hours = ?");
      params.push(fields.processedHours);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.handle.prepare(`UPDATE streamers SET ${sets.join(", ")} WHERE id = ?`).run(...(params as string[]));
  }

  // ---- AI Assistant Messages ----

  listAssistantMessages(projectId: string): AssistantMessage[] {
    const rows = this.handle
      .prepare("SELECT * FROM assistant_messages WHERE project_id = ? ORDER BY created_at ASC LIMIT 80")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      role: (r.role as "user" | "assistant") || "assistant",
      content: String(r.content || ""),
      source: (r.source as AssistantMessage["source"]) || "local-heuristic",
      actions: parseJson<AssistantAction[]>(String(r.actions_json || "[]"), []),
      createdAt: String(r.created_at),
    }));
  }

  addAssistantMessage(input: Omit<AssistantMessage, "id" | "createdAt">): AssistantMessage {
    const id = uid("msg");
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO assistant_messages (id, project_id, role, content, source, actions_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.projectId, input.role, input.content, input.source, JSON.stringify(input.actions), ts);
    return { ...input, id, createdAt: ts };
  }

  // ---- Project Revisions ----

  createRevision(projectId: string, label: string): ProjectRevision {
    const id = uid("rev");
    const ts = nowIso();
    const candidates = db.listCandidates(projectId);
    const clips = db.listClips(projectId);
    const snapshot = {
      candidates: candidates.map((c) => ({ id: c.id, selected: c.selected, title: c.title, hookSuggestion: c.hookSuggestion })),
      clips: clips.map((c) => ({ id: c.id, title: c.title, timeline: c.timeline, exportPreset: c.exportPreset })),
    };
    this.handle
      .prepare(
        `INSERT INTO project_revisions (id, project_id, label, snapshot_json, clip_count, candidate_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, projectId, label, JSON.stringify(snapshot), clips.length, candidates.length, ts);
    return {
      id,
      projectId,
      label,
      clipCount: clips.length,
      candidateCount: candidates.length,
      createdAt: ts,
    };
  }

  listRevisions(projectId: string): ProjectRevision[] {
    const rows = this.handle
      .prepare(
        "SELECT id, project_id, label, clip_count, candidate_count, created_at FROM project_revisions WHERE project_id = ? ORDER BY created_at DESC LIMIT 25"
      )
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      label: String(r.label),
      clipCount: Number(r.clip_count || 0),
      candidateCount: Number(r.candidate_count || 0),
      createdAt: String(r.created_at),
    }));
  }

  restoreRevision(projectId: string, revId: string): boolean {
    const row = this.handle
      .prepare("SELECT snapshot_json FROM project_revisions WHERE id = ? AND project_id = ?")
      .get(revId, projectId) as { snapshot_json?: string } | undefined;
    if (!row?.snapshot_json) return false;
    const snap = parseJson<{
      candidates?: Array<{ id: string; selected: boolean; title: string; hookSuggestion: string }>;
      clips?: Array<{ id: string; title: string; timeline: unknown; exportPreset: unknown }>;
    }>(row.snapshot_json, {});
    for (const c of snap.candidates || []) {
      db.updateCandidate(c.id, { selected: c.selected, title: c.title, hookSuggestion: c.hookSuggestion });
    }
    for (const cl of snap.clips || []) {
      db.updateClip(cl.id, {
        title: cl.title,
        timeline: cl.timeline as never,
        exportPreset: cl.exportPreset as never,
      });
    }
    return true;
  }

  // ---- Batch Runs ----

  listBatchRuns(): BatchRun[] {
    const rows = this.handle
      .prepare("SELECT * FROM batch_runs ORDER BY created_at DESC LIMIT 30")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      projectIds: parseJson<string[]>(String(r.project_ids_json || "[]"), []),
      templateId: r.template_id ? String(r.template_id) : null,
      status: (r.status as BatchRun["status"]) || "idle",
      totalItems: Number(r.total_items || 0),
      completedItems: Number(r.completed_items || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  createBatchRun(input: { name: string; projectIds: string[]; templateId: string | null }): BatchRun {
    const id = uid("bat");
    const ts = nowIso();
    this.handle
      .prepare(
        `INSERT INTO batch_runs (id, name, project_ids_json, template_id, status, total_items, completed_items, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'running', ?, 0, ?, ?)`
      )
      .run(id, input.name, JSON.stringify(input.projectIds), input.templateId, input.projectIds.length, ts, ts);
    return this.listBatchRuns().find((b) => b.id === id)!;
  }

  updateBatchRun(id: string, fields: Partial<{ status: BatchRun["status"]; completedItems: number }>): BatchRun | null {
    const cur = this.listBatchRuns().find((b) => b.id === id);
    if (!cur) return null;
    this.handle
      .prepare("UPDATE batch_runs SET status = ?, completed_items = ?, updated_at = ? WHERE id = ?")
      .run(fields.status ?? cur.status, fields.completedItems ?? cur.completedItems, nowIso(), id);
    return this.listBatchRuns().find((b) => b.id === id) || null;
  }

  // ---- Global Search ----

  globalSearch(query: string): GlobalSearchResult {
    const q = `%${query.trim().toLowerCase()}%`;
    if (query.trim().length === 0) {
      return { projects: [], clips: [], candidates: [], templates: [], streamers: [], mediaAssets: [] };
    }
    const projects = this.handle
      .prepare("SELECT id, title, status FROM projects WHERE lower(title) LIKE ? OR lower(category) LIKE ? LIMIT 8")
      .all(q, q) as Array<{ id: string; title: string; status: string }>;
    const clips = this.handle
      .prepare("SELECT id, project_id as projectId, title, status FROM clips WHERE lower(title) LIKE ? LIMIT 8")
      .all(q) as Array<{ id: string; projectId: string; title: string; status: string }>;
    const candidates = this.handle
      .prepare("SELECT id, project_id as projectId, title, score FROM candidates WHERE lower(title) LIKE ? OR lower(reason) LIKE ? LIMIT 8")
      .all(q, q) as Array<{ id: string; projectId: string; title: string; score: number }>;
    const templates = this.handle
      .prepare("SELECT id, name, aspect FROM templates WHERE lower(name) LIKE ? OR lower(description) LIKE ? LIMIT 6")
      .all(q, q) as Array<{ id: string; name: string; aspect: string }>;
    const streamers = this.handle
      .prepare("SELECT id, name, platform FROM streamers WHERE lower(name) LIKE ? OR lower(url) LIKE ? LIMIT 6")
      .all(q, q) as Array<{ id: string; name: string; platform: string }>;
    const mediaAssets = this.handle
      .prepare("SELECT id, name, kind FROM media_library WHERE lower(name) LIKE ? OR lower(tags_json) LIKE ? LIMIT 6")
      .all(q, q) as Array<{ id: string; name: string; kind: string }>;
    return { projects, clips, candidates, templates, streamers, mediaAssets };
  }
}

export const db25 = new StudioDatabase25();
