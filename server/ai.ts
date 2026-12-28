import fs from "node:fs";
import { GoogleGenAI } from "@google/genai";
import type {
  AssistantAction,
  Clip,
  MomentCandidate,
  Project,
  SubtitleCue,
} from "../src/types/studio.ts";

let sharedAi: GoogleGenAI | null = null;
let sharedAudioAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return sharedAi;
}

function getAudioAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  if (!sharedAudioAi) {
    // Audio transcription (gemini-3.5-transcribe) requires v1beta.
    sharedAudioAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return sharedAudioAi;
}

export function buildInitialSubtitlesFromCandidate(
  candidate: MomentCandidate
): SubtitleCue[] {
  const dur = Math.max(2, candidate.endSec - candidate.startSec);
  const phrases = [
    candidate.hookSuggestion || candidate.title,
    `Динамика ${candidate.breakdown.energy}/100 · темп ${candidate.breakdown.pacing}/100`,
    "Отредактируйте текст или запустите транскрибацию",
  ];
  const step = dur / phrases.length;
  return phrases.map((text, idx) => ({
    id: `sub_${candidate.id}_${idx}`,
    startSec: Number((candidate.startSec + idx * step).toFixed(2)),
    endSec: Number((candidate.startSec + (idx + 1) * step).toFixed(2)),
    text,
    speaker: candidate.speakerCount > 1 ? `Спикер ${(idx % 2) + 1}` : "Спикер 1",
    removed: false,
    highlightWords: extractKeywords(text),
    animation: "pop",
  }));
}

export function extractKeywords(text: string): string[] {
  const stop = new Set([
    "это", "для", "или", "как", "что", "вот", "там", "тут", "при", "под", "без",
    "над", "про", "еще", "уже", "все", "всё", "так", "его", "она", "они", "вам",
    "нас", "вас", "the", "and", "for", "with", "that", "this", "from", "into",
  ]);
  return text
    .split(/[\s,.:;!?—-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !stop.has(w.toLowerCase()))
    .slice(0, 3);
}

export async function generateHookSuggestions(
  title: string,
  reason: string,
  mode: "local" | "ollama" | "custom" | "gemini"
): Promise<{ hooks: string[]; source: "gemini" | "ollama" | "local-signal" }> {
  const fallback = [
    `Главный момент: ${title}`,
    "Смотри до конца — развязка в финале",
    reason ? `Почему зашло: ${reason}` : "Самый яркий фрагмент выпуска",
  ];

  // 1) Server-side Gemini Interactions API (gemini-helium)
  if ((mode === "gemini" || mode === "local") && getAiClient()) {
    try {
      const ai = getAiClient()!;
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `Придумай ровно 3 коротких цепляющих хука на русском (до 8 слов каждый) для вертикального видеоклипа.\nНазвание: "${title}"\nКонтекст сигналов: ${reason || "высокая динамика"}`,
        system_instruction: "Ты редактор вирусных Shorts/Reels/TikTok. Возвращай только JSON массив строк без пояснений.",
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "array",
            items: { type: "string" },
          },
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });
      const parsed = JSON.parse(interaction.output_text?.trim() || "[]");
      if (Array.isArray(parsed) && parsed.length > 0) {
        return {
          hooks: parsed.map((x) => String(x).trim()).filter(Boolean).slice(0, 3),
          source: "gemini",
        };
      }
    } catch {
      /* propagate fallback cleanly below */
    }
  }

  // 2) Safe server-side Ollama if explicitly configured via env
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
            prompt: `Придумай 3 коротких цепляющих хука на русском (до 8 слов каждый) для клипа "${title}". Причина интереса: ${reason}. Ответь списком по одной строке.`,
            stream: false,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const data = (await res.json()) as { response?: string };
          const lines = (data.response || "")
            .split("\n")
            .map((l) => l.replace(/^[-*\d.)\s]+/, "").trim())
            .filter((l) => l.length > 3 && l.length <= 80);
          if (lines.length > 0) return { hooks: lines.slice(0, 3), source: "ollama" };
        }
      }
    } catch {
      /* fallback cleanly */
    }
  }

  return { hooks: fallback, source: "local-signal" };
}

/**
 * Real audio transcription via Gemini 3.5 Transcribe (v1beta).
 * Returns honest error if GEMINI_API_KEY is missing or API rejects.
 */
