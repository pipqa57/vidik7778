@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo [1/3] Тесты (без ключей и сети)...
dotnet run --project tests\MemLab.Tests\MemLab.Tests.csproj -c Release
if errorlevel 1 (
  echo Тесты упали. Публикация остановлена.
  exit /b 1
)

echo [2/3] Публикация Release для Windows x64 (нужен .NET 8 Runtime или используйте self-contained)...
if not exist artifacts\publish mkdir artifacts\publish
dotnet publish src\MemLab.App\MemLab.App.csproj -c Release -r win-x64 --self-contained false -o artifacts\publish\win-x64
if errorlevel 1 (
  echo Публикация упала.
  exit /b 1
)

echo [3/3] Упаковка ZIP...
powershell -NoProfile -Command "Compress-Archive -Path 'artifacts\publish\win-x64\*' -DestinationPath 'artifacts\MemLab-win-x64.zip' -Force"
if errorlevel 1 exit /b 1

echo Готово: artifacts\MemLab-win-x64.zip
echo Запуск: artifacts\publish\win-x64\MemLab.exe
endlocal
