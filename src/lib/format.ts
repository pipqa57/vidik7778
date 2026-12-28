import type { AnalysisProfile, AspectRatio, ResolutionPreset } from "../types/studio";

export function fmtTime(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function fmtTimeShort(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function fmtBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export function profileLabel(profile: AnalysisProfile): string {
  switch (profile) {
    case "stream":
      return "Стрим / игры";
    case "podcast":
      return "Подкаст / интервью";
    case "video":
      return "Видео / обзор";
    case "highlight":
      return "Клип / хайлайт";
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case "created":
      return "Создан";
    case "analyzing":
      return "Анализ";
    case "review":
      return "Готов к выбору";
    case "ready":
      return "Готов";
    case "queued":
      return "В очереди";
    case "running":
      return "Выполняется";
    case "done":
      return "Готово";
    case "draft":
      return "Черновик";
    case "exporting":
      return "Экспорт";
    case "exported":
      return "Экспортирован";
    case "cancelled":
      return "Отменено";
    case "error":
      return "Ошибка";
    default:
      return status;
  }
}

export function canvasPreviewDims(aspect: AspectRatio): string {
  switch (aspect) {
    case "9:16":
      return "9 / 16";
    case "16:9":
      return "16 / 9";
    case "1:1":
      return "1 / 1";
    case "4:5":
      return "4 / 5";
    case "custom":
      return "9 / 16";
  }
}

export function resolutionLabel(
  aspect: AspectRatio,
  res: ResolutionPreset,
  customWidth?: number,
  customHeight?: number
): string {
  if (aspect === "custom" && customWidth && customHeight) {
    return `${customWidth}×${customHeight}`;
  }
  const shortMap: Record<ResolutionPreset, number> = {
    "480p": 480,
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440,
    "4k": 2160,
  };
  const b = shortMap[res] || 1080;
  if (aspect === "9:16") return `${b}×${Math.round((b * 16) / 9)}`;
  if (aspect === "16:9") return `${Math.round((b * 16) / 9)}×${b}`;
  if (aspect === "1:1") return `${b}×${b}`;
  return `${b}×${Math.round((b * 5) / 4)}`;
}
