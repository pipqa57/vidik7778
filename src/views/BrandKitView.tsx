import { useState } from "react";
import { Check, Palette, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { BrandKit, MediaAsset, Project, SubtitleStyle, TransitionType } from "../types/studio";

interface Props {
  brandKits: BrandKit[];
  mediaAssets: MediaAsset[];
  activeProject: Project | null;
  onRefresh: () => Promise<void>;
  onApplied: (msg: string) => void;
}

export function BrandKitView({ brandKits, mediaAssets, activeProject, onRefresh, onApplied }: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [logoAssetId, setLogoAssetId] = useState("");
  const [watermarkPosition, setWatermarkPosition] = useState<BrandKit["watermarkPosition"]>("top-right");
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.75);
  const [primaryColor, setPrimaryColor] = useState("#FFFFFF");
  const [accentColor, setAccentColor] = useState("#4DA8FF");
  const [secondaryColor, setSecondaryColor] = useState("#0E1520");
  const [fontFamily, setFontFamily] = useState("DejaVu Sans");
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>("tiktok_viral");
  const [introText, setIntroText] = useState("");
  const [outroText, setOutroText] = useState("Подписывайтесь на канал");
  const [lowerThirdText, setLowerThirdText] = useState("");
  const [transition, setTransition] = useState<TransitionType>("fade");

  const logoAssets = mediaAssets.filter((m) => m.kind === "logo" || m.kind === "image");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api.createBrandKit({
      name: name.trim(),
      logoAssetId: logoAssetId || null,
      watermarkOpacity,
      watermarkPosition,
      primaryColor,
      accentColor,
      secondaryColor,
      fontFamily,
      subtitleStyle,
      introText,
      outroText,
      lowerThirdText,
      transition,
      isDefault: brandKits.length === 0,
    });
    setName("");
    setCreating(false);
    await onRefresh();
  };

  const handleApply = async (kit: BrandKit) => {
    if (!activeProject) return;
    const res = await api.applyBrandKit(activeProject.id, kit.id);
    onApplied(`Бренд-кит «${kit.name}» применён к клипам (${res.updatedClips}).`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Бренд-кит и дизайн-система</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Фирменные цвета, шрифты, водяной знак, стиль субтитров, интро и аутро — применяются в один клик ко всему проекту.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Новый бренд-кит
        </button>
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="rounded-lg bg-[#0E1520] border border-white/[0.1] p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-[12px] text-[#B1C0D4]">
            <label className="space-y-1">
              <span>Название</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Мой канал" className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]" />
            </label>
            <label className="space-y-1">
              <span>Логотип / водяной знак</span>
              <select value={logoAssetId} onChange={(e) => setLogoAssetId(e.target.value)} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]">
                <option value="">Без логотипа</option>
                {logoAssets.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span>Позиция водяного знака</span>
              <select value={watermarkPosition} onChange={(e) => setWatermarkPosition(e.target.value as BrandKit["watermarkPosition"])} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]">
                <option value="top-left">Верх слева</option>
                <option value="top-right">Верх справа</option>
                <option value="bottom-left">Низ слева</option>
                <option value="bottom-right">Низ справа</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Основной цвет текста</span>
              <input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="w-full h-9 rounded-md bg-[#0A0F17] border border-white/[0.1] p-1" />
            </label>
            <label className="space-y-1">
              <span>Акцентный цвет</span>
              <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="w-full h-9 rounded-md bg-[#0A0F17] border border-white/[0.1] p-1" />
            </label>
            <label className="space-y-1">
              <span>Фон плашек</span>
              <input type="color" value={secondaryColor} onChange={(e) => setSecondaryColor(e.target.value)} className="w-full h-9 rounded-md bg-[#0A0F17] border border-white/[0.1] p-1" />
            </label>
            <label className="space-y-1">
              <span>Стиль субтитров</span>
              <select value={subtitleStyle} onChange={(e) => setSubtitleStyle(e.target.value as SubtitleStyle)} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]">
                <option value="tiktok_viral">TikTok Viral</option>
                <option value="mrbeast">MrBeast Style</option>
                <option value="gaming">Gaming</option>
                <option value="podcast">Podcast</option>
                <option value="minimal">Minimal</option>
                <option value="cinematic">Cinematic</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Шрифт</span>
              <input value={fontFamily} onChange={(e) => setFontFamily(e.target.value)} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]" />
            </label>
            <label className="space-y-1">
              <span>Переход</span>
              <select value={transition} onChange={(e) => setTransition(e.target.value as TransitionType)} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]">
                <option value="fade">Fade</option>
                <option value="zoom">Zoom</option>
                <option value="none">Без перехода</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Прозрачность логотипа ({Math.round(watermarkOpacity * 100)}%)</span>
              <input type="range" min={0.1} max={1} step={0.05} value={watermarkOpacity} onChange={(e) => setWatermarkOpacity(Number(e.target.value))} className="w-full accent-[#4DA8FF] mt-2" />
            </label>
            <label className="space-y-1">
              <span>Текст интро</span>
              <input value={introText} onChange={(e) => setIntroText(e.target.value)} placeholder="Добро пожаловать" className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]" />
            </label>
            <label className="space-y-1">
              <span>Текст аутро</span>
              <input value={outroText} onChange={(e) => setOutroText(e.target.value)} className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]" />
            </label>
            <label className="space-y-1 md:col-span-2 lg:col-span-3">
              <span>Нижняя плашка (lower third)</span>
              <input value={lowerThirdText} onChange={(e) => setLowerThirdText(e.target.value)} placeholder="@channel · Новый выпуск" className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[#F4F8FE]" />
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button type="submit" className="h-9 px-4 rounded-md bg-[#4DA8FF] text-[#05080D] text-[13px] font-semibold cursor-pointer">
              Сохранить бренд-кит
            </button>
            <button type="button" onClick={() => setCreating(false)} className="h-9 px-3 rounded-md bg-[#16202E] text-[#C5D3E5] text-[13px] cursor-pointer">
              Отмена
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {brandKits.map((bk) => (
          <div key={bk.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[15px] font-semibold text-[#F4F8FE] flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#4DA8FF]" />
                  {bk.name}
                </div>
                <div className="text-[12px] text-[#7D90A8] font-mono mt-0.5">
                  {bk.subtitleStyle} · {bk.transition} · {bk.fontFamily}
                </div>
              </div>
              {!bk.isDefault && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteBrandKit(bk.id);
                    await onRefresh();
                  }}
                  className="text-[#8DA0B8] hover:text-[#FCA5A5] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {[bk.primaryColor, bk.accentColor, bk.secondaryColor].map((col, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-[11px] font-mono text-[#B1C0D4]">
                  <span className="w-5 h-5 rounded border border-white/20" style={{ backgroundColor: col }} />
                  {col}
                </div>
              ))}
            </div>

            {bk.outroText && <div className="text-[12px] text-[#9EB0C7]">Аутро: «{bk.outroText}»</div>}

            <button
              type="button"
              disabled={!activeProject}
              onClick={() => void handleApply(bk)}
              className="w-full h-9 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5 text-[#4DA8FF]" />
              {activeProject ? `Применить к «${activeProject.title}»` : "Выберите проект"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
