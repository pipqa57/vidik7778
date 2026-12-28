import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { projectArtifactsDir, projectFilmstripDir, resolveSafePath, safeUnlink } from "./paths.ts";
import type { ClipRowRaw } from "./db.ts";
import type {
  AnalysisProfile,
  AspectRatio,
  ExportPreset,
  MediaProbe,
  MomentCandidate,
  ResolutionPreset,
  SceneChange,
  SilenceInterval,
  StudioCapabilities,
  SubtitleCue,
  VideoCodec,
} from "../src/types/studio.ts";

const execFileAsync = promisify(execFile);

let cachedCaps: StudioCapabilities | null = null;

function runProcess(
  cmd: string,
  args: string[],
  opts: {
    signal?: AbortSignal;
    onStderr?: (chunk: string) => void;
    timeoutMs?: number;
  } = {}
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let killed = false;

    const timer =
      opts.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            killed = true;
            child.kill("SIGKILL");
            reject(new Error(`${cmd} timed out after ${opts.timeoutMs}ms`));
          }, opts.timeoutMs)
        : null;

    const onAbort = () => {
      killed = true;
      child.kill("SIGKILL");
      reject(new Error("Операция отменена пользователем"));
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (buf: Buffer) => {
      stdout += buf.toString("utf8");
    });

    child.stderr.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      stderr += text;
      if (stderr.length > 160_000) {
        stderr = stderr.slice(-120_000);
      }
      opts.onStderr?.(text);
    });

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (!killed) reject(err);
    });

    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (killed) return;
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const tail = stderr.trim().split("\n").slice(-6).join("\n");
        reject(new Error(`${cmd} завершился с кодом ${code}: ${tail}`));
      }
    });
  });
}

export async function probeCapabilities(): Promise<StudioCapabilities> {
  if (cachedCaps) return cachedCaps;

  let ffmpegVersion = "unknown";
  let encodersOut = "";
  let filtersOut = "";
  try {
    const [ver, enc, flt] = await Promise.all([
      execFileAsync("ffmpeg", ["-version"]),
      execFileAsync("ffmpeg", ["-encoders"]),
      execFileAsync("ffmpeg", ["-filters"]),
    ]);
    ffmpegVersion = (ver.stdout.split("\n")[0] || "FFmpeg").replace("ffmpeg version ", "").split(" ")[0];
    encodersOut = enc.stdout;
    filtersOut = flt.stdout;
  } catch {
    /* keep defaults */
  }

  const caps: StudioCapabilities = {
    ffmpegVersion,
    codecs: {
      h264: /\blibx264\b/.test(encodersOut),
      hevc: /\blibx265\b/.test(encodersOut),
      av1: /\blibaom-av1\b/.test(encodersOut) || /\blibsvtav1\b/.test(encodersOut),
      vp9: /\blibvpx-vp9\b/.test(encodersOut),
    },
    filters: {
      drawtext: /\bdrawtext\b/.test(filtersOut),
      ass: /\bass\b/.test(filtersOut),
      silencedetect: /\bsilencedetect\b/.test(filtersOut),
      scdet: /\bscdet\b/.test(filtersOut),
      astats: /\bastats\b/.test(filtersOut),
      loudnorm: /\bloudnorm\b/.test(filtersOut),
      afftdn: /\bafftdn\b/.test(filtersOut),
      xfade: /\bxfade\b/.test(filtersOut),
      gblur: /\bgblur\b/.test(filtersOut),
      acompressor: /\bacompressor\b/.test(filtersOut),
      alimiter: /\balimiter\b/.test(filtersOut),
      rgbashift: /\brgbashift\b/.test(filtersOut),
      chromakey: /\bchromakey\b/.test(filtersOut),
      vignette: /\bvignette\b/.test(filtersOut),
      noise: /\bnoise\b/.test(filtersOut),
      sidechaincompress: /\bsidechaincompress\b/.test(filtersOut),
    },
    aiProviders: {
      localHeuristic: true,
      ollamaConfigured: Boolean(process.env.OLLAMA_URL?.trim()),
      ollamaModel: process.env.OLLAMA_MODEL?.trim() || null,
      customLlmConfigured: Boolean(process.env.LLM_BASE_URL?.trim() && process.env.LLM_API_KEY?.trim()),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()),
    },
  };
  cachedCaps = caps;
  return caps;
}

export function resolveCanvasSize(
  aspect: AspectRatio,
  resolution: ResolutionPreset,
  customWidth?: number,
  customHeight?: number
): { w: number; h: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (aspect === "custom" && customWidth && customHeight) {
    return {
      w: Math.min(3840, Math.max(240, even(customWidth))),
      h: Math.min(3840, Math.max(240, even(customHeight))),
    };
  }
  const shortSideMap: Record<ResolutionPreset, number> = {
    "480p": 480,
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440,
    "4k": 2160,
  };
  const base = shortSideMap[resolution] || 1080;

  switch (aspect) {
    case "9:16":
      return { w: even(base), h: even((base * 16) / 9) };
    case "16:9":
      return { w: even((base * 16) / 9), h: even(base) };
    case "1:1":
      return { w: even(base), h: even(base) };
    case "4:5":
      return { w: even(base), h: even((base * 5) / 4) };
  }
}

