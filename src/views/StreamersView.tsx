import { Fragment, useState } from "react";
import { ChevronDown, Plus, Radio, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { AnalysisProfile, StreamEvent, Streamer, Template } from "../types/studio";
import { profileLabel } from "../lib/format";

interface Props {
  streamers: Streamer[];
  templates: Template[];
  telegramConfigured?: boolean;
  onRefresh: () => Promise<void>;
}

const PLATFORMS: Array<{ id: Streamer["platform"]; label: string }> = [
  { id: "youtube", label: "YouTube" },
  { id: "twitch", label: "Twitch" },
  { id: "vk", label: "VK Видео" },
  { id: "kick", label: "Kick" },
];

const PROFILES: AnalysisProfile[] = ["stream", "podcast", "video", "highlight"];

export function StreamersView({ streamers, templates, telegramConfigured, onRefresh }: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState<Streamer["platform"]>("twitch");
  const [url, setUrl] = useState("");
  const [profile, setProfile] = useState<AnalysisProfile>("stream");
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id || "");
  const [autoMonitor, setAutoMonitor] = useState(false);
  const [checkIntervalMin, setCheckIntervalMin] = useState(30);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [openEventsId, setOpenEventsId] = useState<string | null>(null);
  const [eventsMap, setEventsMap] = useState<Record<string, StreamEvent[]>>({});
  const [radarNote, setRadarNote] = useState("");

  const resetForm = () => {
    setName("");
    setPlatform("twitch");
    setUrl("");
    setProfile("stream");
    setTemplateId(templates[0]?.id || "");
    setAutoMonitor(false);
    setCheckIntervalMin(30);
    setNotes("");
    setError("");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) {
      setError("Укажите имя канала и ссылку http/https");
      return;
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      setError("Ссылка должна начинаться с http:// или https://");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.createStreamer({
        name: name.trim(),
        platform,
        url: url.trim(),
        profile,
        templateId: templateId || null,
        autoMonitor,
        checkIntervalMin,
        notes: notes.trim(),
      });
      await onRefresh();
      resetForm();
      setCreating(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить канал");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMonitor = async (s: Streamer) => {
    await api.updateStreamer(s.id, { autoMonitor: !s.autoMonitor });
    await onRefresh();
  };

  const handleDelete = async (id: string) => {
    await api.deleteStreamer(id);
    setConfirmDeleteId(null);
    await onRefresh();
  };

  const handleCheckNow = async (s: Streamer) => {
    setCheckingId(s.id);
    setRadarNote("");
    try {
      const res = await api.checkStreamer(s.id);
      setEventsMap((prev) => ({ ...prev, [s.id]: [res.event, ...(prev[s.id] || [])] }));
      setOpenEventsId(s.id);
      setRadarNote(`Проверен «${s.name}»: ${res.event.summary}`);
      await onRefresh();
    } catch (err) {
      setRadarNote(err instanceof Error ? err.message : "Ошибка проверки канала");
    } finally {
      setCheckingId(null);
    }
  };

  const handleToggleEvents = async (id: string) => {
    if (openEventsId === id) {
      setOpenEventsId(null);
      return;
    }
    setOpenEventsId(id);
    try {
      const evs = await api.listStreamEvents(id);
      setEventsMap((prev) => ({ ...prev, [id]: evs }));
    } catch {
      /* ignore */
    }
  };

  const handlePriorityChange = async (id: string, priority: "high" | "normal" | "low") => {
    await api.updateStreamerRadar(id, { priority });
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Радар стримеров</h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Мониторинг каналов, приоритеты, история проверок и шаблоны нарезки. Telegram env:{" "}
            <span className={telegramConfigured ? "text-[#4ADE80] font-mono" : "text-[#8FA1B8] font-mono"}>
              {telegramConfigured ? "подключён" : "не задан"}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            setError("");
          }}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Добавить канал
        </button>
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg bg-[#0E1520] border border-white/[0.1] p-5 space-y-4"
        >
          <div className="text-[14px] font-semibold text-[#F4F8FE]">Новый канал</div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Название</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например, Main Stream"
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
              />
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Платформа</span>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as Streamer["platform"])}
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
              >
                {PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Ссылка на канал</span>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.twitch.tv/..."
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
              />
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Профиль анализа</span>
              <select
                value={profile}
                onChange={(e) => setProfile(e.target.value as AnalysisProfile)}
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
              >
                {PROFILES.map((p) => (
                  <option key={p} value={p}>
                    {profileLabel(p)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Шаблон по умолчанию</span>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
              >
                <option value="">Без шаблона</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.aspect})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-[12px] text-[#B1C0D4]">
              <span>Интервал проверки (мин)</span>
              <input
                type="number"
                min={5}
                max={1440}
                value={checkIntervalMin}
                onChange={(e) => setCheckIntervalMin(Math.max(5, Number(e.target.value) || 30))}
                className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] font-mono tabular-nums focus:outline-none focus:border-[#4DA8FF]/60"
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-[12px] text-[#B1C0D4]">
            <span>Заметки</span>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Тайминги эфиров, целевой формат клипов..."
              className="w-full h-9 px-3 rounded-md bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-[13px] text-[#D7E3F2] cursor-pointer">
            <input
              type="checkbox"
              checked={autoMonitor}
              onChange={(e) => setAutoMonitor(e.target.checked)}
              className="accent-[#4DA8FF]"
            />
            Отметить для автомониторинга (в этой веб-сборке сохраняется в SQLite без фонового yt-dlp поллинга)
          </label>

          {error && <div className="text-[12.5px] text-[#F87171]">{error}</div>}

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? "Сохранение..." : "Сохранить канал"}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                resetForm();
              }}
              className="h-9 px-3 rounded-md bg-[#16202E] hover:bg-[#1F2D40] text-[#C5D3E5] text-[13px] cursor-pointer"
            >
              Отмена
            </button>
          </div>
        </form>
      )}

      {streamers.length === 0 ? (
        <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-10 text-center space-y-3">
          <Radio className="w-8 h-8 text-[#5D718A] mx-auto" />
          <div className="text-[14px] text-[#D7E3F2]">Список каналов пуст.</div>
          <p className="text-[12.5px] text-[#8DA0B8] max-w-md mx-auto">
            Добавьте стримеров, чтобы закрепить за каждым профиль анализа и шаблон вертикальных или
            горизонтальных нарезок.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {radarNote && (
            <div className="px-3.5 py-2 rounded-md bg-[#102336] border border-[#4DA8FF]/30 text-[12.5px] text-[#B8DCFF]">
              {radarNote}
            </div>
          )}
          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#7D90A8] bg-[#0A0F17]">
                    <th className="py-2.5 px-4 font-medium">Канал</th>
                    <th className="py-2.5 px-3 font-medium">Платформа</th>
                    <th className="py-2.5 px-3 font-medium">Профиль / Шаблон</th>
                    <th className="py-2.5 px-3 font-medium">Приоритет</th>
                    <th className="py-2.5 px-3 font-medium">Радар</th>
                    <th className="py-2.5 px-4 font-medium text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[13px]">
                  {streamers.map((s) => {
                    const tpl = templates.find((t) => t.id === s.templateId);
                    const evs = eventsMap[s.id] || [];
                    const isOpen = openEventsId === s.id;
                    return (
                      <Fragment key={s.id}>
                        <tr className="hover:bg-[#111926] transition-colors">
                          <td className="py-3 px-4 min-w-[200px]">
                            <div className="font-medium text-[#F4F8FE]">{s.name}</div>
                            <div className="text-[11.5px] font-mono text-[#7D90A8] truncate max-w-[280px]">
                              {s.url}
                            </div>
                            <div className="text-[11px] font-mono text-[#6F8198] mt-0.5">
                              {s.status ? `статус: ${s.status}` : "статус: unknown"} · интервал: {s.checkIntervalMin}м
                              {s.lastCheckedAt
                                ? ` · пров. ${new Date(s.lastCheckedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`
                                : ""}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[#C5D3E5] uppercase text-[11.5px] font-mono">
                            {s.platform}
                          </td>
                          <td className="py-3 px-3 text-[#C5D3E5]">
                            <div>{profileLabel(s.profile)}</div>
                            <div className="text-[11.5px] text-[#7D90A8]">
                              {tpl ? `${tpl.name} (${tpl.aspect})` : "Без шаблона"}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <select
                              value={s.priority || "normal"}
                              onChange={(e) =>
                                void handlePriorityChange(s.id, e.target.value as "high" | "normal" | "low")
                              }
                              className="h-7 px-2 rounded bg-[#0A0F17] border border-white/[0.1] text-[12px] text-[#E6EEF9]"
                            >
                              <option value="high">Высокий</option>
                              <option value="normal">Обычный</option>
                              <option value="low">Низкий</option>
                            </select>
                          </td>
                          <td className="py-3 px-3">
                            <button
                              type="button"
                              onClick={() => void handleToggleMonitor(s)}
                              className={`h-7 px-2.5 rounded text-[12px] font-medium border cursor-pointer transition-colors ${
                                s.autoMonitor
                                  ? "bg-[#4DA8FF]/15 text-[#8EC8FF] border-[#4DA8FF]/40"
                                  : "bg-[#16202E] text-[#9EB0C7] border-white/[0.08]"
                              }`}
                            >
                              {s.autoMonitor ? "Включён" : "Выключен"}
                            </button>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === s.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(s.id)}
                                  className="h-7 px-2.5 rounded bg-[#EF4444] text-white text-[12px] font-medium cursor-pointer"
                                >
                                  Удалить
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-7 px-2 rounded bg-[#16202E] text-[#C5D3E5] text-[12px] cursor-pointer"
                                >
                                  Отмена
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={checkingId === s.id}
                                  onClick={() => void handleCheckNow(s)}
                                  className="h-7 px-2.5 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#8EC8FF] text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw className={`w-3.5 h-3.5 ${checkingId === s.id ? "animate-spin" : ""}`} />
                                  Проверить
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleEvents(s.id)}
                                  className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#1F2E42] text-[#C5D3E5] text-[12px] inline-flex items-center cursor-pointer"
                                  title="История событий"
                                >
                                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(s.id)}
                                  className="h-7 px-2 rounded bg-[#16202E] hover:bg-[#3A1E24] text-[#9EB0C7] hover:text-[#FCA5A5] inline-flex items-center cursor-pointer"
                                  title="Удалить канал"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-[#0A0F17]/70">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="text-[11.5px] font-medium text-[#8FA1B8] mb-2">
                                История событий радара ({evs.length})
                              </div>
                              {evs.length === 0 ? (
                                <div className="text-[12px] text-[#6F8198]">
                                  Событий пока нет. Нажмите «Проверить», чтобы записать статус проверки.
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {evs.slice(0, 6).map((ev) => (
                                    <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono">
                                      <span className="text-[#C5D3E5]">
                                        [{ev.eventType}] {ev.title} — {ev.summary}
                                      </span>
                                      <span className="text-[#6F8198]">
                                        {new Date(ev.createdAt).toLocaleString("ru-RU")}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
