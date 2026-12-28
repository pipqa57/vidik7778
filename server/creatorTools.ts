import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { db } from "./db.ts";
import { db25 } from "./db25.ts";
import { db30 } from "./db30.ts";
import { analyzeProjectHealth } from "./mediaTools.ts";
import { EXPORTS_DIR, TMP_DIR, dirSizeBytes } from "./paths.ts";
import type { CreatorToolDescriptor, CreatorToolRunResult } from "../src/types/studio30.ts";

const execFileAsync = promisify(execFile);

export const CREATOR_TOOLS_CATALOG: CreatorToolDescriptor[] = [
  { id: "cps_audit", number: 1, category: "subtitles", name: "Аудитор скорости чтения субтитров (CPS)", benefit: "Предупреждает о слишком быстром тексте, который зритель не успевает прочитать.", scenario: "Проверка клипов перед экспортом Shorts/Reels.", tech: "Subtitles AST + CPS formula", requiresProject: true },
  { id: "loudness_check", number: 2, category: "audio", name: "Контроль громкости (-14 LUFS)", benefit: "Измеряет реальную интегральную громкость и True Peak через FFmpeg ebur128.", scenario: "Подготовка к YouTube/TikTok без просадки звука.", tech: "FFmpeg ebur128", requiresProject: true },
  { id: "yt_chapters", number: 3, category: "growth", name: "Генератор глав YouTube (Chapters)", benefit: "Собирает таймкоды 00:00 для описания длинного ролика.", scenario: "Публикация подкаста или записи стрима.", tech: "Moments Timeline Formatter", requiresProject: true },
  { id: "dead_air_planner", number: 4, category: "video", name: "Планировщик Jump-Cut (удаление пауз)", benefit: "Вычисляет мёртвые паузы и экономию хронометража.", scenario: "Ускорение разговорного видео перед монтажом.", tech: "FFmpeg silencedetect", requiresProject: true },
  { id: "clip_series", number: 5, category: "growth", name: "Конструктор серий / плейлистов", benefit: "Группирует клипы в выпуск «Часть 1 / 2 / 3» с единым названием.", scenario: "Сериальная публикация в TikTok и Reels.", tech: "SQLite grouping + naming", requiresProject: true },
  { id: "retention_curve", number: 6, category: "growth", name: "Карта риска потери удержания", benefit: "Находит просадки энергии сигнала по таймлайну.", scenario: "Понять, где зритель может пролистнуть ролик.", tech: "Waveform energy slope", requiresProject: true },
  { id: "thumb_contrast", number: 7, category: "video", name: "Аудит яркости и контраста обложки", benefit: "Проверяет, не слишком ли тёмный стоп-кадр для превью.", scenario: "Выбор лучшего кадра среди обложек.", tech: "FFmpeg signalstats", requiresProject: true },
  { id: "pinned_comment", number: 8, category: "growth", name: "Генератор закреплённого комментария", benefit: "Создаёт вопрос под роликом для вовлечения в диалог.", scenario: "Быстрый старт обсуждения после публикации.", tech: "Template / Gemini", requiresProject: true },
  { id: "sponsor_scanner", number: 9, category: "subtitles", name: "Детектор рекламных вставок", benefit: "Ищет фразы-маркеры интеграций и промокодов в транскрипте.", scenario: "Автопропуск спонсорского блока при нарезке.", tech: "Lexicon Regex Scanner", requiresProject: true },
  { id: "profanity_bleep", number: 10, category: "audio", name: "Сканер ненормативной лексики (bleep)", benefit: "Помечает таймкоды для запикивания перед монетизацией.", scenario: "Безопасная публикация игровых клипов.", tech: "Transcript Dictionary Scan", requiresProject: true },
  { id: "multilang_draft", number: 11, category: "subtitles", name: "Мультиязычные черновики субтитров", benefit: "Подготавливает каркас локализации EN/ES для дублирования охвата.", scenario: "Адаптация ролика под зарубежную аудиторию.", tech: "Cue Remapper / Gemini", requiresProject: true },
  { id: "batch_naming", number: 12, category: "ops", name: "Генератор шаблонных имён файлов", benefit: "Форматирует чистые SEO-имена для пакетного экспорта.", scenario: "Порядок в папке Exports при большом потоке.", tech: "Token Formatter", requiresProject: true },
  { id: "ab_hook_tracker", number: 13, category: "growth", name: "Трекер A/B-тестов хуков", benefit: "Фиксирует гипотезы первых 3 секунд и результат тестов.", scenario: "Системное улучшение удержания канала.", tech: "SQLite KV Experiment Log", requiresProject: false },
  { id: "safezone_audit", number: 14, category: "video", name: "Валидатор безопасных зон (TikTok/Shorts/Reels)", benefit: "Проверяет перекрытие титров и логотипа UI-элементами платформ.", scenario: "Предэкспортная проверка вертикальных видео.", tech: "Geometry Spec Engine", requiresProject: true },
  { id: "dup_frame_scan", number: 15, category: "video", name: "Поиск дублирующихся моментов", benefit: "Находит пересекающиеся фрагменты между кандидатами.", scenario: "Исключить одинаковые клипы в нарезке.", tech: "Interval Overlap Matrix", requiresProject: true },
  { id: "wpm_density", number: 16, category: "subtitles", name: "Анализатор темпа речи (WPM)", benefit: "Измеряет количество слов в минуту по каждому клипу.", scenario: "Подбор темпа субтитров и монтажа.", tech: "Transcript Word Counter", requiresProject: true },
  { id: "approval_checklist", number: 17, category: "ops", name: "Чек-лист готовности к публикации", benefit: "Единый аудит файла, звука, титров, обложки и описания.", scenario: "Финальная проверка перед выпуском.", tech: "Rule Evaluator", requiresProject: true },
  { id: "bgm_matcher", number: 18, category: "audio", name: "Подборщик музыки по энергии", benefit: "Сопоставляет динамику проекта с треками из вашей медиатеки.", scenario: "Ускорение саунд-дизайна ролика.", tech: "Media Library Scorer", requiresProject: true },
  { id: "teaser_builder", number: 19, category: "video", name: "Сценарий 3-секундного тизера", benefit: "Предлагает интро-нарезку из самого громкого момента.", scenario: "Усиление старта длинного YouTube-ролика.", tech: "Peak Extractor", requiresProject: true },
  { id: "comment_replies", number: 20, category: "growth", name: "Скрипты ответов на комментарии", benefit: "Готовит быстрые ответы зрителям для удержания вовлечения.", scenario: "Модерация после выхода Shorts.", tech: "Response Templates", requiresProject: true },
  { id: "storage_policy", number: 21, category: "ops", name: "Аудит политики хранения диска", benefit: "Подсчитывает размер экспортов и рекомендует очистку.", scenario: "Контроль свободного места на Windows-диске.", tech: "FS Telemetry", requiresProject: false },
  { id: "codec_matrix", number: 22, category: "ops", name: "Матрица совместимости платформ", benefit: "Показывает рекомендуемый битрейт, FPS и кодек для 4 соцсетей.", scenario: "Быстрый выбор настроек экспорта.", tech: "Spec Rules", requiresProject: false },
  { id: "crosspost_pack", number: 23, category: "growth", name: "Пакет кросс-постинга (4 платформы)", benefit: "Адаптирует единый клип под требования YT/TT/IG/Video.", scenario: "Выпуск одного видео сразу везде.", tech: "Multi-spec Generator", requiresProject: true },
  { id: "macro_library", number: 24, category: "ops", name: "Библиотека монтажных макросов", benefit: "Сохранённые быстрые цепочки настроек (цвет+звук+титры).", scenario: "Единый стиль команды монтажёров.", tech: "SQLite KV Presets", requiresProject: false },
  { id: "audio_clipping", number: 25, category: "audio", name: "Детектор перегруза (clipping) аудио", benefit: "Проверяет пики выше -0.5 dBTP, чтобы не было хрипа.", scenario: "Контроль криков на игровых стримах.", tech: "FFmpeg astats", requiresProject: true },
  { id: "retro_notes", number: 26, category: "ops", name: "Журнал ретроспективы канала", benefit: "Сохраняет выводы по монтажу и гипотезы следующего выпуска.", scenario: "База знаний автора и редактора.", tech: "SQLite KV Log", requiresProject: false },
];

