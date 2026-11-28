@echo off
rem Ticket_AUTO legacy Flet build (rollback only) -- creates dist\Ticket_AUTO_flat\
rem Runs scripts\build\build_windows.ps1 (venv + deps + tests + PyInstaller)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\build\build_windows.ps1" %*
if errorlevel 1 (
    echo [FAIL] Flet build failed
    exit /b 1
)
echo [OK] Flet build done: dist\Ticket_AUTO_flat\Ticket_AUTO_flat.exe
