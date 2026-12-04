@echo off
rem ===================================================================
rem  Double-click to rebuild a scene.
rem  Photos must already be in:  D:\3DGS\data\NAME\images\
rem  You can also drag a scene folder onto this file.
rem ===================================================================
setlocal
set "SCENE=%~1"

if not "%SCENE%"=="" goto run

echo.
echo Scenes found in D:\3DGS\data :
dir /b /ad "D:\3DGS\data" 2>nul
echo.
set /p "SCENE=Type the scene name and press Enter: "

if "%SCENE%"=="" (
  echo No scene name given, nothing to do.
  pause
  exit /b 1
)

:run
echo.
echo Building scene "%SCENE%" ...
call "D:\3DGS\scripts\run_all.bat" "%SCENE%"
echo.
echo Finished. Press any key to close this window.
pause >nul
exit /b 0
