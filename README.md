# boCut Studio 3.0 — Autonomous Creator Engine

Полнофункциональная студия интеллектуального видеопроизводства (React 18, TypeScript, Tailwind CSS v4, Express 5, SQLite WAL, FFmpeg, SSE, `@google/genai`, оболочка Windows `pywebview`).

## Основные разделы (23 модуля)
- **Автономия 3.0**: Autonomous AI Director (12 этапов, 4 уровня самостоятельности), Content Factory, Creator Workflows, Gaming Intelligence.
- **Производство**: Главная, Новый проект, AI-генератор (10 режимов + A/B), AI-анализ, Найденные моменты (обложки, чат-лог, дубли/паузы).
- **Монтаж**: Видеоредактор, Студия субтитров (`.srt`/`.vtt`/`.ass`), Эффекты и аудиостудия (`afftdn`, EQ, компрессор, лимитер, `loudnorm`), Creator Lab (26 инструментов).
- **Активы**: Шаблоны, Бренд-кит, Медиатека.
- **Выпуск**: Центр публикаций (YT Shorts, TikTok, Reels, YouTube), Batch-студия, Экспорт (`480p`–`4K`, `custom`, `24–60` FPS, H.264/HEVC/AV1, AAC/Opus), Проекты (избранное, архив, дублирование, ревизии, JSON-бэкап), Радар стримеров, Видеодвижок и Windows Desktop, Настройки.

## Быстрый запуск (Linux / macOS / Windows)
Требуются: Node.js 22+ и FFmpeg в `PATH`.

```bash
npm install
cp .env.example .env   # при необходимости задайте серверные ключи
npm run dev            # http://localhost:3000
```

## Сборка и тесты
```bash
npm run lint           # TypeScript проверка
npm run build          # Сборка frontend (dist/) и backend (dist-server/server.mjs)
npm start              # Production-запуск
node tests/studio30.test.mjs  # Сквозные E2E-тесты (с работающим сервером на :3000)
```

## Сборка Windows-приложения (`pywebview` + Inno Setup)
Исходники находятся в папке `desktop/`:
- `desktop/bocut_desktop.py` — нативное окно, системный трей, DPI, UTF-8 кириллица, автозапуск backend.
- `desktop/requirements.txt` — Python-зависимости.
- `desktop/build_installer.iss` — установщик Inno Setup.
- `desktop/README_WINDOWS.md` — подробная инструкция.

## Структура проекта
- `server.ts`, `server/` — Express 5 API (`/api`, `/api/studio`, `/api/v3`), SQLite WAL (`db.ts`, `db25.ts`, `db30.ts`), FFmpeg, GPU smoke-test, AI Director, мультимодальный анализ, 26 Creator Lab инструментов.
- `src/` — React + TypeScript интерфейс (`App.tsx`, `views/`, `components/`, `lib/`, `types/`).
- `desktop/` — Windows desktop-оболочка (`pywebview`).
- `tests/` — автотесты `studio30.test.mjs`.
