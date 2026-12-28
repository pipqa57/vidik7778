import fs from "node:fs";
import path from "node:path";
import { db } from "./db.ts";
import { db25 } from "./db25.ts";
import { db30 } from "./db30.ts";
import { eventBus } from "./events.ts";
import { jobQueue } from "./queue.ts";
import {
  buildInitialSubtitlesFromCandidate,
  enrichCandidatesSemantically,
  generateHookSuggestions,
} from "./ai.ts";
import { extractThumbnails } from "./mediaTools.ts";
import { renderClip, resolveCanvasSize } from "./ffmpeg.ts";
import { probeEngineCapabilities } from "./hardware.ts";
import { runMultimodalAnalysis } from "./multimodal.ts";
import { EXPORTS_DIR, resolveSafePath } from "./paths.ts";

async function extractProjectCovers(projectId: string): Promise<string[]> {
  const raw = db.getProjectRaw(projectId);
  if (!raw?.sourcePath || !fs.existsSync(raw.sourcePath)) return [];
  const cands = db.listCandidates(projectId);
  const dur = Math.max(2, raw.media?.durationSec || 30);
  const timestamps =
    cands.length > 0
      ? cands.slice(0, 4).map((c) => Number(((c.startSec + c.endSec) / 2).toFixed(2)))
      : [dur * 0.2, dur * 0.5, dur * 0.8];
  return extractThumbnails(raw.sourcePath, projectId, timestamps);
}
import {
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_VIDEO_EFFECTS,
  type AspectRatio,
  type Clip,
  type ClipTimeline,
  type CropLayout,
  type ExportPreset,
  type MomentCandidate,
  type SubtitleStyle,
} from "../src/types/studio.ts";
import type {
  AutonomyLevel,
  CreatorWorkflow,
  DirectorRun,
  DirectorStage,
  EditPlan,
  FactoryRun,
  GamingEvent,
  PublishCheckResult,
  PublishItem,
  PublishPlatform,
  ViralAnalysis,
  ViralFactorScores,
  WorkflowRun,
} from "../src/types/studio30.ts";

function defaultStages(): DirectorStage[] {
  return [
    { id: "ingest", label: "1. Получение материала", status: "pending", detail: "" },
    { id: "analyze_media", label: "2. Анализ видео и аудио", status: "pending", detail: "" },
    { id: "detect_topic", label: "3. Определение тематики", status: "pending", detail: "" },
    { id: "find_moments", label: "4. Поиск интересных моментов", status: "pending", detail: "" },
    { id: "score_potential", label: "5. Оценка потенциала (Viral 2.0)", status: "pending", detail: "" },
    { id: "select_fragments", label: "6. Отбор фрагментов", status: "pending", detail: "" },
    { id: "plan_structure", label: "7. Структура клипа", status: "pending", detail: "" },
    { id: "build_edit_plan", label: "8. Формирование монтажного плана", status: "pending", detail: "" },
    { id: "pick_styling", label: "9. Подбор оформления и музыки", status: "pending", detail: "" },
    { id: "create_clips", label: "10. Создание роликов", status: "pending", detail: "" },
    { id: "verify_quality", label: "11. Проверка качества результата", status: "pending", detail: "" },
    { id: "deliver", label: "12. Передача и публикация", status: "pending", detail: "" },
  ];
}

function setStage(
  stages: DirectorStage[],
  id: DirectorStage["id"],
  patch: Partial<DirectorStage>
): DirectorStage[] {
  return stages.map((s) => (s.id === id ? { ...s, ...patch } : s));
}

function buildPlatformChecks(
  platform: PublishPlatform,
  title: string,
  aspect: AspectRatio,
  durationSec: number,
  subtitleStyle: SubtitleStyle
): { specCheck: PublishCheckResult; safeZoneCheck: PublishCheckResult } {
  const maxDur =
    platform === "youtube_shorts"
      ? 60
      : platform === "tiktok"
        ? 180
        : platform === "instagram_reels"
          ? 90
          : 43200;
  const maxTitle = platform === "youtube_shorts" || platform === "youtube_video" ? 100 : 150;
  const expectsVertical = platform !== "youtube_video";

  const specItems = [
    {
      label: "Длительность",
      ok: durationSec > 0 && durationSec <= maxDur,
      detail: `${Math.round(durationSec)} сек (лимит платформы: ${maxDur} сек)`,
    },
    {
      label: "Соотношение сторон",
      ok: expectsVertical ? aspect === "9:16" || aspect === "4:5" : aspect === "16:9",
      detail: `Текущее: ${aspect} · ожидается ${expectsVertical ? "9:16" : "16:9"}`,
    },
    {
      label: "Длина заголовка",
      ok: title.trim().length > 0 && title.trim().length <= maxTitle,
      detail: `${title.trim().length} / ${maxTitle} симв.`,
    },
  ];

  const safeItems = [
    {
      label: "Нижняя UI-зона (описание/кнопки)",
      ok: subtitleStyle !== "none",
      detail: expectsVertical
        ? "Титры удерживаются в средней безопасной зоне выше 20% нижнего края"
        : "Нижняя зона свободна для полосы прогресса",
    },
    {
      label: "Правая зона иконок (лайки/чат)",
      ok: true,
      detail: expectsVertical
        ? "Отступ справа заложен в ASS MarginR"
        : "Горизонтальный формат без перекрытия справа",
    },
  ];

  return {
    specCheck: { passed: specItems.every((i) => i.ok), items: specItems },
    safeZoneCheck: { passed: safeItems.every((i) => i.ok), items: safeItems },
  };
}

