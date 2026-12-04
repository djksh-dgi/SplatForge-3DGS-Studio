param([string]$Name, [switch]$NoOpen)

# Creates a new empty scene folder: <project>\data\<Name>\images
# Validates the name so it cannot break COLMAP.

$projectRoot = Split-Path -Parent $PSScriptRoot
$root = Join-Path $projectRoot 'data'

Write-Output ''
Write-Output 'Existing scenes:'
$existing = @(Get-ChildItem $root -Directory -ErrorAction SilentlyContinue)
if ($existing.Count -eq 0) { Write-Output '   (none)' }
else { $existing | ForEach-Object { Write-Output ('   ' + $_.Name) } }
Write-Output ''

$proceed = $false
$clean = $false

if (-not [string]::IsNullOrWhiteSpace($Name)) {
    $clean = $true
} else {
    $Name = Read-Host 'New scene name (English letters, digits, underscore)'
    $clean = $true
}

if ([string]::IsNullOrWhiteSpace($Name)) {
    Write-Output 'Cancelled: no name given.'
    exit 1
}

$Name = $Name.Trim()

if ($Name -notmatch '\A[A-Za-z0-9_-]+\z') {
    Write-Output ("[ERROR] '{0}' is not a usable name." -f $Name)
    Write-Output '        Use only A-Z a-z 0-9 _ -'
    Write-Output '        Chinese characters and spaces will break COLMAP.'
    exit 1
}

$scene = Join-Path $root $Name
if (Test-Path $scene) {
    Write-Output ("[ERROR] Scene '{0}' already exists." -f $Name)
    Write-Output ('        ' + $scene)
    Write-Output '        Put photos into its images folder, or choose another name.'
    exit 1
}

$img = Join-Path $scene 'images'
New-Item -ItemType Directory -Force -Path $img | Out-Null

if (-not (Test-Path $img)) {
    Write-Output ('[ERROR] Could not create ' + $img)
    exit 1
}

Write-Output ''
Write-Output ('Created: ' + $img)
Write-Output ''
Write-Output 'Next:'
Write-Output '   1. copy your photos into that folder (flat, no subfolders)'
Write-Output ('   2. double-click 检查照片.bat  and type: ' + $Name)
Write-Output ('   3. double-click 跑重建.bat    and type: ' + $Name)
Write-Output ''

if (-not $NoOpen) { Start-Process explorer.exe $img }
exit 0
