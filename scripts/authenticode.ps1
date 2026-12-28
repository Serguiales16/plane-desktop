param([Parameter(Mandatory)][ValidateSet('Preflight','Verify')][string]$Mode)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$pin = $env:PLANE_SIGNING_THUMBPRINT
if ($pin -notmatch '^[0-9A-Fa-f]{40}$') { throw 'Falta la huella autorizada de Plane Desktop.' }

if ($Mode -eq 'Preflight') {
    $cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$pin"
    if (!$cert.HasPrivateKey -or $cert.Subject -eq $cert.Issuer -or
        $cert.EnhancedKeyUsageList.ObjectId -notcontains '1.3.6.1.5.5.7.3.3' -or !$cert.Verify()) {
        throw 'Se requiere una clave disponible y un certificado de firma de código vigente, no autofirmado y de confianza.'
    }
    return
}

$version = (Get-Content -LiteralPath "$PSScriptRoot/../package.json" -Raw | ConvertFrom-Json).version
foreach ($file in @('win-unpacked/Plane Desktop.exe', "Plane-Desktop-$version-x64.exe")) {
    $path = Join-Path "$PSScriptRoot/../release" $file
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
        $sig.SignerCertificate.Thumbprint -ne $pin -or
        $sig.SignerCertificate.Subject -eq $sig.SignerCertificate.Issuer -or
        $null -eq $sig.TimeStamperCertificate) {
        throw "Firma de $file rechazada: $($sig.Status). Comprueba el editor autorizado y el sello de tiempo."
    }
    Write-Host "$file | Authenticode válido | $($sig.SignerCertificate.Subject) | $pin | TSA: $($sig.TimeStamperCertificate.Subject)"
}
