# boCut Studio 3.0 — Сборка EXE для Windows (1 клик)

## Требования (один раз установить на Windows)
- **Node.js 22+**: https://nodejs.org/ (или `winget install OpenJS.NodeJS.LTS`)
- **Python 3.11+**: https://python.org/ (обязательно с галочкой **Add python.exe to PATH**)
- **FFmpeg**: `winget install Gyan.FFmpeg`
- *(необязательно, для Setup.exe)* **Inno Setup 6**: `winget install JRSoftware.InnoSetup`

## Сборка EXE
Просто дважды кликните по файлу **`build_exe.bat`** в корне проекта!

Скрипт сам сделает всё:
1. Установит зависимости Node.js (`npm install`).
2. Соберёт frontend (`dist/`) и backend (`dist-server/server.mjs`).
3. Установит `pywebview`, `pystray`, `Pillow`, `win10toast` и `PyInstaller`.
4. Скомпилирует **`release\boCutStudio3.exe`**.
5. Подготовит автономную папку **`release\`** (вместе с `dist`, `dist-server` и runtime `node_modules`).
6. Если установлен Inno Setup 6 — автоматически соберёт установщик **`release-installer\boCut-Studio-3.0-Setup.exe`**.

## Запуск
- Готовое приложение: **`release\boCutStudio3.exe`** (переносите всю папку `release\` целиком).
- Быстрый запуск без пересборки EXE: **`desktop\run_desktop.bat`**.
- Данные проектов и база SQLite WAL сохраняются в `%APPDATA%\boCutStudio3` (кириллица в путях поддерживается).