export async function probeMedia(filePath: string): Promise<MediaProbe> {
  const stat = fs.statSync(filePath);
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
    }>;
  };

  const vStream = parsed.streams?.find((s) => s.codec_type === "video");
  const aStream = parsed.streams?.find((s) => s.codec_type === "audio");

  let fps = 30;
  if (vStream?.r_frame_rate) {
    const [num, den] = vStream.r_frame_rate.split("/").map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      fps = Math.round((num / den) * 100) / 100;
    }
  }

  return {
    durationSec: Number(Number(parsed.format?.duration || 0).toFixed(2)),
    width: Number(vStream?.width || 1280),
    height: Number(vStream?.height || 720),
    fps,
    videoCodec: vStream?.codec_name || "unknown",
    audioCodec: aStream?.codec_name || "none",
    hasAudio: Boolean(aStream),
    sizeBytes: stat.size,
  };
}

export async function generateProxy(
  projectId: string,
  sourcePath: string,
  durationSec: number,
  opts: { signal?: AbortSignal; onProgress?: (f: number) => void } = {}
): Promise<string> {
  const out = resolveSafePath(projectArtifactsDir(projectId), "proxy_540p.mp4");
  const args = [
    "-y",
    "-i",
    sourcePath,
    "-vf",
    "scale=-2:540",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "28",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    out,
  ];
  await runProcess("ffmpeg", args, {
    signal: opts.signal,
    timeoutMs: 180_000,
    onStderr: (chunk) => {
      const f = parseFfmpegProgress(chunk, durationSec);
      if (f !== null) opts.onProgress?.(f);
    },
  });
  return out;
}

