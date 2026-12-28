import crypto from "node:crypto";
import { db } from "./db.ts";
import type {
  CreatorToolRunResult,
  CreatorWorkflow,
  DirectorRun,
  EditPlan,
  FactoryRun,
  GameProfile,
  GamingEvent,
  MultimodalReport,
  PublishItem,
  ViralAnalysis,
  WorkflowRun,
} from "../src/types/studio30.ts";

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

class Studio30Db {
  private ready = false;

  private h() {
    const handle = db.getHandle();
    if (!this.ready) {
      this.migrate(handle);
      this.ready = true;
    }
    return handle;
  }

  private migrate(sql: ReturnType<typeof db.getHandle>): void {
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

    // Seed built-in Game Profiles
    const gpCount = (sql.prepare("SELECT COUNT(*) as c FROM game_profiles").get() as { c: number }).c;
    if (gpCount === 0) {
      const ts = nowIso();
      const ins = sql.prepare(`
        INSERT INTO game_profiles (id, name, slug, genre, chat_keywords_json, audio_spike_db, motion_sensitivity, hud_zones_json, highlight_duration_sec, recommended_layout, is_builtin, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      const builtins: Array<Omit<GameProfile, "isBuiltin" | "createdAt">> = [
        {
          id: "gp_cs2",
          name: "CS2 / Valorant",
          slug: "cs2-valorant",
          genre: "Tactical FPS",
          chatKeywords: ["ace", "clutch", "1v4", "1v5", "headshot", "pog", "nt", "gg", "эйс", "клатч", "голова"],
          audioSpikeDb: -7,
          motionSensitivity: 0.72,
          hudZones: [
            { label: "Killfeed", xPct: 68, yPct: 4, wPct: 29, hPct: 20 },
            { label: "Minimap", xPct: 2, yPct: 3, wPct: 20, hPct: 26 },
            { label: "WebCam", xPct: 2, yPct: 65, wPct: 22, hPct: 30 },
          ],
          highlightDurationSec: 18,
          recommendedLayout: "gaming_focus",
        },
        {
          id: "gp_dota2",
          name: "Dota 2 / League of Legends",
          slug: "dota2-lol",
          genre: "MOBA",
          chatKeywords: ["rampage", "penta", "ultra", "gg", "pog", "wtf", "рампага", "ульта", "камбэк"],
          audioSpikeDb: -8,
          motionSensitivity: 0.65,
          hudZones: [
            { label: "Teamfight Center", xPct: 22, yPct: 18, wPct: 56, hPct: 54 },
            { label: "Minimap", xPct: 1, yPct: 72, wPct: 19, hPct: 26 },
          ],
          highlightDurationSec: 24,
          recommendedLayout: "split",
        },
        {
          id: "gp_minecraft",
          name: "Minecraft / Sandbox",
          slug: "minecraft",
          genre: "Sandbox / Survival",
          chatKeywords: ["rip", "lmao", "oof", "creeper", "nooo", "хаха", "лол", "крипер"],
          audioSpikeDb: -9,
          motionSensitivity: 0.58,
          hudZones: [
            { label: "Action Center", xPct: 25, yPct: 20, wPct: 50, hPct: 55 },
            { label: "Hearts/Hotbar", xPct: 30, yPct: 84, wPct: 40, hPct: 14 },
          ],
          highlightDurationSec: 16,
          recommendedLayout: "face_track",
        },
        {
          id: "gp_generic",
          name: "Универсальный игровой стрим",
          slug: "generic-gaming",
          genre: "Action / Variety",
          chatKeywords: ["w", "pog", "clip", "lmao", "omg", "gg", "клип", "огонь", "жесть", "хаха"],
          audioSpikeDb: -8,
          motionSensitivity: 0.62,
          hudZones: [
            { label: "Main Action", xPct: 18, yPct: 15, wPct: 64, hPct: 62 },
          ],
          highlightDurationSec: 20,
          recommendedLayout: "blur",
        },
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

    // Seed built-in Creator Workflow templates
    const wfCount = (sql.prepare("SELECT COUNT(*) as c FROM creator_workflows").get() as { c: number }).c;
    if (wfCount === 0) {
      const ts = nowIso();
      const ins = sql.prepare(`
        INSERT INTO creator_workflows (id, name, description, trigger_type, trigger_config_json, steps_json, is_template, enabled, last_run_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, 1, NULL, ?, ?)
      `);
      ins.run(
        "wf_tpl_shorts",
        "Авто-Shorts из стрима",
        "Полная цепочка от анализа до готовых 9:16 клипов, обложек и черновиков Shorts/TikTok/Reels.",
        "on_import",
        JSON.stringify({ profile: "stream", minDurationSec: 15 }),
        JSON.stringify([
          { id: "st_1", kind: "import", label: "Проверка исходника", enabled: true, retries: 0 },
          { id: "st_2", kind: "analyze", label: "Мультимодальный анализ", enabled: true, retries: 1 },
          { id: "st_3", kind: "select_moments", label: "Отбор топ-моментов", enabled: true, retries: 0, conditionMinScore: 55 },
          { id: "st_4", kind: "edit_plan", label: "AI-монтаж и хуки", enabled: true, retries: 1 },
          { id: "st_5", kind: "subtitles", label: "Генерация и стиль субтитров", enabled: true, retries: 1 },
          { id: "st_6", kind: "covers", label: "Извлечение обложек", enabled: true, retries: 1 },
          { id: "st_7", kind: "export", label: "Экспорт MP4", enabled: true, retries: 1 },
          { id: "st_8", kind: "prepare_publish", label: "Подготовка публикаций", enabled: true, retries: 0 },
        ]),
        ts,
        ts
      );
      ins.run(
        "wf_tpl_podcast",
        "Подкаст → пакет нарезки",
        "Выделяет законченные тезисы, применяет субтитры Podcast и готовит описания для YouTube и Reels.",
        "manual",
        JSON.stringify({ profile: "podcast", minDurationSec: 20 }),
        JSON.stringify([
          { id: "sp_1", kind: "import", label: "Проверка аудио/видео", enabled: true, retries: 0 },
          { id: "sp_2", kind: "analyze", label: "Анализ речи и пауз", enabled: true, retries: 1 },
          { id: "sp_3", kind: "select_moments", label: "Выбор историй", enabled: true, retries: 0, conditionMinScore: 50 },
          { id: "sp_4", kind: "edit_plan", label: "Монтаж под спикеров", enabled: true, retries: 0 },
          { id: "sp_5", kind: "subtitles", label: "Чистые субтитры Podcast", enabled: true, retries: 1 },
          { id: "sp_6", kind: "covers", label: "Обложки", enabled: true, retries: 0 },
          { id: "sp_7", kind: "prepare_publish", label: "Черновики публикаций", enabled: true, retries: 0 },
        ]),
        ts,
        ts
      );
    }
  }

  // ---- Director Runs ----
  private mapDirectorRun(r: Record<string, unknown>): DirectorRun {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      autonomyLevel: r.autonomy_level as DirectorRun["autonomyLevel"],
      status: r.status as DirectorRun["status"],
      topic: String(r.topic || ""),
      contentType: String(r.content_type || ""),
      summary: String(r.summary || ""),
      sourcesUsed: parseJson(r.sources_used_json, []),
      stages: parseJson(r.stages_json, []),
      selectedCandidateIds: parseJson(r.selected_candidate_ids_json, []),
      editPlanIds: parseJson(r.edit_plan_ids_json, []),
      createdClipIds: parseJson(r.created_clip_ids_json, []),
      coverUrls: parseJson(r.cover_urls_json, []),
      publishItemIds: parseJson(r.publish_item_ids_json, []),
      verificationNotes: parseJson(r.verification_notes_json, []),
      errorText: String(r.error_text || ""),
      elapsedMs: Number(r.elapsed_ms || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createDirectorRun(input: Omit<DirectorRun, "id" | "createdAt" | "updatedAt">): DirectorRun {
    const id = makeId("dir");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO director_runs (
          id, project_id, autonomy_level, status, topic, content_type, summary,
          sources_used_json, stages_json, selected_candidate_ids_json, edit_plan_ids_json,
          created_clip_ids_json, cover_urls_json, publish_item_ids_json, verification_notes_json,
          error_text, elapsed_ms, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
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
    return this.getDirectorRun(id)!;
  }

  updateDirectorRun(id: string, patch: Partial<DirectorRun>): DirectorRun | null {
    const cur = this.getDirectorRun(id);
    if (!cur) return null;
    const next: DirectorRun = { ...cur, ...patch, updatedAt: nowIso() };
    this.h()
      .prepare(`
        UPDATE director_runs SET
          status=?, topic=?, content_type=?, summary=?, sources_used_json=?, stages_json=?,
          selected_candidate_ids_json=?, edit_plan_ids_json=?, created_clip_ids_json=?,
          cover_urls_json=?, publish_item_ids_json=?, verification_notes_json=?,
          error_text=?, elapsed_ms=?, updated_at=?
        WHERE id=?
      `)
      .run(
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

  getDirectorRun(id: string): DirectorRun | null {
    const row = this.h().prepare("SELECT * FROM director_runs WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapDirectorRun(row) : null;
  }

  listDirectorRuns(projectId?: string): DirectorRun[] {
    const rows = projectId
      ? (this.h().prepare("SELECT * FROM director_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 30").all(projectId) as Record<string, unknown>[])
      : (this.h().prepare("SELECT * FROM director_runs ORDER BY created_at DESC LIMIT 30").all() as Record<string, unknown>[]);
    return rows.map((r) => this.mapDirectorRun(r));
  }

  // ---- Multimodal Reports ----
  saveMultimodalReport(report: MultimodalReport): void {
    this.h()
      .prepare(`
        INSERT INTO multimodal_reports (project_id, report_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET report_json=excluded.report_json, updated_at=excluded.updated_at
      `)
      .run(report.projectId, JSON.stringify(report), report.updatedAt);
  }

  getMultimodalReport(projectId: string): MultimodalReport | null {
    const row = this.h().prepare("SELECT report_json FROM multimodal_reports WHERE project_id=?").get(projectId) as { report_json: string } | undefined;
    return row ? parseJson<MultimodalReport | null>(row.report_json, null) : null;
  }

  // ---- Edit Plans ----
  private mapEditPlan(r: Record<string, unknown>): EditPlan {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      clipId: r.clip_id ? String(r.clip_id) : null,
      candidateId: r.candidate_id ? String(r.candidate_id) : null,
      title: String(r.title),
      rationale: parseJson(r.rationale_json, []),
      actions: parseJson(r.actions_json, []),
      hookText: String(r.hook_text || ""),
      recommendedAspect: r.recommended_aspect as EditPlan["recommendedAspect"],
      recommendedLayout: r.recommended_layout as EditPlan["recommendedLayout"],
      recommendedSubtitleStyle: r.recommended_subtitle_style as EditPlan["recommendedSubtitleStyle"],
      bgmAssetId: r.bgm_asset_id ? String(r.bgm_asset_id) : null,
      beforeTimeline: parseJson(r.before_timeline_json, null),
      afterTimeline: parseJson(r.after_timeline_json, null),
      status: r.status as EditPlan["status"],
      source: String(r.source || "local-ffmpeg-signal"),
      createdAt: String(r.created_at),
    };
  }

  createEditPlan(input: Omit<EditPlan, "id" | "createdAt">): EditPlan {
    const id = makeId("ep");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO edit_plans (
          id, project_id, clip_id, candidate_id, title, rationale_json, actions_json,
          hook_text, recommended_aspect, recommended_layout, recommended_subtitle_style,
          bgm_asset_id, before_timeline_json, after_timeline_json, status, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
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
    return this.getEditPlan(id)!;
  }

  getEditPlan(id: string): EditPlan | null {
    const row = this.h().prepare("SELECT * FROM edit_plans WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapEditPlan(row) : null;
  }

  updateEditPlanStatus(id: string, status: EditPlan["status"], clipId?: string | null): EditPlan | null {
    const cur = this.getEditPlan(id);
    if (!cur) return null;
    this.h()
      .prepare("UPDATE edit_plans SET status=?, clip_id=? WHERE id=?")
      .run(status, clipId !== undefined ? clipId : cur.clipId, id);
    return this.getEditPlan(id);
  }

  listEditPlans(projectId: string): EditPlan[] {
    const rows = this.h()
      .prepare("SELECT * FROM edit_plans WHERE project_id=? ORDER BY created_at DESC LIMIT 60")
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => this.mapEditPlan(r));
  }

  // ---- Viral Analyses ----
  private mapViral(r: Record<string, unknown>): ViralAnalysis {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      candidateId: r.candidate_id ? String(r.candidate_id) : null,
      clipId: r.clip_id ? String(r.clip_id) : null,
      internalScore: Number(r.internal_score),
      factors: parseJson(r.factors_json, {
        hookStrength: 50,
        emotionalExpression: 50,
        standaloneClarity: 50,
        pacingDynamics: 50,
        surpriseFactor: 50,
        storyCompleteness: 50,
        audioQuality: 50,
        subtitleReadability: 50,
        visualAppeal: 50,
        durationFit: 50,
      }),
      explanation: String(r.explanation),
      weaknesses: parseJson(r.weaknesses_json, []),
      recommendations: parseJson(r.recommendations_json, []),
      altTitles: parseJson(r.alt_titles_json, []),
      coverConcepts: parseJson(r.cover_concepts_json, []),
      source: String(r.source),
      createdAt: String(r.created_at),
    };
  }

  saveViralAnalysis(input: Omit<ViralAnalysis, "id" | "createdAt">): ViralAnalysis {
    const id = makeId("vir");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO viral_analyses (
          id, project_id, candidate_id, clip_id, internal_score, factors_json,
          explanation, weaknesses_json, recommendations_json, alt_titles_json,
          cover_concepts_json, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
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
    const row = this.h().prepare("SELECT * FROM viral_analyses WHERE id=?").get(id) as Record<string, unknown>;
    return this.mapViral(row);
  }

  listViralAnalyses(projectId: string): ViralAnalysis[] {
    const rows = this.h()
      .prepare("SELECT * FROM viral_analyses WHERE project_id=? ORDER BY internal_score DESC, created_at DESC LIMIT 80")
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => this.mapViral(r));
  }

  // ---- Game Profiles & Gaming Events ----
  private mapGameProfile(r: Record<string, unknown>): GameProfile {
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      genre: String(r.genre),
      chatKeywords: parseJson(r.chat_keywords_json, []),
      audioSpikeDb: Number(r.audio_spike_db),
      motionSensitivity: Number(r.motion_sensitivity),
      hudZones: parseJson(r.hud_zones_json, []),
      highlightDurationSec: Number(r.highlight_duration_sec),
      recommendedLayout: r.recommended_layout as GameProfile["recommendedLayout"],
      isBuiltin: Number(r.is_builtin) === 1,
      createdAt: String(r.created_at),
    };
  }

  listGameProfiles(): GameProfile[] {
    const rows = this.h().prepare("SELECT * FROM game_profiles ORDER BY is_builtin DESC, created_at ASC").all() as Record<string, unknown>[];
    return rows.map((r) => this.mapGameProfile(r));
  }

  getGameProfile(id: string): GameProfile | null {
    const row = this.h().prepare("SELECT * FROM game_profiles WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapGameProfile(row) : null;
  }

  createGameProfile(input: Omit<GameProfile, "id" | "isBuiltin" | "createdAt">): GameProfile {
    const id = makeId("gp");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO game_profiles (
          id, name, slug, genre, chat_keywords_json, audio_spike_db, motion_sensitivity,
          hud_zones_json, highlight_duration_sec, recommended_layout, is_builtin, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `)
      .run(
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
    return this.getGameProfile(id)!;
  }

  deleteGameProfile(id: string): boolean {
    const res = this.h().prepare("DELETE FROM game_profiles WHERE id=? AND is_builtin=0").run(id);
    return Number(res.changes) > 0;
  }

  replaceGamingEvents(projectId: string, profileId: string, events: Array<Omit<GamingEvent, "id" | "createdAt">>): GamingEvent[] {
    const sql = this.h();
    sql.prepare("DELETE FROM gaming_events WHERE project_id=? AND profile_id=?").run(projectId, profileId);
    const ins = sql.prepare(`
      INSERT INTO gaming_events (
        id, project_id, profile_id, timestamp_sec, end_sec, event_kind,
        title, confidence, audio_score, motion_score, chat_score, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ts = nowIso();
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

  listGamingEvents(projectId: string): GamingEvent[] {
    const rows = this.h()
      .prepare("SELECT * FROM gaming_events WHERE project_id=? ORDER BY timestamp_sec ASC LIMIT 120")
      .all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      profileId: String(r.profile_id),
      timestampSec: Number(r.timestamp_sec),
      endSec: Number(r.end_sec),
      eventKind: r.event_kind as GamingEvent["eventKind"],
      title: String(r.title),
      confidence: Number(r.confidence),
      audioScore: Number(r.audio_score),
      motionScore: Number(r.motion_score),
      chatScore: Number(r.chat_score),
      source: String(r.source),
      createdAt: String(r.created_at),
    }));
  }

  // ---- Creator Workflows ----
  private mapWorkflow(r: Record<string, unknown>): CreatorWorkflow {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description || ""),
      triggerType: r.trigger_type as CreatorWorkflow["triggerType"],
      triggerConfig: parseJson(r.trigger_config_json, {}),
      steps: parseJson(r.steps_json, []),
      isTemplate: Number(r.is_template) === 1,
      enabled: Number(r.enabled) === 1,
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listWorkflows(): CreatorWorkflow[] {
    const rows = this.h().prepare("SELECT * FROM creator_workflows ORDER BY is_template DESC, updated_at DESC").all() as Record<string, unknown>[];
    return rows.map((r) => this.mapWorkflow(r));
  }

  getWorkflow(id: string): CreatorWorkflow | null {
    const row = this.h().prepare("SELECT * FROM creator_workflows WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWorkflow(row) : null;
  }

  createWorkflow(input: Omit<CreatorWorkflow, "id" | "lastRunAt" | "createdAt" | "updatedAt">): CreatorWorkflow {
    const id = makeId("wf");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO creator_workflows (id, name, description, trigger_type, trigger_config_json, steps_json, is_template, enabled, last_run_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
      `)
      .run(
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
    return this.getWorkflow(id)!;
  }

  updateWorkflow(id: string, patch: Partial<CreatorWorkflow>): CreatorWorkflow | null {
    const cur = this.getWorkflow(id);
    if (!cur) return null;
    const next: CreatorWorkflow = { ...cur, ...patch, updatedAt: nowIso() };
    this.h()
      .prepare(`
        UPDATE creator_workflows SET name=?, description=?, trigger_type=?, trigger_config_json=?, steps_json=?, enabled=?, last_run_at=?, updated_at=?
        WHERE id=?
      `)
      .run(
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

  deleteWorkflow(id: string): boolean {
    const res = this.h().prepare("DELETE FROM creator_workflows WHERE id=? AND is_template=0").run(id);
    return Number(res.changes) > 0;
  }

  private mapWorkflowRun(r: Record<string, unknown>): WorkflowRun {
    return {
      id: String(r.id),
      workflowId: String(r.workflow_id),
      projectId: String(r.project_id),
      status: r.status as WorkflowRun["status"],
      currentStepIndex: Number(r.current_step_index || 0),
      logs: parseJson(r.logs_json, []),
      attempts: Number(r.attempts || 1),
      errorText: String(r.error_text || ""),
      elapsedMs: Number(r.elapsed_ms || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createWorkflowRun(workflowId: string, projectId: string): WorkflowRun {
    const id = makeId("wfr");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO workflow_runs (id, workflow_id, project_id, status, current_step_index, logs_json, attempts, error_text, elapsed_ms, created_at, updated_at)
        VALUES (?, ?, ?, 'queued', 0, '[]', 1, '', 0, ?, ?)
      `)
      .run(id, workflowId, projectId, ts, ts);
    return this.getWorkflowRun(id)!;
  }

  getWorkflowRun(id: string): WorkflowRun | null {
    const row = this.h().prepare("SELECT * FROM workflow_runs WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWorkflowRun(row) : null;
  }

  updateWorkflowRun(id: string, patch: Partial<WorkflowRun>): WorkflowRun | null {
    const cur = this.getWorkflowRun(id);
    if (!cur) return null;
    const next: WorkflowRun = { ...cur, ...patch, updatedAt: nowIso() };
    this.h()
      .prepare(`
        UPDATE workflow_runs SET status=?, current_step_index=?, logs_json=?, attempts=?, error_text=?, elapsed_ms=?, updated_at=?
        WHERE id=?
      `)
      .run(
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

  listWorkflowRuns(limit = 30): WorkflowRun[] {
    const rows = this.h().prepare("SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapWorkflowRun(r));
  }

  // ---- Publishing Center ----
  private mapPublish(r: Record<string, unknown>): PublishItem {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      clipId: r.clip_id ? String(r.clip_id) : null,
      platform: r.platform as PublishItem["platform"],
      title: String(r.title),
      description: String(r.description || ""),
      hashtags: parseJson(r.hashtags_json, []),
      coverUrl: r.cover_url ? String(r.cover_url) : null,
      scheduledFor: r.scheduled_for ? String(r.scheduled_for) : null,
      status: r.status as PublishItem["status"],
      specCheck: parseJson(r.spec_check_json, { passed: true, items: [] }),
      safeZoneCheck: parseJson(r.safe_zone_check_json, { passed: true, items: [] }),
      apiStatusNote: String(r.api_status_note || ""),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createPublishItem(input: Omit<PublishItem, "id" | "createdAt" | "updatedAt">): PublishItem {
    const id = makeId("pub");
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO publish_items (
          id, project_id, clip_id, platform, title, description, hashtags_json,
          cover_url, scheduled_for, status, spec_check_json, safe_zone_check_json,
          api_status_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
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
    return this.getPublishItem(id)!;
  }

  getPublishItem(id: string): PublishItem | null {
    const row = this.h().prepare("SELECT * FROM publish_items WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapPublish(row) : null;
  }

  updatePublishItem(id: string, patch: Partial<PublishItem>): PublishItem | null {
    const cur = this.getPublishItem(id);
    if (!cur) return null;
    const next: PublishItem = { ...cur, ...patch, updatedAt: nowIso() };
    this.h()
      .prepare(`
        UPDATE publish_items SET title=?, description=?, hashtags_json=?, cover_url=?, scheduled_for=?, status=?, spec_check_json=?, safe_zone_check_json=?, api_status_note=?, updated_at=?
        WHERE id=?
      `)
      .run(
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

  deletePublishItem(id: string): boolean {
    return Number(this.h().prepare("DELETE FROM publish_items WHERE id=?").run(id).changes) > 0;
  }

  listPublishItems(projectId?: string): PublishItem[] {
    const rows = projectId
      ? (this.h().prepare("SELECT * FROM publish_items WHERE project_id=? ORDER BY created_at DESC LIMIT 100").all(projectId) as Record<string, unknown>[])
      : (this.h().prepare("SELECT * FROM publish_items ORDER BY COALESCE(scheduled_for, created_at) ASC LIMIT 120").all() as Record<string, unknown>[]);
    return rows.map((r) => this.mapPublish(r));
  }

  // ---- Content Factory Runs ----
  private mapFactory(r: Record<string, unknown>): FactoryRun {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      status: r.status as FactoryRun["status"],
      config: parseJson(r.config_json, {
        shortsCount: 3,
        horizontalCount: 1,
        podcastCount: 1,
        subtitleVariants: ["tiktok_viral", "minimal"],
        autoCovers: true,
        autoPublishDrafts: true,
        autoExport: false,
      }),
      report: parseJson(r.report_json, {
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
        errors: [],
      }),
      createdClipIds: parseJson(r.created_clip_ids_json, []),
      coverUrls: parseJson(r.cover_urls_json, []),
      publishItemIds: parseJson(r.publish_item_ids_json, []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createFactoryRun(projectId: string, config: FactoryRun["config"]): FactoryRun {
    const id = makeId("fac");
    const ts = nowIso();
    const emptyReport: FactoryRun["report"] = {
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
      errors: [],
    };
    this.h()
      .prepare(`
        INSERT INTO factory_runs (id, project_id, status, config_json, report_json, created_clip_ids_json, cover_urls_json, publish_item_ids_json, created_at, updated_at)
        VALUES (?, ?, 'running', ?, ?, '[]', '[]', '[]', ?, ?)
      `)
      .run(id, projectId, JSON.stringify(config), JSON.stringify(emptyReport), ts, ts);
    return this.getFactoryRun(id)!;
  }

  getFactoryRun(id: string): FactoryRun | null {
    const row = this.h().prepare("SELECT * FROM factory_runs WHERE id=?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapFactory(row) : null;
  }

  updateFactoryRun(id: string, patch: Partial<FactoryRun>): FactoryRun | null {
    const cur = this.getFactoryRun(id);
    if (!cur) return null;
    const next: FactoryRun = { ...cur, ...patch, updatedAt: nowIso() };
    this.h()
      .prepare(`
        UPDATE factory_runs SET status=?, report_json=?, created_clip_ids_json=?, cover_urls_json=?, publish_item_ids_json=?, updated_at=?
        WHERE id=?
      `)
      .run(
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

  listFactoryRuns(projectId?: string): FactoryRun[] {
    const rows = projectId
      ? (this.h().prepare("SELECT * FROM factory_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 30").all(projectId) as Record<string, unknown>[])
      : (this.h().prepare("SELECT * FROM factory_runs ORDER BY created_at DESC LIMIT 30").all() as Record<string, unknown>[]);
    return rows.map((r) => this.mapFactory(r));
  }

  // ---- Engine Cache & Crash Recovery ----
  recordCacheEntry(cacheKey: string, kind: string, filePath: string, bytes: number): void {
    const ts = nowIso();
    this.h()
      .prepare(`
        INSERT INTO engine_cache (cache_key, kind, file_path, bytes, hits, created_at, last_used_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET hits=hits+1, bytes=excluded.bytes, last_used_at=excluded.last_used_at
      `)
      .run(cacheKey, kind, filePath, bytes, ts, ts);
  }

  getCacheSummary(): { entries: number; bytes: number } {
    const row = this.h().prepare("SELECT COUNT(*) as c, COALESCE(SUM(bytes), 0) as b FROM engine_cache").get() as { c: number; b: number };
    return { entries: Number(row.c || 0), bytes: Number(row.b || 0) };
  }

  clearEngineCacheRows(): number {
    return Number(this.h().prepare("DELETE FROM engine_cache").run().changes);
  }

  recoverInterruptedJobs(): number {
    const ts = nowIso();
    const res = this.h()
      .prepare(
        "UPDATE jobs SET status='error', stage='Прервано перезапуском', error_text='Задача была прервана при перезапуске сервера и может быть перезапущена', finished_at=? WHERE status='running' OR status='queued'"
      )
      .run(ts);
    this.h()
      .prepare("UPDATE director_runs SET status='error', error_text='Прервано перезапуском сервера', updated_at=? WHERE status='running' OR status='queued'")
      .run(ts);
    this.h()
      .prepare("UPDATE workflow_runs SET status='stopped', error_text='Прервано перезапуском сервера', updated_at=? WHERE status='running' OR status='queued'")
      .run(ts);
    return Number(res.changes || 0);
  }

  // ---- Creator Lab Tools ----
  saveToolRun(toolId: string, projectId: string | null, result: CreatorToolRunResult): void {
    this.h()
      .prepare("INSERT INTO creator_tool_runs (id, tool_id, project_id, result_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(makeId("ctr"), toolId, projectId, JSON.stringify(result), result.executedAt);
  }

  listToolRuns(toolId?: string): CreatorToolRunResult[] {
    const rows = toolId
      ? (this.h().prepare("SELECT result_json FROM creator_tool_runs WHERE tool_id=? ORDER BY created_at DESC LIMIT 20").all(toolId) as { result_json: string }[])
      : (this.h().prepare("SELECT result_json FROM creator_tool_runs ORDER BY created_at DESC LIMIT 40").all() as { result_json: string }[]);
    return rows.map((r) => parseJson<CreatorToolRunResult>(r.result_json, null as unknown as CreatorToolRunResult)).filter(Boolean);
  }

  setKv(key: string, value: unknown): void {
    this.h()
      .prepare(`
        INSERT INTO creator_kv (key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at
      `)
      .run(key, JSON.stringify(value), nowIso());
  }

  getKv<T>(key: string, fallback: T): T {
    const row = this.h().prepare("SELECT value_json FROM creator_kv WHERE key=?").get(key) as { value_json: string } | undefined;
    return row ? parseJson<T>(row.value_json, fallback) : fallback;
  }
}

export const db30 = new Studio30Db();
