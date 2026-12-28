import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { projectArtifactsDir, resolveSafePath } from "./paths.ts";
import type {
  ChatActivityPoint,
  MomentCandidate,
  SilenceInterval,
  SubtitleCue,
} from "../src/types/studio.ts";

function runFfmpeg(args: string[], timeoutMs = 120_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("FFmpeg timed out"));
    }, timeoutMs);
    child.stderr.on("data", (buf: Buffer) => {
      stderr = (stderr + buf.toString("utf8")).slice(-4000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg error ${code}: ${stderr.split("\n").slice(-3).join(" ")}`));
    });
  });
}

/**
 * Extracts lightweight 16kHz mono MP3 audio for server-side transcription.
 */
export async function extractAudioForTranscription(
  sourcePath: string,
  projectId: string,
  maxDurationSec = 180
): Promise<string> {
  const dir = projectArtifactsDir(projectId);
  const outPath = resolveSafePath(dir, "transcribe_audio.mp3");
  await runFfmpeg([
    "-y",
    "-i",
    sourcePath,
    "-t",
    String(Math.max(10, Math.min(600, maxDurationSec))),
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-b:a",
    "48k",
    outPath,
  ]);
  return outPath;
}

/**
 * Extracts real cover thumbnail frames via FFmpeg at peak timestamps.
 */
export async function extractThumbnails(
  sourcePath: string,
  projectId: string,
  timestamps: number[]
): Promise<string[]> {
  const thumbsDir = resolveSafePath(projectArtifactsDir(projectId), "thumbnails");
  fs.mkdirSync(thumbsDir, { recursive: true });
  const results: string[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    const t = Math.max(0.1, timestamps[i]);
    const filename = `thumb_${String(i + 1).padStart(2, "0")}.jpg`;
    const outPath = resolveSafePath(thumbsDir, filename);
    try {
      await runFfmpeg(
        [
          "-y",
          "-ss",
          t.toFixed(2),
          "-i",
          sourcePath,
          "-frames:v",
          "1",
          "-vf",
          "scale=640:-2",
          "-q:v",
          "3",
          outPath,
        ],
        30_000
      );
      if (fs.existsSync(outPath)) results.push(filename);
    } catch {
      /* skip single frame failure */
    }
  }
  return results;
}

/**
 * Subtitle Studio exporters: real SRT, VTT, and ASS file content generation.
 */
function fmtSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sc = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sc).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function fmtVttTime(sec: number): string {
  return fmtSrtTime(sec).replace(",", ".");
}

function fmtAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sc = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sc).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function exportSubtitlesToFormat(
  cues: SubtitleCue[],
  format: "srt" | "vtt" | "ass",
  opts: { baseStartSec?: number; fontSize?: number; primaryColor?: string; accentColor?: string } = {}
): string {
  const active = cues.filter((c) => !c.removed && c.text.trim());
  const base = opts.baseStartSec ?? 0;

  if (format === "srt") {
    return active
      .map((c, idx) => {
        const st = Math.max(0, c.startSec - base);
        const en = Math.max(st + 0.3, c.endSec - base);
        const prefix = c.speaker ? `[${c.speaker}] ` : "";
        return `${idx + 1}\n${fmtSrtTime(st)} --> ${fmtSrtTime(en)}\n${prefix}${c.text.trim()}\n`;
      })
      .join("\n");
  }

  if (format === "vtt") {
    const body = active
      .map((c) => {
        const st = Math.max(0, c.startSec - base);
        const en = Math.max(st + 0.3, c.endSec - base);
        const prefix = c.speaker ? `<v ${c.speaker}>` : "";
        return `${fmtVttTime(st)} --> ${fmtVttTime(en)}\n${prefix}${c.text.trim()}\n`;
      })
      .join("\n");
    return `WEBVTT\n\n${body}`;
  }

  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,DejaVu Sans,${opts.fontSize || 58},&H00FFFFFF,&H004DA8FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,48,48,260,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  for (const c of active) {
    const st = Math.max(0, c.startSec - base);
    const en = Math.max(st + 0.3, c.endSec - base);
    const txt = c.text.trim().replaceAll("\n", "\\N");
    lines.push(`Dialogue: 0,${fmtAssTime(st)},${fmtAssTime(en)},Default,${c.speaker || ""},0,0,0,,${txt}`);
  }
  return lines.join("\n");
}

/**
 * Parses real stream chat logs (JSON array or timestamped lines like `[00:12] user: message`)
 * into per-5-second activity buckets + top repeated tokens/emotes.
 */
export function parseChatLogText(raw: string): ChatActivityPoint[] {
  const buckets = new Map<number, { count: number; words: Map<string, number> }>();
  const addEntry = (timeSec: number, text: string) => {
    const bucket = Math.floor(Math.max(0, timeSec) / 5) * 5;
    if (!buckets.has(bucket)) buckets.set(bucket, { count: 0, words: new Map() });
    const b = buckets.get(bucket)!;
    b.count += 1;
    const tokens = text
      .split(/\s+/)
      .map((w) => w.replace(/[^a-zA-Z0-9а-яА-ЯёЁ_!]/g, ""))
      .filter((w) => w.length >= 2 && w.length <= 20);
    for (const tk of tokens.slice(0, 6)) {
      b.words.set(tk, (b.words.get(tk) || 0) + 1);
    }
  };

  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.comments) ? parsed.comments : [];
      for (const item of list) {
        const t = Number(item.timeSec ?? item.content_offset_seconds ?? item.offset ?? 0);
        const msg = String(item.text ?? item.message?.body ?? item.body ?? "");
        if (Number.isFinite(t) && msg) addEntry(t, msg);
      }
    } catch {
      /* fall through to line parser */
    }
  }

  if (buckets.size === 0) {
    const re = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*(?:[^:]{1,32}:)?\s*(.+)$/;
    for (const line of trimmed.split(/\r?\n/)) {
      const m = re.exec(line.trim());
      if (!m) continue;
      const secs = m[3]
        ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
        : Number(m[1]) * 60 + Number(m[2]);
      addEntry(secs, m[4] || "");
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeSec, info]) => {
      const topEmotes = Array.from(info.words.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([w]) => w);
      return { timeSec, count: info.count, topEmotes };
    });
}

/**
 * Computes duplicate candidate overlaps and boring/low-activity spans from real FFmpeg signals.
 */
export function analyzeProjectHealth(
  candidates: MomentCandidate[],
  silences: SilenceInterval[],
  waveform: number[],
  durationSec: number,
  sourceExists: boolean
): {
  sourceExists: boolean;
  duplicatePairs: Array<{ aId: string; bId: string; overlapPct: number }>;
  boringSpans: Array<{ startSec: number; endSec: number; durationSec: number; reason: string }>;
  safeZoneNotes: string[];
} {
  const duplicatePairs: Array<{ aId: string; bId: string; overlapPct: number }> = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      const overlap = Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
      if (overlap > 0) {
        const minDur = Math.max(1, Math.min(a.durationSec, b.durationSec));
        const pct = Math.round((overlap / minDur) * 100);
        if (pct >= 35) duplicatePairs.push({ aId: a.id, bId: b.id, overlapPct: pct });
      }
    }
  }

  const boringSpans: Array<{ startSec: number; endSec: number; durationSec: number; reason: string }> = [];
  for (const s of silences) {
    if (s.durationSec >= 1.8) {
      boringSpans.push({
        startSec: s.startSec,
        endSec: s.endSec,
        durationSec: s.durationSec,
        reason: `Длинная пауза (${s.durationSec.toFixed(1)} сек)`,
      });
    }
  }

  if (waveform.length > 10 && durationSec > 5) {
    const win = 8;
    const secPerSample = durationSec / waveform.length;
    for (let i = 0; i <= waveform.length - win; i += win) {
      const slice = waveform.slice(i, i + win);
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
      if (avg < 0.14) {
        const startSec = Number((i * secPerSample).toFixed(1));
        const endSec = Number(((i + win) * secPerSample).toFixed(1));
        boringSpans.push({
          startSec,
          endSec,
          durationSec: Number((endSec - startSec).toFixed(1)),
          reason: `Низкая энергия аудио (${Math.round(avg * 100)}%)`,
        });
      }
    }
  }

  const safeZoneNotes = [
    "Для 9:16 (Shorts/Reels/TikTok) держите субтитры выше нижних 16% и хуки ниже верхних 10% кадра.",
    "Правый край 9:16 (12%) перекрывается кнопками лайка/комментариев.",
  ];

  return { sourceExists, duplicatePairs, boringSpans: boringSpans.slice(0, 12), safeZoneNotes };
}

export function getThumbnailFilePath(projectId: string, filename: string): string {
  const safeName = path.basename(filename);
  if (!safeName.endsWith(".jpg")) throw new Error("Invalid thumbnail filename");
  return resolveSafePath(projectArtifactsDir(projectId), "thumbnails", safeName);
}
