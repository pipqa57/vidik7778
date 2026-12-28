import { useState } from "react";
import { Loader2, Sparkles, Wand2 } from "lucide-react";
import { api } from "../lib/api";
import type {
  AspectRatio,
  Clip,
  GeneratorMode,
  MomentCandidate,
  Project,
  SubtitleStyle,
} from "../types/studio";

interface Props {
  project: Project | null;
  candidates: MomentCandidate[];
  onGenerated: (clips: Clip[]) => void;
  onEnriched: (candidates: MomentCandidate[], source: string) => void;
}

const MODES: Array<{ id: GeneratorMode; label: string; desc: string }> = [
  { id: "viral_shorts", label: "Viral Shorts", desc: "9:16 блюр, TikTok-титр, хук, лёгкое ускорение" },
  { id: "gaming_highlights", label: "Gaming Highlights", desc: "Gaming Focus, 60 FPS, яркие акценты" },
  { id: "podcast_clips", label: "Podcast Clips", desc: "Speaker Track, очистка голоса, ~28с" },
  { id: "reaction_clips", label: "Reaction Clips", desc: "Face Track, крупные титры MrBeast Style" },
  { id: "storytelling", label: "Storytelling", desc: "Спокойный темп, чистые субтитры, ~34с" },
  { id: "cinematic_moments", label: "Cinematic Moments", desc: "Виньетка, плавные переходы, 0.95x" },
  { id: "funny_moments", label: "Funny Moments", desc: "Динамичный зум, короткий темп ~14с" },
  { id: "educational_clips", label: "Educational Clips", desc: "Чёткий шрифт, выделение тезисов" },
  { id: "stream_highlights", label: "Stream Highlights", desc: "Сплит веб-камера + игра, динамичный хук" },
  { id: "minimal_editing", label: "Minimal Editing", desc: "Минимум эффектов, чистый кроп" },
];

