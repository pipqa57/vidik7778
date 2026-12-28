import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import { db30 } from "./db30.ts";
import type {
  EngineCapabilitiesReport,
  EngineProfileId,
  HardwareEncoderProbe,
} from "../src/types/studio30.ts";

const execFileAsync = promisify(execFile);

let cachedReport: { ts: number; data: EngineCapabilitiesReport } | null = null;
let lastRecoveredCount = 0;

export function setRecoveredJobsCount(n: number): void {
  lastRecoveredCount = n;
}

export const ENGINE_PROFILES: Record<
  EngineProfileId,
  { label: string; desc: string; presetSpeed: string; crfOffset: number; preferGpu: boolean }
> = {
  draft: {
    label: "Черновик (макс. скорость)",
    desc: "Быстрая проверка монтажа и субтитров, ultrafast/480p–720p",
    presetSpeed: "ultrafast",
    crfOffset: 5,
    preferGpu: true,
  },
  balanced: {
    label: "Баланс (рекомендуется)",
    desc: "Оптимальное качество и время рендера для Shorts/TikTok/Reels",
    presetSpeed: "veryfast",
    crfOffset: 0,
    preferGpu: true,
  },
  quality: {
    label: "Высокое качество",
    desc: "Меньше артефактов на динамичных играх, medium/CRF -2",
    presetSpeed: "medium",
    crfOffset: -2,
    preferGpu: false,
  },
  master: {
    label: "Мастер-копия",
    desc: "Максимальная чёткость для архива и YouTube, slow/CRF -4",
    presetSpeed: "slow",
    crfOffset: -4,
    preferGpu: false,
  },
  auto_gpu: {
    label: "Авто (GPU если доступен)",
    desc: "Автоматически выбирает NVENC / QSV / AMF / VAAPI или libx264",
    presetSpeed: "fast",
    crfOffset: 0,
    preferGpu: true,
  },
};

async function commandExists(bin: string): Promise<boolean> {
  try {
    await execFileAsync("which", [bin], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function smokeTestEncoder(encoder: string): Promise<{ usable: boolean; reason: string }> {
  if (encoder === "libx264" || encoder === "libx265") {
    return { usable: true, reason: "Программный CPU-кодер готов" };
  }
  if (encoder === "libaom-av1") {
    return { usable: true, reason: "Программный AV1 (медленный)" };
  }
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.05",
        "-frames:v",
        "1",
        "-c:v",
        encoder,
        "-f",
        "null",
        "-",
      ],
      { timeout: 5000 }
    );
    return { usable: true, reason: "Аппаратное кодирование проверено" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const short = msg.split("\n").find((l) => l.trim().length > 4)?.slice(0, 90) || "Устройство недоступно";
    return { usable: false, reason: short };
  }
}

export async function probeEngineCapabilities(forceRefresh = false): Promise<EngineCapabilitiesReport> {
  if (!forceRefresh && cachedReport && Date.now() - cachedReport.ts < 30_000) {
    const cache = db30.getCacheSummary();
    return {
      ...cachedReport.data,
      freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
      loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
      uptimeSec: Math.round(os.uptime()),
      cacheEntries: cache.entries,
      cacheBytes: cache.bytes,
      recoveredJobsCount: lastRecoveredCount,
    };
  }

  let ffmpegVersion = "unknown";
  let encoderList = "";
  try {
    const ver = await execFileAsync("ffmpeg", ["-version"], { timeout: 4000 });
    ffmpegVersion = ver.stdout.split("\n")[0]?.trim() || "ffmpeg";
    const enc = await execFileAsync("ffmpeg", ["-hide_banner", "-encoders"], { timeout: 4000 });
    encoderList = enc.stdout;
  } catch {
    ffmpegVersion = "unavailable";
  }

  const candidates: Array<{ name: string; family: HardwareEncoderProbe["family"] }> = [
    { name: "h264_nvenc", family: "nvidia" },
    { name: "hevc_nvenc", family: "nvidia" },
    { name: "h264_qsv", family: "intel" },
    { name: "hevc_qsv", family: "intel" },
    { name: "h264_amf", family: "amd" },
    { name: "h264_vaapi", family: "vaapi" },
    { name: "libx264", family: "cpu" },
    { name: "libx265", family: "cpu" },
    { name: "libaom-av1", family: "cpu" },
  ];

  const encoders: HardwareEncoderProbe[] = [];
  for (const c of candidates) {
    const compiled = new RegExp(`\\b${c.name}\\b`).test(encoderList);
    if (!compiled) {
      encoders.push({ name: c.name, family: c.family, compiled: false, usable: false, reason: "Не скомпилирован в сборке FFmpeg" });
      continue;
    }
    const test = await smokeTestEncoder(c.name);
    encoders.push({
      name: c.name,
      family: c.family,
      compiled: true,
      usable: test.usable,
      reason: test.reason,
    });
  }

  const recommendedEncoder =
    encoders.find((e) => e.family !== "cpu" && e.usable && e.name.startsWith("h264_"))?.name || "libx264";

  const [hasWhisper, hasFasterWhisper, hasOllamaBin] = await Promise.all([
    commandExists("whisper"),
    commandExists("faster-whisper"),
    commandExists("ollama"),
  ]);

  const geminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const ollamaEnv = Boolean(process.env.OLLAMA_URL?.trim());
  const openaiEnv = Boolean(process.env.OPENAI_BASE_URL?.trim() || process.env.OPENAI_API_KEY?.trim());

  const cache = db30.getCacheSummary();
  const report: EngineCapabilitiesReport = {
    cpuCount: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
    uptimeSec: Math.round(os.uptime()),
    platform: `${os.platform()} ${os.arch()}`,
    ffmpegVersion,
    encoders,
    recommendedEncoder,
    providers: {
      gemini: geminiKey,
      geminiVision: geminiKey,
      whisperLocal: hasWhisper || hasFasterWhisper,
      ollama: ollamaEnv || hasOllamaBin,
      openaiCompat: openaiEnv,
      youtubeApi: Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_OAUTH_TOKEN?.trim()),
      tiktokApi: Boolean(process.env.TIKTOK_ACCESS_TOKEN?.trim()),
      metaApi: Boolean(process.env.META_IG_ACCESS_TOKEN?.trim()),
    },
    cacheEntries: cache.entries,
    cacheBytes: cache.bytes,
    recoveredJobsCount: lastRecoveredCount,
  };

  cachedReport = { ts: Date.now(), data: report };
  return report;
}
