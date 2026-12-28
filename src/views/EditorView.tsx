import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Download,
  Magnet,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Trash2,
  Undo2,
  VolumeX,
  ZoomIn,
} from "lucide-react";
import type {
  AspectRatio,
  Clip,
  ClipTimeline,
  CropLayout,
  Project,
  SubtitleCue,
  SubtitleStyle,
  TransitionType,
} from "../types/studio";
import { canvasPreviewDims, fmtTime } from "../lib/format";

interface Props {
  project: Project | null;
  clips: Clip[];
  activeClipId: string | null;
  waveform: number[];
  filmstrip: string[];
  autosaveEnabled: boolean;
  onSelectClip: (clipId: string) => void;
  onSaveClip: (clipId: string, timeline: ClipTimeline, title: string) => Promise<Clip>;
  onExportClip: (clipId: string) => Promise<void>;
}

const MAX_UNDO = 40;

export function EditorView({
  project,
  clips,
  activeClipId,
  waveform,
  filmstrip,
  autosaveEnabled,
  onSelectClip,
  onSaveClip,
  onExportClip,
}: Props) {
  const activeClip = clips.find((c) => c.id === activeClipId) || clips[0] || null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const [title, setTitle] = useState("");
  const [timeline, setTimeline] = useState<ClipTimeline | null>(null);
  const [undoStack, setUndoStack] = useState<ClipTimeline[]>([]);
  const [redoStack, setRedoStack] = useState<ClipTimeline[]>([]);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.2);
  const [snapping, setSnapping] = useState(true);
  const [selectedSegId, setSelectedSegId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"frame" | "subs" | "motion">("frame");
  const [leftTab, setLeftTab] = useState<"text" | "clips">("text");
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving">("saved");
  const [showSafeZone, setShowSafeZone] = useState(true);

  const loadedClipIdRef = useRef<string | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activeClip) {
      setTimeline(null);
      loadedClipIdRef.current = null;
      return;
    }
    if (loadedClipIdRef.current === activeClip.id) return;
    loadedClipIdRef.current = activeClip.id;
    setTitle(activeClip.title);
    setTimeline(structuredClone(activeClip.timeline));
    setUndoStack([]);
    setRedoStack([]);
    setPlayhead(activeClip.startSec);
    setSelectedSegId(activeClip.timeline.segments?.[0]?.id || null);
    setSaveState("saved");
    if (videoRef.current) {
      videoRef.current.currentTime = activeClip.startSec;
    }
  }, [activeClip]);

  const sourceDuration = project?.media?.durationSec || Math.max(10, activeClip?.endSec || 30);

  const commitTimeline = useCallback(
    (updater: (prev: ClipTimeline) => ClipTimeline) => {
      setTimeline((prev) => {
        if (!prev) return prev;
        setUndoStack((st) => [...st.slice(-(MAX_UNDO - 1)), structuredClone(prev)]);
        setRedoStack([]);
        const next = updater(prev);
        setSaveState("dirty");
        return next;
      });
    },
    []
  );

  const doSave = useCallback(async () => {
    if (!activeClip || !timeline) return;
    setSaveState("saving");
    try {
      await onSaveClip(activeClip.id, timeline, title.trim() || activeClip.title);
      setSaveState("saved");
    } catch {
      setSaveState("dirty");
    }
  }, [activeClip, timeline, title, onSaveClip]);

  useEffect(() => {
    if (!autosaveEnabled || saveState !== "dirty" || !activeClip || !timeline) return;
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      void doSave();
    }, 1800);
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, [autosaveEnabled, saveState, activeClip, timeline, doSave]);

  const handleUndo = useCallback(() => {
    setUndoStack((prevUndo) => {
      if (prevUndo.length === 0 || !timeline) return prevUndo;
      const last = prevUndo[prevUndo.length - 1];
      setRedoStack((r) => [...r, structuredClone(timeline)]);
      setTimeline(last);
      setSaveState("dirty");
      return prevUndo.slice(0, -1);
    });
  }, [timeline]);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0 || !timeline) return prevRedo;
      const next = prevRedo[prevRedo.length - 1];
      setUndoStack((u) => [...u, structuredClone(timeline)]);
      setTimeline(next);
      setSaveState("dirty");
      return prevRedo.slice(0, -1);
    });
  }, [timeline]);

  const snapTime = useCallback(
    (t: number): number => {
      if (!snapping || !project) return t;
      const anchors = [
        ...project.sceneChanges.map((s) => s.timeSec),
        ...project.silenceIntervals.flatMap((s) => [s.startSec, s.endSec]),
      ];
      for (const a of anchors) {
        if (Math.abs(a - t) <= 0.45) return Number(a.toFixed(2));
      }
      return Number(t.toFixed(2));
    },
    [snapping, project]
  );

  const seekTo = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(sourceDuration, sec));
    setPlayhead(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  }, [sourceDuration]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {
        /* ignore autoplay */
      });
    } else {
      v.pause();
    }
  }, []);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!timeline) return;
    const t = snapTime(playhead);
    commitTimeline((prev) => {
      const nextSegs = prev.segments.flatMap((seg) => {
        if (seg.removed || t <= seg.startSec + 0.4 || t >= seg.endSec - 0.4) return [seg];
        return [
          { ...seg, endSec: Number(t.toFixed(2)) },
          {
            id: `seg_${Date.now().toString(36)}`,
            startSec: Number(t.toFixed(2)),
            endSec: seg.endSec,
            removed: false,
            label: seg.label,
          },
        ];
      });
      return { ...prev, segments: nextSegs };
    });
  }, [timeline, playhead, snapTime, commitTimeline]);

  const handleCutSilences = useCallback(() => {
    if (!project || !timeline || project.silenceIntervals.length === 0) return;
    commitTimeline((prev) => {
      let current = [...prev.segments];
      for (const sil of project.silenceIntervals) {
        current = current.flatMap((seg) => {
          if (seg.removed) return [seg];
          const a = Math.max(seg.startSec, sil.startSec);
          const b = Math.min(seg.endSec, sil.endSec);
          if (b - a < 0.35) return [seg];
          const pieces = [];
          if (a - seg.startSec > 0.3) {
            pieces.push({ ...seg, endSec: Number(a.toFixed(2)) });
          }
          pieces.push({
            id: `sil_${Math.random().toString(36).slice(2, 8)}`,
            startSec: Number(a.toFixed(2)),
            endSec: Number(b.toFixed(2)),
            removed: true,
            label: "Пауза",
          });
          if (seg.endSec - b > 0.3) {
            pieces.push({
              id: `seg_${Math.random().toString(36).slice(2, 8)}`,
              startSec: Number(b.toFixed(2)),
              endSec: seg.endSec,
              removed: false,
              label: seg.label,
            });
          }
          return pieces;
        });
      }
      return { ...prev, segments: current };
    });
  }, [project, timeline, commitTimeline]);

  const handleToggleSegmentRemoved = useCallback(
    (segId: string) => {
      commitTimeline((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => (s.id === segId ? { ...s, removed: !s.removed } : s)),
      }));
    },
    [commitTimeline]
  );

  const handleSetIn = useCallback(() => {
    if (!selectedSegId) return;
    const t = snapTime(playhead);
    commitTimeline((prev) => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === selectedSegId && t < s.endSec - 0.5 ? { ...s, startSec: t } : s
      ),
    }));
  }, [selectedSegId, playhead, snapTime, commitTimeline]);

  const handleSetOut = useCallback(() => {
    if (!selectedSegId) return;
    const t = snapTime(playhead);
    commitTimeline((prev) => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === selectedSegId && t > s.startSec + 0.5 ? { ...s, endSec: t } : s
      ),
    }));
  }, [selectedSegId, playhead, snapTime, commitTimeline]);

  // Draw real waveform peaks onto canvas
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const mid = height / 2;
    const count = waveform.length || 120;
    const barW = width / count;

    for (let i = 0; i < count; i++) {
      const amp = waveform[i] ?? 0.08;
      const barH = Math.max(2, amp * (height - 8));
      const x = i * barW;
      ctx.fillStyle = "rgba(77, 168, 255, 0.72)";
      ctx.fillRect(x + 0.5, mid - barH / 2, Math.max(1, barW - 1), barH);
    }
  }, [waveform, zoomScale, activeClip?.id]);

  // Skip removed segments smoothly during playback
  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !timeline) return;
    const t = v.currentTime;
    setPlayhead(t);
    const removed = timeline.segments.find((s) => s.removed && t >= s.startSec && t < s.endSec);
    if (removed && !v.paused) {
      v.currentTime = removed.endSec + 0.02;
    }
  };

  // Global editor hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void doSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key.toLowerCase() === "j") {
        seekTo(playhead - 2);
      } else if (e.key.toLowerCase() === "l") {
        seekTo(playhead + 2);
      } else if (e.key.toLowerCase() === "k") {
        videoRef.current?.pause();
      } else if (e.key.toLowerCase() === "i") {
        handleSetIn();
      } else if (e.key.toLowerCase() === "o") {
        handleSetOut();
      } else if (e.key === "Delete" && selectedSegId) {
        handleToggleSegmentRemoved(selectedSegId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    doSave,
    handleUndo,
    handleRedo,
    togglePlay,
    handleSplitAtPlayhead,
    seekTo,
    playhead,
    handleSetIn,
    handleSetOut,
    selectedSegId,
    handleToggleSegmentRemoved,
  ]);

  const activeSubtitle = useMemo(() => {
    if (!timeline || timeline.subtitleStyle === "off") return null;
    return (
      timeline.subtitles.find(
        (s) => !s.removed && playhead >= s.startSec && playhead <= s.endSec
      ) || null
    );
  }, [timeline, playhead]);

  const activeDuration = useMemo(() => {
    if (!timeline) return 0;
    return timeline.segments
      .filter((s) => !s.removed)
      .reduce((sum, s) => sum + Math.max(0, s.endSec - s.startSec), 0);
  }, [timeline]);

  if (!project || !activeClip || !timeline) {
    return (
      <div className="p-10 rounded-lg bg-[#0E1520] border border-white/[0.08] text-center space-y-2">
        <div className="text-[15px] font-medium text-[#F4F8FE]">Нет клипа для редактирования</div>
        <p className="text-[13px] text-[#8FA1B8]">
          Сначала создайте проект, выполните анализ и выберите хотя бы один момент на экране
          «Найденные моменты».
        </p>
      </div>
    );
  }

  const videoUrl = `/api/media/source/${project.id}${project.hasProxy ? "?proxy=1" : ""}`;
  const timelineWidthPx = Math.max(820, Math.round(sourceDuration * 26 * zoomScale));
  const pctForTime = (t: number) => `${Math.max(0, Math.min(100, (t / sourceDuration) * 100))}%`;

  const handleAddSubtitle = () => {
    const startSec = Number(playhead.toFixed(2));
    const endSec = Number(Math.min(sourceDuration, startSec + 3).toFixed(2));
    const newCue: SubtitleCue = {
      id: `sub_${Date.now().toString(36)}`,
      startSec,
      endSec,
      text: "Новая фраза субтитров",
      speaker: "Спикер 1",
      removed: false,
    };
    commitTimeline((prev) => ({
      ...prev,
      subtitles: [...prev.subtitles, newCue].sort((a, b) => a.startSec - b.startSec),
    }));
  };

  return (
    <div className="space-y-3 h-full flex flex-col">
      {/* Compact toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#0E1520] border border-white/[0.08]">
        <div className="flex items-center gap-3 min-w-0">
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setSaveState("dirty");
            }}
            className="h-8 px-2.5 rounded-md bg-[#05080D] border border-white/[0.08] text-[13px] font-medium text-[#F4F8FE] w-56 max-w-full focus:outline-none focus:border-[#4DA8FF]"
            aria-label="Название клипа"
          />
          <span className="text-[12px] font-mono tabular-nums text-[#8FA1B8] whitespace-nowrap">
            Итог: {fmtTime(activeDuration)} ·{" "}
            {saveState === "saving"
              ? "Сохранение…"
              : saveState === "dirty"
                ? "Не сохранено"
                : "Сохранено"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Отменить (Ctrl+Z)"
            className="p-2 rounded-md bg-[#16202E] hover:bg-[#1D2A3C] text-[#F4F8FE] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Повторить (Ctrl+Y)"
            className="p-2 rounded-md bg-[#16202E] hover:bg-[#1D2A3C] text-[#F4F8FE] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void doSave()}
            className="px-3 py-1.5 rounded-md bg-[#16202E] hover:bg-[#1D2A3C] text-[12.5px] text-[#F4F8FE] flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Сохранить</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await doSave();
              await onExportClip(activeClip.id);
            }}
            className="px-3.5 py-1.5 rounded-md bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Экспорт</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 3-panel editing workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 min-h-[380px]">
        {/* Left: Text-based editing & Clip switcher */}
        <section className="xl:col-span-3 rounded-lg bg-[#0E1520] border border-white/[0.08] flex flex-col overflow-hidden max-h-[420px]">
          <div className="flex border-b border-white/[0.08] p-1 gap-1 bg-[#0A0F17]">
            <button
              type="button"
              onClick={() => setLeftTab("text")}
              className={`flex-1 py-1.5 rounded text-[12px] font-medium cursor-pointer ${
                leftTab === "text" ? "bg-[#16202E] text-[#F4F8FE]" : "text-[#8FA1B8]"
              }`}
            >
              Текстовый монтаж
            </button>
            <button
              type="button"
              onClick={() => setLeftTab("clips")}
              className={`flex-1 py-1.5 rounded text-[12px] font-medium cursor-pointer ${
                leftTab === "clips" ? "bg-[#16202E] text-[#F4F8FE]" : "text-[#8FA1B8]"
              }`}
            >
              Клипы ({clips.length})
            </button>
          </div>

          {leftTab === "text" ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="text-[11.5px] text-[#8FA1B8]">Клик перематывает плеер</span>
                <button
                  type="button"
                  onClick={handleAddSubtitle}
                  className="text-[11.5px] text-[#4DA8FF] hover:text-[#7BC0FF] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Фраза</span>
                </button>
              </div>
              {timeline.subtitles.map((cue) => (
                <div
                  key={cue.id}
                  className={`p-2.5 rounded-md border space-y-1.5 ${
                    cue.removed
                      ? "bg-[#05080D] border-white/[0.05] opacity-55"
                      : activeSubtitle?.id === cue.id
                        ? "bg-[#16202E] border-[#4DA8FF]/50"
                        : "bg-[#0A0F17] border-white/[0.06]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8FA1B8]">
                    <button
                      type="button"
                      onClick={() => seekTo(cue.startSec)}
                      className="hover:text-[#4DA8FF] cursor-pointer"
                    >
                      {fmtTime(cue.startSec)} – {fmtTime(cue.endSec)}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitTimeline((prev) => ({
                          ...prev,
                          subtitles: prev.subtitles.map((c) =>
                            c.id === cue.id ? { ...c, removed: !c.removed } : c
                          ),
                        }))
                      }
                      className="hover:text-[#F07171] cursor-pointer"
                      title={cue.removed ? "Вернуть фразу" : "Вырезать фразу"}
                    >
                      {cue.removed ? <RotateCcw className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
                    </button>
                  </div>
                  <textarea
                    value={cue.text}
                    rows={2}
                    onChange={(e) => {
                      const val = e.target.value;
                      commitTimeline((prev) => ({
                        ...prev,
                        subtitles: prev.subtitles.map((c) =>
                          c.id === cue.id ? { ...c, text: val } : c
                        ),
                      }));
                    }}
                    className="w-full bg-transparent text-[12.5px] text-[#F4F8FE] resize-none focus:outline-none"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
              {clips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectClip(c.id)}
                  className={`w-full px-3.5 py-2.5 text-left hover:bg-[#16202E]/60 cursor-pointer ${
                    c.id === activeClip.id ? "bg-[#16202E]" : ""
                  }`}
                >
                  <div className="text-[12.5px] font-medium text-[#F4F8FE] truncate">{c.title}</div>
                  <div className="text-[11px] font-mono tabular-nums text-[#8FA1B8]">
                    {fmtTime(c.durationSec)} · {c.exportPreset.aspect}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Center: Live Canvas Preview Player */}
        <section className="xl:col-span-6 rounded-lg bg-[#05080D] border border-white/[0.08] p-4 flex flex-col items-center justify-between gap-3">
          <div className="w-full flex items-center justify-between text-[12px] text-[#8FA1B8]">
            <span className="font-mono tabular-nums">
              {timeline.aspect} · {timeline.layout} · {timeline.zoomDefault.toFixed(2)}×
            </span>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showSafeZone}
                onChange={(e) => setShowSafeZone(e.target.checked)}
                className="accent-[#4DA8FF]"
              />
              <span>Safe zones</span>
            </label>
          </div>

          <div
            className="relative bg-black rounded-md overflow-hidden border border-white/[0.12] flex items-center justify-center max-h-[300px] w-auto"
            style={{
              aspectRatio: canvasPreviewDims(timeline.aspect),
              height: timeline.aspect === "16:9" ? "260px" : "296px",
            }}
          >
            <video
              ref={videoRef}
              src={videoUrl}
              onTimeUpdate={handleTimeUpdate}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              className="w-full h-full transition-transform duration-150"
              style={{
                objectFit: timeline.layout === "fit" ? "contain" : "cover",
                transform: `scale(${timeline.zoomDefault})`,
              }}
            />

            {showSafeZone && timeline.aspect === "9:16" && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute inset-x-0 top-0 h-[11%] border-b border-dashed border-white/25 bg-black/20" />
                <div className="absolute inset-x-0 bottom-0 h-[15%] border-t border-dashed border-white/25 bg-black/25" />
              </div>
            )}

            {timeline.hookEnabled && timeline.hookText.trim() && (
              <div className="pointer-events-none absolute top-[12%] inset-x-3 text-center">
                <span className="inline-block px-2.5 py-1 rounded bg-[#0A0F17]/85 text-white text-[11px] font-semibold leading-tight">
                  {timeline.hookText}
                </span>
              </div>
            )}

            {activeSubtitle && (
              <div className="pointer-events-none absolute bottom-[16%] inset-x-3 text-center">
                <span
                  className="inline-block px-2 py-0.5 text-[12.5px] font-bold leading-snug drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                  style={{
                    color: timeline.primaryColor,
                    textTransform:
                      timeline.subtitleStyle === "bold" || timeline.subtitleStyle === "karaoke"
                        ? "uppercase"
                        : "none",
                  }}
                >
                  {activeSubtitle.text}
                </span>
              </div>
            )}
          </div>

          <div className="w-full flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => seekTo(playhead - 2)}
              className="px-2.5 py-1 rounded bg-[#101722] border border-white/[0.08] text-[12px] font-mono text-[#B1C0D4] cursor-pointer"
            >
              -2с
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="w-9 h-9 rounded-full bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] flex items-center justify-center cursor-pointer"
              aria-label={playing ? "Пауза" : "Воспроизведение"}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => seekTo(playhead + 2)}
              className="px-2.5 py-1 rounded bg-[#101722] border border-white/[0.08] text-[12px] font-mono text-[#B1C0D4] cursor-pointer"
            >
              +2с
            </button>
            <span className="font-mono tabular-nums text-[12.5px] text-[#F4F8FE] ml-2">
              {fmtTime(playhead)} / {fmtTime(sourceDuration)}
            </span>
          </div>
        </section>

        {/* Right: Inspector */}
        <section className="xl:col-span-3 rounded-lg bg-[#0E1520] border border-white/[0.08] flex flex-col overflow-hidden max-h-[420px]">
          <div className="flex border-b border-white/[0.08] p-1 gap-1 bg-[#0A0F17]">
            {(
              [
                ["frame", "Кадр"],
                ["subs", "Текст"],
                ["motion", "Эффекты"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRightTab(id)}
                className={`flex-1 py-1.5 rounded text-[12px] font-medium cursor-pointer ${
                  rightTab === id ? "bg-[#16202E] text-[#F4F8FE]" : "text-[#8FA1B8]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-[12.5px]">
            {rightTab === "frame" && (
              <>
                <div className="space-y-1.5">
                  <div className="text-[#8FA1B8]">Формат</div>
                  <div className="grid grid-cols-4 gap-1">
                    {(["9:16", "16:9", "1:1", "4:5"] as AspectRatio[]).map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => commitTimeline((p) => ({ ...p, aspect: a }))}
                        className={`py-1.5 rounded text-[11.5px] font-mono cursor-pointer border ${
                          timeline.aspect === a
                            ? "bg-[#16202E] border-[#4DA8FF]/60 text-[#F4F8FE]"
                            : "bg-[#05080D] border-white/[0.08] text-[#8FA1B8]"
                        }`}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-[#8FA1B8]">Компоновка</span>
                  <select
                    value={timeline.layout}
                    onChange={(e) =>
                      commitTimeline((p) => ({ ...p, layout: e.target.value as CropLayout }))
                    }
                    className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.08] text-[#F4F8FE]"
                  >
                    <option value="blur">Фон с размытием (blur)</option>
                    <option value="center">Центральный кроп</option>
                    <option value="split">Сплит-экран (вебка + игра)</option>
                    <option value="fit">Вписать с полями (fit)</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[#8FA1B8]">
                    <span>Масштаб кадра</span>
                    <span className="font-mono text-[#F4F8FE]">
                      {timeline.zoomDefault.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={1.6}
                    step={0.05}
                    value={timeline.zoomDefault}
                    onChange={(e) =>
                      commitTimeline((p) => ({ ...p, zoomDefault: Number(e.target.value) }))
                    }
                    className="w-full accent-[#4DA8FF]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[#8FA1B8]">
                    <span>Громкость звука</span>
                    <span className="font-mono text-[#F4F8FE]">
                      {Math.round(timeline.audioVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={timeline.audioVolume}
                    onChange={(e) =>
                      commitTimeline((p) => ({ ...p, audioVolume: Number(e.target.value) }))
                    }
                    className="w-full accent-[#4DA8FF]"
                  />
                </label>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-[#B1C0D4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={timeline.loudnorm}
                      onChange={(e) =>
                        commitTimeline((p) => ({ ...p, loudnorm: e.target.checked }))
                      }
                      className="accent-[#4DA8FF]"
                    />
                    <span>Нормализация -14 LUFS</span>
                  </label>
                  <label className="flex items-center gap-2 text-[#B1C0D4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={timeline.denoise}
                      onChange={(e) =>
                        commitTimeline((p) => ({ ...p, denoise: e.target.checked }))
                      }
                      className="accent-[#4DA8FF]"
                    />
                    <span>Шумоподавление (afftdn)</span>
                  </label>
                </div>
              </>
            )}

            {rightTab === "subs" && (
              <>
                <label className="block space-y-1.5">
                  <span className="text-[#8FA1B8]">Стиль субтитров</span>
                  <select
                    value={timeline.subtitleStyle}
                    onChange={(e) =>
                      commitTimeline((p) => ({
                        ...p,
                        subtitleStyle: e.target.value as SubtitleStyle,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.08] text-[#F4F8FE]"
                  >
                    <option value="karaoke">Караоке (верхний регистр)</option>
                    <option value="bold">Жирный акцент</option>
                    <option value="clean">Чистый</option>
                    <option value="minimal">Минимал</option>
                    <option value="off">Выключены</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[#8FA1B8]">
                    <span>Размер шрифта</span>
                    <span className="font-mono text-[#F4F8FE]">{timeline.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={28}
                    max={84}
                    step={2}
                    value={timeline.fontSize}
                    onChange={(e) =>
                      commitTimeline((p) => ({ ...p, fontSize: Number(e.target.value) }))
                    }
                    className="w-full accent-[#4DA8FF]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[#8FA1B8]">Цвет текста</span>
                    <input
                      type="color"
                      value={timeline.primaryColor}
                      onChange={(e) =>
                        commitTimeline((p) => ({ ...p, primaryColor: e.target.value }))
                      }
                      className="w-full h-8 rounded bg-transparent border border-white/[0.1]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8FA1B8]">Акцент</span>
                    <input
                      type="color"
                      value={timeline.accentColor}
                      onChange={(e) =>
                        commitTimeline((p) => ({ ...p, accentColor: e.target.value }))
                      }
                      className="w-full h-8 rounded bg-transparent border border-white/[0.1]"
                    />
                  </label>
                </div>

                <div className="pt-2 border-t border-white/[0.06] space-y-2">
                  <label className="flex items-center gap-2 text-[#B1C0D4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={timeline.hookEnabled}
                      onChange={(e) =>
                        commitTimeline((p) => ({ ...p, hookEnabled: e.target.checked }))
                      }
                      className="accent-[#4DA8FF]"
                    />
                    <span>Показывать хук (0–3.5с)</span>
                  </label>
                  <input
                    type="text"
                    value={timeline.hookText}
                    onChange={(e) =>
                      commitTimeline((p) => ({ ...p, hookText: e.target.value }))
                    }
                    placeholder="Текст хука…"
                    className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.08] text-[#F4F8FE]"
                  />
                </div>
              </>
            )}

            {rightTab === "motion" && (
              <>
                <label className="block space-y-1.5">
                  <span className="text-[#8FA1B8]">Переход на входе</span>
                  <select
                    value={timeline.transitionIn}
                    onChange={(e) =>
                      commitTimeline((p) => ({
                        ...p,
                        transitionIn: e.target.value as TransitionType,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.08] text-[#F4F8FE]"
                  >
                    <option value="none">Без перехода</option>
                    <option value="fade">Плавное появление (fade)</option>
                    <option value="zoom">Приближение (zoom)</option>
                    <option value="slide">Сдвиг (slide)</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[#8FA1B8]">Переход на выходе</span>
                  <select
                    value={timeline.transitionOut}
                    onChange={(e) =>
                      commitTimeline((p) => ({
                        ...p,
                        transitionOut: e.target.value as TransitionType,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded bg-[#05080D] border border-white/[0.08] text-[#F4F8FE]"
                  >
                    <option value="none">Без перехода</option>
                    <option value="fade">Затухание (fade)</option>
                    <option value="zoom">Отдаление (zoom)</option>
                    <option value="slide">Сдвиг (slide)</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[#8FA1B8]">
                    <span>Длительность перехода</span>
                    <span className="font-mono text-[#F4F8FE]">
                      {timeline.transitionDurationSec.toFixed(2)}с
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={timeline.transitionDurationSec}
                    onChange={(e) =>
                      commitTimeline((p) => ({
                        ...p,
                        transitionDurationSec: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#4DA8FF]"
                  />
                </label>

                <div className="pt-2 border-t border-white/[0.06] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8FA1B8]">Ключевые точки зума</span>
                    <button
                      type="button"
                      onClick={() =>
                        commitTimeline((p) => ({
                          ...p,
                          keyframes: [
                            ...p.keyframes,
                            {
                              id: `kf_${Date.now().toString(36)}`,
                              timeSec: Number(playhead.toFixed(2)),
                              zoom: p.zoomDefault,
                              panX: 0,
                              panY: 0,
                            },
                          ].sort((a, b) => a.timeSec - b.timeSec),
                        }))
                      }
                      className="text-[11.5px] text-[#4DA8FF] cursor-pointer"
                    >
                      + Ключ
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {timeline.keyframes.map((kf) => (
                      <div
                        key={kf.id}
                        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[#05080D] border border-white/[0.06] font-mono text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => seekTo(kf.timeSec)}
                          className="text-[#4DA8FF] cursor-pointer"
                        >
                          {fmtTime(kf.timeSec)}
                        </button>
                        <span className="text-[#F4F8FE]">{kf.zoom.toFixed(2)}×</span>
                        <button
                          type="button"
                          onClick={() =>
                            commitTimeline((p) => ({
                              ...p,
                              keyframes: p.keyframes.filter((x) => x.id !== kf.id),
                            }))
                          }
                          className="text-[#8FA1B8] hover:text-[#F07171] cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Bottom: Multi-track Timeline */}
      <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-2 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#0A0F17]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              className="px-2.5 py-1 rounded bg-[#16202E] hover:bg-[#1D2A3C] text-[12px] text-[#F4F8FE] flex items-center gap-1.5 cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5 text-[#4DA8FF]" />
              <span>Разделить (S)</span>
            </button>
            <button
              type="button"
              onClick={handleSetIn}
              className="px-2.5 py-1 rounded bg-[#101722] hover:bg-[#1D2A3C] border border-white/[0.08] text-[12px] font-mono text-[#B1C0D4] cursor-pointer"
            >
              In (I)
            </button>
            <button
              type="button"
              onClick={handleSetOut}
              className="px-2.5 py-1 rounded bg-[#101722] hover:bg-[#1D2A3C] border border-white/[0.08] text-[12px] font-mono text-[#B1C0D4] cursor-pointer"
            >
              Out (O)
            </button>
            <button
              type="button"
              onClick={handleCutSilences}
              disabled={project.silenceIntervals.length === 0}
              className="px-2.5 py-1 rounded bg-[#101722] hover:bg-[#1D2A3C] border border-white/[0.08] text-[12px] text-[#B1C0D4] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Вырезать паузы ({project.silenceIntervals.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSnapping((s) => !s)}
              className={`px-2.5 py-1 rounded border text-[12px] flex items-center gap-1.5 cursor-pointer ${
                snapping
                  ? "bg-[#4DA8FF]/15 border-[#4DA8FF]/50 text-[#4DA8FF]"
                  : "bg-[#101722] border-white/[0.08] text-[#8FA1B8]"
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>Snapping</span>
            </button>
          </div>

          <label className="flex items-center gap-2 text-[12px] text-[#8FA1B8]">
            <ZoomIn className="w-3.5 h-3.5" />
            <input
              type="range"
              min={1}
              max={4}
              step={0.2}
              value={zoomScale}
              onChange={(e) => setZoomScale(Number(e.target.value))}
              className="w-24 accent-[#4DA8FF]"
            />
            <span className="font-mono tabular-nums">{zoomScale.toFixed(1)}×</span>
          </label>
        </div>

        <div ref={timelineScrollRef} className="overflow-x-auto bg-[#05080D]">
          <div className="relative" style={{ width: `${timelineWidthPx}px` }}>
            {/* Time ruler */}
            <div
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = (e.clientX - rect.left) / rect.width;
                seekTo(ratio * sourceDuration);
              }}
              className="h-6 border-b border-white/[0.08] relative cursor-pointer select-none"
            >
              {Array.from({ length: Math.ceil(sourceDuration / 5) + 1 }).map((_, idx) => {
                const t = idx * 5;
                if (t > sourceDuration) return null;
                return (
                  <div
                    key={t}
                    className="absolute top-0 h-full border-l border-white/[0.12] pl-1 text-[10px] font-mono tabular-nums text-[#8FA1B8]"
                    style={{ left: pctForTime(t) }}
                  >
                    {fmtTime(t).slice(0, 5)}
                  </div>
                );
              })}
            </div>

            {/* Video track with real filmstrip + EDL segments */}
            <div className="h-12 relative border-b border-white/[0.06] overflow-hidden">
              <div className="absolute inset-0 flex opacity-45 pointer-events-none">
                {filmstrip.map((src, i) => (
                  <img
                    key={`${src}_${i}`}
                    src={src}
                    alt=""
                    className="h-full flex-1 object-cover border-r border-black/30"
                  />
                ))}
              </div>
              {timeline.segments.map((seg) => (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => {
                    setSelectedSegId(seg.id);
                    seekTo(seg.startSec);
                  }}
                  onDoubleClick={() => handleToggleSegmentRemoved(seg.id)}
                  title="Клик — выбрать, двойной клик — вырезать/вернуть"
                  style={{
                    left: pctForTime(seg.startSec),
                    width: `calc(${pctForTime(seg.endSec)} - ${pctForTime(seg.startSec)})`,
                  }}
                  className={`absolute top-1 bottom-1 rounded border text-[11px] px-2 truncate text-left cursor-pointer ${
                    seg.removed
                      ? "bg-[#F07171]/25 border-[#F07171]/50 text-[#F07171] line-through"
                      : selectedSegId === seg.id
                        ? "bg-[#4DA8FF]/25 border-[#4DA8FF] text-white"
                        : "bg-[#16202E]/70 border-white/25 text-[#F4F8FE]"
                  }`}
                >
                  {seg.label || "Сегмент"}
                </button>
              ))}
            </div>

            {/* Audio Waveform track + detected silences */}
            <div
              className="h-12 relative border-b border-white/[0.06] cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                seekTo(((e.clientX - rect.left) / rect.width) * sourceDuration);
              }}
            >
              <canvas
                ref={waveformCanvasRef}
                width={timelineWidthPx}
                height={48}
                className="w-full h-full block"
              />
              {project.silenceIntervals.map((s, idx) => (
                <div
                  key={`sil_${idx}`}
                  style={{
                    left: pctForTime(s.startSec),
                    width: `calc(${pctForTime(s.endSec)} - ${pctForTime(s.startSec)})`,
                  }}
                  className="pointer-events-none absolute inset-y-0 bg-[#E5B35A]/20 border-x border-[#E5B35A]/35"
                  title={`Пауза ${s.durationSec}с`}
                />
              ))}
            </div>

            {/* Subtitles track */}
            <div className="h-8 relative border-b border-white/[0.06] bg-[#0A0F17]/60">
              {timeline.subtitles.map((cue) => (
                <button
                  key={cue.id}
                  type="button"
                  onClick={() => seekTo(cue.startSec)}
                  style={{
                    left: pctForTime(cue.startSec),
                    width: `calc(${pctForTime(cue.endSec)} - ${pctForTime(cue.startSec)})`,
                  }}
                  className={`absolute top-1 bottom-1 rounded px-1.5 text-[10.5px] truncate border cursor-pointer ${
                    cue.removed
                      ? "bg-white/[0.04] border-white/[0.08] text-[#8FA1B8] line-through"
                      : "bg-[#5BCB8B]/20 border-[#5BCB8B]/45 text-[#F4F8FE]"
                  }`}
                >
                  {cue.text}
                </button>
              ))}
            </div>

            {/* Hook / Overlay track */}
            <div className="h-7 relative bg-[#0A0F17]/40">
              {timeline.hookEnabled && timeline.hookText && (
                <div
                  style={{
                    left: pctForTime(activeClip.startSec),
                    width: `calc(${pctForTime(
                      Math.min(activeClip.endSec, activeClip.startSec + 3.5)
                    )} - ${pctForTime(activeClip.startSec)})`,
                  }}
                  className="absolute top-1 bottom-1 rounded bg-[#E5B35A]/25 border border-[#E5B35A]/50 px-1.5 text-[10px] text-[#F4F8FE] truncate leading-[18px]"
                >
                  Хук: {timeline.hookText}
                </div>
              )}
            </div>

            {/* Playhead */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#F3F8FF]"
              style={{ left: pctForTime(playhead) }}
            >
              <div className="w-2.5 h-2.5 -ml-[5px] rounded-b-sm bg-[#F3F8FF]" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
