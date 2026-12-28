import { useEffect, useState } from "react";
import { Gamepad2, Loader2, Plus, Trash2, Zap } from "lucide-react";
import { api30 } from "../lib/api30";
import type { Project } from "../types/studio";
import type { GameProfile, GamingEvent } from "../types/studio30";
import { fmtTimeShort } from "../lib/format";

interface Props {
  project: Project | null;
  onNotify: (msg: string) => void;
}

export function GamingIntelView({ project, onNotify }: Props) {
  const [profiles, setProfiles] = useState<GameProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>("gp_cs2");
  const [events, setEvents] = useState<GamingEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [genre, setGenre] = useState("FPS / Action");
  const [keywords, setKeywords] = useState("clutch, ace, pog, gg, клатч");

  const loadProfiles = async () => {
    const list = await api30.listGameProfiles();
    setProfiles(list);
    if (!list.some((p) => p.id === selectedProfileId) && list[0]) {
      setSelectedProfileId(list[0].id);
    }
  };

  useEffect(() => {
    void loadProfiles();
  }, []);

  useEffect(() => {
    if (!project) {
      setEvents([]);
      return;
    }
    api30.listGamingEvents(project.id).then(setEvents).catch(() => setEvents([]));
  }, [project?.id]);

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) || null;

  const handleAnalyze = async () => {
    if (!project || !selectedProfileId) return;
    setBusy(true);
    try {
      const list = await api30.analyzeGaming(project.id, selectedProfileId);
      setEvents(list);
      onNotify(`Обнаружено игровых событий: ${list.length}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api30.createGameProfile({
      name: name.trim(),
      genre: genre.trim() || "Action",
      chatKeywords: keywords.split(",").map((s) => s.trim()).filter(Boolean),
      audioSpikeDb: -8,
      motionSensitivity: 0.65,
      highlightDurationSec: 18,
      recommendedLayout: "gaming_focus",
      hudZones: [{ label: "Main Action", xPct: 20, yPct: 16, wPct: 60, hPct: 60 }],
    });
    setName("");
    setAdding(false);
    await loadProfiles();
    onNotify("Игровой профиль добавлен");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
            Gaming Intelligence
          </h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Профили игр, зоны HUD, синхронизация аудио-пиков, движения и чата стрима для хайлайтов.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="h-9 px-3.5 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Добавить профиль игры
        </button>
      </div>

      {adding && (
        <form onSubmit={handleCreateProfile} className="rounded-lg bg-[#0E1520] border border-white/[0.1] p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Название игры (напр. Escape from Tarkov)"
            className="h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
          />
          <input
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            placeholder="Жанр"
            className="h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
          />
          <input
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder="Слова чата через запятую"
            className="h-9 px-3 rounded bg-[#0A0F17] border border-white/[0.1] text-[13px] text-[#F4F8FE]"
          />
          <div className="md:col-span-3 flex gap-2">
            <button type="submit" className="h-8 px-4 rounded bg-[#4DA8FF] text-[#05080D] text-[12.5px] font-semibold cursor-pointer">
              Сохранить профиль
            </button>
            <button type="button" onClick={() => setAdding(false)} className="h-8 px-3 rounded bg-[#16202E] text-[#C5D3E5] text-[12.5px] cursor-pointer">
              Отмена
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="space-y-2">
          {profiles.map((p) => (
            <div
              key={p.id}
              onClick={() => setSelectedProfileId(p.id)}
              className={`p-3.5 rounded-lg border cursor-pointer transition-colors ${
                selectedProfileId === p.id
                  ? "bg-[#142235] border-[#4DA8FF]/55"
                  : "bg-[#0E1520] border-white/[0.08] hover:border-white/[0.16]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#F4F8FE] flex items-center gap-1.5">
                    <Gamepad2 className="w-3.5 h-3.5 text-[#4DA8FF]" />
                    {p.name}
                  </div>
                  <div className="text-[11.5px] text-[#8FA1B8]">
                    {p.genre} · кроп: {p.recommendedLayout} · хайлайт: {p.highlightDurationSec}с
                  </div>
                </div>
                {!p.isBuiltin && (
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await api30.deleteGameProfile(p.id);
                      await loadProfiles();
                    }}
                    className="text-[#9EB0C7] hover:text-[#FCA5A5] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="text-[11px] font-mono text-[#7D90A8] mt-1.5 truncate">
                ключи чата: {p.chatKeywords.join(", ")}
              </div>
            </div>
          ))}
        </div>

        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-semibold text-[#F4F8FE]">
                {activeProfile?.name || "Выберите профиль"}
              </div>
              <div className="text-[12px] text-[#8FA1B8]">
                {project ? `Проект: ${project.title}` : "Откройте проект в верхнем списке"}
              </div>
            </div>
            <button
              type="button"
              disabled={!project || !activeProfile || busy}
              onClick={() => void handleAnalyze()}
              className="h-9 px-4 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-45"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
              Найти игровые события
            </button>
          </div>

          {activeProfile && activeProfile.hudZones.length > 0 && (
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-2">
              <div className="text-[12.5px] font-medium text-[#C5D3E5]">Карта HUD-зон ({activeProfile.name})</div>
              <div className="relative aspect-video rounded bg-[#05080D] border border-white/[0.08] overflow-hidden max-w-xl">
                {activeProfile.hudZones.map((z) => (
                  <div
                    key={z.label}
                    style={{ left: `${z.xPct}%`, top: `${z.yPct}%`, width: `${z.wPct}%`, height: `${z.hPct}%` }}
                    className="absolute border border-[#4DA8FF]/70 bg-[#4DA8FF]/10 flex items-center justify-center text-[10.5px] font-mono text-[#B8DCFF]"
                  >
                    {z.label}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#0A0F17] text-[11px] uppercase tracking-wider text-[#7D90A8]">
                  <th className="py-2.5 px-3">Время</th>
                  <th className="py-2.5 px-3">Тип</th>
                  <th className="py-2.5 px-3">Событие</th>
                  <th className="py-2.5 px-3 text-right">Сигналы (A/M/C)</th>
                  <th className="py-2.5 px-3 text-right">Увер.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {events.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#8FA1B8]">
                      События ещё не сканировались. Нажмите «Найти игровые события».
                    </td>
                  </tr>
                ) : (
                  events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#111926]">
                      <td className="py-2.5 px-3 font-mono text-[#8EC8FF] whitespace-nowrap">
                        {fmtTimeShort(ev.timestampSec)}–{fmtTimeShort(ev.endSec)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#E6EEF9]">{ev.eventKind}</td>
                      <td className="py-2.5 px-3 text-[#D7E3F2]">
                        <div>{ev.title}</div>
                        <div className="text-[10.5px] font-mono text-[#6F8198]">{ev.source}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-right text-[#B1C0D4]">
                        {ev.audioScore}/{ev.motionScore}/{ev.chatScore}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-right text-[#4ADE80]">
                        {ev.confidence}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
