@echo off
chcp 65001 >nul
cd /d "%~dp0.."

if not exist "dist-server\server.mjs" (
  echo Сначала выполните npm run build или запустите build_exe.bat в корне проекта.
  pause
  exit /b 1
)

if exist "build\venv\Scripts\python.exe" (
  "build\venv\Scripts\python.exe" desktop\bocut_desktop.py
) else (
  python desktop\bocut_desktop.py
)
pause