export function ClipGeneratorView({ project, candidates, onGenerated, onEnriched }: Props) {
  const [mode, setMode] = useState<GeneratorMode>("viral_shorts");
  const [count, setCount] = useState(3);
  const [variants, setVariants] = useState<1 | 2>(1);
  const [targetDurationSec, setTargetDurationSec] = useState(18);
  const [aspect, setAspect] = useState<AspectRatio>(project?.targetAspect || "9:16");
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>("tiktok_viral");
  const [effectIntensity, setEffectIntensity] = useState<"none" | "light" | "medium" | "strong">("medium");
  const [platform, setPlatform] = useState<"tiktok" | "shorts" | "reels" | "youtube" | "universal">("shorts");
  const [busy, setBusy] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  const handleEnrich = async () => {
    if (!project) return;
    setEnrichBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await api.enrichCandidates(project.id);
      onEnriched(res.candidates, res.source);
      setStatusMsg(
        res.source === "gemini"
          ? "Моменты обогащены через Gemini (смысл, хуки, ключевые слова, платформы)."
          : "Применён локальный расчёт метаданных по сигналам FFmpeg (GEMINI_API_KEY не задан или недоступен)."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка AI-обогащения");
    } finally {
      setEnrichBusy(false);
    }
  };

  const handleGenerate = async () => {
    if (!project) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await api.generateClips(project.id, {
        mode,
        count,
        variantsPerMoment: variants,
        targetDurationSec,
        aspect,
        subtitleStyle,
        effectIntensity,
        platform,
      });
      setStatusMsg(`Создано клипов: ${res.clips.length}. Открываем редактор…`);
      onGenerated(res.clips);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сгенерировать клипы");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">AI-генератор клипов</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Автоматическая сборка серий роликов из найденных моментов с кадрированием, субтитрами, хуками и FX-настройками.
          </p>
        </div>

        <button
          type="button"
          disabled={!project || candidates.length === 0 || enrichBusy}
          onClick={() => void handleEnrich()}
          className="inline-flex items-center gap-2 h-9 px-3.5 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#E6EEF9] cursor-pointer disabled:opacity-50"
        >
          {enrichBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-[#4DA8FF]" />}
          AI-разбор моментов
        </button>
      </div>

      {!project ? (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-10 text-center text-[14px] text-[#B1C0D4]">
          Выберите или создайте проект, чтобы запустить генератор клипов.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Режим монтажа (10 сценариев)</h2>
              <span className="text-[12px] font-mono tabular-nums text-[#7D90A8]">
                кандидатов: {candidates.length}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {MODES.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`text-left p-3 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? "bg-[#132235] border-[#4DA8FF]/50 text-[#F4F8FE]"
                        : "bg-[#0A0F17] border-white/[0.07] text-[#C5D3E5] hover:border-white/[0.16]"
                    }`}
                  >
                    <div className="text-[13px] font-semibold">{m.label}</div>
                    <div className="text-[12px] text-[#8DA0B8] mt-0.5">{m.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
            <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Параметры серии</h2>

            <div className="space-y-3 text-[12.5px] text-[#B1C0D4]">
              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span>Количество моментов</span>
                  <span className="font-mono tabular-nums text-[#F4F8FE]">{count}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={Math.max(1, Math.min(12, candidates.length || 6))}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="w-full accent-[#4DA8FF]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span>Целевая длительность</span>
                  <span className="font-mono tabular-nums text-[#F4F8FE]">{targetDurationSec} сек</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={60}
                  value={targetDurationSec}
                  onChange={(e) => setTargetDurationSec(Number(e.target.value))}
                  className="w-full accent-[#4DA8FF]"
                />
              </label>

              <label className="block space-y-1">
                <span>Варианты на каждый момент</span>
                <select
                  value={variants}
                  onChange={(e) => setVariants(Number(e.target.value) === 2 ? 2 : 1)}
                  className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value={1}>1 основной клип</option>
                  <option value={2}>2 варианта (A/B для тестов)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span>Формат кадра</span>
                <select
                  value={aspect}
                  onChange={(e) => setAspect(e.target.value as AspectRatio)}
                  className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="9:16">9:16 (Вертикальный)</option>
                  <option value="16:9">16:9 (YouTube)</option>
                  <option value="1:1">1:1 (Квадрат)</option>
                  <option value="4:5">4:5 (Лента)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span>Стиль субтитров</span>
                <select
                  value={subtitleStyle}
                  onChange={(e) => setSubtitleStyle(e.target.value as SubtitleStyle)}
                  className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="tiktok_viral">TikTok Viral</option>
                  <option value="mrbeast">MrBeast Style</option>
                  <option value="gaming">Gaming</option>
                  <option value="podcast">Podcast</option>
                  <option value="minimal">Minimal</option>
                  <option value="cinematic">Cinematic</option>
                  <option value="karaoke">Karaoke</option>
                  <option value="bold">Bold Captions</option>
                  <option value="clean">Clean Professional</option>
                  <option value="off">Без субтитров</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span>Интенсивность эффектов</span>
                <select
                  value={effectIntensity}
                  onChange={(e) => setEffectIntensity(e.target.value as typeof effectIntensity)}
                  className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="none">Без эффектов</option>
                  <option value="light">Лёгкая</option>
                  <option value="medium">Средняя</option>
                  <option value="strong">Максимальная</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span>Целевая платформа</span>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as typeof platform)}
                  className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="shorts">YouTube Shorts</option>
                  <option value="tiktok">TikTok</option>
                  <option value="reels">Instagram Reels</option>
                  <option value="youtube">YouTube</option>
                  <option value="universal">Универсальный</option>
                </select>
              </label>
            </div>

            {error && <div className="text-[12.5px] text-[#F87171]">{error}</div>}
            {statusMsg && <div className="text-[12.5px] text-[#4ADE80]">{statusMsg}</div>}

            <button
              type="button"
              disabled={busy || candidates.length === 0}
              onClick={() => void handleGenerate()}
              className="w-full h-10 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              Сгенерировать {Math.min(count, candidates.length) * variants} клип(ов)
            </button>

            {candidates.length === 0 && (
              <p className="text-[12px] text-[#8DA0B8]">
                Сначала запустите AI-анализ проекта, чтобы получить список моментов.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
