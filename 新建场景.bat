@echo off
rem ===================================================================
rem  Create a new empty scene folder (data\NAME\images) and open it.
rem  Run it once per new object you want to reconstruct.
rem ===================================================================
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\3DGS\scripts\new_scene.ps1"
echo.
pause