export async function transcribeAudioFile(
  audioPath: string,
  durationSec: number,
  language: "ru" | "en" = "ru"
): Promise<{ cues: SubtitleCue[]; rawText: string; source: "gemini" }> {
  const audioAi = getAudioAiClient();
  if (!audioAi) {
    throw new Error("GEMINI_API_KEY не настроен на сервере для транскрибации через gemini-3.5-transcribe");
  }
  const data = fs.readFileSync(audioPath).toString("base64");
  const prompt =
    language === "ru"
      ? "Транскрибируй эту аудиозапись на русском языке с расстановкой знаков препинания. Если говорят несколько человек, разделяй реплики переносом строки."
      : "Transcribe this audio cleanly with punctuation. Split speaker turns onto separate lines.";

  const interaction = await audioAi.interactions.create({
    model: "gemini-3.5-transcribe",
    input: [
      { type: "audio", data, mime_type: "audio/mp3" },
      { type: "text", text: prompt },
    ],
    store: false,
  });

  const rawText = (interaction.output_text || "").trim();
  if (!rawText) {
    throw new Error("Модель не вернула текст транскрибации (возможно, в ролике нет речи)");
  }

  // Split transcript into paced subtitle cues across actual duration
  const chunks = rawText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const safeDur = Math.max(2, durationSec);
  const totalChars = chunks.reduce((a, b) => a + b.length, 0) || 1;
  let cursor = 0;
  const cues: SubtitleCue[] = chunks.map((text, idx) => {
    const share = Math.max(1.2, (text.length / totalChars) * safeDur);
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number(Math.min(safeDur, cursor + share).toFixed(2));
    cursor = endSec;
    return {
      id: `tr_${Date.now()}_${idx}`,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      text,
      speaker: chunks.length > 3 && idx % 2 === 1 ? "Спикер 2" : "Спикер 1",
      removed: false,
      highlightWords: extractKeywords(text),
      animation: "pop",
    };
  });

  return { cues, rawText, source: "gemini" };
}

/**
 * Semantic enrichment of detected moment candidates using real transcript + FFmpeg signals + optional chat spikes.
 */
export async function enrichCandidatesSemantically(
  project: Project,
  candidates: MomentCandidate[],
  transcript: SubtitleCue[],
  chatSummary: string
): Promise<{
  enriched: Array<{
    id: string;
    summary: string;
    keywords: string[];
    recommendedPlatform: string;
    recommendedDurationSec: number;
    hookSuggestion: string;
    analysisSource: "gemini" | "local-signal";
  }>;
  source: "gemini" | "local-signal";
}> {
  const ai = getAiClient();
  const buildLocal = () =>
    candidates.map((c) => {
      const localCues = transcript
        .filter((t) => t.endSec >= c.startSec && t.startSec <= c.endSec)
        .map((t) => t.text)
        .join(" ");
      const keywords = extractKeywords(`${c.title} ${c.reason} ${localCues}`);
      const platform =
        c.durationSec <= 18
          ? "TikTok / Reels"
          : c.durationSec <= 30
            ? "YouTube Shorts"
            : "YouTube";
      return {
        id: c.id,
        summary: localCues
          ? localCues.slice(0, 140)
          : `Фрагмент ${c.startSec.toFixed(0)}–${c.endSec.toFixed(0)}с: ${c.reason}`,
        keywords: keywords.length > 0 ? keywords : ["хайлайт", "динамика"],
        recommendedPlatform: platform,
        recommendedDurationSec: Math.round(Math.min(30, Math.max(12, c.durationSec))),
        hookSuggestion: c.hookSuggestion,
        analysisSource: "local-signal" as const,
      };
    });

  if (!ai || candidates.length === 0) {
    return { enriched: buildLocal(), source: "local-signal" };
  }

  try {
    const context = candidates.map((c) => {
      const localText = transcript
        .filter((t) => t.endSec >= c.startSec && t.startSec <= c.endSec)
        .map((t) => t.text)
        .join(" ")
        .slice(0, 260);
      return {
        id: c.id,
        title: c.title,
        range: `${c.startSec}-${c.endSec}s`,
        energy: c.breakdown.energy,
        pacing: c.breakdown.pacing,
        scenes: c.breakdown.scene,
        transcript: localText || "(транскрипт отсутствует)",
      };
    });

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: `Проанализируй найденные моменты проекта "${project.title}" (профиль: ${project.profile}).
${chatSummary ? `Активность чата: ${chatSummary}` : ""}
Данные моментов:\n${JSON.stringify(context)}`,
      system_instruction:
        "Для каждого момента верни краткое содержание (summary до 120 символов), 3 ключевых слова (keywords), рекомендуемую платформу (recommendedPlatform), оптимальную длительность (recommendedDurationSec 10-60) и сильный хук (hookSuggestion до 8 слов) на русском языке. Возвращай строго JSON-массив.",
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
              hookSuggestion: { type: "string" },
            },
            required: ["id", "summary", "keywords", "recommendedPlatform", "recommendedDurationSec", "hookSuggestion"],
          },
        },
      },
      generation_config: { thinking_level: "low" },
      store: false,
    });

    const arr = JSON.parse(interaction.output_text?.trim() || "[]");
    if (Array.isArray(arr) && arr.length > 0) {
      return {
        source: "gemini",
        enriched: arr.map((x: Record<string, unknown>) => ({
          id: String(x.id || ""),
          summary: String(x.summary || "").slice(0, 180),
          keywords: Array.isArray(x.keywords) ? x.keywords.map((k) => String(k)).slice(0, 4) : [],
          recommendedPlatform: String(x.recommendedPlatform || "YouTube Shorts"),
          recommendedDurationSec: Math.max(8, Math.min(90, Number(x.recommendedDurationSec) || 18)),
          hookSuggestion: String(x.hookSuggestion || "").slice(0, 100),
          analysisSource: "gemini" as const,
        })),
      };
    }
  } catch {
    /* fall through honestly to local-signal */
  }
  return { enriched: buildLocal(), source: "local-signal" };
}