export async function extractWaveform(
  sourcePath: string,
  hasAudio: boolean,
  buckets = 240,
  signal?: AbortSignal
): Promise<number[]> {
  if (!hasAudio) return Array.from({ length: buckets }, () => 0.12);

  return new Promise((resolve) => {
    const child = spawn(
      "ffmpeg",
      ["-v", "error", "-i", sourcePath, "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
      { stdio: ["ignore", "pipe", "ignore"] }
    );

    const onAbort = () => {
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const chunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.on("close", () => {
      signal?.removeEventListener("abort", onAbort);
      const raw = Buffer.concat(chunks);
      const samples = Math.floor(raw.length / 2);
      if (samples === 0) {
        resolve(Array.from({ length: buckets }, () => 0.1));
        return;
      }
      const step = Math.max(1, Math.floor(samples / buckets));
      const peaks: number[] = [];
      let maxPeak = 0.001;
      for (let i = 0; i < buckets; i++) {
        const start = i * step;
        const end = Math.min(samples, start + step);
        let peak = 0;
        for (let j = start; j < end; j++) {
          const val = Math.abs(raw.readInt16LE(j * 2)) / 32768;
          if (val > peak) peak = val;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      resolve(peaks.map((p) => Number(Math.min(1, p / maxPeak).toFixed(3))));
    });
    child.on("error", () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(Array.from({ length: buckets }, () => 0.1));
    });
  });
}

export async function extractFilmstrip(
  projectId: string,
  sourcePath: string,
  durationSec: number,
  frameCount = 14,
  signal?: AbortSignal
): Promise<string[]> {
  const dir = projectFilmstripDir(projectId);
  for (const existing of fs.readdirSync(dir)) {
    safeUnlink(path.join(dir, existing));
  }
  const safeDur = Math.max(1, durationSec);
  const fps = Math.max(0.05, frameCount / safeDur);
  const pattern = path.join(dir, "frame_%03d.jpg");

  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-i",
      sourcePath,
      "-vf",
      `fps=${fps.toFixed(4)},scale=160:-2`,
      "-q:v",
      "6",
      "-frames:v",
      String(frameCount),
      pattern,
    ],
    { signal, timeoutMs: 120_000 }
  );

  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jpg"))
    .sort();
}

export async function detectSilences(
  sourcePath: string,
  hasAudio: boolean,
  durationSec: number,
  signal?: AbortSignal
): Promise<SilenceInterval[]> {
  if (!hasAudio) return [];
  const { stderr } = await runProcess(
    "ffmpeg",
    [
      "-i",
      sourcePath,
      "-af",
      "silencedetect=noise=-30dB:d=0.6",
      "-f",
      "null",
      "-",
    ],
    { signal, timeoutMs: 120_000 }
  );

  const out: SilenceInterval[] = [];
  let openStart: number | null = null;
  for (const line of stderr.split("\n")) {
    const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      openStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
    if (endMatch) {
      const endSec = Math.min(durationSec, Number(endMatch[1]));
      const dur = Number(endMatch[2]);
      const startSec = openStart !== null ? openStart : Math.max(0, endSec - dur);
      out.push({
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        durationSec: Number(dur.toFixed(2)),
      });
      openStart = null;
    }
  }
  if (openStart !== null && durationSec > openStart) {
    out.push({
      startSec: Number(openStart.toFixed(2)),
      endSec: Number(durationSec.toFixed(2)),
      durationSec: Number((durationSec - openStart).toFixed(2)),
    });
  }
  return out;
}

export async function detectSceneChanges(
  sourcePath: string,
  signal?: AbortSignal
): Promise<SceneChange[]> {
  const { stderr } = await runProcess(
    "ffmpeg",
    [
      "-i",
      sourcePath,
      "-vf",
      "scale=320:-2,scdet=t=10",
      "-f",
      "null",
      "-",
    ],
    { signal, timeoutMs: 180_000 }
  );

  const scenes: SceneChange[] = [];
  const re = /lavfi\.scd\.score:\s*([0-9.]+),\s*lavfi\.scd\.time:\s*([0-9.]+)/;
  for (const line of stderr.split("\n")) {
    const m = re.exec(line);
    if (m) {
      const score = Number(m[1]);
      const timeSec = Number(m[2]);
      if (timeSec > 0.4) {
        scenes.push({
          timeSec: Number(timeSec.toFixed(2)),
          score: Number(score.toFixed(1)),
        });
      }
    }
  }
  return scenes.slice(0, 120);
}

export function buildCandidatesFromSignals(input: {
  durationSec: number;
  profile: AnalysisProfile;
  waveform: number[];
  silences: SilenceInterval[];
  scenes: SceneChange[];
  title: string;
}): Array<Omit<MomentCandidate, "id" | "projectId" | "clipId" | "createdAt">> {
  const { durationSec, profile, waveform, silences, scenes } = input;
  const safeDur = Math.max(5, durationSec);

  const profileTargetLen: Record<AnalysisProfile, number> = {
    stream: 18,
    podcast: 24,
    video: 20,
    highlight: 14,
  };
  const windowLen = Math.min(safeDur, Math.max(8, Math.min(profileTargetLen[profile], safeDur * 0.48)));
  const step = Math.max(3, Math.floor(windowLen * 0.45));

  const energyAt = (t0: number, t1: number): number => {
    if (waveform.length === 0) return 0.5;
    const i0 = Math.max(0, Math.floor((t0 / safeDur) * waveform.length));
    const i1 = Math.min(waveform.length, Math.max(i0 + 1, Math.ceil((t1 / safeDur) * waveform.length)));
    let sum = 0;
    let peak = 0;
    for (let i = i0; i < i1; i++) {
      sum += waveform[i];
      if (waveform[i] > peak) peak = waveform[i];
    }
    const avg = sum / (i1 - i0);
    return Math.min(1, avg * 0.65 + peak * 0.35);
  };

  const silenceRatio = (t0: number, t1: number): number => {
    let overlap = 0;
    for (const s of silences) {
      const a = Math.max(t0, s.startSec);
      const b = Math.min(t1, s.endSec);
      if (b > a) overlap += b - a;
    }
    return Math.min(1, overlap / Math.max(1, t1 - t0));
  };

  const snapEdge = (t: number, mode: "start" | "end"): number => {
    for (const s of silences) {
      if (mode === "start" && Math.abs(s.endSec - t) <= 1.2) return s.endSec;
      if (mode === "end" && Math.abs(s.startSec - t) <= 1.2) return s.startSec;
    }
    return t;
  };

  const rawWindows: Array<{
    startSec: number;
    endSec: number;
    score: number;
    breakdown: MomentCandidate["breakdown"];
    tags: string[];
    reason: string;
  }> = [];

  for (let start = 0; start < safeDur - 3; start += step) {
    const endRaw = Math.min(safeDur, start + windowLen);
    if (endRaw - start < Math.min(6, safeDur)) continue;

    const sStart = Math.max(0, snapEdge(start, "start"));
    const sEnd = Math.min(safeDur, Math.max(sStart + 5, snapEdge(endRaw, "end")));

    const eScore = Math.round(energyAt(sStart, sEnd) * 100);
    const hookEnergy = energyAt(sStart, Math.min(sEnd, sStart + 3));
    const hookScore = Math.round(Math.min(100, hookEnergy * 108));
    const localScenes = scenes.filter((sc) => sc.timeSec >= sStart && sc.timeSec <= sEnd);
    const sceneScore = Math.round(Math.min(100, localScenes.length * 26 + 22));
    const sRatio = silenceRatio(sStart, sEnd);
    const pacingScore = Math.round(Math.max(15, Math.min(100, (1 - sRatio) * 100)));
    const edgeSnapped = sStart !== start || sEnd !== endRaw;
    const completenessScore = Math.round(edgeSnapped ? 88 : 68);

    const total = Math.round(
      hookScore * 0.28 +
        eScore * 0.26 +
        sceneScore * 0.18 +
        pacingScore * 0.16 +
        completenessScore * 0.12
    );

    const tags: string[] = [];
    if (hookScore >= 72) tags.push("Сильный хук");
    if (eScore >= 68) tags.push("Пик энергии");
    if (localScenes.length >= 2) tags.push(`${localScenes.length} смен сцен`);
    if (sRatio < 0.12) tags.push("Плотный темп");
    if (tags.length === 0) tags.push("Сбалансированный фрагмент");

    const reasonParts: string[] = [];
    if (eScore >= 65) reasonParts.push("высокая громкость и динамика аудио");
    if (localScenes.length >= 1) reasonParts.push(`обнаружено ${localScenes.length} смен кадров`);
    if (sRatio < 0.15) reasonParts.push("минимум пауз");
    if (edgeSnapped) reasonParts.push("границы выровнены по паузе");

    rawWindows.push({
      startSec: Number(sStart.toFixed(2)),
      endSec: Number(sEnd.toFixed(2)),
      score: Math.min(99, Math.max(25, total)),
      breakdown: {
        hook: hookScore,
        energy: eScore,
        scene: sceneScore,
        pacing: pacingScore,
        completeness: completenessScore,
      },
      tags,
      reason: reasonParts.length > 0 ? reasonParts.join(", ") : "ровный сегмент исходника",
    });
  }

  rawWindows.sort((a, b) => b.score - a.score);
  const picked: typeof rawWindows = [];
  for (const cand of rawWindows) {
    const overlaps = picked.some((p) => {
      const a = Math.max(p.startSec, cand.startSec);
      const b = Math.min(p.endSec, cand.endSec);
      return b - a > Math.min(p.endSec - p.startSec, cand.endSec - cand.startSec) * 0.45;
    });
    if (!overlaps) picked.push(cand);
    if (picked.length >= 8) break;
  }

  const labelByProfile: Record<AnalysisProfile, string[]> = {
    stream: ["Кульминация раунда", "Реакция на моменте", "Ключевой эпизод", "Напряжённый фрагмент"],
    podcast: ["Главная мысль", "Сильный аргумент", "Эмоциональный ответ", "Разбор кейса"],
    video: ["Ключевой вывод", "Наглядный пример", "Важная деталь", "Яркая сцена"],
    highlight: ["Топ-хайлайт", "Пик динамики", "Быстрая нарезка", "Лучшая концовка"],
  };
  const labels = labelByProfile[profile];

  return picked.map((w, idx) => ({
    title: `${labels[idx % labels.length]} #${idx + 1}`,
    hookSuggestion:
      idx === 0
        ? "Смотри до конца — главный момент"
        : w.breakdown.energy >= 70
          ? "Самый громкий момент эпизода"
          : "Вот что произошло дальше",
    startSec: w.startSec,
    endSec: w.endSec,
    durationSec: Number((w.endSec - w.startSec).toFixed(2)),
    score: w.score,
    breakdown: w.breakdown,
    tags: w.tags,
    reason: w.reason,
    speakerCount: profile === "podcast" ? 2 : 1,
    selected: idx < 4,
  }));
}

function parseFfmpegProgress(chunk: string, totalDuration: number): number | null {
  const m = /time=(\d{2}):(\d{2}):(\d{2}\.\d+)/.exec(chunk);
  if (!m || totalDuration <= 0) return null;
  const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Math.max(0, Math.min(0.99, secs / totalDuration));
}

function toAssTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function hexToAssColor(hex: string, fallback = "FFFFFF"): string {
  const clean = (hex || "").replace(/[^0-9a-fA-F]/g, "");
  const full = clean.length === 6 ? clean : fallback;
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);
  return `&H00${b}${g}${r}`;
}

