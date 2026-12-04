@echo off
rem ===================================================================
rem  SplatForge 3DGS Studio - Double-click to open GUI workspace
rem ===================================================================
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH.
  pause
  exit /b 1
)

node "%~dp0studio\launch.mjs"
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start 3DGS Studio.
  pause
  exit /b 1
)
exit /b 0