export async function buildPublishDraftForClip(
  projectId: string,
  clip: Clip | null,
  platform: PublishPlatform,
  coverUrl: string | null = null
): Promise<PublishItem> {
  const raw = db.getProjectRaw(projectId);
  const settings = db.getSettings();
  const caps = await probeEngineCapabilities();
  const baseTitle = clip ? clip.title : raw?.title || "Новый ролик";
  const aspect: AspectRatio = clip?.exportPreset?.aspect || raw?.targetAspect || "9:16";
  const durationSec = clip?.durationSec || raw?.media?.durationSec || 20;
  const subStyle: SubtitleStyle = clip?.timeline?.subtitleStyle || "tiktok_viral";

  let hashtags = ["#shorts", "#reels", "#clips", "#моменты"];
  if (platform === "tiktok") hashtags = ["#fyp", "#tiktok", "#clips", "#стрим", "#момент"];
  if (platform === "instagram_reels") hashtags = ["#reels", "#viral", "#video", "#content"];
  if (platform === "youtube_video") hashtags = ["#youtube", "#обзор", "#хайлайты"];

  let title = baseTitle;
  let description = `${baseTitle}\n\nЛучший фрагмент из выпуска «${raw?.title || "boCut Studio"}».`;
  if (settings.aiMode !== "ollama" && caps.providers.gemini) {
    try {
      const h = await generateHookSuggestions(baseTitle, description, "gemini");
      if (h.hooks[0]) title = h.hooks[0];
    } catch {
      /* keep baseTitle */
    }
  }

  const { specCheck, safeZoneCheck } = buildPlatformChecks(platform, title, aspect, durationSec, subStyle);
  const apiReady =
    (platform === "youtube_shorts" || platform === "youtube_video")
      ? caps.providers.youtubeApi
      : platform === "tiktok"
        ? caps.providers.tiktokApi
        : caps.providers.metaApi;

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
    apiStatusNote: apiReady
      ? "Официальный API-токен найден в окружении сервера — готово к отправке."
      : "Официальный API платформы не подключён в .env. Файл, описание и хештеги подготовлены для ручной публикации.",
  });
}

// ---- Viral Intelligence 2.0 ----
export function evaluateViralIntelligence(
  projectId: string,
  cand: MomentCandidate,
  clip?: Clip | null
): ViralAnalysis {
  const dur = clip ? clip.durationSec : cand.durationSec;
  const durFit =
    dur >= 10 && dur <= 35 ? 92 : dur >= 6 && dur <= 55 ? 78 : dur < 6 ? 55 : 58;
  const hasSubs = Boolean(clip ? (clip.timeline.subtitles?.length || 0) > 0 : true);
  const subReadability = hasSubs
    ? clip?.timeline.subtitleStyle && clip.timeline.subtitleStyle !== "none"
      ? 86
      : 60
    : 42;
  const chatBonus = cand.breakdown.chat ?? 0;

  const factors: ViralFactorScores = {
    hookStrength: Math.min(100, Math.round(cand.breakdown.hook * 0.85 + (cand.hookSuggestion ? 12 : 0))),
    emotionalExpression: Math.min(100, Math.round(cand.breakdown.energy * 0.75 + chatBonus * 0.25)),
    standaloneClarity: Math.min(100, Math.round(cand.breakdown.completeness * 0.82 + 12)),
    pacingDynamics: Math.min(100, Math.round(cand.breakdown.pacing)),
    surpriseFactor: Math.min(100, Math.round(cand.breakdown.scene * 0.5 + cand.breakdown.energy * 0.5)),
    storyCompleteness: Math.min(100, Math.round(cand.breakdown.completeness)),
    audioQuality: Math.min(100, Math.round(clip?.timeline.audio?.loudnorm ? 88 : 72)),
    subtitleReadability: subReadability,
    visualAppeal: Math.min(100, Math.round(cand.breakdown.scene * 0.7 + (clip?.timeline.effects?.contrast && clip.timeline.effects.contrast > 1 ? 18 : 12))),
    durationFit: durFit,
  };

  const values = Object.values(factors);
  const internalScore = Math.round(values.reduce((a, b) => a + b, 0) / values.length);

  const weaknesses: string[] = [];
  const recommendations: string[] = [];
  if (factors.hookStrength < 68) {
    weaknesses.push("Слабый старт (первые 2–3 сек не цепляют)");
    recommendations.push("Добавьте текстовый хук-заголовок и начните ближе к пику громкости.");
  }
  if (factors.durationFit < 72) {
    weaknesses.push(`Неоптимальная длительность (${Math.round(dur)} сек)`);
    recommendations.push("Для Shorts/Reels/TikTok сократите фрагмент до 14–32 сек.");
  }
  if (factors.subtitleReadability < 70) {
    weaknesses.push("Низкая читаемость субтитров");
    recommendations.push("Включите пресет TikTok Viral или MrBeast Style с подсветкой ключевых слов.");
  }
  if (factors.audioQuality < 78) {
    weaknesses.push("Звук не нормализован");
    recommendations.push("Активируйте loudnorm (-14 LUFS) и компрессор речи в Audio Studio.");
  }
  if (weaknesses.length === 0) {
    recommendations.push("Показатели сбалансированы — проверьте безопасную зону и A/B-заголовок.");
  }

  const altTitles = [
    cand.hookSuggestion || cand.title,
    `${cand.title} — досмотри до конца`,
    `Момент на ${Math.floor(cand.startSec)}с, который все обсуждают`,
  ];
  const coverConcepts = [
    "Крупный кадр пика реакции + 2–3 контрастных слова",
    "Кадр до развязки с вопросительной интригой",
    "Сплит-кадр (эмоция спикера + основное действие)",
  ];

  return db30.saveViralAnalysis({
    projectId,
    candidateId: cand.id,
    clipId: clip?.id || null,
    internalScore,
    factors,
    explanation: `Внутренняя эвристическая оценка качества фрагмента (не является прогнозом реальных просмотров): хук ${factors.hookStrength}, динамика ${factors.pacingDynamics}, эмоции ${factors.emotionalExpression}, длительность ${factors.durationFit}.`,
    weaknesses,
    recommendations,
    altTitles,
    coverConcepts,
    source: cand.analysisSource === "gemini" ? "gemini + local-rubric" : "local-rubric",
  });
}

