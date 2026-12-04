@echo off
rem ===================================================================
rem  Open the COLMAP GUI for a finished scene:
rem  shows the sparse point cloud and the camera poses (frustums).
rem  Only lists folders that actually contain a reconstruction.
rem ===================================================================
setlocal
for %%I in ("%~dp0.") do set "ROOT=%%~fI"
set "COLMAP_HOME=%ROOT%\tools\colmap"
set "SCENE=%~1"

if not exist "%COLMAP_HOME%\bin\colmap.exe" (
  echo [ERROR] colmap.exe not found at %COLMAP_HOME%\bin
  pause
  exit /b 1
)

if not "%SCENE%"=="" goto run

echo.
echo Scenes with a finished reconstruction:
for /d %%d in ("%ROOT%\data\*") do if exist "%%~fd\sparse\0" echo    %%~nxd
echo.
set /p "SCENE=Type the scene name and press Enter: "

if "%SCENE%"=="" (
  echo No scene name given, nothing to do.
  pause
  exit /b 1
)

:run
set "PROJ=%ROOT%\data\%SCENE%"
if not exist "%PROJ%\sparse\0" (
  echo.
  echo [ERROR] No reconstruction found for "%SCENE%".
  echo.
  echo Folders that DO have one:
  for /d %%d in ("%ROOT%\data\*") do if exist "%%~fd\sparse\0" echo    %%~nxd
  echo.
  echo If the folder only has raw photos, run the rebuild step first.
  echo Otherwise check that you typed the name correctly.
  pause
  exit /b 1
)

rem Qt needs these, otherwise the GUI dies with "no Qt platform plugin"
set "PATH=%COLMAP_HOME%\bin;%PATH%"
set "QT_PLUGIN_PATH=%COLMAP_HOME%\plugins;%QT_PLUGIN_PATH%"

echo.
echo Opening COLMAP GUI for "%SCENE%" ...
echo.
echo   left drag   rotate
echo   right drag  pan
echo   wheel       zoom
echo.
start "" "%COLMAP_HOME%\bin\colmap.exe" gui --database_path "%PROJ%\database.db" --image_path "%PROJ%\images" --import_path "%PROJ%\sparse\0"
exit /b 0
