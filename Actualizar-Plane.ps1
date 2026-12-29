#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName='Build')]
param(
    [Parameter(Mandatory, ParameterSetName='Build')]
    [ValidatePattern('^[0-9a-fA-F]{40}$')][string]$Commit,
    [Parameter(ParameterSetName='Build')]
    [ValidateSet('feat/windows-local-build','main')][string]$Rama = 'feat/windows-local-build',
    [Parameter(ParameterSetName='Build')][switch]$Activar,
    [Parameter(Mandatory, ParameterSetName='Rollback')][switch]$Revertir,
    [switch]$AccesoDirecto
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'Se requiere Windows x64 y PowerShell 7.'
}
if ($AccesoDirecto -and !$Activar -and !$Revertir) { throw 'El acceso directo requiere activar o revertir.' }
. "$PSScriptRoot/scripts/local-folders.ps1"

function Assert-Closed {
    if (Get-Process -Name 'Plane Desktop' -ErrorAction SilentlyContinue) {
        throw 'Sal de Plane Desktop desde la bandeja y vuelve a intentarlo. No se cerrará a la fuerza.'
    }
}
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program falló (código $LASTEXITCODE)." }
}
function Test-Startup([string]$Folder) {
    Assert-Closed
    $p = Start-Process -FilePath (Join-Path $Folder 'Plane Desktop.exe') -WorkingDirectory $Folder -ArgumentList '--smoke' -PassThru
    if (!$p.WaitForExit(45000)) { $p.Kill(); throw 'Tiempo agotado en la prueba aislada.' }
    if ($p.ExitCode -ne 0) { throw "Falló el arranque de prueba: $($p.ExitCode)" }
    Write-Host 'Arranque con perfil temporal correcto.'
}
function New-LocalShortcut([string]$Folder) {
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    if (!$desktop) { throw 'No se encontró el escritorio.' }
    $path = Join-Path $desktop 'Plane Desktop (local).lnk'
    $exe = Join-Path $Folder 'Plane Desktop.exe'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    if (Test-Path -LiteralPath $path) {
        if ($link.TargetPath -ne $exe -or $link.Arguments) { throw "Acceso existente distinto: $path. No se sobrescribió." }
        return
    }
    $link.TargetPath = $exe
    $link.WorkingDirectory = $Folder
    $link.IconLocation = "$exe,0"
    $link.Save()
}

Assert-Closed
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PlaneDesktopLocal'
[void][IO.Directory]::CreateDirectory($root)
Assert-RealDirectory $root
$current = Join-Path $root 'current'
$previous = Join-Path $root 'previous'
$lock = [IO.File]::Open((Join-Path $root 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    if ($Revertir) {
        Assert-LocalBuild $previous
        Test-Startup $previous
        Assert-Closed
        Switch-LocalBuild $root $previous
    } else {
        Invoke-Checked 'node.exe' @('-e', 'if(process.arch!==''x64'' || Number(process.versions.node.split(''.'')[0])!==24 || Number(process.versions.node.split(''.'')[1])<14) throw Error(''Node 24.14+ x64 requerido'')')
        $source = Join-Path $root ('src-' + [guid]::NewGuid().ToString('N').Substring(0,10))
        [void](New-Item -ItemType Directory -Path $source)
        try {
            Push-Location -LiteralPath $source
            try {
                Invoke-Checked 'git.exe' @('clone','--no-tags','--single-branch','--branch',$Rama,'--no-checkout','https://github.com/Serguiales16/plane-desktop.git','.')
                Invoke-Checked 'git.exe' @('merge-base','--is-ancestor',$Commit,"origin/$Rama")
                Invoke-Checked 'git.exe' @('checkout','--detach',$Commit)
                if ((git.exe rev-parse HEAD) -ne $Commit) { throw 'La revisión no coincide.' }
                Invoke-Checked 'npm.cmd' @('ci','--ignore-scripts','--include=dev','--no-audit','--no-fund')
                Invoke-Checked 'npm.cmd' @('test')
                Invoke-Checked 'npm.cmd' @('run','win:local')
            } finally { Pop-Location }
            $candidate = Join-Path $source 'release/local/win-unpacked'
            Set-Content -LiteralPath (Join-Path $candidate 'plane-local.commit') -Value $Commit -Encoding ascii -NoNewline
            Assert-LocalBuild $candidate
            Test-Startup $candidate
            if (!$Activar) { Write-Host "Verificado $Commit. Sin activar; se eliminará la compilación temporal."; return }
            Assert-Closed
            Switch-LocalBuild $root $candidate
        } finally { Remove-Item -LiteralPath $source -Force -Recurse -ErrorAction Continue }
    }
    Write-Host "Versión local activa: $(Get-Content -LiteralPath (Join-Path $current 'plane-local.commit') -Raw)"
    Write-Host (Join-Path $current 'Plane Desktop.exe')
    if ($AccesoDirecto) { New-LocalShortcut $current }
} finally { $lock.Dispose() }
