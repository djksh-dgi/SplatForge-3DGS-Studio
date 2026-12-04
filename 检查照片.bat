@echo off
rem ===================================================================
rem  Check a scene's photo folder BEFORE running the rebuild.
rem  Double-click it, or drag a scene folder onto it.
rem ===================================================================
setlocal
set "SCENE=%~1"

if not "%SCENE%"=="" goto run

echo.
echo Scenes found in D:\3DGS\data :
for /d %%d in ("D:\3DGS\data\*") do echo    %%~nxd
echo.
set /p "SCENE=Type the scene name and press Enter: "

if "%SCENE%"=="" (
  echo No scene name given.
  pause
  exit /b 1
)

:run
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\3DGS\scripts\check_photos.ps1" -Scene "%SCENE%"
echo.
pause
