@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

title boCut Studio 3.0 — Сборка EXE для Windows
cd /d "%~dp0"

echo ==================================================
echo   boCut Studio 3.0 — Автоматическая сборка EXE
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] Не найден Node.js! Установите Node.js 22+ с https://nodejs.org/
  pause
  exit /b 1
)

where python >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] Не найден Python! Установите Python 3.11+ с https://python.org/ ^(с галочкой Add to PATH^)
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [ПРЕДУПРЕЖДЕНИЕ] FFmpeg не найден в PATH.
  echo Для анализа и экспорта видео установите FFmpeg: winget install Gyan.FFmpeg
  echo.
)

echo [1/5] Установка Node.js зависимостей...
call npm install
if errorlevel 1 (
  echo [ОШИБКА] Ошибка npm install
  pause
  exit /b 1
)

echo.
echo [2/5] Сборка frontend ^(dist/^) и backend ^(dist-server/server.mjs^)...
call npm run build
if errorlevel 1 (
  echo [ОШИБКА] Ошибка npm run build
  pause
  exit /b 1
)

echo.
echo [3/5] Подготовка изолированного Python-окружения ^(build\venv^) и установка пакетов...
set "VENV_DIR=build\venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "PYTHONNOUSERSITE=1"

if not exist "%VENV_PY%" (
  python -m venv "%VENV_DIR%"
  if errorlevel 1 (
    echo [ОШИБКА] Не удалось создать виртуальное окружение Python ^(build\venv^)
    pause
    exit /b 1
  )
)

"%VENV_PY%" -m pip install --disable-pip-version-check -r desktop\requirements.txt pyinstaller
if errorlevel 1 (
  echo [ОШИБКА] Не удалось установить Python-пакеты
  echo Проверьте интернет-соединение. Если включён SOCKS-прокси или VPN, временно отключите его.
  pause
  exit /b 1
)

echo.
echo [4/5] Компиляция boCutStudio3.exe через PyInstaller...
if exist build\pyinstaller rmdir /s /q build\pyinstaller
if exist release rmdir /s /q release
mkdir release

"%VENV_PY%" -m PyInstaller --noconfirm --clean --onefile --noconsole --name boCutStudio3 --distpath release --workpath build\pyinstaller desktop\bocut_desktop.py
if errorlevel 1 (
  echo [ОШИБКА] Ошибка сборки PyInstaller
  pause
  exit /b 1
)

echo.
echo [5/5] Подготовка готовой папки release\ ^(dist, dist-server, node_modules^)...
xcopy /E /I /Y dist release\dist >nul
xcopy /E /I /Y dist-server release\dist-server >nul
copy /Y package.json release\package.json >nul
if exist package-lock.json copy /Y package-lock.json release\package-lock.json >nul

pushd release
call npm install --omit=dev --ignore-scripts
set NPM_ERR=%errorlevel%
popd
if not "%NPM_ERR%"=="0" (
  echo [ОШИБКА] Не удалось установить runtime-зависимости в release\
  pause
  exit /b 1
)

echo.
echo ==================================================
echo   ГОТОВО! EXE собран: release\boCutStudio3.exe
echo   Запускайте release\boCutStudio3.exe двойным кликом
echo   ^(папку release\ можно переносить целиком^)
echo ==================================================

if exist "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" (
  echo.
  echo Найден Inno Setup 6 — собираем установщик...
  "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" desktop\build_installer.iss
  if not errorlevel 1 (
    echo Установщик готов: release-installer\boCut-Studio-3.0-Setup.exe
  )
) else (
  echo.
  echo Для создания установщика Setup.exe установите Inno Setup 6:
  echo   winget install JRSoftware.InnoSetup
  echo и запустите build_exe.bat ещё раз.
)

echo.
pause
