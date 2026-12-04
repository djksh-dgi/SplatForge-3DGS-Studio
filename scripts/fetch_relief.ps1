# Downloads only the 'relief' scene from the HF mirror (used as a pipeline smoke test)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$datasetId = 'alexmkwizu/colmap-testing-dataset'
$mirror    = 'https://hf-mirror.com'
$projectRoot = Split-Path -Parent $PSScriptRoot
$destRoot  = Join-Path $projectRoot '_downloads\relief_raw'

$tree  = Invoke-RestMethod -Uri "$mirror/api/datasets/$datasetId/tree/main?recursive=true"
$files = $tree | Where-Object { $_.path -like 'relief/*' -and $_.type -eq 'file' }
Write-Output ("Files to fetch: " + $files.Count)

$ok = 0
foreach ($f in $files) {
    $rel = $f.path -replace '^relief/', ''
    $out = Join-Path $destRoot $rel
    $outDir = Split-Path $out -Parent
    if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }

    if ((Test-Path $out) -and ((Get-Item $out).Length -eq $f.size)) { $ok++; continue }

    $url = "$mirror/datasets/$datasetId/resolve/main/$($f.path)"
    Write-Output ("GET " + $rel)
    & curl.exe -L -s --retry 3 --max-time 600 -o $out $url
    if ($LASTEXITCODE -ne 0) { Write-Output ("  FAILED " + $rel) }
    else { $ok++ }
}
Write-Output ("DONE ok=" + $ok + "/" + $files.Count)
