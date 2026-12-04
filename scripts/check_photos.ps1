param([string]$Scene)

# Pre-flight check for a scene's photo folder.
# Catches the mistakes that silently ruin a COLMAP run.

$projectRoot = Split-Path -Parent $PSScriptRoot
$root = Join-Path $projectRoot 'data'
if ([string]::IsNullOrWhiteSpace($Scene)) {
    Write-Output 'Usage: check_photos.ps1 -Scene <name>'
    exit 1
}

$sceneDir = Join-Path $root $Scene
$imgDir   = Join-Path $sceneDir 'images'

Write-Output ("Scene:  " + $sceneDir)
Write-Output ("Photos: " + $imgDir)
Write-Output '--------------------------------------------------'

$problems = 0
$warnings = 0

if (-not (Test-Path $sceneDir)) {
    Write-Output "[FAIL] Scene folder does not exist."
    exit 1
}
if (-not (Test-Path $imgDir)) {
    Write-Output "[FAIL] No 'images' subfolder. Expected photos in: $imgDir"
    $loose = Get-ChildItem $sceneDir -File | Where-Object { $_.Extension -match '^\.(jpg|jpeg|png)$' }
    if ($loose.Count -gt 0) {
        Write-Output ("       Found " + $loose.Count + " photos directly in the scene folder instead.")
        Write-Output "       Move them into the 'images' subfolder."
    }
    exit 1
}

$direct = @(Get-ChildItem $imgDir -File -ErrorAction SilentlyContinue)
$all    = @(Get-ChildItem $imgDir -Recurse -File -ErrorAction SilentlyContinue)

# 1) nesting: photos buried in subfolders
if ($all.Count -gt $direct.Count) {
    Write-Output ("[WARN] " + ($all.Count - $direct.Count) + " files are inside subfolders of 'images'.")
    Write-Output "       COLMAP can read them, but flatten them to be safe:"
    Write-Output "       photos must sit directly in the 'images' folder."
    $warnings++
}

# 2) extensions
$byExt = $direct | Group-Object { $_.Extension.ToLower() } | Sort-Object Count -Descending
$good = 0
foreach ($g in $byExt) {
    $mark = ''
    if ($g.Name -in @('.jpg','.jpeg','.png')) { $good += $g.Count }
    elseif ($g.Name -eq '.heic') { $mark = '  <-- iPhone HEIC, COLMAP usually CANNOT read this'; $problems++ }
    elseif ($g.Name -eq '') { $mark = '  <-- no extension'; $problems++ }
    else { $mark = '  <-- unsupported'; $problems++ }
    Write-Output ("       {0,4} x {1}{2}" -f $g.Count, $g.Name, $mark)
}

if ($good -eq 0) {
    Write-Output "[FAIL] No jpg/jpeg/png photos found directly in 'images'."
    exit 1
}

# 3) count
if ($good -lt 30) {
    Write-Output ("[WARN] Only " + $good + " usable photos. 30 is the bare minimum,")
    Write-Output "       60-150 gives much better results. More overlap is better."
    $warnings++
} else {
    Write-Output ("[ OK ] " + $good + " usable photos.")
}

# 4) filename hazards: non-ASCII and spaces
$badNames = @($direct | Where-Object { $_.Name -match '[^\x20-\x7E]' -or $_.Name -match ' ' })
if ($badNames.Count -gt 0) {
    Write-Output ("[WARN] " + $badNames.Count + " filenames contain Chinese characters or spaces:")
    $badNames | Select-Object -First 5 | ForEach-Object { Write-Output ("       " + $_.Name) }
    if ($badNames.Count -gt 5) { Write-Output "       ..." }
    Write-Output "       Rename to plain ASCII (e.g. IMG_0001.jpg) to avoid trouble."
    $warnings++
}

# 5) existing leftovers
if (Test-Path (Join-Path $sceneDir 'sparse')) {
    Write-Output "[NOTE] This scene already has a 'sparse' folder; the rebuild will overwrite it."
}
if (Test-Path (Join-Path $sceneDir 'database.db')) {
    Write-Output "[NOTE] An old database.db exists; the rebuild will delete and recreate it."
}

Write-Output '--------------------------------------------------'
if ($problems -gt 0) {
    Write-Output ("[FAIL] " + $problems + " blocking problem(s). Fix them before running the rebuild.")
    exit 1
} elseif ($warnings -gt 0) {
    Write-Output ("[WARN] " + $warnings + " warning(s). It will probably work, but better to fix first.")
    exit 0
} else {
    Write-Output "[ OK ] Looks good. You can run the rebuild now."
    exit 0
}
