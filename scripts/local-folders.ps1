# Operaciones de disco, sin procesos ni red. Todas las rutas están en el mismo volumen.
function Assert-RealDirectory([string]$Folder) {
    $dir = Get-Item -LiteralPath $Folder -Force -ErrorAction Stop
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Directorio no admitido: $Folder"
    }
}
function Assert-LocalBuild([string]$Folder) {
    Assert-RealDirectory $Folder
    foreach ($name in @('plane-local.commit','Plane Desktop.exe','resources/app.asar','resources/client/whisper/whisper-cli.exe')) {
        $item = Get-Item -LiteralPath (Join-Path $Folder $name) -Force -ErrorAction Stop
        if ($item.PSIsContainer -or !$item.Length -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Archivo local no válido: $name"
        }
    }
    if ((Get-Content -LiteralPath (Join-Path $Folder 'plane-local.commit') -Raw) -notmatch '^[0-9a-f]{40}$') {
        throw 'Carpeta no identificada como compilación local.'
    }
}
function Switch-LocalBuild([string]$Root, [string]$Candidate) {
    $active = Join-Path $Root 'current'
    $backup = Join-Path $Root 'previous'
    $swap = Join-Path $Root 'switching'
    $old = Join-Path $Root 'retired'
    if ((Test-Path -LiteralPath $swap) -or (Test-Path -LiteralPath $old)) {
        throw 'Cambio anterior incompleto: revisa switching y retired antes de continuar.'
    }
    Assert-LocalBuild $Candidate
    if (!(Test-Path -LiteralPath $active)) {
        if (Test-Path -LiteralPath $backup) { throw 'Falta current pero existe previous. Revisa las copias.' }
        [IO.Directory]::Move($Candidate, $active)
        return
    }
    Assert-LocalBuild $active
    $incomingId = Get-Content -LiteralPath (Join-Path $Candidate 'plane-local.commit') -Raw
    if ($Candidate -ne $backup -and $incomingId -eq (Get-Content -LiteralPath (Join-Path $active 'plane-local.commit') -Raw)) {
        Write-Host 'Ese commit ya está activo; se conserva la copia anterior.'
        return
    }
    $rotate = ($Candidate -ne $backup) -and (Test-Path -LiteralPath $backup)
    if ($rotate) { Assert-LocalBuild $backup; [IO.Directory]::Move($backup, $old) }
    try {
        [IO.Directory]::Move($active, $swap)
        try {
            [IO.Directory]::Move($Candidate, $active)
            try { [IO.Directory]::Move($swap, $backup) }
            catch { [IO.Directory]::Move($active, $Candidate); throw }
        } catch { [IO.Directory]::Move($swap, $active); throw }
    } catch {
        if ($rotate) { [IO.Directory]::Move($old, $backup) }
        throw
    }
    if ($rotate) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction Stop }
}
