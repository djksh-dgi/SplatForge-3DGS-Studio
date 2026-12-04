@echo off
setlocal
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "SCENE=%~1"
set "STEPS=%~2"

if "%SCENE%"=="" (
  echo Usage: run_all.bat ^<scene_name^> [total_steps]
  echo Example: run_all.bat cup
  echo Photos go in: %ROOT%\data\^<scene_name^>\images\
  exit /b 1
)

call "%ROOT%\scripts\colmap_run.bat" "%SCENE%"
if errorlevel 1 (
  echo.
  echo Aborted: COLMAP stage failed.
  exit /b 1
)

call "%ROOT%\scripts\brush_run.bat" "%SCENE%" "%STEPS%"
if errorlevel 1 (
  echo.
  echo Aborted: Brush stage failed.
  exit /b 1
)

echo.
echo All done. Result: %ROOT%\output\%SCENE%\
exit /b 0
