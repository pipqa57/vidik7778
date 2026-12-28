import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { AspectRatio, CropLayout, SubtitleStyle, Template, TransitionType } from "../types/studio";

interface Props {
  templates: Template[];
  onRefresh: () => Promise<void>;
}

export function TemplatesView({ templates, onRefresh }: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [aspect, setAspect] = useState<AspectRatio>("9:16");
  const [layout, setLayout] = useState<CropLayout>("blur");
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>("karaoke");
  const [accentColor, setAccentColor] = useState("#4DA8FF");
  const [transition, setTransition] = useState<TransitionType>("fade");
  const [hookEnabled, setHookEnabled] = useState(true);
  const [error, setError] = useState("");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Введите название шаблона");
      return;
    }
    setError("");
    await api.createTemplate({
      name: name.trim(),
      description: description.trim() || `Пользовательский шаблон ${aspect}`,
      aspect,
      layout,
      subtitleStyle,
      fontSize: aspect === "16:9" ? 46 : 58,
      primaryColor: "#FFFFFF",
      accentColor,
      outlineColor: "#000000",
      hookEnabled,
      hookBgColor: "#0A0F17",
      hookTextColor: "#FFFFFF",
      safeZoneGuide: aspect === "9:16" ? "shorts" : "none",
      transition,
      exportPreset: {
        aspect,
        resolution: "1080p",
        fps: 30,
        codec: "h264",
        crf: 21,
        loudnorm: true,
        denoise: false,
      },
    });
    setName("");
    setDescription("");
    setCreating(false);
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
            Шаблоны и бренд-киты
          </h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Готовые конфигурации форматов, субтитров, хуков и экспорта.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="px-4 py-2 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{creating ? "Скрыть форму" : "Новый шаблон"}</span>
        </button>
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-[13px]"
        >
          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Название</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Мой Reels-стиль"
              className="w-full h-9 px-3 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            />
          </label>
          <label className="space-y-1.5 md:col-span-2">
            <span className="text-[#8FA1B8]">Описание</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Коротко о назначении шаблона"
              className="w-full h-9 px-3 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Формат</span>
            <select
              value={aspect}
              onChange={(e) => setAspect(e.target.value as AspectRatio)}
              className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            >
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
              <option value="1:1">1:1</option>
              <option value="4:5">4:5</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Компоновка</span>
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as CropLayout)}
              className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            >
              <option value="blur">Фон blur</option>
              <option value="center">Центральный кроп</option>
              <option value="split">Сплит-экран</option>
              <option value="fit">Вписать (fit)</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Субтитры</span>
            <select
              value={subtitleStyle}
              onChange={(e) => setSubtitleStyle(e.target.value as SubtitleStyle)}
              className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            >
              <option value="karaoke">Караоке</option>
              <option value="bold">Жирный</option>
              <option value="clean">Чистый</option>
              <option value="minimal">Минимал</option>
              <option value="off">Выкл</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Переход</span>
            <select
              value={transition}
              onChange={(e) => setTransition(e.target.value as TransitionType)}
              className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.1] text-[#F4F8FE]"
            >
              <option value="none">Нет</option>
              <option value="fade">Fade</option>
              <option value="zoom">Zoom</option>
              <option value="slide">Slide</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[#8FA1B8]">Цвет акцента</span>
            <input
              type="color"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              className="w-full h-9 rounded bg-transparent border border-white/[0.1]"
            />
          </label>

          <label className="flex items-center gap-2 text-[#B1C0D4] pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={hookEnabled}
              onChange={(e) => setHookEnabled(e.target.checked)}
              className="accent-[#4DA8FF]"
            />
            <span>Включить хук сверху</span>
          </label>

          {error && <div className="md:col-span-3 text-[#F07171] text-[12.5px]">{error}</div>}
          <div className="md:col-span-3">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#4DA8FF] hover:bg-[#7BC0FF] text-[#05080D] font-semibold cursor-pointer"
            >
              Сохранить шаблон
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {templates.map((tpl) => (
          <article
            key={tpl.id}
            className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F4F8FE]">{tpl.name}</h2>
                  <div className="text-[12px] text-[#8FA1B8] font-mono mt-0.5">
                    {tpl.aspect} · {tpl.layout} · {tpl.subtitleStyle} · {tpl.exportPreset.fps} fps
                  </div>
                </div>
                <span
                  className="w-4 h-4 rounded-sm border border-white/20 shrink-0 mt-1"
                  style={{ backgroundColor: tpl.accentColor }}
                  title={`Акцент ${tpl.accentColor}`}
                />
              </div>
              <p className="text-[12.5px] text-[#B1C0D4]">{tpl.description}</p>
            </div>

            <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[12px] text-[#8FA1B8]">
              <span>
                {tpl.exportPreset.resolution} · {tpl.exportPreset.codec.toUpperCase()} · CRF{" "}
                {tpl.exportPreset.crf}
              </span>
              {!tpl.isBuiltin ? (
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteTemplate(tpl.id);
                    await onRefresh();
                  }}
                  className="text-[#8FA1B8] hover:text-[#F07171] cursor-pointer"
                  aria-label={`Удалить ${tpl.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span>Встроенный</span>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
