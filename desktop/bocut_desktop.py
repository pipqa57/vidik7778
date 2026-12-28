import os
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