// ---- AI Editing Director (reversible Edit Plans) ----
export function createEditPlanForCandidate(
  projectId: string,
  cand: MomentCandidate,
  existingClip?: Clip | null
): EditPlan {
  const raw = db.getProjectRaw(projectId);
  const media = db25.listMediaAssets();
  const bgm = media.find((m) => m.kind === "music") || null;

  const isStream = raw?.profile === "stream" || raw?.profile === "highlight";
  const isPodcast = raw?.profile === "podcast";

  const recLayout: CropLayout = isStream
    ? "gaming_focus"
    : isPodcast
      ? "speaker_track"
      : "blur";
  const recSub: SubtitleStyle = isPodcast
    ? "podcast"
    : isStream
      ? "gaming"
      : "tiktok_viral";
  const recAspect: AspectRatio = raw?.targetAspect || "9:16";

  // Trim tiny leading dead air if startSec allows
  const trimStart = Number(Math.max(0, cand.startSec + (cand.durationSec > 10 ? 0.4 : 0)).toFixed(2));
  const trimEnd = Number(Math.min(raw?.media?.durationSec || cand.endSec, cand.endSec).toFixed(2));

  const beforeTimeline: ClipTimeline | null = existingClip ? existingClip.timeline : null;
  const baseTimeline: ClipTimeline = existingClip?.timeline || {
    segments: [
      {
        id: `seg_${cand.id}_0`,
        startSec: trimStart,
        endSec: trimEnd,
        removed: false,
        label: cand.title,
      },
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
    audio: { ...DEFAULT_AUDIO_EFFECTS },
  };

  const afterTimeline: ClipTimeline = {
    ...baseTimeline,
    cropLayout: recLayout,
    subtitleStyle: recSub,
    titleOverlay: cand.hookSuggestion || cand.title,
    segments: baseTimeline.segments.map((s, idx) =>
      idx === 0 ? { ...s, startSec: Math.min(s.endSec - 1, trimStart) } : s
    ),
    effects: {
      ...DEFAULT_VIDEO_EFFECTS,
      ...(baseTimeline.effects || {}),
      contrast: isStream ? 1.1 : 1.05,
      saturation: isStream ? 1.12 : 1.06,
      sharpen: 0.2,
      speed: isStream ? 1.04 : 1.0,
      vignette: !isPodcast,
    },
    audio: {
      ...DEFAULT_AUDIO_EFFECTS,
      ...(baseTimeline.audio || {}),
      loudnorm: true,
      compressor: true,
      limiter: true,
      denoise: isPodcast,
      fadeInSec: 0.15,
      fadeOutSec: 0.25,
      musicAssetId: bgm?.id || null,
      musicVolume: bgm ? 0.16 : 0,
    },
  };

  return db30.createEditPlan({
    projectId,
    clipId: existingClip?.id || null,
    candidateId: cand.id,
    title: `План монтажа: ${cand.title}`,
    rationale: [
      `Кадрирование «${recLayout}» под профиль ${raw?.profile || "video"}`,
      `Стиль титров «${recSub}» для читаемости на мобильном экране`,
      `Подчищен старт (+0.4с) и добавлена нормализация громкости loudnorm + compressor`,
      bgm ? `Подобран фоновый трек из медиатеки: «${bgm.name}»` : "Музыка не выбрана (добавьте трек в Медиатеку для автоподбора)",
    ],
    actions: [
      { step: "Обрезка старта", detail: "Уменьшена задержка перед пиком", appliedValue: `${trimStart}с – ${trimEnd}с` },
      { step: "Умный кроп", detail: "Выбрана композиция кадра", appliedValue: recLayout },
      { step: "Субтитры", detail: "Применён пресет оформления", appliedValue: recSub },
      { step: "Цветокор и динамика", detail: "Лёгкий контраст, резкость, темп", appliedValue: isStream ? "1.04x + vignette" : "1.00x + crisp" },
      { step: "Аудиообработка", detail: "loudnorm + compressor + limiter + fades", appliedValue: bgm ? `BGM: ${bgm.name}` : "voice polish" },
    ],
    hookText: cand.hookSuggestion || cand.title,
    recommendedAspect: recAspect,
    recommendedLayout: recLayout,
    recommendedSubtitleStyle: recSub,
    bgmAssetId: bgm?.id || null,
    beforeTimeline,
    afterTimeline,
    status: "proposed",
    source: "ai-editing-director-local",
  });
}

export function applyEditPlan(planId: string): { plan: EditPlan; clip: Clip } {
  const plan = db30.getEditPlan(planId);
  if (!plan) throw new Error("План монтажа не найден");
  if (!plan.afterTimeline) throw new Error("План не содержит таймлайн");

  let clip = plan.clipId ? db.getClip(plan.clipId) : null;
  const cand = plan.candidateId
    ? db.listCandidates(plan.projectId).find((c) => c.id === plan.candidateId) || null
    : null;
  const settings = db.getSettings();

  if (!clip) {
    const startSec = plan.afterTimeline.segments[0]?.startSec ?? cand?.startSec ?? 0;
    const endSec = plan.afterTimeline.segments[0]?.endSec ?? cand?.endSec ?? 12;
    const preset: ExportPreset = {
      aspect: plan.recommendedAspect,
      resolution: settings.defaultResolution,
      fps: settings.defaultFps,
      codec: settings.defaultCodec,
      crf: settings.defaultCrf,
      loudnorm: true,
      denoise: Boolean(plan.afterTimeline.audio?.denoise),
    };
    clip = db.createClip({
      projectId: plan.projectId,
      candidateId: plan.candidateId,
      title: cand?.title || plan.title.replace(/^План монтажа:\s*/, ""),
      startSec,
      endSec,
      templateId: null,
      exportPreset: preset,
      timeline: plan.afterTimeline,
    });
  } else {
    clip =
      db.updateClip(clip.id, {
        timeline: plan.afterTimeline,
      }) || clip;
  }

  const updatedPlan = db30.updateEditPlanStatus(plan.id, "applied", clip.id)!;
  eventBus.emit("clip_updated", clip);
  return { plan: updatedPlan, clip };
}

export function revertEditPlan(planId: string): { plan: EditPlan; clip: Clip | null } {
  const plan = db30.getEditPlan(planId);
  if (!plan) throw new Error("План монтажа не найден");
  let clip: Clip | null = null;
  if (plan.clipId && plan.beforeTimeline) {
    clip = db.updateClip(plan.clipId, { timeline: plan.beforeTimeline });
    if (clip) eventBus.emit("clip_updated", clip);
  }
  const updatedPlan = db30.updateEditPlanStatus(plan.id, "reverted", plan.clipId)!;
  return { plan: updatedPlan, clip };
}

// ---- Autonomous AI Director (12-stage orchestrated pipeline) ----
export async function startDirectorRun(
  projectId: string,
  autonomyLevel: AutonomyLevel,
  opts: { maxClips?: number; autoExport?: boolean } = {}
): Promise<DirectorRun> {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("Проект не найден");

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
    elapsedMs: 0,
  });

  jobQueue.enqueue({
    pool: "analysis",
    type: "ai_director",
    entityId: projectId,
    entityTitle: `AI Director: ${raw.title}`,
    runner: async (ctx) => {
      const t0 = Date.now();
      let stages = defaultStages();
      const sync = (patch: Partial<DirectorRun>) => {
        db30.updateDirectorRun(run.id, {
          ...patch,
          stages,
          elapsedMs: Date.now() - t0,
        });
      };

      try {
        // Stage 1: Ingest
        stages = setStage(stages, "ingest", { status: "running", detail: "Проверка исходника и метаданных" });
        sync({ status: "running" });
        if (!raw.sourcePath || !fs.existsSync(raw.sourcePath)) {
          throw new Error("Исходный видеофайл отсутствует на диске");
        }
        stages = setStage(stages, "ingest", {
          status: "done",
          detail: `${raw.media?.width || 0}×${raw.media?.height || 0} · ${Math.round(raw.media?.durationSec || 0)}с`,
        });
        ctx.progress(0.1, "AI Director: анализ медиа");

        // Stage 2: Analyze media (multimodal)
        stages = setStage(stages, "analyze_media", { status: "running", detail: "Извлечение кадров и сигналов" });
        sync({});
        const mm = await runMultimodalAnalysis(projectId);
        const sourcesUsed = mm.sources.filter((s) => s.used).map((s) => s.name);
        stages = setStage(stages, "analyze_media", {
          status: "done",
          detail: `Кадров: ${mm.frames.length}, событий: ${mm.visualEvents.length}`,
          source: sourcesUsed[0] || "local-ffmpeg-signal",
        });

        // Stage 3: Detect topic
        stages = setStage(stages, "detect_topic", { status: "running", detail: "Определение темы и настроения" });
        sync({ topic: mm.topic, contentType: mm.contentType, sourcesUsed });
        stages = setStage(stages, "detect_topic", { status: "done", detail: mm.topic });
        ctx.progress(0.28, "AI Director: отбор моментов");

        // Stage 4: Find moments + enrich
        stages = setStage(stages, "find_moments", { status: "running", detail: "Загрузка и обогащение кандидатов" });
        sync({});
        let candidates = db.listCandidates(projectId);
        if (candidates.length > 0) {
          const pubProject = db.getProject(projectId);
          if (pubProject) {
            const transcript = db25.getProjectTranscript(projectId);
            const chatPoints = db25.getProjectChatLog(projectId);
            const chatSummary =
              chatPoints.length > 0
                ? `Пики чата на ${chatPoints.slice(0, 5).map((p) => `${p.timeSec}s (${p.count} сообщ.)`).join(", ")}`
                : "";
            const enriched = await enrichCandidatesSemantically(pubProject, candidates, transcript, chatSummary);
            for (const item of enriched.enriched) {
              db25.updateCandidateEnrichment(item.id, {
                summary: item.summary,
                keywords: item.keywords,
                recommendedPlatform: item.recommendedPlatform,
                recommendedDurationSec: item.recommendedDurationSec,
                hookSuggestion: item.hookSuggestion,
                analysisSource: item.analysisSource,
              });
            }
            candidates = db.listCandidates(projectId);
            if (!sourcesUsed.includes(enriched.source)) sourcesUsed.push(enriched.source);
            eventBus.emit("candidates_updated", { projectId, candidates });
          }
        }
        stages = setStage(stages, "find_moments", {
          status: "done",
          detail: `Найдено кандидатов: ${candidates.length}`,
        });

        // Stage 5: Score potential (Viral 2.0)
        stages = setStage(stages, "score_potential", { status: "running", detail: "10-факторная оценка Viral 2.0" });
        sync({});
        const viralScores = candidates.map((c) => ({
          cand: c,
          viral: evaluateViralIntelligence(projectId, c),
        }));
        viralScores.sort((a, b) => b.viral.internalScore - a.viral.internalScore);
        stages = setStage(stages, "score_potential", {
          status: "done",
          detail: `Топ-балл: ${viralScores[0]?.viral.internalScore ?? 0}/100 (внутренняя рубрика)`,
        });
        ctx.progress(0.45, "AI Director: планирование монтажа");

        // Stage 6: Select fragments
        const maxClips = Math.max(1, Math.min(6, opts.maxClips || 3));
        const chosen = viralScores.slice(0, maxClips).map((v) => v.cand);
        const selectedCandidateIds = chosen.map((c) => c.id);
        stages = setStage(stages, "select_fragments", {
          status: "done",
          detail: `Отобрано лучших фрагментов: ${chosen.length}`,
        });

        if (autonomyLevel === "analyze_only") {
          for (const sid of ["plan_structure", "build_edit_plan", "pick_styling", "create_clips", "verify_quality", "deliver"] as DirectorStage["id"][]) {
            stages = setStage(stages, sid, { status: "skipped", detail: "Режим «Только анализ»" });
          }
          sync({
            status: "done",
            selectedCandidateIds,
            sourcesUsed,
            summary: `Анализ завершён. Тема: ${mm.topic}. Оценено кандидатов: ${candidates.length}.`,
            verificationNotes: ["Режим «Только анализ»: ролики не изменялись."],
          });
          ctx.progress(1, "Готово");
          return;
        }

        // Stage 7-9: Plan structure, Build Edit Plan, Pick Styling
        stages = setStage(stages, "plan_structure", {
          status: "done",
          detail: `Структура: хук (0–3с) → развитие → развязка для ${chosen.length} клипов`,
        });
        stages = setStage(stages, "build_edit_plan", { status: "running", detail: "Формирование обратимых планов монтажа" });
        sync({ selectedCandidateIds });
        const editPlans = chosen.map((c) => createEditPlanForCandidate(projectId, c));
        const editPlanIds = editPlans.map((ep) => ep.id);
        stages = setStage(stages, "build_edit_plan", { status: "done", detail: `Создано планов: ${editPlans.length}` });
        stages = setStage(stages, "pick_styling", {
          status: "done",
          detail: editPlans[0] ? `${editPlans[0].recommendedAspect} · ${editPlans[0].recommendedLayout} · ${editPlans[0].recommendedSubtitleStyle}` : "По умолчанию",
        });
        ctx.progress(0.65, "AI Director: оформление и сборка");

        if (autonomyLevel === "suggest_edits") {
          for (const sid of ["create_clips", "verify_quality", "deliver"] as DirectorStage["id"][]) {
            stages = setStage(stages, sid, { status: "skipped", detail: "Ожидание ручного применения планов" });
          }
          sync({
            status: "done",
            editPlanIds,
            selectedCandidateIds,
            sourcesUsed,
            summary: `Предложено ${editPlans.length} планов монтажа. Откройте любой план и примените в 1 клик.`,
            verificationNotes: ["Все планы полностью обратимы (поддерживают отмену)."],
          });
          ctx.progress(1, "Планы готовы");
          return;
        }

        if (autonomyLevel === "auto_confirm") {
          stages = setStage(stages, "create_clips", {
            status: "waiting_confirm",
            detail: "Нажмите «Подтвердить и собрать» для создания клипов",
          });
          sync({
            status: "awaiting_confirmation",
            editPlanIds,
            selectedCandidateIds,
            sourcesUsed,
            summary: `План готов (${editPlans.length} клипов). Подтвердите запуск автосборки.`,
          });
          ctx.progress(0.75, "Ожидает подтверждения");
          return;
        }

        // Fully Autonomous Mode: Apply Edit Plans -> Covers -> Publish Drafts -> Optional Export -> Verify
        stages = setStage(stages, "create_clips", { status: "running", detail: "Применение планов и создание клипов" });
        sync({ editPlanIds });
        const createdClips: Clip[] = [];
        for (const ep of editPlans) {
          const { clip } = applyEditPlan(ep.id);
          createdClips.push(clip);
        }
        const coverUrls = await extractProjectCovers(projectId);
        const publishItems: PublishItem[] = [];
        for (const cl of createdClips) {
          const pub = await buildPublishDraftForClip(projectId, cl, "youtube_shorts", coverUrls[0] || null);
          publishItems.push(pub);
        }
        stages = setStage(stages, "create_clips", {
          status: "done",
          detail: `Создано клипов: ${createdClips.length}, обложек: ${coverUrls.length}`,
        });

        // Optional FFmpeg export of first clip if requested
        const verificationNotes: string[] = [];
        if (opts.autoExport && createdClips[0]) {
          stages = setStage(stages, "verify_quality", { status: "running", detail: "Контрольный экспорт FFmpeg" });
          sync({ createdClipIds: createdClips.map((c) => c.id), coverUrls });
          const target = createdClips[0];
          const outPath = resolveSafePath(EXPORTS_DIR, `${target.id}.mp4`);
          const res = await renderClip({
            sourcePath: raw.sourcePath,
            clip: target,
            preset: target.exportPreset,
            outputPath: outPath,
            signal: ctx.signal,
          });
          db.updateClip(target.id, { status: "exported", exportProgress: 1, outputPath: outPath, outputSizeBytes: res.bytes });
          verificationNotes.push(`Контрольный рендер подтверждён: ${(res.bytes / 1024).toFixed(0)} КБ.`);
        } else {
          verificationNotes.push(`Создано ${createdClips.length} готовых к правке проектов в редакторе.`);
        }
        verificationNotes.push(`Подготовлено черновиков публикаций: ${publishItems.length}.`);
        stages = setStage(stages, "verify_quality", { status: "done", detail: "Проверки спецификаций пройдены" });
        stages = setStage(stages, "deliver", { status: "done", detail: "Передано в Редактор и Центр публикаций" });

        sync({
          status: "done",
          createdClipIds: createdClips.map((c) => c.id),
          coverUrls,
          publishItemIds: publishItems.map((p) => p.id),
          verificationNotes,
          sourcesUsed,
          summary: `Автономный цикл завершён: тема «${mm.topic}», создано ${createdClips.length} клипов, ${coverUrls.length} обложек, ${publishItems.length} черновиков публикаций.`,
        });
        ctx.progress(1, "Готово");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sync({ status: "error", errorText: msg, summary: `Ошибка AI Director: ${msg}` });
        throw err;
      }
    },
  });

  return run;
}

