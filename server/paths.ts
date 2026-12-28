import fs from "node:fs";
import path from "node:path";

const rawRoot = process.env.BOCUT_DATA_DIR?.trim();
export const DATA_ROOT = path.resolve(rawRoot || path.join(process.cwd(), ".bocut-data"));
export const DB_PATH = path.join(DATA_ROOT, "studio.db");
export const UPLOADS_DIR = path.join(DATA_ROOT, "uploads");
export const PROJECTS_DIR = path.join(DATA_ROOT, "projects");
export const EXPORTS_DIR = path.join(DATA_ROOT, "exports");
export const MEDIA_LIB_DIR = path.join(DATA_ROOT, "media_library");
export const TMP_DIR = path.join(DATA_ROOT, "tmp");

export function ensureDataDirs(): void {
  for (const dir of [DATA_ROOT, UPLOADS_DIR, PROJECTS_DIR, EXPORTS_DIR, MEDIA_LIB_DIR, TMP_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, ...segments);
  if (candidate !== resolvedBase && !candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error("Invalid file path outside storage boundary");
  }
  return candidate;
}

export function sanitizeId(raw: string): string {
  const cleaned = String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned || cleaned.length > 80) {
    throw new Error("Invalid identifier");
  }
  return cleaned;
}

export function projectArtifactsDir(projectId: string): string {
  const dir = resolveSafePath(PROJECTS_DIR, sanitizeId(projectId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function projectFilmstripDir(projectId: string): string {
  const dir = resolveSafePath(projectArtifactsDir(projectId), "filmstrip");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function dirSizeBytes(target: string): number {
  if (!fs.existsSync(target)) return 0;
  let total = 0;
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    try {
      if (entry.isDirectory()) {
        total += dirSizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    } catch {
      /* ignore transient files */
    }
  }
  return total;
}

export function countFiles(target: string): number {
  if (!fs.existsSync(target)) return 0;
  let count = 0;
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    try {
      if (entry.isDirectory()) {
        count += countFiles(full);
      } else if (entry.isFile()) {
        count += 1;
      }
    } catch {
      /* ignore transient files */
    }
  }
  return count;
}

export function safeUnlink(target: string | null | undefined): void {
  if (!target) return;
  try {
    const resolved = path.resolve(target);
    if (!resolved.startsWith(DATA_ROOT + path.sep)) return;
    if (fs.existsSync(resolved)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  } catch {
    /* ignore cleanup failures */
  }
}