/**
 * AI Creative Assistant with project context & executable safe editor commands.
 */
export async function runCreativeAssistant(input: {
  prompt: string;
  project: Project;
  candidates: MomentCandidate[];
  clips: Clip[];
  transcript: SubtitleCue[];
  effectPresetNames: string[];
  brandKitNames: string[];
}): Promise<{ content: string; source: "gemini" | "ollama" | "local-heuristic"; actions: AssistantAction[] }> {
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
        hasChatLog: project.hasChatLog,
      },
      topCandidates: candidates.slice(0, 5).map((c) => ({
        id: c.id,
        title: c.title,
        score: c.score,
        startSec: c.startSec,
        endSec: c.endSec,
        reason: c.reason,
        hook: c.hookSuggestion,
      })),
      clips: clips.slice(0, 5).map((c) => ({
        id: c.id,
        title: c.title,
        durationSec: c.durationSec,
        status: c.status,
        subtitleStyle: c.timeline.subtitleStyle,
      })),
      transcriptSample: transcript.slice(0, 8).map((t) => t.text).join(" "),
      availableEffectPresets: input.effectPresetNames,
      availableBrandKits: input.brandKitNames,
    };

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `Контекст открытого проекта:\n${JSON.stringify(contextObj)}\n\nЗапрос пользователя: ${prompt}`,
        system_instruction: `Ты AI-креативный ассистент внутри видеостудии boCut Studio 2.5. Отвечай кратко, по делу, на русском языке.
Можешь предложить до 3 безопасных операций для редактора в поле "actions".
Допустимые type:
- "set_hook" (payload: { clipId, hookText })
- "update_title" (payload: { clipId, title })
- "apply_subtitle_style" (payload: { clipId, style: "tiktok_viral"|"mrbeast"|"gaming"|"podcast"|"minimal"|"cinematic"|"karaoke"|"bold"|"clean" })
- "apply_effect_preset" (payload: { clipId, presetName })
- "create_clips_top" (payload: { count: 1..5 })
- "trim_silences" (payload: { clipId })
Если нет точного действия, верни пустой массив actions.`,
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
                    payload: { type: "object", additionalProperties: true },
                  },
                  required: ["type", "label", "payload"],
                },
              },
            },
            required: ["content", "actions"],
          },
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}") as {
        content?: string;
        actions?: AssistantAction[];
      };
      if (parsed.content) {
        return {
          content: parsed.content,
          source: "gemini",
          actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 3) : [],
        };
      }
    } catch (err) {
      throw new Error(
        `Ошибка Gemini API: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // Honest local fallback when no external AI key is configured
  const suggestions: string[] = [];
  suggestions.push(`Проект «${project.title}» (${candidates.length} моментов, ${clips.length} клипов, ${project.silenceIntervals.length} пауз).`);
  if (topCand) {
    suggestions.push(`Лучший кандидат: «${topCand.title}» (${topCand.startSec}–${topCand.endSec}с, рейтинг ${topCand.score}/100). Рекомендуемый хук: «${topCand.hookSuggestion}».`);
  }
  suggestions.push("Для генеративных заголовков и глубокого разбора речи настройте GEMINI_API_KEY на сервере (сейчас активен локальный эвристический режим).");

  const actions: AssistantAction[] = [];
  if (topCand && clips.length === 0) {
    actions.push({
      type: "create_clips_top",
      label: "Создать клипы из топ-3 моментов",
      payload: { count: 3 },
    });
  }
  if (topClip) {
    actions.push({
      type: "apply_subtitle_style",
      label: "Применить стиль TikTok Viral",
      payload: { clipId: topClip.id, style: "tiktok_viral" },
    });
    if (project.silenceIntervals.length > 0) {
      actions.push({
        type: "trim_silences",
        label: "Вырезать длинные паузы",
        payload: { clipId: topClip.id },
      });
    }
  }

  return { content: suggestions.join("\n\n"), source: "local-heuristic", actions };
}