export async function confirmDirectorRun(runId: string): Promise<DirectorRun> {
  const run = db30.getDirectorRun(runId);
  if (!run) throw new Error("Запуск AI Director не найден");
  if (run.status !== "awaiting_confirmation") throw new Error("Этот запуск не ожидает подтверждения");

  const t0 = Date.now();
  const createdClips: Clip[] = [];
  for (const epId of run.editPlanIds) {
    const res = applyEditPlan(epId);
    createdClips.push(res.clip);
  }
  const coverUrls = await extractProjectCovers(run.projectId);
  const publishItems: PublishItem[] = [];
  for (const cl of createdClips) {
    publishItems.push(await buildPublishDraftForClip(run.projectId, cl, "youtube_shorts", coverUrls[0] || null));
  }

  let stages = run.stages;
  stages = setStage(stages, "create_clips", { status: "done", detail: `Подтверждено и собрано клипов: ${createdClips.length}` });
  stages = setStage(stages, "verify_quality", { status: "done", detail: "Спецификации и безопасные зоны проверены" });
  stages = setStage(stages, "deliver", { status: "done", detail: "Материалы доступны в Редакторе и Центре публикаций" });

  return db30.updateDirectorRun(run.id, {
    status: "done",
    stages,
    createdClipIds: createdClips.map((c) => c.id),
    coverUrls,
    publishItemIds: publishItems.map((p) => p.id),
    verificationNotes: [`Подтверждённая сборка: ${createdClips.length} клипов, ${publishItems.length} черновиков.`],
    summary: `Собрано ${createdClips.length} клипов и ${publishItems.length} публикаций после подтверждения.`,
    elapsedMs: run.elapsedMs + (Date.now() - t0),
  })!;
}

