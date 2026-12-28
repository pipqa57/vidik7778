import { useEffect, useState } from "react";
import { Plus, Save, Sliders, Trash2, Volume2 } from "lucide-react";
import { api } from "../lib/api";
import type {
  AudioEffectsConfig,
  Clip,
  ClipTimeline,
  EffectPreset,
  MediaAsset,
  VideoEffectsConfig,
} from "../types/studio";
import { DEFAULT_AUDIO_EFFECTS, DEFAULT_VIDEO_EFFECTS } from "../types/studio";

interface Props {
  clips: Clip[];
  activeClipId: string | null;
  mediaAssets: MediaAsset[];
  onSelectClip: (clipId: string) => void;
  onSaveClip: (clipId: string, timeline: ClipTimeline, title: string) => Promise<Clip>;
}

export function AudioEffectsView({ clips, activeClipId, mediaAssets, onSelectClip, onSaveClip }: Props) {
  const clip = clips.find((c) => c.id === activeClipId) || clips[0] || null;
  const [presets, setPresets] = useState<EffectPreset[]>([]);
  const [vfx, setVfx] = useState<VideoEffectsConfig>({ ...DEFAULT_VIDEO_EFFECTS, ...(clip?.timeline.effects || {}) });
  const [afx, setAfx] = useState<AudioEffectsConfig>({ ...DEFAULT_AUDIO_EFFECTS, ...(clip?.timeline.audio || {}) });
  const [newPresetName, setNewPresetName] = useState("");
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const loadPresets = async () => {
    try {
      setPresets(await api.listEffectPresets());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void loadPresets();
  }, []);

  useEffect(() => {
    if (clip) {
      setVfx({ ...DEFAULT_VIDEO_EFFECTS, ...(clip.timeline.effects || {}) });
      setAfx({ ...DEFAULT_AUDIO_EFFECTS, ...(clip.timeline.audio || {}) });
    }
  }, [clip?.id]);

  const audioAssets = mediaAssets.filter((m) => m.kind === "music" || m.kind === "audio" || m.kind === "sfx");

  const applyPreset = (p: EffectPreset) => {
    setVfx((cur) => ({ ...cur, ...p.videoEffects }));
    setAfx((cur) => ({ ...cur, ...p.audioEffects }));
    setMsg(`Загружен пресет «${p.name}». Нажмите «Применить к клипу».`);
  };

  const handleSaveToClip = async () => {
    if (!clip) return;
    setSaving(true);
    try {
      await onSaveClip(
        clip.id,
        { ...clip.timeline, effects: vfx, audio: afx, loudnorm: afx.loudnorm, denoise: afx.denoise, audioVolume: afx.volume },
        clip.title
      );
      setMsg("Настройки эффектов и звука сохранены и будут применены FFmpeg при экспорте.");
    } finally {
      setSaving(false);
    }
  };

  const handleCreatePreset = async () => {
    if (!newPresetName.trim()) return;
    await api.createEffectPreset({
      name: newPresetName.trim(),
      category: "combo",
      description: "Пользовательский набор видео и аудио фильтров",
      videoEffects: vfx,
      audioEffects: afx,
    });
    setNewPresetName("");
    await loadPresets();
    setMsg("Собственный пресет сохранён.");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Эффекты и аудиостудия</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Реальные FFmpeg-фильтры цветокоррекции, динамики, хромакея, компрессора, EQ и лимитера для выбранного клипа.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {clip && (
            <select
              value={clip.id}
              onChange={(e) => onSelectClip(e.target.value)}
              className="h-9 px-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
            >
              {clips.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={!clip || saving}
            onClick={() => void handleSaveToClip()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            Применить к клипу
          </button>
        </div>
      </div>

      {msg && <div className="px-4 py-2 rounded-md bg-[#0F241B] border border-[#4ADE80]/30 text-[12.5px] text-[#86EFAC]">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-[14px] font-semibold text-[#F4F8FE] inline-flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#4DA8FF]" />
            Видеоэффекты и цвет
          </h2>
          <div className="space-y-3 text-[12px] text-[#B1C0D4]">
            {[
              { key: "brightness", label: "Яркость", min: -0.4, max: 0.4, step: 0.02 },
              { key: "contrast", label: "Контраст", min: 0.6, max: 1.6, step: 0.02 },
              { key: "saturation", label: "Насыщенность", min: 0, max: 2, step: 0.04 },
              { key: "sharpen", label: "Резкость (unsharp)", min: 0, max: 2, step: 0.1 },
              { key: "blur", label: "Размытие (gblur)", min: 0, max: 12, step: 0.5 },
              { key: "filmGrain", label: "Зерно плёнки (noise)", min: 0, max: 25, step: 1 },
              { key: "rgbSplit", label: "RGB Split (glitch)", min: 0, max: 10, step: 1 },
              { key: "speed", label: "Скорость воспроизведения", min: 0.5, max: 2, step: 0.05 },
            ].map((s) => (
              <label key={s.key} className="block space-y-1">
                <div className="flex justify-between">
                  <span>{s.label}</span>
                  <span className="font-mono tabular-nums text-[#F4F8FE]">
                    {Number(vfx[s.key as keyof VideoEffectsConfig]).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={Number(vfx[s.key as keyof VideoEffectsConfig])}
                  onChange={(e) => setVfx((cur) => ({ ...cur, [s.key]: Number(e.target.value) }))}
                  className="w-full accent-[#4DA8FF]"
                />
              </label>
            ))}

            <div className="grid grid-cols-2 gap-2 pt-1 text-[#D7E3F2]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={vfx.vignette} onChange={(e) => setVfx((c) => ({ ...c, vignette: e.target.checked }))} className="accent-[#4DA8FF]" />
                Виньетка
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={vfx.flashIntro} onChange={(e) => setVfx((c) => ({ ...c, flashIntro: e.target.checked }))} className="accent-[#4DA8FF]" />
                Вспышка в начале
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={vfx.reverse} onChange={(e) => setVfx((c) => ({ ...c, reverse: e.target.checked }))} className="accent-[#4DA8FF]" />
                Реверс (Reverse)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={vfx.hflip} onChange={(e) => setVfx((c) => ({ ...c, hflip: e.target.checked }))} className="accent-[#4DA8FF]" />
                Отразить (Mirror)
              </label>
              <label className="flex items-center gap-2 cursor-pointer col-span-2">
                <input type="checkbox" checked={vfx.chromaKeyEnabled} onChange={(e) => setVfx((c) => ({ ...c, chromaKeyEnabled: e.target.checked }))} className="accent-[#4DA8FF]" />
                Chroma Key (зелёный экран)
              </label>
            </div>
          </div>
        </section>

        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-[14px] font-semibold text-[#F4F8FE] inline-flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-[#4DA8FF]" />
            Аудиостудия
          </h2>
          <div className="space-y-3 text-[12px] text-[#B1C0D4]">
            {[
              { key: "volume", label: "Громкость дорожки", min: 0, max: 2, step: 0.05 },
              { key: "eqBass", label: "EQ Bass (110 Hz, дБ)", min: -12, max: 12, step: 0.5 },
              { key: "eqMid", label: "EQ Mid (1 kHz, дБ)", min: -12, max: 12, step: 0.5 },
              { key: "eqTreble", label: "EQ Treble (4.2 kHz, дБ)", min: -12, max: 12, step: 0.5 },
              { key: "fadeInSec", label: "Fade In (сек)", min: 0, max: 2, step: 0.05 },
              { key: "fadeOutSec", label: "Fade Out (сек)", min: 0, max: 2, step: 0.05 },
            ].map((s) => (
              <label key={s.key} className="block space-y-1">
                <div className="flex justify-between">
                  <span>{s.label}</span>
                  <span className="font-mono tabular-nums text-[#F4F8FE]">
                    {Number(afx[s.key as keyof AudioEffectsConfig]).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={Number(afx[s.key as keyof AudioEffectsConfig])}
                  onChange={(e) => setAfx((cur) => ({ ...cur, [s.key]: Number(e.target.value) }))}
                  className="w-full accent-[#4DA8FF]"
                />
              </label>
            ))}

            <div className="grid grid-cols-2 gap-2 pt-1 text-[#D7E3F2]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={afx.denoise} onChange={(e) => setAfx((c) => ({ ...c, denoise: e.target.checked }))} className="accent-[#4DA8FF]" />
                Шумоподавление
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={afx.loudnorm} onChange={(e) => setAfx((c) => ({ ...c, loudnorm: e.target.checked }))} className="accent-[#4DA8FF]" />
                Loudnorm -14 LUFS
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={afx.compressor} onChange={(e) => setAfx((c) => ({ ...c, compressor: e.target.checked }))} className="accent-[#4DA8FF]" />
                Компрессор
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={afx.limiter} onChange={(e) => setAfx((c) => ({ ...c, limiter: e.target.checked }))} className="accent-[#4DA8FF]" />
                Лимитер пиков
              </label>
            </div>

            <label className="block space-y-1 pt-2">
              <span>Фоновая музыка / SFX из медиатеки</span>
              <select
                value={afx.musicAssetId || ""}
                onChange={(e) => setAfx((c) => ({ ...c, musicAssetId: e.target.value || null }))}
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]"
              >
                <option value="">Без фоновой дорожки</option>
                {audioAssets.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Пресеты эффектов</h2>

          <div className="space-y-2">
            {presets.map((p) => (
              <div
                key={p.id}
                className="p-3 rounded-md bg-[#0A0F17] border border-white/[0.07] flex items-start justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="text-left flex-1 cursor-pointer"
                >
                  <div className="text-[13px] font-medium text-[#F4F8FE] hover:text-[#4DA8FF]">{p.name}</div>
                  <div className="text-[11.5px] text-[#7D90A8] mt-0.5">{p.description}</div>
                </button>
                {!p.isBuiltin && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteEffectPreset(p.id);
                      await loadPresets();
                    }}
                    className="text-[#8DA0B8] hover:text-[#FCA5A5] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-white/[0.08] flex gap-2">
            <input
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              placeholder="Название нового пресета"
              className="flex-1 h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
            />
            <button
              type="button"
              onClick={() => void handleCreatePreset()}
              className="h-9 px-3 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[#E6EEF9] inline-flex items-center gap-1 text-[12.5px] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Сохранить
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
