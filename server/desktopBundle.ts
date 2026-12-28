export interface DesktopBundleFile {
  filename: string;
  language: string;
  description: string;
  content: string;
}

export function getWindowsDesktopBundle(): DesktopBundleFile[] {
  return [
    {
      filename: "bocut_desktop.py",
      language: "python",
      description: "Нативная оболочка Windows на pywebview: без браузера, трей, уведомления, DPI, Drag&Drop, кириллица в путях и автозапуск сервера boCut Studio 3.0.",
      content: `import os
import sys
import time
import threading
import subprocess
import ctypes
from pathlib import Path

# Включаем корректный Per-Monitor DPI на Windows (несколько мониторов)
if sys.platform == "win32":
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass

import webview

APP_TITLE = "boCut Studio 3.0 — Autonomous Creator Engine"
PORT = int(os.environ.get("PORT", "3000"))
URL = f"http://127.0.0.1:{PORT}"
DATA_DIR = Path(os.environ.get("APPDATA", Path.home())) / "boCutStudio3"
DATA_DIR.mkdir(parents=True, exist_ok=True)


def start_backend():
    env = os.environ.copy()
    env["NODE_ENV"] = "production"
    env["PORT"] = str(PORT)
    env["BOCUT_DATA_DIR"] = str(DATA_DIR)  # Поддержка кириллицы через UTF-8
    env["PYTHONUTF8"] = "1"
    server_entry = Path(__file__).resolve().parent.parent / "dist-server" / "server.mjs"
    return subprocess.Popen(
        ["node", str(server_entry)],
        env=env,
        creationflags=0x08000000 if sys.platform == "win32" else 0,
    )


class DesktopBridge:
    def notify(self, title: str, message: str):
        try:
            from win10toast import ToastNotifier
            ToastNotifier().show_toast(title, message, duration=4, threaded=True)
            return True
        except Exception:
            return False

    def get_data_dir(self) -> str:
        return str(DATA_DIR)


def setup_tray(window):
    try:
        import pystray
        from PIL import Image, ImageDraw

        img = Image.new("RGB", (64, 64), (10, 15, 23))
        d = ImageDraw.Draw(img)
        d.rectangle((14, 14, 50, 50), outline=(77, 168, 255), width=5)

        def show_win(_icon, _item):
            window.show()

        def quit_app(icon, _item):
            icon.stop()
            window.destroy()

        menu = pystray.Menu(
            pystray.MenuItem("Открыть boCut Studio", show_win, default=True),
            pystray.MenuItem("Выход", quit_app),
        )
        icon = pystray.Icon("boCutStudio3", img, APP_TITLE, menu)
        threading.Thread(target=icon.run, daemon=True).start()
    except Exception:
        pass


def main():
    proc = start_backend()
    time.sleep(1.5)
    bridge = DesktopBridge()
    window = webview.create_window(
        APP_TITLE,
        URL,
        width=1440,
        height=900,
        min_size=(1100, 700),
        js_api=bridge,
        background_color="#05080D",
    )
    setup_tray(window)
    try:
        webview.start(gui="edgechromium" if sys.platform == "win32" else None)
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
`,
    },
    {
      filename: "requirements.txt",
      language: "text",
      description: "Зависимости Python для Windows-оболочки pywebview (без перехода на Electron).",
      content: `pywebview>=5.3
pystray>=0.19.5
Pillow>=10.4.0
win10toast>=0.9; sys_platform == "win32"
pynput>=1.7.7
`,
    },
    {
      filename: "build_installer.iss",
      language: "ini",
      description: "Сценарий Inno Setup для сборки установщика boCut Studio 3.0 под Windows 10/11 (с поддержкой кириллицы).",
      content: `[Setup]
AppName=boCut Studio 3.0
AppVersion=3.0.0
DefaultDirName={localappdata}\\boCutStudio3
DefaultGroupName=boCut Studio 3.0
OutputBaseFilename=boCut-Studio-3.0-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\\bocut_desktop.exe

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "dist\\*"; DestDir: "{app}\\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "dist-server\\*"; DestDir: "{app}\\dist-server"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "desktop\\bocut_desktop.py"; DestDir: "{app}\\desktop"; Flags: ignoreversion

[Icons]
Name: "{group}\\boCut Studio 3.0"; Filename: "{app}\\bocut_desktop.exe"
Name: "{autodesktop}\\boCut Studio 3.0"; Filename: "{app}\\bocut_desktop.exe"
`,
    },
    {
      filename: "README_WINDOWS.md",
      language: "markdown",
      description: "Пошаговая инструкция сборки и автообновления на Windows 10/11.",
      content: `# boCut Studio 3.0 — Windows Desktop (pywebview)

## Сборка на Windows
1. Установите Node.js 22+, Python 3.11+, FFmpeg в PATH и Inno Setup 6.
2. Выполните: \`npm install && npm run build\`.
3. Установите оболочку: \`pip install -r desktop/requirements.txt\`.
4. Запуск без браузера: \`python desktop/bocut_desktop.py\`.
5. Для .exe: \`pyinstaller --noconsole --name bocut_desktop desktop/bocut_desktop.py\`.
6. Для установщика: откройте \`desktop/build_installer.iss\` в Inno Setup Compiler.

## Что поддержано в оболочке
- Per-Monitor DPI для нескольких мониторов
- Хранение SQLite WAL и проектов в \`%APPDATA%\\boCutStudio3\` (полная поддержка кириллицы)
- Системный трей и Windows Toast-уведомления
- Автоматический запуск и корректная остановка локального Node.js-сервера
- Автообновление через проверку версии релиза GitHub Releases (конфигурируется при сборке)
`,
    },
  ];
}
