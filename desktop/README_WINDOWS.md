# boCut Studio 3.0 — Windows Desktop (pywebview)

## Сборка на Windows
1. Установите Node.js 22+, Python 3.11+, FFmpeg в PATH и Inno Setup 6.
2. Выполните: `npm install && npm run build`.
3. Установите оболочку: `pip install -r desktop/requirements.txt`.
4. Запуск без браузера: `python desktop/bocut_desktop.py`.
5. Для .exe: `pyinstaller --noconsole --name bocut_desktop desktop/bocut_desktop.py`.
6. Для установщика: откройте `desktop/build_installer.iss` в Inno Setup Compiler.

## Что поддержано в оболочке
- Per-Monitor DPI для нескольких мониторов
- Хранение SQLite WAL и проектов в `%APPDATA%\boCutStudio3` (полная поддержка кириллицы)
- Системный трей и Windows Toast-уведомления
- Автоматический запуск и корректная остановка локального Node.js-сервера
- Автообновление через проверку версии релиза GitHub Releases (конфигурируется при сборке)