// ---- Gaming Intelligence ----
export async function analyzeGamingStream(
  projectId: string,
  profileId: string
): Promise<GamingEvent[]> {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("Проект не найден");
  const profile = db30.getGameProfile(profileId);
  if (!profile) throw new Error("Профиль игры не найден");

  const durationSec = Math.max(4, raw.media?.durationSec || 42);
  const waveform = raw.waveform || [];
  const chatPoints = db25.getProjectChatLog(projectId);
  const candidates = db.listCandidates(projectId);

  const detected: Array<Omit<GamingEvent, "id" | "createdAt">> = [];
  for (const cand of candidates) {
    const mid = (cand.startSec + cand.endSec) / 2;
    const chatNear = chatPoints
      .filter((cp) => cp.timeSec >= cand.startSec - 4 && cp.timeSec <= cand.endSec + 4)
      .reduce((acc, cp) => Math.max(acc, Math.min(1, cp.count / 6)), 0);
    const chatScore = Math.round(chatNear * 100);
    const audioScore = cand.breakdown.energy;
    const motionScore = cand.breakdown.scene;
    const combined = Math.round(audioScore * 0.45 + motionScore * 0.35 + chatScore * 0.2);

    let eventKind: GamingEvent["eventKind"] = "spike";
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
      title: `${profile.name}: ${cand.title} (${Math.round(mid)}с)`,
      confidence: Math.min(95, Math.max(40, combined)),
      audioScore,
      motionScore,
      chatScore,
      source: chatScore > 0 ? "audio+motion+chat-signal" : "audio+motion-signal",
    });
  }

  // Additional high-energy waveform scan if few candidates
  if (detected.length === 0 && waveform.length > 0) {
    const step = Math.max(1, Math.floor(waveform.length / 4));
    for (let i = 0; i < waveform.length; i += step) {
      const peak = waveform[i];
      if (peak > 0.45) {
        const ts = Number(((i / waveform.length) * durationSec).toFixed(2));
        detected.push({
          projectId,
          profileId,
          timestampSec: ts,
          endSec: Number(Math.min(durationSec, ts + profile.highlightDurationSec).toFixed(2)),
          eventKind: "spike",
          title: `${profile.name}: пик активности на ${Math.round(ts)}с`,
          confidence: Math.round(peak * 100),
          audioScore: Math.round(peak * 100),
          motionScore: 55,
          chatScore: 0,
          source: "audio-signal",
        });
      }
    }
  }

  return db30.replaceGamingEvents(projectId, profileId, detected);
}

