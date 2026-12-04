# Creates a downscaled copy of the relief scene for fast CPU SIFT / COLMAP.
# Source images are 6048x4032; 1600px on the long edge is plenty for a 3DGS test.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$projectRoot = Split-Path -Parent $PSScriptRoot
$src = Join-Path $projectRoot '_downloads\relief_raw\images'
$dst = Join-Path $projectRoot 'data\relief_small\images'
$maxEdge = 1600

if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Force -Path $dst | Out-Null }

$files = Get-ChildItem $src -Recurse -File | Where-Object { $_.Extension -match '^\.(jpg|jpeg)$' }
Write-Output ("Found " + $files.Count + " source images")

foreach ($f in $files) {
    $out = Join-Path $dst $f.Name
    if (Test-Path $out) { continue }

    $img = [System.Drawing.Image]::FromFile($f.FullName)
    try {
        $scale = [Math]::Min(1.0, $maxEdge / [Math]::Max($img.Width, $img.Height))
        $w = [int][Math]::Round($img.Width * $scale)
        $h = [int][Math]::Round($img.Height * $scale)

        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.DrawImage($img, 0, 0, $w, $h)
        } finally { $g.Dispose() }

        $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        $bmp.Dispose()
        Write-Output ("  {0} -> {1}x{2}" -f $f.Name, $w, $h)
    } finally { $img.Dispose() }
}

Write-Output ("DONE " + (Get-ChildItem $dst -File).Count + " images in " + $dst)
