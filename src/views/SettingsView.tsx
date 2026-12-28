import { useEffect, useState } from "react";
import { Check, HardDrive, Save, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type {
  AspectRatio,
  CacheStats,
  ResolutionPreset,
  StudioCapabilities,
  StudioSettings,
  VideoCodec,
} from "../types/studio";
import { fmtBytes } from "../lib/format";

interface Props {
  settings: StudioSettings;
  capabilities: StudioCapabilities | null;
  onSaveSettings: (patch: Partial<StudioSettings>) => Promise<void>;
}

const HOTKEYS: Array<{ keys: string; desc: string }> = [
  { keys: "Space", desc: "Воспроизведение / пауза в редакторе" },
  { keys: "S", desc: "Разрезать сегмент по позиции playhead" },
  { keys: "I / O", desc: "Установить границу входа (In) / выхода (Out)" },
  { keys: "Delete", desc: "Удалить / скрыть выбранный сегмент" },
  { keys: "Ctrl + Z", desc: "Отмена последнего действия" },
  { keys: "Ctrl + Shift + Z", desc: "Повтор действия" },
  { keys: "← / →", desc: "Сдвиг playhead на 0.5 сек" },
];

export function SettingsView({ settings, capabilities, onSaveSettings }: Props) {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearResult, setClearResult] = useState("");

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const loadCache = async () => {
    try {
      const stats = await api.getCacheStats();
      setCache(stats);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void loadCache();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSavedFlag(false);
    try {
      await onSaveSettings(draft);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    const res = await api.clearCache();
    setConfirmClear(false);
    setClearResult(`Освобождено ${fmtBytes(res.freedBytes)}`);
    await loadCache();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Настройки</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Параметры экспорта по умолчанию, состояние локального FFmpeg, кэш и серверные AI-провайдеры.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
        >
          {savedFlag ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {savedFlag ? "Сохранено" : saving ? "Сохранение..." : "Сохранить настройки"}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Экспорт по умолчанию</h2>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Формат</span>
              <select
                value={draft.defaultAspect}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, defaultAspect: e.target.value as AspectRatio }))
                }
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
              >
                <option value="9:16">9:16 (Shorts / Reels)</option>
                <option value="16:9">16:9 (YouTube)</option>
                <option value="1:1">1:1 (Квадрат)</option>
                <option value="4:5">4:5 (Лента)</option>
                <option value="custom">Custom (свои размеры)</option>
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Разрешение</span>
              <select
                value={draft.defaultResolution}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, defaultResolution: e.target.value as ResolutionPreset }))
                }
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
              >
                <option value="480p">480p</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
                <option value="4k">4K</option>
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>FPS</span>
              <select
                value={draft.defaultFps}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    defaultFps: Number(e.target.value) as StudioSettings["defaultFps"],
                  }))
                }
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
              >
                <option value={24}>24 FPS</option>
                <option value={25}>25 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={50}>50 FPS</option>
                <option value={60}>60 FPS</option>
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Кодек</span>
              <select
                value={draft.defaultCodec}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, defaultCodec: e.target.value as VideoCodec }))
                }
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
              >
                <option value="h264">H.264 (libx264)</option>
                <option value="hevc">HEVC (libx265)</option>
                <option value="av1">AV1 (libaom-av1)</option>
              </select>
            </label>

            <label className="col-span-2 space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Режим AI-анализа</span>
              <select
                value={draft.aiMode}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    aiMode: e.target.value as StudioSettings["aiMode"],
                  }))
                }
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
              >
                <option value="gemini">Gemini (серверная модель, с fallback)</option>
                <option value="local">Локальные сигналы FFmpeg</option>
                <option value="ollama">Ollama (если настроен на сервере)</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1.5 text-[12px] text-[#B1C0D4]">
            <div className="flex items-center justify-between">
              <span>Качество CRF (ниже — выше битрейт)</span>
              <span className="font-mono tabular-nums text-[#F4F8FE]">{draft.defaultCrf}</span>
            </div>
            <input
              type="range"
              min={16}
              max={32}
              value={draft.defaultCrf}
              onChange={(e) => setDraft((d) => ({ ...d, defaultCrf: Number(e.target.value) }))}
              className="w-full accent-[#4DA8FF]"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-[13px] text-[#D7E3F2]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.defaultLoudnorm}
                onChange={(e) => setDraft((d) => ({ ...d, defaultLoudnorm: e.target.checked }))}
                className="accent-[#4DA8FF]"
              />
              Нормализация loudnorm
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.defaultDenoise}
                onChange={(e) => setDraft((d) => ({ ...d, defaultDenoise: e.target.checked }))}
                className="accent-[#4DA8FF]"
              />
              Шумоподавление afftdn
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.proxyEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, proxyEnabled: e.target.checked }))}
                className="accent-[#4DA8FF]"
              />
              Прокси 540p для монтажа
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autosaveEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, autosaveEnabled: e.target.checked }))}
                className="accent-[#4DA8FF]"
              />
              Автосохранение таймлайна
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.snappingEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, snappingEnabled: e.target.checked }))}
                className="accent-[#4DA8FF]"
              />
              Привязка (snapping)
            </label>
          </div>
        </section>

        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#F4F8FE] inline-flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#4DA8FF]" />
              Хранилище и кэш
            </h2>
            {cache && (
              <span className="font-mono tabular-nums text-[12px] text-[#B1C0D4]">
                {cache.fileCount} файлов
              </span>
            )}
          </div>

          {cache ? (
            <div className="grid grid-cols-2 gap-3 text-[12.5px]">
              <div className="rounded-md bg-[#0A0F17] border border-white/[0.06] p-3">
                <div className="text-[#7D90A8]">Всего занято</div>
                <div className="text-[17px] font-mono tabular-nums text-[#F4F8FE] mt-0.5">
                  {fmtBytes(cache.totalBytes)}
                </div>
              </div>
              <div className="rounded-md bg-[#0A0F17] border border-white/[0.06] p-3">
                <div className="text-[#7D90A8]">Исходники</div>
                <div className="text-[17px] font-mono tabular-nums text-[#E6EEF9] mt-0.5">
                  {fmtBytes(cache.uploadsBytes)}
                </div>
              </div>
              <div className="rounded-md bg-[#0A0F17] border border-white/[0.06] p-3">
                <div className="text-[#7D90A8]">Прокси / артефакты</div>
                <div className="text-[15px] font-mono tabular-nums text-[#E6EEF9] mt-0.5">
                  {fmtBytes(cache.proxiesBytes + cache.artifactsBytes)}
                </div>
              </div>
              <div className="rounded-md bg-[#0A0F17] border border-white/[0.06] p-3">
                <div className="text-[#7D90A8]">Экспорты</div>
                <div className="text-[15px] font-mono tabular-nums text-[#E6EEF9] mt-0.5">
                  {fmtBytes(cache.exportsBytes)}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-[12.5px] text-[#7D90A8]">Загрузка статистики диска...</div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleClearCache()}
                  className="h-8 px-3 rounded-md bg-[#EF4444] hover:bg-[#F87171] text-white text-[12.5px] font-medium cursor-pointer"
                >
                  Подтвердить очистку
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-8 px-3 rounded-md bg-[#16202E] text-[#C5D3E5] text-[12.5px] cursor-pointer"
                >
                  Отмена
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-2 h-8 px-3 rounded-md bg-[#16202E] hover:bg-[#243246] border border-white/[0.1] text-[12.5px] text-[#E6EEF9] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Очистить кэш прокси и артефактов
              </button>
            )}
            {clearResult && <span className="text-[12px] text-[#4ADE80]">{clearResult}</span>}
          </div>

          <div className="border-t border-white/[0.08] pt-4 space-y-2">
            <div className="text-[13px] font-semibold text-[#F4F8FE]">AI-провайдеры (серверное окружение)</div>
            <p className="text-[12px] text-[#8DA0B8]">
              Ключи API задаются только через переменные окружения на сервере (.env), без хранения в браузере.
            </p>
            <div className="grid grid-cols-2 gap-2 text-[12px] font-mono">
              <div className="flex items-center justify-between bg-[#0A0F17] px-3 py-2 rounded border border-white/[0.06]">
                <span className="text-[#B1C0D4]">Local Heuristic</span>
                <span className="text-[#4ADE80]">
                  {capabilities?.aiProviders.localHeuristic ? "активно" : "нет"}
                </span>
              </div>
              <div className="flex items-center justify-between bg-[#0A0F17] px-3 py-2 rounded border border-white/[0.06]">
                <span className="text-[#B1C0D4]">Ollama</span>
                <span
                  className={
                    capabilities?.aiProviders.ollamaConfigured ? "text-[#4ADE80]" : "text-[#7D90A8]"
                  }
                >
                  {capabilities?.aiProviders.ollamaConfigured
                    ? capabilities.aiProviders.ollamaModel || "подкл."
                    : "не задан"}
                </span>
              </div>
              <div className="flex items-center justify-between bg-[#0A0F17] px-3 py-2 rounded border border-white/[0.06]">
                <span className="text-[#B1C0D4]">Custom LLM</span>
                <span
                  className={
                    capabilities?.aiProviders.customLlmConfigured
                      ? "text-[#4ADE80]"
                      : "text-[#7D90A8]"
                  }
                >
                  {capabilities?.aiProviders.customLlmConfigured ? "задан" : "не задан"}
                </span>
              </div>
              <div className="flex items-center justify-between bg-[#0A0F17] px-3 py-2 rounded border border-white/[0.06]">
                <span className="text-[#B1C0D4]">Gemini Env</span>
                <span
                  className={
                    capabilities?.aiProviders.geminiConfigured ? "text-[#4ADE80]" : "text-[#7D90A8]"
                  }
                >
                  {capabilities?.aiProviders.geminiConfigured ? "задан" : "не задан"}
                </span>
              </div>
              <div className="flex items-center justify-between bg-[#0A0F17] px-3 py-2 rounded border border-white/[0.06] col-span-2">
                <span className="text-[#B1C0D4]">Telegram Radar Env</span>
                <span
                  className={
                    capabilities?.aiProviders.telegramConfigured ? "text-[#4ADE80]" : "text-[#7D90A8]"
                  }
                >
                  {capabilities?.aiProviders.telegramConfigured ? "задан" : "не задан (уведомления в логах радара)"}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Возможности FFmpeg</h2>
            <span className="text-[11.5px] font-mono text-[#7D90A8]">
              {capabilities?.ffmpegVersion || "определение..."}
            </span>
          </div>
          {capabilities && (
            <div className="space-y-3 text-[12px] font-mono">
              <div>
                <div className="text-[#7D90A8] mb-1.5 font-sans">Видеокодеки</div>
                <div className="grid grid-cols-4 gap-2">
                  {Object.entries(capabilities.codecs).map(([k, ok]) => (
                    <div
                      key={k}
                      className="px-2.5 py-1.5 rounded bg-[#0A0F17] border border-white/[0.06] flex items-center justify-between"
                    >
                      <span className="uppercase text-[#D7E3F2]">{k}</span>
                      <span className={ok ? "text-[#4ADE80]" : "text-[#F87171]"}>
                        {ok ? "OK" : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[#7D90A8] mb-1.5 font-sans">Фильтры монтажа и анализа</div>
                <div className="grid grid-cols-3 gap-2">
                  {Object.entries(capabilities.filters).map(([k, ok]) => (
                    <div
                      key={k}
                      className="px-2.5 py-1.5 rounded bg-[#0A0F17] border border-white/[0.06] flex items-center justify-between"
                    >
                      <span className="text-[#D7E3F2] truncate">{k}</span>
                      <span className={ok ? "text-[#4ADE80]" : "text-[#F87171]"}>
                        {ok ? "OK" : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-3">
          <h2 className="text-[14px] font-semibold text-[#F4F8FE]">Горячие клавиши редактора</h2>
          <div className="divide-y divide-white/[0.06] text-[13px]">
            {HOTKEYS.map((h) => (
              <div key={h.keys} className="py-2 flex items-center justify-between gap-4">
                <span className="text-[#C5D3E5]">{h.desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-[#0A0F17] border border-white/[0.12] font-mono text-[11.5px] text-[#E6EEF9] whitespace-nowrap">
                  {h.keys}
                </kbd>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
