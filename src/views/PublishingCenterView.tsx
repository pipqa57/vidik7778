import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, Copy, Download, Plus, Trash2 } from "lucide-react";
import { api30 } from "../lib/api30";
import type { Clip, Project } from "../types/studio";
import type { PublishItem, PublishPlatform } from "../types/studio30";

interface Props {
  project: Project | null;
  clips: Clip[];
  onNotify: (msg: string) => void;
}

const PLATFORMS: Array<{ id: PublishPlatform; label: string }> = [
  { id: "youtube_shorts", label: "YouTube Shorts" },
  { id: "tiktok", label: "TikTok" },
  { id: "instagram_reels", label: "Instagram Reels" },
  { id: "youtube_video", label: "YouTube Video (16:9)" },
];

export function PublishingCenterView({ project, clips, onNotify }: Props) {
  const [items, setItems] = useState<PublishItem[]>([]);
  const [platform, setPlatform] = useState<PublishPlatform>("youtube_shorts");
  const [clipId, setClipId] = useState<string>(clips[0]?.id || "");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setItems(await api30.listPublishItems());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!clipId && clips[0]) setClipId(clips[0].id);
  }, [clips]);

  const handleCreate = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const created = await api30.createPublishDraft({
        projectId: project.id,
        clipId: clipId || null,
        platform,
      });
      setItems((prev) => [created, ...prev]);
      onNotify(`Подготовлен черновик для ${platform}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyMeta = (item: PublishItem) => {
    const text = `${item.title}\n\n${item.description}\n\n${item.hashtags.join(" ")}`;
    void navigator.clipboard?.writeText(text);
    onNotify("Заголовок, описание и хештеги скопированы");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Центр публикаций</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Подготовка метаданных, проверка требований и безопасных зон для YouTube Shorts, TikTok, Reels и YouTube.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as PublishPlatform)}
            className="h-9 px-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE]"
          >
            {PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
          <select
            value={clipId}
            onChange={(e) => setClipId(e.target.value)}
            className="h-9 px-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] max-w-[210px]"
          >
            <option value="">Без привязки к клипу</option>
            {clips.map((c) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!project || busy}
            onClick={() => void handleCreate()}
            className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <Plus className="w-4 h-4" />
            Создать черновик
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="p-10 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center text-[13.5px] text-[#8FA1B8]">
          Очередь публикаций пуста. Подготовьте черновик выше или запустите AI Director / Content Factory.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {items.map((item) => (
            <div key={item.id} className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono uppercase text-[#4DA8FF]">
                    {item.platform} · {item.status}
                  </div>
                  <div className="text-[14.5px] font-semibold text-[#F4F8FE] truncate">{item.title}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api30.deletePublishItem(item.id);
                    await load();
                  }}
                  className="text-[#9EB0C7] hover:text-[#FCA5A5] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="text-[12px] text-[#B1C0D4] whitespace-pre-line bg-[#0A0F17] p-2.5 rounded border border-white/[0.06]">
                {item.description}
              </div>
              <div className="text-[11.5px] font-mono text-[#8EC8FF]">{item.hashtags.join(" ")}</div>

              <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                <div className="p-2 rounded bg-[#0A0F17] border border-white/[0.06]">
                  <div className={item.specCheck.passed ? "text-[#4ADE80] font-medium" : "text-[#FACC15] font-medium"}>
                    Спецификации: {item.specCheck.passed ? "OK" : "проверьте"}
                  </div>
                  {item.specCheck.items.map((c) => (
                    <div key={c.label} className="text-[#8FA1B8] truncate">{c.ok ? "✓" : "!"} {c.label}</div>
                  ))}
                </div>
                <div className="p-2 rounded bg-[#0A0F17] border border-white/[0.06]">
                  <div className={item.safeZoneCheck.passed ? "text-[#4ADE80] font-medium" : "text-[#FACC15] font-medium"}>
                    Safe Zone: {item.safeZoneCheck.passed ? "OK" : "риск"}
                  </div>
                  {item.safeZoneCheck.items.map((c) => (
                    <div key={c.label} className="text-[#8FA1B8] truncate">{c.ok ? "✓" : "!"} {c.label}</div>
                  ))}
                </div>
              </div>

              <div className="text-[11.5px] text-[#9EB0C7] flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4DA8FF] shrink-0 mt-0.5" />
                <span>{item.apiStatusNote}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleCopyMeta(item)}
                  className="h-8 px-3 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[12px] text-[#F4F8FE] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Копировать текст
                </button>
                {item.clipId && (
                  <a
                    href={`/api/media/export/${item.clipId}`}
                    download
                    className="h-8 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[12px] text-[#8EC8FF] inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> MP4 файл
                  </a>
                )}
                <label className="ml-auto inline-flex items-center gap-1.5 text-[11.5px] text-[#8FA1B8]">
                  <Calendar className="w-3.5 h-3.5" />
                  <input
                    type="date"
                    value={item.scheduledFor ? item.scheduledFor.slice(0, 10) : ""}
                    onChange={async (e) => {
                      await api30.updatePublishItem(item.id, {
                        scheduledFor: e.target.value ? `${e.target.value}T12:00:00Z` : null,
                        status: e.target.value ? "scheduled" : "manual_required",
                      });
                      await load();
                    }}
                    className="h-7 px-2 rounded bg-[#0A0F17] border border-white/[0.1] text-[#E6EEF9] text-[11px]"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
