# Shows a file picker and prints the chosen .ply path.
# Kept in its own file because the filter string contains '|',
# which cmd.exe would treat as a pipe if inlined into a for /f loop.
Add-Type -AssemblyName System.Windows.Forms

$projectRoot = Split-Path -Parent $PSScriptRoot
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title            = 'Pick a Gaussian splat'
$d.InitialDirectory = Join-Path $projectRoot 'output'
$d.Filter           = 'Gaussian splat (*.ply)|*.ply|All files (*.*)|*.*'

if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $d.FileName
}
