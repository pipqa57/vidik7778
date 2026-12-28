import { useMemo, useRef, useState } from "react";
import { Film, Heart, Image, Music, Search, Trash2, Upload } from "lucide-react";
import { api } from "../lib/api";
import type { MediaAsset } from "../types/studio";
import { fmtBytes } from "../lib/format";

interface Props {
  assets: MediaAsset[];
  onRefresh: () => Promise<void>;
}

const KINDS: Array<{ id: "all" | MediaAsset["kind"]; label: string }> = [
  { id: "all", label: "Все" },
  { id: "logo", label: "Логотипы" },
  { id: "image", label: "Изображения" },
  { id: "music", label: "Музыка" },
  { id: "sfx", label: "SFX" },
  { id: "video", label: "Видео" },
  { id: "font", label: "Шрифты" },
];

export function MediaLibraryView({ assets, onRefresh }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [kindFilter, setKindFilter] = useState<"all" | MediaAsset["kind"]>("all");
  const [query, setQuery] = useState("");
  const [uploadKind, setUploadKind] = useState<MediaAsset["kind"]>("logo");
  const [tags, setTags] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => {
      if (kindFilter !== "all" && a.kind !== kindFilter) return false;
      if (!q) return true;
      return a.name.toLowerCase().includes(q) || a.tags.some((t) => t.toLowerCase().includes(q));
    });
  }, [assets, kindFilter, query]);

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      await api.uploadMediaAsset(file, uploadKind, file.name, tags);
      setTags("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки файла");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Медиатека</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Логотипы, фоновая музыка, SFX, футажи, изображения и шрифты для повторного использования в проектах и бренд-китах.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={uploadKind}
            onChange={(e) => setUploadKind(e.target.value as MediaAsset["kind"])}
            className="h-9 px-2.5 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
          >
            <option value="logo">Логотип</option>
            <option value="image">Изображение</option>
            <option value="music">Музыка</option>
            <option value="sfx">SFX</option>
            <option value="video">Видео / B-roll</option>
            <option value="font">Шрифт</option>
          </select>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="Теги через запятую"
            className="h-9 w-40 px-2.5 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
          />
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => void handleUpload(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            {uploading ? "Загрузка..." : "Загрузить"}
          </button>
        </div>
      </div>

      {error && <div className="text-[12.5px] text-[#F87171]">{error}</div>}

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#7D90A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или тегам..."
            className="w-full h-9 pl-9 pr-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => setKindFilter(k.id)}
              className={`h-8 px-3 rounded-md text-[12px] border cursor-pointer ${
                kindFilter === k.id
                  ? "bg-[#4DA8FF]/15 border-[#4DA8FF]/40 text-[#8EC8FF]"
                  : "bg-[#0E1520] border-white/[0.08] text-[#B1C0D4]"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-10 text-center text-[13.5px] text-[#8DA0B8]">
          Ресурсы пока не загружены. Добавьте логотип, музыку или B-roll клип.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((a) => {
            const url = `/api/studio/media-library/${a.id}/file`;
            const isImg = a.kind === "image" || a.kind === "logo";
            const isAudio = a.kind === "music" || a.kind === "sfx" || a.kind === "audio";
            return (
              <div key={a.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden flex flex-col">
                <div className="h-32 bg-[#070B12] flex items-center justify-center overflow-hidden">
                  {isImg ? (
                    <img src={url} alt={a.name} className="w-full h-full object-contain p-2" />
                  ) : isAudio ? (
                    <div className="w-full px-3 flex flex-col items-center gap-2">
                      <Music className="w-6 h-6 text-[#4DA8FF]" />
                      <audio controls src={url} className="w-full h-8" />
                    </div>
                  ) : a.kind === "video" ? (
                    <Film className="w-7 h-7 text-[#4DA8FF]" />
                  ) : (
                    <Image className="w-7 h-7 text-[#7D90A8]" />
                  )}
                </div>
                <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-[#F4F8FE] truncate">{a.name}</div>
                    <div className="text-[11px] font-mono text-[#7D90A8] mt-0.5">
                      {a.kind.toUpperCase()} · {fmtBytes(a.sizeBytes)}
                    </div>
                    {a.tags.length > 0 && (
                      <div className="text-[11px] text-[#8DA0B8] mt-1 truncate">#{a.tags.join(" #")}</div>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateMediaAsset(a.id, { isFavorite: !a.isFavorite });
                        await onRefresh();
                      }}
                      className={`cursor-pointer ${a.isFavorite ? "text-[#F59E0B]" : "text-[#7D90A8] hover:text-[#E6EEF9]"}`}
                      title="В избранное"
                    >
                      <Heart className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteMediaAsset(a.id);
                        await onRefresh();
                      }}
                      className="text-[#7D90A8] hover:text-[#FCA5A5] cursor-pointer"
                      title="Удалить"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
