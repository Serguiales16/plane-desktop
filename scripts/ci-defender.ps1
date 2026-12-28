#Requires -Version 7.0
#Requires -RunAsAdministrator
param([switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Solo para la VM desechable de GitHub Actions.'
}
function Show-State($s) {
    Write-Host "Defender CI: mode=$($s.AMRunningMode) service=$($s.AMServiceEnabled) antivirus=$($s.AntivirusEnabled) realtime=$($s.RealTimeProtectionEnabled) outdated=$($s.DefenderSignaturesOutOfDate) signatures=$($s.AntivirusSignatureVersion) age=$($s.AntivirusSignatureAge)"
}
function CurrentSignatures($s) {
    return ($s.DefenderSignaturesOutOfDate -eq $false -and $s.AntivirusSignatureVersion -and
        $s.AntivirusSignatureAge -eq 0 -and $s.AntivirusSignatureLastUpdated -gt (Get-Date).AddDays(-1))
}
function Ready($s) {
    return ($s.AMServiceEnabled -and $s.AntivirusEnabled -and $s.RealTimeProtectionEnabled -and
        (CurrentSignatures $s))
}
$s = Get-MpComputerStatus
Show-State $s
if (!$VerifyOnly) {
    if (!$s.RealTimeProtectionEnabled) { Set-MpPreference -DisableRealtimeMonitoring $false }
    if (!(CurrentSignatures $s)) {
        try { Update-MpSignature -UpdateSource MMPC -ErrorAction Stop }
        catch { Update-MpSignature -UpdateSource MicrosoftUpdateServer -ErrorAction Stop }
    }
    for ($i = 0; $i -lt 20; $i++) {
        $s = Get-MpComputerStatus
        if (Ready $s) { break }
        Start-Sleep -Seconds 3
    }
    Show-State $s
}
if (!(Ready $s)) { throw 'Defender no está activo y actualizado en la VM.' }
if (@(Get-MpThreatDetection).Count) { throw 'Detecciones en la VM de prueba. Entrega bloqueada.' }