function escapeAssText(text: string): string {
  return String(text || "")
    .replaceAll("\\", "\\\\")
    .replaceAll("{", "(")
    .replaceAll("}", ")")
    .replace(/\r?\n/g, "\\N");
}

function writeClipAssFile(
  filePath: string,
  width: number,
  height: number,
  cues: SubtitleCue[],
  style: {
    subtitleStyle: string;
    fontSize: number;
    primaryColor: string;
    accentColor: string;
    outlineColor: string;
    hookEnabled: boolean;
    hookText: string;
    durationSec: number;
  }
): boolean {
  const activeCues = style.subtitleStyle === "off" ? [] : cues.filter((c) => !c.removed && c.text.trim());
  const hasHook = style.hookEnabled && style.hookText.trim().length > 0;
  if (activeCues.length === 0 && !hasHook) return false;

  const scaleFactor = width / 1080;
  const subSize = Math.max(20, Math.round(style.fontSize * scaleFactor));
  const hookSize = Math.max(22, Math.round(52 * scaleFactor));
  const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
  const hookMarginV = Math.round(height * 0.12);
  const primary = hexToAssColor(style.primaryColor, "FFFFFF");
  const accent = hexToAssColor(style.accentColor, "4DA8FF");
  const outline = hexToAssColor(style.outlineColor, "000000");

  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Sub,DejaVu Sans,${subSize},${primary},${accent},${outline},&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(4 * scaleFactor))},1,2,48,48,${marginV},1`,
    `Style: Hook,DejaVu Sans,${hookSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&HB40A0F17,-1,0,0,0,100,100,0,0,3,${Math.max(4, Math.round(12 * scaleFactor))},0,8,56,56,${hookMarginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  if (hasHook) {
    const hookEnd = Math.min(style.durationSec, 3.5);
    lines.push(
      `Dialogue: 2,${toAssTime(0)},${toAssTime(hookEnd)},Hook,,0,0,0,,${escapeAssText(style.hookText.trim())}`
    );
  }

  const upperStyles = new Set(["bold", "karaoke", "tiktok_viral", "mrbeast", "gaming"]);
  for (const cue of activeCues) {
    const start = Math.max(0, cue.startSec);
    const end = Math.max(start + 0.25, Math.min(style.durationSec, cue.endSec));
    let txt = upperStyles.has(style.subtitleStyle) ? cue.text.trim().toUpperCase() : cue.text.trim();
    if (cue.highlightWords && cue.highlightWords.length > 0 && style.subtitleStyle !== "minimal") {
      for (const kw of cue.highlightWords.slice(0, 3)) {
        const cleanKw = kw.trim();
        if (cleanKw.length < 2) continue;
        const safeRegex = cleanKw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(${safeRegex})`, "gi");
        txt = txt.replace(re, `{\\c${accent}}$1{\\c${primary}}`);
      }
    }
    const escaped = txt
      .replaceAll("\r\n", "\\N")
      .replaceAll("\n", "\\N");
    lines.push(`Dialogue: 1,${toAssTime(start)},${toAssTime(end)},Sub,,0,0,0,,${escaped}`);
  }

  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
  return true;
}

function escapeFilterPath(filePath: string): string {
  return filePath.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "\\'");
}

export async function renderClip(input: {
  clip: ClipRowRaw;
  sourcePath: string;
  hasAudio: boolean;
  preset: ExportPreset;
  outputPath: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number, stage?: string) => void;
  onLog?: (line: string) => void;
}): Promise<{ sizeBytes: number; usedCodec: string }> {
  const { clip, sourcePath, hasAudio, preset, outputPath, signal, onProgress, onLog } = input;
  const caps = await probeCapabilities();
  const { w, h } = resolveCanvasSize(
    preset.aspect,
    preset.resolution,
    preset.customWidth,
    preset.customHeight
  );

  let encoder = "libx264";
  let usedCodec: VideoCodec = "h264";
  if (preset.codec === "hevc" && caps.codecs.hevc) {
    encoder = "libx265";
    usedCodec = "hevc";
  } else if (preset.codec === "av1" && caps.codecs.av1) {
    encoder = "libaom-av1";
    usedCodec = "av1";
  } else if (preset.codec !== "h264") {
    onLog?.(`Кодек ${preset.codec.toUpperCase()} недоступен — переключено на H.264 (libx264)`);
  }

  const tl = clip.timeline;
  const activeSegments = (tl.segments && tl.segments.length > 0
    ? tl.segments.filter((s) => !s.removed && s.endSec > s.startSec + 0.1)
    : [{ id: "full", startSec: clip.startSec, endSec: clip.endSec }]
  ).sort((a, b) => a.startSec - b.startSec);

  if (activeSegments.length === 0) {
    throw new Error("В клипе не осталось активных сегментов для экспорта");
  }

  const totalDur = activeSegments.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
  const workDir = projectArtifactsDir(clip.projectId);
  const assPath = resolveSafePath(workDir, `sub_${clip.id}.ass`);

  // Remap subtitle cues relative to clipped timeline
  const remappedCues: SubtitleCue[] = [];
  let cursor = 0;
  for (const seg of activeSegments) {
    for (const cue of tl.subtitles || []) {
      if (cue.removed) continue;
      const ovStart = Math.max(seg.startSec, cue.startSec);
      const ovEnd = Math.min(seg.endSec, cue.endSec);
      if (ovEnd > ovStart + 0.1) {
        remappedCues.push({
          ...cue,
          startSec: cursor + (ovStart - seg.startSec),
          endSec: cursor + (ovEnd - seg.startSec),
        });
      }
    }
    cursor += seg.endSec - seg.startSec;
  }

  const hasAss = writeClipAssFile(assPath, w, h, remappedCues, {
    subtitleStyle: tl.subtitleStyle || "karaoke",
    fontSize: tl.fontSize || 56,
    primaryColor: tl.primaryColor || "#FFFFFF",
    accentColor: tl.accentColor || "#4DA8FF",
    outlineColor: tl.outlineColor || "#000000",
    hookEnabled: Boolean(tl.hookEnabled),
    hookText: tl.hookText || "",
    durationSec: totalDur,
  });

  const args: string[] = ["-y", "-i", sourcePath];
  const filterParts: string[] = [];

  // Trim & concat active EDL segments
  if (activeSegments.length === 1) {
    const seg = activeSegments[0];
    filterParts.push(
      `[0:v]trim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},setpts=PTS-STARTPTS,fps=${preset.fps},setsar=1[v_cat]`
    );
    if (hasAudio) {
      filterParts.push(
        `[0:a]atrim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},asetpts=PTS-STARTPTS[a_cat]`
      );
    }
  } else {
    const concatRefs: string[] = [];
    activeSegments.forEach((seg, idx) => {
      filterParts.push(
        `[0:v]trim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},setpts=PTS-STARTPTS,fps=${preset.fps},setsar=1[v${idx}]`
      );
      concatRefs.push(`[v${idx}]`);
      if (hasAudio) {
        filterParts.push(
          `[0:a]atrim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},asetpts=PTS-STARTPTS[a${idx}]`
        );
        concatRefs.push(`[a${idx}]`);
      }
    });
    const outLabels = hasAudio ? "[v_cat][a_cat]" : "[v_cat]";
    filterParts.push(
      `${concatRefs.join("")}concat=n=${activeSegments.length}:v=1:a=${hasAudio ? 1 : 0}${outLabels}`
    );
  }

  // Universal + Smart Camera layout transform
  const layout = tl.layout || "blur";
  const zoom = Math.max(1, Math.min(1.8, tl.zoomDefault || 1));

  if (layout === "blur") {
    filterParts.push(`[v_cat]split=2[vb_bg][vb_fg]`);
    filterParts.push(
      `[vb_bg]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=24,eq=brightness=-0.08[bg_out]`
    );
    const fgW = Math.round((w * zoom) / 2) * 2;
    const fgH = Math.round((h * zoom) / 2) * 2;
    filterParts.push(
      `[vb_fg]scale=${fgW}:${fgH}:force_original_aspect_ratio=decrease[fg_out]`
    );
    filterParts.push(`[bg_out][fg_out]overlay=(W-w)/2:(H-h)/2[v_laid]`);
  } else if (layout === "center" || layout === "face_track" || layout === "speaker_track" || layout === "smart_reframe") {
    const zBoost = layout === "face_track" ? Math.max(zoom, 1.12) : layout === "speaker_track" ? Math.max(zoom, 1.08) : zoom;
    const scW = Math.round((w * zBoost) / 2) * 2;
    const scH = Math.round((h * zBoost) / 2) * 2;
    const yOff = layout === "face_track" ? "(ih-oh)*0.22" : "(ih-oh)/2";
    filterParts.push(
      `[v_cat]scale=${scW}:${scH}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-ow)/2:${yOff}[v_laid]`
    );
  } else if (layout === "dynamic_zoom") {
    const scW = Math.round((w * 1.18) / 2) * 2;
    const scH = Math.round((h * 1.18) / 2) * 2;
    filterParts.push(
      `[v_cat]scale=${scW}:${scH}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-ow)/2:(ih-oh)/2[v_laid]`
    );
  } else if (layout === "split" || layout === "gaming_focus") {
    const halfH = Math.round(h / 2 / 2) * 2;
    filterParts.push(`[v_cat]split=2[sp_top][sp_bot]`);
    const topCrop = layout === "gaming_focus" ? "crop=iw*0.36:ih*0.42:iw*0.60:ih*0.50" : "crop=iw*0.42:ih*0.5:iw*0.55:ih*0.45";
    filterParts.push(
      `[sp_top]${topCrop},scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[sp_t_out]`
    );
    filterParts.push(
      `[sp_bot]scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[sp_b_out]`
    );
    filterParts.push(`[sp_t_out][sp_b_out]vstack=inputs=2[v_laid]`);
  } else {
    filterParts.push(
      `[v_cat]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=#05080D[v_laid]`
    );
  }

  let currentV = "[v_laid]";

  // Video FX & Color Grading (Studio 2.5)
  const fx = tl.effects;
  const vFX: string[] = [];
  if (fx) {
    const speed = Math.max(0.5, Math.min(2.0, fx.speed || 1));
    if (Math.abs(speed - 1) > 0.02) {
      vFX.push(`setpts=${(1 / speed).toFixed(3)}*PTS`);
    }
    if (fx.reverse) {
      vFX.push("reverse");
    }
    if (fx.hflip) {
      vFX.push("hflip");
    }
    const br = Math.max(-0.5, Math.min(0.5, fx.brightness || 0));
    const ct = Math.max(0.5, Math.min(1.8, fx.contrast ?? 1));
    const sat = Math.max(0, Math.min(2, fx.saturation ?? 1));
    if (Math.abs(br) > 0.01 || Math.abs(ct - 1) > 0.01 || Math.abs(sat - 1) > 0.01) {
      vFX.push(`eq=brightness=${br.toFixed(2)}:contrast=${ct.toFixed(2)}:saturation=${sat.toFixed(2)}`);
    }
    if ((fx.blur || 0) > 0.2 && caps.filters.gblur) {
      vFX.push(`gblur=sigma=${Math.min(15, fx.blur).toFixed(1)}`);
    }
    if ((fx.sharpen || 0) > 0.1) {
      vFX.push(`unsharp=5:5:${Math.min(2, fx.sharpen).toFixed(2)}:5:5:0`);
    }
    if (fx.vignette && caps.filters.vignette) {
      vFX.push("vignette=PI/4");
    }
    if ((fx.filmGrain || 0) > 0.5 && caps.filters.noise) {
      const n = Math.min(30, Math.round(fx.filmGrain));
      vFX.push(`noise=alls=${n}:allf=t`);
    }
    if ((fx.rgbSplit || 0) >= 1 && caps.filters.rgbashift) {
      const sh = Math.min(12, Math.round(fx.rgbSplit));
      vFX.push(`rgbashift=rh=${sh}:bh=-${sh}`);
    }
    if (fx.chromaKeyEnabled && caps.filters.chromakey) {
      const ck = (fx.chromaKeyColor || "#00FF00").replace("#", "0x");
      const sim = Math.max(0.05, Math.min(0.6, fx.chromaKeySimilarity || 0.25));
      vFX.push(`chromakey=${ck}:${sim.toFixed(2)}:0.08`);
    }
    if (fx.flashIntro) {
      vFX.push("fade=t=in:st=0:d=0.18:color=white");
    }
  }

  // Subtle fade in/out transitions
  const effDur = fx?.speed ? totalDur / Math.max(0.5, Math.min(2, fx.speed)) : totalDur;
  const td = Math.max(0.15, Math.min(1.2, tl.transitionDurationSec || 0.35));
  if (tl.transitionIn === "fade" || tl.transitionIn === "zoom") {
    if (!fx?.flashIntro) vFX.push(`fade=t=in:st=0:d=${td.toFixed(2)}`);
  }
  if ((tl.transitionOut === "fade" || tl.transitionOut === "zoom") && effDur > td * 2) {
    vFX.push(`fade=t=out:st=${(effDur - td).toFixed(2)}:d=${td.toFixed(2)}`);
  }
  if (hasAss && caps.filters.ass) {
    vFX.push(`ass='${escapeFilterPath(assPath)}'`);
  }
  if (vFX.length > 0) {
    filterParts.push(`${currentV}${vFX.join(",")}[v_final]`);
    currentV = "[v_final]";
  }

  // Audio Studio filters (Studio 2.5)
  let currentA = "[a_cat]";
  if (hasAudio) {
    const afx = tl.audio;
    const aFX: string[] = [];
    const speed = Math.max(0.5, Math.min(2.0, fx?.speed || 1));
    if (Math.abs(speed - 1) > 0.02) {
      aFX.push(`atempo=${speed.toFixed(3)}`);
    }
    if (fx?.reverse) {
      aFX.push("areverse");
    }
    const vol = afx?.volume ?? tl.audioVolume ?? 1;
    if (Math.abs(vol - 1) > 0.02) {
      aFX.push(`volume=${Math.max(0, Math.min(2, vol)).toFixed(2)}`);
    }
    if ((afx?.denoise || tl.denoise || preset.denoise) && caps.filters.afftdn) {
      aFX.push("afftdn=nf=-25");
    }
    if (afx?.eqBass && Math.abs(afx.eqBass) >= 0.5) {
      aFX.push(`bass=g=${Math.max(-12, Math.min(12, afx.eqBass)).toFixed(1)}:f=110`);
    }
    if (afx?.eqMid && Math.abs(afx.eqMid) >= 0.5) {
      aFX.push(`equalizer=f=1000:width_type=o:w=1.5:g=${Math.max(-12, Math.min(12, afx.eqMid)).toFixed(1)}`);
    }
    if (afx?.eqTreble && Math.abs(afx.eqTreble) >= 0.5) {
      aFX.push(`treble=g=${Math.max(-12, Math.min(12, afx.eqTreble)).toFixed(1)}:f=4200`);
    }
    if (afx?.compressor && caps.filters.acompressor) {
      aFX.push("acompressor=threshold=-18dB:ratio=3:attack=20:release=250");
    }
    if ((afx?.loudnorm ?? tl.loudnorm ?? preset.loudnorm) && caps.filters.loudnorm) {
      aFX.push("loudnorm=I=-14:TP=-1.5:LRA=11");
    }
    if (afx?.limiter && caps.filters.alimiter) {
      aFX.push("alimiter=limit=0.95");
    }
    const fIn = Math.max(0.02, Math.min(2, afx?.fadeInSec ?? 0.06));
    const fOut = Math.max(0.04, Math.min(2, afx?.fadeOutSec ?? 0.12));
    if (effDur > fIn + fOut + 0.2) {
      aFX.push(`afade=t=in:st=0:d=${fIn.toFixed(2)},afade=t=out:st=${(effDur - fOut).toFixed(2)}:d=${fOut.toFixed(2)}`);
    }
    if (aFX.length > 0) {
      filterParts.push(`${currentA}${aFX.join(",")}[a_final]`);
      currentA = "[a_final]";
    }
  }

  args.push("-filter_complex", filterParts.join(";"), "-map", currentV);
  if (hasAudio) {
    const aCodec = preset.audioCodec === "opus" ? "libopus" : "aac";
    const aBitrate = `${Math.max(64, Math.min(320, preset.audioBitrateKbps || 160))}k`;
    args.push("-map", currentA, "-c:a", aCodec, "-b:a", aBitrate, "-ac", "2");
  }

  args.push("-c:v", encoder);
  const encPreset = preset.presetSpeed || "veryfast";
  if (encoder === "libx264") {
    if (preset.videoBitrateKbps && preset.videoBitrateKbps > 200) {
      args.push("-preset", encPreset, "-b:v", `${preset.videoBitrateKbps}k`);
    } else {
      args.push("-preset", encPreset, "-crf", String(preset.crf));
    }
  } else if (encoder === "libx265") {
    args.push("-preset", encPreset === "ultrafast" ? "ultrafast" : "fast", "-crf", String(Math.min(34, preset.crf + 2)), "-tag:v", "hvc1");
  } else if (encoder === "libaom-av1") {
    args.push("-cpu-used", "8", "-crf", String(Math.min(40, preset.crf + 8)), "-b:v", "0");
  }

  args.push("-pix_fmt", "yuv420p", "-movflags", "+faststart", outputPath);

  onProgress?.(0.05, `Рендер ${w}×${h} · ${preset.fps} FPS · ${usedCodec.toUpperCase()}`);
  onLog?.(`Запуск FFmpeg: ${w}×${h} @ ${preset.fps}fps, ${encoder}, CRF ${preset.crf}, сегментов: ${activeSegments.length}`);

  try {
    await runProcess("ffmpeg", args, {
      signal,
      timeoutMs: 600_000,
      onStderr: (chunk) => {
        const f = parseFfmpegProgress(chunk, totalDur);
        if (f !== null) {
          onProgress?.(0.05 + f * 0.92, `Экспорт ${Math.round(f * 100)}%`);
        }
      },
    });
  } finally {
    safeUnlink(assPath);
  }

  const stat = fs.statSync(outputPath);
  onProgress?.(1, "Экспорт завершён");
  onLog?.(`Готово: ${(stat.size / (1024 * 1024)).toFixed(2)} МБ`);
  return { sizeBytes: stat.size, usedCodec };
}

