import { execFileSync } from 'node:child_process'
import type { Configuration } from 'electron-builder'

export function signingConfig(thumbprint: string | undefined): Configuration {
  if (!thumbprint || !/^[a-fA-F0-9]{40}$/.test(thumbprint)) {
    throw Error('Se requiere PLANE_SIGNING_THUMBPRINT: huella del certificado autorizado de Plane Desktop.')
  }
  return {
    directories: { output: 'release' },
    forceCodeSigning: true,
    win: {
      signExecutable: true,
      artifactName: 'Plane-Desktop-${version}-x64.${ext}',
      signtoolOptions: {
        certificateSha1: thumbprint.toUpperCase(), // Identificador del almacén, no algoritmo de firma.
        signingHashAlgorithms: ['sha256'],
        rfc3161TimeStampServer: 'http://timestamp.digicert.com',
      },
    },
  }
}

function check(mode: 'Preflight' | 'Verify') {
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', 'scripts/authenticode.ps1', mode], {stdio: 'inherit'})
}

export function localConfig(): Configuration {
  return { directories: { output: 'release/local' }, win: { target: 'dir' }, publish: null }
}

async function main(mode: string) {
  if (!['signed', 'unsigned', 'verify', 'local'].includes(mode)) throw Error('Modo de empaquetado desconocido.')
  if (process.platform !== 'win32') throw Error('Esta operación requiere Windows y PowerShell 7.')
  // No heredar identidades de otros proyectos ni permitir que el builder importe un PFX.
  for (const key of Object.keys(process.env)) {
    if (/^(WIN_)?CSC_/i.test(key)) delete process.env[key]
  }
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  const local = mode === 'local'
  process.env.PLANE_BUILD_CHANNEL = local ? 'local' : 'release'
  const config = local ? localConfig() : mode === 'unsigned' ? undefined : signingConfig(process.env.PLANE_SIGNING_THUMBPRINT)
  if (mode === 'verify') return check('Verify')
  if (mode === 'signed') {
    if (process.env.ELECTRON_BUILDER_OFFLINE === 'true') throw Error('El sello de tiempo requiere conexión.')
    check('Preflight')
  }
  const npm = process.env.npm_execpath
  if (!npm) throw Error('Ejecuta este script mediante npm run win, win:unsigned o win:local.')
  for (const step of ['build', 'whisper']) execFileSync(process.execPath, [npm, 'run', step], {stdio: 'inherit'})
  const { build, Platform, Arch } = await import('electron-builder')
  await build({targets: Platform.WINDOWS.createTarget(local ? 'dir' : 'nsis', Arch.x64), config, publish: 'never'})
  if (mode === 'signed') check('Verify')
}

if (import.meta.main) await main(process.argv[2]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