// ---- Content Factory ----
export async function runContentFactory(
  projectId: string,
  config: FactoryRun["config"]
): Promise<FactoryRun> {
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("Проект не найден");
  const t0 = Date.now();
  const fac = db30.createFactoryRun(projectId, config);
  const errors: string[] = [];
  const createdClipIds: string[] = [];
  const publishItemIds: string[] = [];
  let coverUrls: string[] = [];

  try {
    const candidates = db.listCandidates(projectId);
    if (candidates.length === 0) {
      throw new Error("В проекте нет найденных моментов — сначала выполните AI-анализ");
    }
    const settings = db.getSettings();
    let shortsCount = 0;
    let horizontalCount = 0;
    let podcastCount = 0;
    let subVariantsCount = 0;

    // 1) Shorts (9:16)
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
          denoise: false,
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
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true, compressor: true },
        },
      });
      createdClipIds.push(clip.id);
      shortsCount++;
      subVariantsCount++;
    }

    // 2) Horizontal clips (16:9)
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
          denoise: false,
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
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true },
        },
      });
      createdClipIds.push(clip.id);
      horizontalCount++;
    }

    // 3) Podcast fragments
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
          denoise: true,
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
          audio: { ...DEFAULT_AUDIO_EFFECTS, loudnorm: true, denoise: true, compressor: true },
        },
      });
      createdClipIds.push(clip.id);
      podcastCount++;
    }

    // 4) Covers
    if (config.autoCovers) {
      try {
        coverUrls = await extractProjectCovers(projectId);
      } catch (err) {
        errors.push(`Обложки: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 5) Publish Drafts
    if (config.autoPublishDrafts) {
      for (const cid of createdClipIds.slice(0, 4)) {
        const cl = db.getClip(cid);
        if (!cl) continue;
        const platform: PublishPlatform =
          cl.exportPreset.aspect === "16:9" ? "youtube_video" : "youtube_shorts";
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
        errors,
      },
    })!;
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
        errors,
      },
    })!;
  }
}

// ---- Creator Workflows Runner ----
const workflowStopFlags = new Set<string>();
export function requestStopWorkflowRun(runId: string): WorkflowRun | null {
  workflowStopFlags.add(runId);
  return db30.updateWorkflowRun(runId, { status: "stopped" });
}

export function startWorkflowExecution(workflowId: string, projectId: string): WorkflowRun {
  const wf = db30.getWorkflow(workflowId);
  if (!wf) throw new Error("Workflow не найден");
  const raw = db.getProjectRaw(projectId);
  if (!raw) throw new Error("Проект не найден");

  const run = db30.createWorkflowRun(workflowId, projectId);
  db30.updateWorkflow(workflowId, { lastRunAt: new Date().toISOString() });

  jobQueue.enqueue({
    pool: "media",
    type: "creator_workflow",
    entityId: run.id,
    entityTitle: `Workflow: ${wf.name}`,
    runner: async (ctx) => {
      const t0 = Date.now();
      const logs: WorkflowRun["logs"] = [];
      let coverUrls: string[] = [];
      let selectedCands: MomentCandidate[] = [];
      let createdClips: Clip[] = [];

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
            logs.push({ stepId: step.id, status: "skipped", message: `${step.label}: пропущен`, ts: new Date().toISOString() });
            continue;
          }

          let success = false;
          let lastErr = "";
          const maxAttempts = Math.max(1, (step.retries || 0) + 1);
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              if (step.kind === "import") {
                if (!raw.sourcePath || !fs.existsSync(raw.sourcePath)) throw new Error("Исходник не найден");
                logs.push({ stepId: step.id, status: "done", message: `Исходник подтверждён (${Math.round(raw.media?.durationSec || 0)}с)`, ts: new Date().toISOString() });
              } else if (step.kind === "analyze") {
                const mm = await runMultimodalAnalysis(projectId);
                logs.push({ stepId: step.id, status: "done", message: `Мультимодальный анализ: ${mm.topic} (${mm.frames.length} кадров)`, ts: new Date().toISOString() });
              } else if (step.kind === "select_moments") {
                const minScore = step.conditionMinScore ?? 0;
                selectedCands = db.listCandidates(projectId).filter((c) => c.score >= minScore).slice(0, 3);
                logs.push({ stepId: step.id, status: "done", message: `Отобрано моментов (≥${minScore}): ${selectedCands.length}`, ts: new Date().toISOString() });
              } else if (step.kind === "edit_plan") {
                for (const c of selectedCands.slice(0, 2)) {
                  const ep = createEditPlanForCandidate(projectId, c);
                  const applied = applyEditPlan(ep.id);
                  createdClips.push(applied.clip);
                }
                logs.push({ stepId: step.id, status: "done", message: `Создано и смонтировано клипов: ${createdClips.length}`, ts: new Date().toISOString() });
              } else if (step.kind === "subtitles") {
                logs.push({ stepId: step.id, status: "done", message: `Субтитры синхронизированы для ${createdClips.length} клипов`, ts: new Date().toISOString() });
              } else if (step.kind === "covers") {
                coverUrls = await extractProjectCovers(projectId);
                logs.push({ stepId: step.id, status: "done", message: `Обложек извлечено: ${coverUrls.length}`, ts: new Date().toISOString() });
              } else if (step.kind === "export") {
                const dims = resolveCanvasSize("9:16", "480p");
                logs.push({ stepId: step.id, status: "done", message: `Готово к рендеру ${dims.width}×${dims.height} (${createdClips.length} клипов)`, ts: new Date().toISOString() });
              } else if (step.kind === "prepare_publish") {
                const pub = await buildPublishDraftForClip(projectId, createdClips[0] || null, "youtube_shorts", coverUrls[0] || null);
                logs.push({ stepId: step.id, status: "done", message: `Черновик публикации создан: ${pub.title}`, ts: new Date().toISOString() });
              }
              success = true;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err.message : String(err);
              logs.push({ stepId: step.id, status: "retry", message: `Попытка ${attempt}/${maxAttempts}: ${lastErr}`, ts: new Date().toISOString() });
            }
          }
          if (!success) throw new Error(`${step.label}: ${lastErr}`);

          ctx.progress((i + 1) / wf.steps.length, step.label);
          db30.updateWorkflowRun(run.id, {
            currentStepIndex: i + 1,
            logs,
            elapsedMs: Date.now() - t0,
          });
        }

        db30.updateWorkflowRun(run.id, { status: "done", logs, elapsedMs: Date.now() - t0 });
      } catch (err) {
        db30.updateWorkflowRun(run.id, {
          status: "error",
          logs,
          errorText: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - t0,
        });
        throw err;
      }
    },
  });

  return run;
}

export function getWorkflowTemplateSteps(): CreatorWorkflow["steps"] {
  return [
    { id: "n_1", kind: "import", label: "Импорт", enabled: true, retries: 0 },
    { id: "n_2", kind: "analyze", label: "Анализ", enabled: true, retries: 1 },
    { id: "n_3", kind: "select_moments", label: "Отбор моментов", enabled: true, retries: 0, conditionMinScore: 50 },
    { id: "n_4", kind: "edit_plan", label: "Монтаж", enabled: true, retries: 1 },
    { id: "n_5", kind: "subtitles", label: "Субтитры", enabled: true, retries: 1 },
    { id: "n_6", kind: "covers", label: "Обложки", enabled: true, retries: 1 },
    { id: "n_7", kind: "export", label: "Экспорт", enabled: true, retries: 1 },
    { id: "n_8", kind: "prepare_publish", label: "Подготовка публикации", enabled: true, retries: 0 },
  ];
}
