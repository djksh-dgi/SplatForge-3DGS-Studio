@echo off
setlocal
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "BRUSH=%ROOT%\tools\brush\brush_app.exe"
set "SCENE=%~1"
set "STEPS=%~2"

if "%SCENE%"=="" (
  echo Usage: brush_run.bat ^<scene_name^> [total_steps]
  echo Example: brush_run.bat cup 30000
  exit /b 1
)
if "%STEPS%"=="" set "STEPS=30000"

set "PROJ=%ROOT%\data\%SCENE%"
set "OUT=%ROOT%\output\%SCENE%"
if not exist "%OUT%" mkdir "%OUT%"

if not exist "%PROJ%\sparse\0" (
  echo [ERROR] No COLMAP model at %PROJ%\sparse\0
  echo Run colmap_run.bat %SCENE% first.
  exit /b 1
)

rem Export ~6 checkpoints regardless of run length, so short runs still produce a file
set /a EXPORT_EVERY=%STEPS%/6
if %EXPORT_EVERY% LSS 500 set EXPORT_EVERY=500

echo.
echo Training "%SCENE%" for %STEPS% steps on the AMD GPU ...
echo Exporting every %EXPORT_EVERY% steps to: %OUT%
echo.
set RUST_LOG=info
"%BRUSH%" "%PROJ%" ^
  --total-steps %STEPS% ^
  --export-path "%OUT%" ^
  --export-every %EXPORT_EVERY% ^
  --eval-split-every 8 ^
  --eval-every 1000
if errorlevel 1 goto fail

echo.
echo ============================================
echo  [OK] Training finished.
echo ============================================
dir /b "%OUT%\*.ply"
echo.
echo Views: open https://superspl.at/editor and drag a .ply file in.
exit /b 0

:fail
echo.
echo [FAIL] Brush returned an error. Scroll up for details.
exit /b 1
