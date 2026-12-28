#Requires -Version 7.0
#Requires -RunAsAdministrator
param([Parameter(Mandatory)][ValidateSet('signed','unsigned')][string]$Mode)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$version = (Get-Content -LiteralPath "$PSScriptRoot/../package.json" -Raw | ConvertFrom-Json).version
$root = Join-Path $PSScriptRoot '../release'
$suffix = ''
if ($Mode -eq 'unsigned') {
    $root = Join-Path $root 'unsigned'
    $suffix = '-unsigned'
}
$installer = Join-Path $root "Plane-Desktop-$version-x64$suffix.exe"
$app = Join-Path $root 'win-unpacked'
$targets = @($installer, (Join-Path $app 'Plane Desktop.exe'), (Join-Path $app 'resources/client/whisper/whisper-cli.exe'))
function Assert-Protection {
    $status = Get-MpComputerStatus
    if (!$status.AMServiceEnabled -or !$status.AntivirusEnabled -or !$status.RealTimeProtectionEnabled -or
        $status.DefenderSignaturesOutOfDate -or !$status.AntivirusSignatureVersion) {
        throw 'Defender no está activo y actualizado. Análisis no válido.'
    }
    Write-Host "Microsoft Defender: $($status.AntivirusSignatureVersion)"
}
Assert-Protection
$scanner = Join-Path $env:ProgramFiles 'Windows Defender/MpCmdRun.exe'
if (!(Test-Path -LiteralPath $scanner -PathType Leaf)) { throw 'No se encontró MpCmdRun.exe.' }
$started = Get-Date
$before = Get-FileHash -LiteralPath $targets -Algorithm SHA256
foreach ($path in @($installer, $app)) {
    & $scanner -Scan -ScanType 3 -File $path
    if ($LASTEXITCODE -ne 0) { throw "Defender no completó la comprobación: $LASTEXITCODE" }
}
# El código 0 también puede indicar que se corrigió una amenaza.
if (@(Get-MpThreatDetection | Where-Object { $_.InitialDetectionTime -ge $started -or $_.LastThreatStatusChangeTime -ge $started }).Count) {
    throw 'Detección durante la prueba. Detener la entrega y revisar el historial de protección.'
}
Assert-Protection
foreach ($entry in $before) {
    if ((Get-FileHash -LiteralPath $entry.Path -Algorithm SHA256).Hash -ne $entry.Hash) {
        throw 'Ha cambiado un binario durante el análisis.'
    }
}
Write-Host "Análisis sin detecciones nuevas. SHA256 NSIS: $($before[0].Hash)"
