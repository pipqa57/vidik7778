import { useState } from "react";
import { Check, Download, Play, Trash2 } from "lucide-react";
import type {
  AspectRatio,
  Clip,
  ExportPreset,
  ResolutionPreset,
  StudioCapabilities,
  VideoCodec,
} from "../types/studio";
import { fmtBytes, fmtTimeShort, resolutionLabel, statusLabel } from "../lib/format";

interface Props {
  clips: Clip[];
  capabilities: StudioCapabilities | null;
  defaultPreset: ExportPreset;
  onExportBatch: (clipIds: string[], preset: ExportPreset) => Promise<void>;
  onDeleteClip: (clipId: string) => Promise<void>;
  onOpenInEditor: (clip: Clip) => void;
}

export function ExportView({
  clips,
  capabilities,
  defaultPreset,
  onExportBatch,
  onDeleteClip,
  onOpenInEditor,
}: Props) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => clips.map((c) => c.id));
  const [preset, setPreset] = useState<ExportPreset>(defaultPreset);
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleRunExport = async () => {
    const targets = selectedIds.filter((id) => clips.some((c) => c.id === id));
    if (targets.length === 0) return;
    setBusy(true);
    try {
      await onExportBatch(targets, preset);
    } finally {
      setBusy(false);
    }
  };

  const previewClip = clips.find((c) => c.id === previewClipId && c.hasOutput) || null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
          Экспорт и рендер-очередь
        </h1>
        <p className="text-[13.5px] text-[#B1C0D4]">
          Пакетный рендер FFmpeg с выбором соотношения сторон, разрешения, FPS, кодека и качества.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        <section className="xl:col-span-2 rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <h2 className="text-[15px] font-semibold text-[#F4F8FE]">Клипы ({clips.length})</h2>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === clips.length ? [] : clips.map((c) => c.id)
                )
              }
              className="text-[12px] text-[#4DA8FF] cursor-pointer"
            >
              {selectedIds.length === clips.length ? "Снять выбор" : "Выбрать все"}
            </button>
          </div>

          {clips.length === 0 ? (
            <div className="p-8 text-center text-[13.5px] text-[#8FA1B8]">
              Нет клипов. Создайте их на вкладке «Найденные моменты».
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {clips.map((clip) => {
                const checked = selectedIds.includes(clip.id);
                return (
                  <div key={clip.id} className="px-5 py-3.5 space-y-2">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleId(clip.id)}
                        className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center cursor-pointer ${
                          checked
                            ? "bg-[#4DA8FF] border-[#4DA8FF] text-[#05080D]"
                            : "border-white/25"
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" strokeWidth={2.5} />}
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[13.5px] font-medium text-[#F4F8FE] truncate">
                            {clip.title}
                          </span>
                          <span className="text-[12px] font-mono tabular-nums text-[#8FA1B8]">
                            {statusLabel(clip.status)}
                            {clip.status === "exporting"
                              ? ` · ${Math.round(clip.exportProgress * 100)}%`
                              : ""}
                          </span>
                        </div>
                        <div className="text-[12px] text-[#8FA1B8] font-mono tabular-nums mt-0.5">
                          {fmtTimeShort(clip.durationSec)} · {clip.exportPreset.aspect} ·{" "}
                          {clip.exportPreset.resolution} · {clip.exportPreset.fps} fps
                          {clip.hasOutput ? ` · ${fmtBytes(clip.outputSizeBytes)}` : ""}
                        </div>
                        {clip.errorText && (
                          <div className="text-[12px] text-[#F07171] mt-1">{clip.errorText}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenInEditor(clip)}
                          className="px-2.5 py-1.5 rounded bg-[#16202E] hover:bg-[#1D2A3C] text-[12px] text-[#F4F8FE] cursor-pointer"
                        >
                          Редактор
                        </button>
                        {clip.hasOutput && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewClipId(clip.id)}
                              className="p-1.5 rounded bg-[#16202E] hover:bg-[#1D2A3C] text-[#4DA8FF] cursor-pointer"
                              title="Смотреть готовый MP4"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={`/api/media/export/${clip.id}?download=1`}
                              className="p-1.5 rounded bg-[#5BCB8B]/15 hover:bg-[#5BCB8B]/25 text-[#5BCB8B]"
                              title="Скачать MP4"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeleteClip(clip.id)}
                          className="p-1.5 rounded text-[#8FA1B8] hover:text-[#F07171] cursor-pointer"
                          title="Удалить клип"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {clip.status === "exporting" && (
                      <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden ml-7">
                        <div
                          className="h-full bg-[#4DA8FF] transition-all"
                          style={{ width: `${Math.max(4, Math.round(clip.exportProgress * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4 text-[13px]">
            <h2 className="text-[15px] font-semibold text-[#F4F8FE]">Параметры экспорта</h2>

            <div className="space-y-1.5">
              <div className="text-[12px] text-[#8FA1B8]">Быстрый пресет платформы</div>
              <div className="grid grid-cols-3 gap-1">
                {([
                  { id: "shorts", label: "Shorts", aspect: "9:16" as AspectRatio, res: "1080p" as ResolutionPreset, fps: 30 as const },
                  { id: "tiktok", label: "TikTok", aspect: "9:16" as AspectRatio, res: "1080p" as ResolutionPreset, fps: 60 as const },
                  { id: "reels", label: "Reels", aspect: "9:16" as AspectRatio, res: "1080p" as ResolutionPreset, fps: 30 as const },
                  { id: "youtube", label: "YouTube", aspect: "16:9" as AspectRatio, res: "1080p" as ResolutionPreset, fps: 30 as const },
                  { id: "universal", label: "4:5 Feed", aspect: "4:5" as AspectRatio, res: "1080p" as ResolutionPreset, fps: 30 as const },
                ]).map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() =>
                      setPreset((p) => ({
                        ...p,
                        aspect: pl.aspect,
                        resolution: pl.res,
                        fps: pl.fps,
                        platformPreset: pl.id as ExportPreset["platformPreset"],
                      }))
                    }
                    className={`py-1 rounded text-[11.5px] border cursor-pointer ${
                      preset.platformPreset === pl.id
                        ? "bg-[#16202E] border-[#4DA8FF]/60 text-[#F4F8FE]"
                        : "bg-[#05080D] border-white/[0.08] text-[#8FA1B8]"
                    }`}
                  >
                    {pl.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[12px] text-[#8FA1B8]">Соотношение сторон</div>
              <div className="grid grid-cols-5 gap-1">
                {(["9:16", "16:9", "1:1", "4:5", "custom"] as AspectRatio[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setPreset((p) => ({
                        ...p,
                        aspect: a,
                        customWidth: a === "custom" ? p.customWidth || 1080 : p.customWidth,
                        customHeight: a === "custom" ? p.customHeight || 1350 : p.customHeight,
                      }))
                    }
                    className={`py-1.5 rounded text-[11.5px] font-mono border cursor-pointer ${
                      preset.aspect === a
                        ? "bg-[#16202E] border-[#4DA8FF]/60 text-[#F4F8FE]"
                        : "bg-[#05080D] border-white/[0.08] text-[#8FA1B8]"
                    }`}
                  >
                    {a === "custom" ? "свой" : a}
                  </button>
                ))}
              </div>
              {preset.aspect === "custom" && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <input
                    type="number"
                    min={240}
                    max={3840}
                    value={preset.customWidth || 1080}
                    onChange={(e) => setPreset((p) => ({ ...p, customWidth: Number(e.target.value) || 1080 }))}
                    placeholder="Ширина"
                    className="h-8 px-2 rounded bg-[#05080D] border border-white/[0.1] font-mono text-[12px] text-[#F4F8FE]"
                  />
                  <input
                    type="number"
                    min={240}
                    max={3840}
                    value={preset.customHeight || 1350}
                    onChange={(e) => setPreset((p) => ({ ...p, customHeight: Number(e.target.value) || 1350 }))}
                    placeholder="Высота"
                    className="h-8 px-2 rounded bg-[#05080D] border border-white/[0.1] font-mono text-[12px] text-[#F4F8FE]"
                  />
                </div>
              )}
            </div>

            <label className="block space-y-1.5">
              <span className="text-[12px] text-[#8FA1B8]">Разрешение</span>
              <select
                value={preset.resolution}
                onChange={(e) =>
                  setPreset((p) => ({ ...p, resolution: e.target.value as ResolutionPreset }))
                }
                className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
              >
                {(["480p", "720p", "1080p", "1440p", "4k"] as ResolutionPreset[]).map((r) => (
                  <option key={r} value={r}>
                    {r.toUpperCase()} ({resolutionLabel(preset.aspect, r, preset.customWidth, preset.customHeight)})
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[12px] text-[#8FA1B8]">FPS</span>
                <select
                  value={preset.fps}
                  onChange={(e) =>
                    setPreset((p) => ({ ...p, fps: Number(e.target.value) as ExportPreset["fps"] }))
                  }
                  className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value={24}>24 FPS</option>
                  <option value={25}>25 FPS</option>
                  <option value={30}>30 FPS</option>
                  <option value={50}>50 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#8FA1B8]">Кодек</span>
                <select
                  value={preset.codec}
                  onChange={(e) =>
                    setPreset((p) => ({ ...p, codec: e.target.value as VideoCodec }))
                  }
                  className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="h264">H.264 {capabilities?.codecs.h264 ? "" : "(нет)"}</option>
                  <option value="hevc" disabled={capabilities ? !capabilities.codecs.hevc : false}>
                    HEVC {capabilities?.codecs.hevc ? "" : "(недоступен)"}
                  </option>
                  <option value="av1" disabled={capabilities ? !capabilities.codecs.av1 : false}>
                    AV1 {capabilities?.codecs.av1 ? "" : "(недоступен)"}
                  </option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#8FA1B8]">Аудиокодек</span>
                <select
                  value={preset.audioCodec || "aac"}
                  onChange={(e) => setPreset((p) => ({ ...p, audioCodec: e.target.value as "aac" | "opus" }))}
                  className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value="aac">AAC (универсал.)</option>
                  <option value="opus">Opus (компакт.)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[12px] text-[#8FA1B8]">Битрейт аудио</span>
                <select
                  value={preset.audioBitrateKbps || 160}
                  onChange={(e) => setPreset((p) => ({ ...p, audioBitrateKbps: Number(e.target.value) }))}
                  className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
                >
                  <option value={96}>96 kbps</option>
                  <option value={128}>128 kbps</option>
                  <option value={160}>160 kbps</option>
                  <option value={256}>256 kbps</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-[12px] text-[#8FA1B8]">
                <span>Качество (CRF)</span>
                <span className="font-mono text-[#F4F8FE]">{preset.crf}</span>
              </div>
              <input
                type="range"
                min={16}
                max={32}
                value={preset.crf}
                onChange={(e) => setPreset((p) => ({ ...p, crf: Number(e.target.value) }))}
                className="w-full accent-[#4DA8FF]"
              />
            </label>

            <div className="space-y-2 text-[12.5px] text-[#B1C0D4]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preset.loudnorm}
                  onChange={(e) => setPreset((p) => ({ ...p, loudnorm: e.target.checked }))}
                  className="accent-[#4DA8FF]"
                />
                <span>Loudnorm (-14 LUFS)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preset.denoise}
                  onChange={(e) => setPreset((p) => ({ ...p, denoise: e.target.checked }))}
                  className="accent-[#4DA8FF]"
                />
                <span>Шумоподавление (afftdn)</span>
              </label>
            </div>

            <div className="px-3 py-2 rounded bg-[#05080D] border border-white/[0.06] text-[11.5px] font-mono text-[#8FA1B8] flex justify-between">
              <span>Оценка размера пакета:</span>
              <span className="text-[#F4F8FE]">
                ~{fmtBytes(
                  clips
                    .filter((c) => selectedIds.includes(c.id))
                    .reduce((acc, c) => {
                      const resMul = preset.resolution === "4k" ? 3.5 : preset.resolution === "1440p" ? 1.8 : preset.resolution === "1080p" ? 1 : preset.resolution === "720p" ? 0.55 : 0.3;
                      const crfMul = Math.max(0.4, (34 - preset.crf) / 13);
                      const codecMul = preset.codec === "h264" ? 1 : preset.codec === "hevc" ? 0.65 : 0.5;
                      return acc + c.durationSec * 480_000 * resMul * crfMul * codecMul;
                    }, 0)
                )}
              </span>
            </div>

            <button
              type="button"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void handleRunExport()}
              className="w-full py-2.5 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] font-semibold cursor-pointer disabled:opacity-45"
            >
              Экспортировать выбранные ({selectedIds.length})
            </button>
          </div>

          {previewClip && (
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-2.5">
              <div className="text-[13px] font-medium text-[#F4F8FE] truncate">
                Готовый файл: {previewClip.title}
              </div>
              <video
                src={`/api/media/export/${previewClip.id}`}
                controls
                className="w-full rounded bg-black max-h-72"
              />
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
