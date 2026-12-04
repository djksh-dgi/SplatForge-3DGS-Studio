@echo off
rem ===================================================================
rem  Two ways to use this file:
rem    1) Double-click it: a file picker appears, choose a .ply
rem    2) Drag a .ply file onto it: opens that file directly
rem ===================================================================
setlocal
for %%I in ("%~dp0.") do set "ROOT=%%~fI"
set "BRUSH=%ROOT%\tools\brush\brush_app.exe"

if not exist "%BRUSH%" (
  echo [ERROR] Brush not found at %BRUSH%
  pause
  exit /b 1
)

set "PLY=%~1"

if "%PLY%"=="" (
  for /f "usebackq delims=" %%i in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\pick_ply.ps1"`) do set "PLY=%%i"
)

if "%PLY%"=="" (
  echo.
  echo Nothing selected. Available results:
  echo.
  dir /b /s "%ROOT%\output\*.ply" 2>nul
  echo.
  echo You can also drag any .ply file onto this .bat.
  pause
  exit /b 0
)

echo Opening:
echo   %PLY%
start "" "%BRUSH%" "%PLY%" --with-viewer
exit /b 0
