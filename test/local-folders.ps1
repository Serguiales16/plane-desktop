#Requires -Version 7.0
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot/../scripts/local-folders.ps1"
$tokens = $errors = $null
$null = [Management.Automation.Language.Parser]::ParseFile((Resolve-Path "$PSScriptRoot/../Actualizar-Plane.ps1").Path, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$base = Join-Path ([IO.Path]::GetTempPath()) "Plane test $([guid]::NewGuid())"
function New-Fixture([string]$Id) {
    $path = Join-Path $base $Id
    [void][IO.Directory]::CreateDirectory((Join-Path $path 'resources/client/whisper'))
    foreach ($file in @('Plane Desktop.exe','resources/app.asar','resources/client/whisper/whisper-cli.exe')) {
        Set-Content -LiteralPath (Join-Path $path $file) -Value $Id -NoNewline
    }
    Set-Content -LiteralPath (Join-Path $path 'plane-local.commit') -Value ($Id * 40) -NoNewline
    return $path
}
function Check([string]$Name, [string]$Id) {
    $path = Join-Path $base $Name
    Assert-LocalBuild $path
    if ((Get-Content -LiteralPath (Join-Path $path 'Plane Desktop.exe') -Raw) -ne $Id) { throw "Estado incorrecto: $Name" }
}
function Must-Fail([scriptblock]$Operation) {
    try { & $Operation } catch { return }
    throw 'Se aceptó una operación insegura'
}
try {
    Switch-LocalBuild $base (New-Fixture a)
    Check current a
    Switch-LocalBuild $base (New-Fixture b)
    Check current b; Check previous a
    Switch-LocalBuild $base (New-Fixture c)
    Check current c; Check previous b
    Switch-LocalBuild $base (Join-Path $base 'previous')
    Check current b; Check previous c
    $broken = New-Fixture d
    Remove-Item -LiteralPath (Join-Path $broken 'resources/app.asar')
    Must-Fail { Switch-LocalBuild $base $broken }
    Check current b; Check previous c
    Switch-LocalBuild $base (New-Fixture b)
    Check current b; Check previous c
    # Simula un fallo de movimiento: el candidato desaparece al mover la carpeta activa.
    $nested = New-Fixture e
    [IO.Directory]::Move($nested, (Join-Path $base 'current/sub'))
    Must-Fail { Switch-LocalBuild $base (Join-Path $base 'current/sub') }
    Check current b; Check previous c
    [void](New-Fixture switching)
    Must-Fail { Switch-LocalBuild $base (New-Fixture e) }
    Check current b; Check previous c
    Write-Host 'OK: sintaxis, activación, dos actualizaciones, reversión, copia incompleta, fallo de movimiento y recuperación pendiente.'
} finally { Remove-Item -LiteralPath $base -Recurse -Force }
