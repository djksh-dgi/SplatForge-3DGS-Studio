@echo off
rem ===================================================================
rem  Create a new empty scene folder (data\NAME\images) and open it.
rem  Run it once per new object you want to reconstruct.
rem ===================================================================
setlocal
for %%I in ("%~dp0.") do set "ROOT=%%~fI"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\new_scene.ps1"
echo.
pause
