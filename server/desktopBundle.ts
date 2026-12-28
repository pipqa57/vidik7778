import fs from "node:fs";
import path from "node:path";

export interface DesktopBundleFile {
  filename: string;
  language: string;
  description: string;
  content: string;
}

const FILES: Array<{ filename: string; relPath: string; language: string; description: string }> = [
  {
    filename: "build_exe.bat",
    relPath: "build_exe.bat",
    language: "batch",
    description: "Автоматический батник сборки boCutStudio3.exe (и Setup.exe при наличии Inno Setup 6) в 1 клик.",
  },
  {
    filename: "run_desktop.bat",
    relPath: "desktop/run_desktop.bat",
    language: "batch",
    description: "Быстрый запуск окна pywebview без пересборки EXE.",
  },
  {
    filename: "bocut_desktop.py",
    relPath: "desktop/bocut_desktop.py",
    language: "python",
    description: "Нативная оболочка Windows на pywebview: без браузера, трей, уведомления, Per-Monitor DPI, кириллица в путях и проверка готовности сервера.",
  },
  {
    filename: "requirements.txt",
    relPath: "desktop/requirements.txt",
    language: "text",
    description: "Зависимости Python для Windows-оболочки pywebview (без перехода на Electron).",
  },
  {
    filename: "build_installer.iss",
    relPath: "desktop/build_installer.iss",
    language: "ini",
    description: "Сценарий Inno Setup для сборки установщика boCut-Studio-3.0-Setup.exe.",
  },
  {
    filename: "README_WINDOWS.md",
    relPath: "desktop/README_WINDOWS.md",
    language: "markdown",
    description: "Краткая инструкция сборки EXE и установщика на Windows 10/11.",
  },
];

export function getWindowsDesktopBundle(): DesktopBundleFile[] {
  return FILES.map((entry) => {
    const full = path.resolve(process.cwd(), entry.relPath);
    let content = "";
    try {
      content = fs.readFileSync(full, "utf-8");
    } catch {
      content = `# Файл ${entry.relPath} не найден`;
    }
    return {
      filename: entry.filename,
      language: entry.language,
      description: entry.description,
      content,
    };
  });
}
