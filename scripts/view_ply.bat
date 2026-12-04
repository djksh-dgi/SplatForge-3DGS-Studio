@echo off
setlocal
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "BRUSH=%ROOT%\tools\brush\brush_app.exe"

rem Usage 1: view_ply.bat <file.ply>
rem Usage 2: drag a .ply file onto this .bat in Explorer

if "%~1"=="" (
  echo Usage: view_ply.bat ^<file.ply^>
  echo Tip: you can also drag a .ply file onto this .bat.
  echo.
  echo Available results:
  dir /b /s "%ROOT%\output\*.ply" 2>nul
  exit /b 1
)

if not exist "%~1" (
  echo [ERROR] File not found: %~1
  exit /b 1
)

echo Opening %~nx1 in Brush viewer (local, nothing uploaded) ...
rem --with-viewer is REQUIRED; without it Brush loads the ply then exits silently
start "" "%BRUSH%" "%~1" --with-viewer
