@echo off
rem Ticket_AUTO PC build (Electron) -- creates release\Ticket_AUTO-Setup-<version>.exe (installer)
rem 1) backend: scripts\build\build_windows.ps1 + ticket_backend.spec (venv, deps, tests, PyInstaller)
rem 2) Electron: npm run dist (copies dist\ticket_backend into resources\backend)
rem Options are passed to step 1 (e.g. -SkipTests, -SkipDependencyInstall).
rem Legacy Flet build for rollback: build_pc_flet.bat
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\build\build_windows.ps1" -SpecPath "build_support\specs\ticket_backend.spec" %*
if errorlevel 1 goto fail

rem app icon (desktop\build-resources\icon.ico) is regenerated from Resources\images\magical_play_logo.png
".venv\Scripts\python.exe" "scripts\build\make_app_icons.py"
if errorlevel 1 goto fail

cd /d "%~dp0desktop"
if not exist node_modules (
    call npm ci
    if errorlevel 1 goto fail
)
rem remove installers from earlier versions so step 4 copies only this build's installer
del /q "dist\Ticket_AUTO-Setup-*.exe" "dist\Ticket_AUTO-Setup-*.exe.blockmap" 2>nul
call npm run dist
if errorlevel 1 goto fail
cd /d "%~dp0"
if not exist "desktop\dist\win-unpacked\Ticket_AUTO.exe" goto fail
if not exist "desktop\dist\win-unpacked\resources\backend\ticket_backend.exe" goto fail
rem pyzbar(libzbar-64.dll) needs the VC++ 2013 runtime. PyInstaller copies MSVCR120.dll only when the build PC has it in System32;
rem without it, QR decoding fails on field PCs that lack the runtime, while self-check on this PC can still pass via System32.
if not exist "desktop\dist\win-unpacked\resources\backend\MSVCR120.dll" (
    echo [FAIL] MSVCR120.dll missing from backend bundle. Install Visual C++ 2013 Redistributable x64 on this build PC and rebuild.
    goto fail
)
rem 3) packaged self-check: QR, camera, Excel, printer, audio, browser, LAN server inside the built backend
rem self-check writes into a throwaway data dir, never the operator's %APPDATA%\Ticket_AUTO
set "TICKET_AUTO_DATA_DIR=%~dp0desktop\dist\selfcheck-data"
"desktop\dist\win-unpacked\resources\backend\ticket_backend.exe" --self-check --out "desktop\dist\selfcheck-backend.json"
set "SELFCHECK_RESULT=%errorlevel%"
set "TICKET_AUTO_DATA_DIR="
if not "%SELFCHECK_RESULT%"=="0" goto fail
rem 4) deliverable: only the installer goes to release\ (older installers there are replaced)
if not exist "release" mkdir "release"
del /q "release\Ticket_AUTO-Setup-*.exe" 2>nul
copy /y "desktop\dist\Ticket_AUTO-Setup-*.exe" "release\" >nul
if errorlevel 1 goto fail
rem Explorer keeps the old icon of an overwritten exe in memory; tell it to reload (failure is not fatal)
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\build\refresh_shell_icon.ps1" -Path "desktop\dist\win-unpacked\Ticket_AUTO.exe"
for %%F in ("release\Ticket_AUTO-Setup-*.exe") do echo [OK] PC installer: %%~fF
exit /b 0

:fail
cd /d "%~dp0"
echo [FAIL] PC build failed
exit /b 1
