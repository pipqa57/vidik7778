import { useMemo, useState } from "react";
import { Download, Loader2, Mic, Plus, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { Clip, ClipTimeline, Project, SubtitleCue, SubtitleStyle } from "../types/studio";
import { fmtTime } from "../lib/format";

interface Props {
  project: Project | null;
  clips: Clip[];
  activeClipId: string | null;
  onSelectClip: (clipId: string) => void;
  onSaveClip: (clipId: string, timeline: ClipTimeline, title: string) => Promise<Clip>;
}

const STYLE_PRESETS: Array<{ id: SubtitleStyle; label: string; desc: string; sampleClass: string }> = [
  { id: "tiktok_viral", label: "TikTok Viral", desc: "Крупные жирные, акцентные слова", sampleClass: "uppercase font-extrabold tracking-wide text-[#FFFFFF] bg-black/60 px-2.5 py-1 rounded" },
  { id: "mrbeast", label: "MrBeast Style", desc: "Максимум контраста и жёлтый акцент", sampleClass: "uppercase font-black text-[#FACC15] drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]" },
  { id: "gaming", label: "Gaming", desc: "Неоново-зелёный акцент для стримов", sampleClass: "uppercase font-extrabold text-[#4ADE80] bg-[#05080D]/70 px-2 py-0.5 rounded" },
  { id: "podcast", label: "Podcast", desc: "Чистый читаемый шрифт со спикерами", sampleClass: "font-semibold text-[#F4F8FE] bg-[#0E1520]/85 px-3 py-1 rounded" },
  { id: "minimal", label: "Minimal", desc: "Аккуратный нижний титр без фона", sampleClass: "font-medium text-[#E6EEF9]" },
  { id: "cinematic", label: "Cinematic", desc: "Кинематографичный трекинг", sampleClass: "font-medium tracking-[0.06em] text-[#F8FAFC]" },
  { id: "karaoke", label: "Karaoke", desc: "Подсветка ключевых слов", sampleClass: "uppercase font-bold text-[#60A5FA]" },
  { id: "bold", label: "Bold Captions", desc: "Строгий плотный верхний регистр", sampleClass: "uppercase font-bold text-white" },
  { id: "clean", label: "Clean Professional", desc: "Деловой стиль для обзоров", sampleClass: "font-semibold text-[#E2E8F0]" },
];

export function SubtitleStudioView({ project, clips, activeClipId, onSelectClip, onSaveClip }: Props) {
  const clip = clips.find((c) => c.id === activeClipId) || clips[0] || null;
  const [transcribing, setTranscribing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");
  const [localCues, setLocalCues] = useState<SubtitleCue[] | null>(null);
  const [selectedStyle, setSelectedStyle] = useState<SubtitleStyle>(clip?.timeline.subtitleStyle || "tiktok_viral");

  const cues = useMemo(() => localCues ?? clip?.timeline.subtitles ?? [], [localCues, clip]);

  const handleClipChange = (id: string) => {
    setLocalCues(null);
    onSelectClip(id);
    const next = clips.find((c) => c.id === id);
    if (next) setSelectedStyle(next.timeline.subtitleStyle);
  };

  const handleTranscribe = async () => {
    if (!project) return;
    setTranscribing(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await api.transcribeProject(project.id);
      if (clip) {
        setLocalCues(res.cues);
        await onSaveClip(clip.id, { ...clip.timeline, subtitles: res.cues }, clip.title);
      }
      setStatusMsg(`Транскрибация выполнена через Gemini 3.5 Transcribe (${res.cues.length} реплик).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка транскрибации");
    } finally {
      setTranscribing(false);
    }
  };

  const handleSave = async () => {
    if (!clip) return;
    setSaving(true);
    setError("");
    try {
      await onSaveClip(
        clip.id,
        { ...clip.timeline, subtitleStyle: selectedStyle, subtitles: cues },
        clip.title
      );
      setLocalCues(null);
      setStatusMsg("Субтитры и стиль сохранены в клип.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения");
    } finally {
      setSaving(false);
    }
  };

  const handleHighlightKeywords = async () => {
    if (!clip) return;
    setError("");
    try {
      const updated = await api.highlightKeywords(clip.id);
      setLocalCues(updated.timeline.subtitles);
      setStatusMsg("Ключевые слова автоматически выделены.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка выделения слов");
    }
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    setLocalCues(cues.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addCue = () => {
    const start = clip ? Number(clip.startSec.toFixed(1)) : 0;
    const end = Number((start + 3).toFixed(1));
    setLocalCues([
      ...cues,
      { id: `sub_manual_${Date.now()}`, startSec: start, endSec: end, text: "Новая реплика", speaker: "Спикер 1", removed: false },
    ]);
  };

  const removeCue = (id: string) => {
    setLocalCues(cues.filter((c) => c.id !== id));
  };

  const currentPreset = STYLE_PRESETS.find((s) => s.id === selectedStyle) || STYLE_PRESETS[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Студия субтитров</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Транскрибация через Gemini 3.5 Transcribe, редактирование реплик и спикеров, 9 стилей оформления и экспорт SRT / VTT / ASS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!project || transcribing}
            onClick={() => void handleTranscribe()}
            className="inline-flex items-center gap-2 h-9 px-3.5 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] cursor-pointer disabled:opacity-50"
          >
            {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4 text-[#4DA8FF]" />}
            Транскрибировать аудио
          </button>
          <button
            type="button"
            disabled={!clip || saving}
            onClick={() => void handleSave()}
            className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? "Сохранение..." : "Сохранить"}
          </button>
        </div>
      </div>

      {error && <div className="px-4 py-2 rounded-md bg-[#2C1518] border border-[#EF4444]/30 text-[12.5px] text-[#FCA5A5]">{error}</div>}
      {statusMsg && <div className="px-4 py-2 rounded-md bg-[#0F241B] border border-[#4ADE80]/30 text-[12.5px] text-[#86EFAC]">{statusMsg}</div>}

      {!clip ? (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-10 text-center text-[14px] text-[#B1C0D4]">
          Создайте клип в разделе «Найденные моменты» или «AI-генератор», чтобы редактировать его субтитры.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-[12px] text-[#7D90A8]">Клип:</span>
                <select
                  value={clip.id}
                  onChange={(e) => handleClipChange(e.target.value)}
                  className="h-8 px-2.5 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
                >
                  {clips.map((c) => (
                    <option key={c.id} value={c.id}>{c.title}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleHighlightKeywords()}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#16202E] hover:bg-[#1F2E42] text-[12px] text-[#E6EEF9] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#4DA8FF]" />
                  Выделить ключи
                </button>
                <button
                  type="button"
                  onClick={addCue}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#16202E] hover:bg-[#1F2E42] text-[12px] text-[#E6EEF9] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить реплику
                </button>
                {(["srt", "vtt", "ass"] as const).map((fmt) => (
                  <a
                    key={fmt}
                    href={`/api/studio/clips/${clip.id}/subtitles/export?format=${fmt}`}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-[#0A0F17] border border-white/[0.1] hover:border-[#4DA8FF]/50 text-[11.5px] font-mono uppercase text-[#C5D3E5]"
                  >
                    <Download className="w-3 h-3" />
                    {fmt}
                  </a>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06]">
              {cues.map((cue) => (
                <div key={cue.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex items-center gap-2 font-mono tabular-nums text-[12px] text-[#8DA0B8] shrink-0">
                    <span>{fmtTime(cue.startSec)}</span>
                    <span>→</span>
                    <span>{fmtTime(cue.endSec)}</span>
                  </div>
                  <input
                    value={cue.speaker || ""}
                    onChange={(e) => updateCue(cue.id, { speaker: e.target.value })}
                    placeholder="Спикер"
                    className="w-24 h-8 px-2 rounded bg-[#0A0F17] border border-white/[0.08] text-[12px] text-[#C5D3E5]"
                  />
                  <input
                    value={cue.text}
                    onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                    className="flex-1 h-8 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
                  />
                  <button
                    type="button"
                    onClick={() => removeCue(cue.id)}
                    className="h-8 px-2 rounded bg-[#16202E] hover:bg-[#3A1E24] text-[#9EB0C7] hover:text-[#FCA5A5] cursor-pointer"
                    title="Удалить реплику"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {cues.length === 0 && (
                <div className="p-8 text-center text-[13px] text-[#8DA0B8]">
                  Нет субтитров. Нажмите «Транскрибировать аудио» или добавьте реплику вручную.
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
              <div className="text-[13px] font-semibold text-[#F4F8FE]">Предпросмотр стиля</div>
              <div className="h-44 rounded-md bg-gradient-to-b from-[#162030] to-[#070B12] border border-white/[0.08] flex items-end justify-center p-5 text-center">
                <div className={`text-[18px] leading-tight ${currentPreset.sampleClass}`}>
                  {cues[0]?.text || "Главный момент этого видео"}
                </div>
              </div>
              <div className="text-[11.5px] text-[#8DA0B8]">{currentPreset.desc}</div>
            </div>

            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-2.5">
              <div className="text-[13px] font-semibold text-[#F4F8FE]">Библиотека стилей (9)</div>
              <div className="grid grid-cols-1 gap-1.5">
                {STYLE_PRESETS.map((st) => {
                  const active = selectedStyle === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setSelectedStyle(st.id)}
                      className={`text-left px-3 py-2 rounded-md border text-[12.5px] cursor-pointer transition-colors ${
                        active
                          ? "bg-[#132235] border-[#4DA8FF]/50 text-[#F4F8FE]"
                          : "bg-[#0A0F17] border-white/[0.06] text-[#B1C0D4] hover:border-white/[0.14]"
                      }`}
                    >
                      <div className="font-medium">{st.label}</div>
                      <div className="text-[11px] text-[#7D90A8]">{st.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
