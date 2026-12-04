@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting Catstella Developer Workbench on http://127.0.0.1:48751 ...
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://127.0.0.1:48751"
node tools\workbench\server.cjs
if errorlevel 1 (
  echo.
  echo Workbench exited with an error. Press any key to close.
  pause >nul
)