export async function generateSampleVideo(outPath: string, signal?: AbortSignal): Promise<void> {
  // Generates a real 42-second 1280x720 video with 4 visual scenes & dynamic speech-like audio envelope + pauses
  const filter = [
    "testsrc2=duration=42:size=1280x720:rate=30[s1]",
    "[s1]drawbox=x=0:y=0:w=1280:h=720:color=#0B192C@0.35:t=fill:enable='between(t,10,20)'," +
      "drawbox=x=0:y=0:w=1280:h=720:color=#1F1233@0.42:t=fill:enable='between(t,20,31)'," +
      "drawbox=x=0:y=0:w=1280:h=720:color=#0E2A22@0.38:t=fill:enable='between(t,31,42)'," +
      "drawtext=text='boCut Studio 2.0 · Scene 1 Intro':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=14:enable='lt(t,10)'," +
      "drawtext=text='Highlight Moment · Peak Audio':x=(w-text_w)/2:y=h*0.45:fontsize=44:fontcolor=0xF5C451:box=1:boxcolor=black@0.65:boxborderw=14:enable='between(t,10,20)'," +
      "drawtext=text='Scene 3 · Rapid Action Cut':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=0x4DA8FF:box=1:boxcolor=black@0.60:boxborderw=14:enable='between(t,20,31)'," +
      "drawtext=text='Scene 4 · Outro & Punchline':x=(w-text_w)/2:y=h*0.45:fontsize=42:fontcolor=0x5BCB8B:box=1:boxcolor=black@0.60:boxborderw=14:enable='gte(t,31)'[vout]",
    "sine=frequency=330:duration=42,volume='if(between(t,8.5,9.8)+between(t,19.4,20.5)+between(t,29.5,31.0),0.0,if(between(t,11,18.5),0.85,if(between(t,22,28),0.70,if(between(t,33,39),0.75,0.28))))':eval=frame[aout]",
  ].join(";");

  await runProcess(
    "ffmpeg",
    [
      "-y",
      "-filter_complex",
      filter,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "24",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { signal, timeoutMs: 120_000 }
  );
}
