@echo off
rem ===================================================================
rem  Step 1 of the pipeline: photos -> camera poses (COLMAP SfM).
rem  Usage:  colmap_run.bat <scene> [exh^|seq]
rem  Matcher is picked automatically by photo count when omitted:
rem    <= 60 photos -> exhaustive (most robust)
rem    >  60 photos -> sequential + loop detection (much faster)
rem ===================================================================
setlocal
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "COLMAP=%ROOT%\tools\colmap\bin\colmap.exe"
set "SCENE=%~1"
set "MATCHER=%~2"

if "%SCENE%"=="" (
  echo Usage: colmap_run.bat ^<scene_name^> [exh^|seq]
  echo Example: colmap_run.bat cup
  echo Photos must be in: %ROOT%\data\^<scene_name^>\images\
  exit /b 1
)

set "PROJ=%ROOT%\data\%SCENE%"
if not exist "%PROJ%\images" (
  echo [ERROR] Image folder not found: %PROJ%\images
  exit /b 1
)

rem ---------- count photos ----------
set "NIMG=0"
for /f "usebackq delims=" %%c in (`powershell -NoProfile -Command "(Get-ChildItem -LiteralPath '%PROJ%\images' -File -ErrorAction SilentlyContinue).Count"`) do set "NIMG=%%c"
if "%NIMG%"=="0" (
  echo [ERROR] No image files in %PROJ%\images
  exit /b 1
)
echo Scene "%SCENE%": %NIMG% files in images\

rem ---------- pick matcher ----------
if "%MATCHER%"=="" (
  if %NIMG% GTR 60 (
    set "MATCHER=seq"
  ) else (
    set "MATCHER=exh"
  )
)

if exist "%PROJ%\sparse" rmdir /s /q "%PROJ%\sparse"
if exist "%PROJ%\database.db" del /q "%PROJ%\database.db"

rem NOTE: thread count is capped deliberately. With 16 GB RAM and 12 MP phone
rem photos, letting COLMAP use all 16 threads makes each worker hold a full-size
rem image in memory, the box runs out of RAM, workers get killed, and COLMAP
rem finishes "successfully" with an EMPTY database (0 images, 0 matches).
rem 4 threads is safe here and still does 50 photos in under a minute.
set "THREADS=4"

echo.
echo [1/3] Extracting SIFT features (CPU mode, %THREADS% threads) ...
"%COLMAP%" feature_extractor --database_path "%PROJ%\database.db" --image_path "%PROJ%\images" --ImageReader.single_camera 1 --FeatureExtraction.use_gpu 0 --FeatureExtraction.num_threads %THREADS%
if errorlevel 1 goto fail

echo.
if /i "%MATCHER%"=="seq" (
  echo [2/3] Sequential matching, overlap 15, loop detection ON ...
  "%COLMAP%" sequential_matcher --database_path "%PROJ%\database.db" --FeatureMatching.use_gpu 0 --FeatureMatching.num_threads %THREADS% --SequentialMatching.overlap 15 --SequentialMatching.loop_detection 1
) else (
  echo [2/3] Exhaustive matching ...
  "%COLMAP%" exhaustive_matcher --database_path "%PROJ%\database.db" --FeatureMatching.use_gpu 0 --FeatureMatching.num_threads %THREADS%
)
if errorlevel 1 goto fail

echo.
echo [3/3] Incremental SfM (mapper) ...
mkdir "%PROJ%\sparse" 2>nul
"%COLMAP%" mapper --database_path "%PROJ%\database.db" --image_path "%PROJ%\images" --output_path "%PROJ%\sparse"
if errorlevel 1 goto fail

echo.
echo ============================================
echo  [OK] COLMAP finished.
echo ============================================
"%COLMAP%" model_analyzer --path "%PROJ%\sparse\0"
echo.
echo Check: "Registered images" should be close to %NIMG%.
echo If only a few images registered, redo the photos
echo with more overlap, no blur, no reflective surfaces.
exit /b 0

:fail
echo.
echo [FAIL] COLMAP returned an error. Scroll up for details.
exit /b 1