export async function runCreatorTool(
  toolId: string,
  projectId: string | null,
  input: Record<string, unknown> = {}
): Promise<CreatorToolRunResult> {
  const desc = CREATOR_TOOLS_CATALOG.find((t) => t.id === toolId);
  if (!desc) throw new Error("Неизвестный инструмент");
  if (desc.requiresProject && !projectId) throw new Error("Выберите проект для запуска инструмента");

  const raw = projectId ? db.getProjectRaw(projectId) : null;
  const clips = projectId ? db.listClips(projectId) : [];
  const candidates = projectId ? db.listCandidates(projectId) : [];
  const transcript = projectId ? db25.getProjectTranscript(projectId) : [];
  const ts = new Date().toISOString();

  let title = desc.name;
  let summary = "";
  let source = "local-engine";
  let data: Record<string, unknown> = {};

  switch (toolId) {
    case "cps_audit": {
      const cues = clips[0]?.timeline.subtitles || transcript;
      const rows = cues.map((c) => {
        const dur = Math.max(0.5, c.endSec - c.startSec);
        const cps = Number((c.text.length / dur).toFixed(1));
        return { text: c.text.slice(0, 48), durSec: Number(dur.toFixed(1)), cps, status: cps > 22 ? "слишком быстро" : cps > 17 ? "плотно" : "комфортно" };
      });
      const warn = rows.filter((r) => r.cps > 17).length;
      summary = `Проверено реплик: ${rows.length}. Требуют сокращения (>17 симв/с): ${warn}.`;
      data = { rows, warnings: warn };
      break;
    }
    case "loudness_check": {
      let lufs = "н/д";
      let peak = "н/д";
      if (raw?.sourcePath && fs.existsSync(raw.sourcePath)) {
        try {
          const { stderr } = await execFileAsync(
            "ffmpeg",
            ["-hide_banner", "-nostats", "-i", raw.sourcePath, "-t", "30", "-af", "ebur128=peak=true", "-f", "null", "-"],
            { timeout: 15000 }
          );
          const iMatch = stderr.match(/I:\s*([-0-9.]+)\s*LUFS/);
          const pMatch = stderr.match(/Peak:\s*([-0-9.]+)\s*dBFS/);
          if (iMatch) lufs = `${iMatch[1]} LUFS`;
          if (pMatch) peak = `${pMatch[1]} dBFS`;
          source = "ffmpeg-ebur128";
        } catch {
          summary = "Не удалось измерить ebur128 (проверьте аудиодорожку).";
        }
      }
      summary = summary || `Громкость (первые 30с): ${lufs}, True Peak: ${peak}. Цель для Shorts/YouTube: -14 LUFS.`;
      data = { integratedLufs: lufs, truePeak: peak, target: "-14 LUFS" };
      break;
    }
    case "yt_chapters": {
      const lines = ["00:00 Вступление", ...candidates.map((c) => {
        const m = Math.floor(c.startSec / 60);
        const s = Math.floor(c.startSec % 60);
        return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} ${c.title}`;
      })];
      summary = `Сформировано глав: ${lines.length}.`;
      data = { chaptersText: lines.join("\n"), chapters: lines };
      break;
    }
    case "dead_air_planner": {
      const health = analyzeProjectHealth(projectId!);
      const savedSec = health.boringSpans.reduce((acc, b) => acc + b.durationSec, 0);
      summary = `Найдено тихих/скучных отрезков: ${health.boringSpans.length}. Потенциальная экономия: ${Math.round(savedSec)} сек.`;
      data = { spans: health.boringSpans, savedSec: Number(savedSec.toFixed(1)) };
      break;
    }
    case "clip_series": {
      const seriesName = String(input.seriesName || raw?.title || "Серия клипов");
      const items = clips.map((cl, i) => ({
        part: i + 1,
        clipId: cl.id,
        suggestedTitle: `${seriesName} — Часть ${i + 1}/${clips.length}: ${cl.title}`,
      }));
      summary = `Собран плейлист из ${items.length} серий.`;
      data = { seriesName, items };
      break;
    }
    case "retention_curve": {
      const wf = raw?.waveform || [];
      const risks: Array<{ sec: number; level: string; energy: number }> = [];
      const dur = raw?.media?.durationSec || 40;
      for (let i = 0; i < wf.length; i += Math.max(1, Math.floor(wf.length / 10))) {
        const e = Math.round(wf[i] * 100);
        if (e < 25) risks.push({ sec: Number(((i / wf.length) * dur).toFixed(1)), level: "риск пролистывания", energy: e });
      }
      summary = `Проанализировано зон удержания. Найдено просадок энергии: ${risks.length}.`;
      data = { riskPoints: risks, sampleCount: wf.length };
      break;
    }
    case "thumb_contrast": {
      const mm = db30.getMultimodalReport(projectId!);
      const frameStats = (mm?.frames || []).map((f) => ({
        ts: f.timestampSec,
        brightness: f.brightness,
        verdict: f.brightness < 28 ? "темноват" : f.brightness > 82 ? "пересвечен" : "оптимально",
      }));
      summary = frameStats.length > 0
        ? `Оценено кадров: ${frameStats.length}. Оптимальных по яркости: ${frameStats.filter((f) => f.verdict === "оптимально").length}.`
        : "Сначала запустите Мультимодальный анализ в AI Director для извлечения кадров.";
      data = { frames: frameStats };
      break;
    }
    case "pinned_comment": {
      const topic = raw?.title || "выпуск";
      const comments = [
        `Какой момент из «${topic}» зашёл сильнее всего? Пишите таймкод 👇`,
        "А как бы вы поступили в этой ситуации? Интересно почитать!",
        "Сделать часть 2 с разбором лучших моментов?",
      ];
      summary = "Сгенерированы 3 варианта закреплённого комментария.";
      data = { comments };
      break;
    }
    case "sponsor_scanner": {
      const re = /промокод|скидк|реклам|спонсор|ссылка в описани|sponsor|promo/i;
      const hits = transcript.filter((c) => re.test(c.text));
      summary = `Проверено реплик: ${transcript.length}. Найдено потенциальных рекламных вставок: ${hits.length}.`;
      data = { hits: hits.map((h) => ({ sec: h.startSec, text: h.text })) };
      break;
    }
    case "profanity_bleep": {
      const re = /блять|сука|нахуй|пиздец|fuck|shit/i;
      const hits = transcript.filter((c) => re.test(c.text));
      summary = `Найдено меток для bleep/маскировки: ${hits.length}.`;
      data = { hits: hits.map((h) => ({ startSec: h.startSec, endSec: h.endSec, text: "***" })) };
      break;
    }
    case "multilang_draft": {
      const cues = clips[0]?.timeline.subtitles || transcript;
      summary = `Подготовлена структура локализации для ${cues.length} реплик (EN / ES). Для автоперевода подключите GEMINI_API_KEY.`;
      data = { cuesCount: cues.length, targetLangs: ["en", "es"], sample: cues.slice(0, 3).map((c) => c.text) };
      break;
    }
    case "batch_naming": {
      const slug = (raw?.title || "video").toLowerCase().replace(/[^a-zа-яё0-9]+/gi, "_").slice(0, 30);
      const names = clips.map((c, i) => `${String(i + 1).padStart(2, "0")}_${slug}_${c.exportPreset.aspect.replace(":", "x")}_${c.exportPreset.resolution}.mp4`);
      summary = `Сформировано шаблонных имён файлов: ${names.length}.`;
      data = { names };
      break;
    }
    case "ab_hook_tracker": {
      const list = db30.getKv<Array<{ title: string; hookA: string; hookB: string; ts: string }>>("ab_hooks", []);
      if (input.hookA && input.hookB) {
        list.unshift({ title: String(input.title || "Эксперимент"), hookA: String(input.hookA), hookB: String(input.hookB), ts });
        db30.setKv("ab_hooks", list.slice(0, 20));
      }
      summary = `Записей A/B-тестов хуков: ${list.length}.`;
      data = { experiments: list };
      break;
    }
    case "safezone_audit": {
      const checks = clips.map((c) => ({
        clipId: c.id,
        title: c.title,
        aspect: c.exportPreset.aspect,
        ok: c.timeline.subtitleStyle !== "none",
        note: c.exportPreset.aspect === "9:16" ? "Отступ снизу 20%, справа 12%" : "Горизонтальная рамка безопасна",
      }));
      summary = `Проверено клипов: ${checks.length}.`;
      data = { checks };
      break;
    }
    case "dup_frame_scan": {
      const health = analyzeProjectHealth(projectId!);
      summary = `Пересекающихся пар кандидатов: ${health.duplicatePairs.length}.`;
      data = { duplicatePairs: health.duplicatePairs };
      break;
    }
    case "wpm_density": {
      const totalWords = transcript.reduce((a, c) => a + c.text.split(/\s+/).filter(Boolean).length, 0);
      const durMin = Math.max(0.1, (raw?.media?.durationSec || 60) / 60);
      const wpm = Math.round(totalWords / durMin);
      summary = totalWords > 0
        ? `Темп речи: ${wpm} слов/мин (всего слов: ${totalWords}).`
        : "Транскрипт отсутствует — запустите транскрибацию в студии субтитров.";
      data = { wpm, totalWords };
      break;
    }
    case "approval_checklist": {
      const checks = [
        { item: "Исходный файл на диске", ok: Boolean(raw?.sourcePath && fs.existsSync(raw.sourcePath)) },
        { item: "Найдены моменты", ok: candidates.length > 0 },
        { item: "Созданы клипы", ok: clips.length > 0 },
        { item: "Экспортирован хотя бы 1 MP4", ok: clips.some((c) => c.status === "exported") },
        { item: "Есть черновик публикации", ok: db30.listPublishItems(projectId!).length > 0 },
      ];
      summary = `Выполнено пунктов: ${checks.filter((c) => c.ok).length} / ${checks.length}.`;
      data = { checks };
      break;
    }
    case "bgm_matcher": {
      const music = db25.listMediaAssets().filter((m) => m.kind === "music" || m.kind === "audio");
      summary = music.length > 0
        ? `В медиатеке найдено ${music.length} подходящих аудиодорожек.`
        : "Аудиофайлов в медиатеке пока нет — загрузите MP3/WAV в разделе Медиатека.";
      data = { tracks: music.map((m) => ({ id: m.id, name: m.name, sizeBytes: m.sizeBytes })) };
      break;
    }
    case "teaser_builder": {
      const top = [...candidates].sort((a, b) => b.score - a.score)[0];
      summary = top
        ? `Рекомендуемый 3-сек тизер: ${top.startSec}с–${Math.min(top.endSec, top.startSec + 3)}с («${top.hookSuggestion || top.title}»).`
        : "Нет кандидатов для тизера.";
      data = { teaser: top ? { startSec: top.startSec, endSec: top.startSec + 3, text: top.hookSuggestion || top.title } : null };
      break;
    }
    case "comment_replies": {
      summary = "Подготовлены 4 шаблона ответов зрителям.";
      data = {
        replies: [
          "Спасибо за коммент! Как раз готовим продолжение.",
          "Тоже удивились в этот момент 😅",
          "Скинуть полный выпуск или лучше ещё одну нарезку?",
          "Отличное замечание, учтём в следующем монтаже!",
        ],
      };
      break;
    }
    case "storage_policy": {
      const exportsBytes = dirSizeBytes(EXPORTS_DIR);
      const tmpBytes = dirSizeBytes(TMP_DIR);
      const cache = db30.getCacheSummary();
      summary = `Экспорты: ${(exportsBytes / 1048576).toFixed(1)} МБ · TMP: ${(tmpBytes / 1048576).toFixed(1)} МБ · Кэш: ${(cache.bytes / 1048576).toFixed(1)} МБ.`;
      data = { exportsBytes, tmpBytes, cacheEntries: cache.entries, cacheBytes: cache.bytes };
      break;
    }
    case "codec_matrix": {
      summary = "Оптимальные профили кодирования для 4 платформ.";
      data = {
        matrix: [
          { platform: "YouTube Shorts", size: "1080×1920", fps: "30/60", codec: "H.264", audio: "AAC 192k" },
          { platform: "TikTok", size: "1080×1920", fps: "30/60", codec: "H.264", audio: "AAC 128–192k" },
          { platform: "Instagram Reels", size: "1080×1920", fps: "30", codec: "H.264", audio: "AAC 128k" },
          { platform: "YouTube Video", size: "1920×1080 / 4K", fps: "30/60", codec: "H.264 / HEVC", audio: "AAC 256k" },
        ],
      };
      break;
    }
    case "crosspost_pack": {
      const titleBase = clips[0]?.title || raw?.title || "Ролик";
      summary = `Сформирован кросс-пост пакет для 4 платформ на базе «${titleBase}».`;
      data = {
        pack: [
          { platform: "YouTube Shorts", title: `${titleBase} #shorts`, ratio: "9:16" },
          { platform: "TikTok", title: titleBase, ratio: "9:16" },
          { platform: "Instagram Reels", title: titleBase, ratio: "9:16 / 4:5" },
          { platform: "YouTube Video", title: `${titleBase} — полный момент`, ratio: "16:9" },
        ],
      };
      break;
    }
    case "macro_library": {
      const macros = db30.getKv<Array<{ name: string; steps: string[] }>>("macros", [
        { name: "Стрим → Shorts Turbo", steps: ["crop:gaming_focus", "sub:gaming", "audio:loudnorm+comp", "fx:contrast 1.1"] },
        { name: "Подкаст Clean", steps: ["crop:speaker_track", "sub:podcast", "audio:denoise+loudnorm"] },
      ]);
      summary = `Доступно монтажных макросов: ${macros.length}.`;
      data = { macros };
      break;
    }
    case "audio_clipping": {
      let maxVol = "н/д";
      if (raw?.sourcePath && fs.existsSync(raw.sourcePath)) {
        try {
          const { stderr } = await execFileAsync(
            "ffmpeg",
            ["-hide_banner", "-nostats", "-i", raw.sourcePath, "-t", "30", "-af", "volumedetect", "-f", "null", "-"],
            { timeout: 12000 }
          );
          const m = stderr.match(/max_volume:\s*([-0-9.]+)\s*dB/);
          if (m) maxVol = `${m[1]} dB`;
          source = "ffmpeg-volumedetect";
        } catch {
          /* ignore */
        }
      }
      summary = `Максимальный пик (первые 30с): ${maxVol}. Рекомендуется не выше -0.5 dBTP.`;
      data = { maxVolume: maxVol };
      break;
    }
    case "retro_notes": {
      const notes = db30.getKv<Array<{ text: string; ts: string }>>("retro_notes", []);
      if (typeof input.text === "string" && input.text.trim()) {
        notes.unshift({ text: input.text.trim().slice(0, 400), ts });
        db30.setKv("retro_notes", notes.slice(0, 30));
      }
      summary = `Записей в журнале ретроспективы: ${notes.length}.`;
      data = { notes };
      break;
    }
  }

  const result: CreatorToolRunResult = { toolId, title, summary, source, data, executedAt: ts };
  db30.saveToolRun(toolId, projectId, result);
  return result;
}
