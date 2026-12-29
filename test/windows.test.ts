import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { getConfig, validateConfiguration } from 'app-builder-lib/out/util/config/config.js'
import { editWindowsResources } from 'app-builder-lib/out/util/resEdit.js'
import { DebugLogger } from 'builder-util'
import { NtExecutable, NtExecutableResource, Resource } from 'resedit'
import { localConfig, signingConfig } from '../scripts/windows.ts'

test('El modo firmado requiere huella explícita y firma SHA-256 con sello; el ensayo queda aislado', async () => {
  for (const invalid of [undefined, '', 'editor', 'f'.repeat(39), 'g'.repeat(40)]) {
    assert.throws(() => signingConfig(invalid), /PLANE_SIGNING_THUMBPRINT/)
  }
  const pin = 'ab'.repeat(20)
  const signed = await getConfig(process.cwd(), null, signingConfig(pin))
  const unsigned = await getConfig(process.cwd(), null, undefined)
  for (const config of [signed, unsigned]) {
    await validateConfiguration(config, new DebugLogger(false))
    assert.equal(config.win?.signAndEditExecutable, true)
    assert.equal(config.win?.icon, 'resources/icon.ico')
    for (const key of ['installerIcon', 'uninstallerIcon', 'installerHeaderIcon'] as const) {
      assert.equal(config.nsis?.[key], config.win.icon)
    }
    assert.deepEqual(config.win.signExts, ['!whisper-cli.exe'])
  }
  assert.equal(signed.forceCodeSigning, true)
  assert.equal(signed.win?.signExecutable, true)
  assert.equal(signed.win?.signtoolOptions?.certificateSha1, pin.toUpperCase())
  assert.deepEqual(signed.win?.signtoolOptions?.signingHashAlgorithms, ['sha256'])
  assert.ok(signed.win?.signtoolOptions?.rfc3161TimeStampServer)
  assert.equal(unsigned.win?.signExecutable, false)
  assert.equal(unsigned.directories?.output, 'release/unsigned')
  assert.match(unsigned.win?.artifactName ?? '', /-unsigned\./)
})

test('El editor PE de electron-builder incrusta los nueve tamaños del icono de Plane', async t => {
  const original = await readFile('resources/icon.png')
  assert.equal(createHash('sha256').update(original).digest('hex'), 'bb3b9fa41ed7fb16a056b33507e1746ebe63f7ef3ff8dc3aa677fbf39fe488c2')
  const dir = await mkdtemp('.test-icon-')
  t.after(() => rm(dir, {recursive: true, force: true}))
  const file = join(dir, 'fixture.exe')
  await writeFile(file, Buffer.from(NtExecutable.createEmpty(false, false).generate()))
  await editWindowsResources({file, iconPath: 'resources/icon.ico', fileVersion: '1.0.0', productVersion: '1.0.0', versionStrings: {}})
  const { entries } = NtExecutableResource.from(NtExecutable.from(await readFile(file)))
  const [group] = Resource.IconGroupEntry.fromEntries(entries)
  assert.equal(group.getIconItemsFromEntries(entries).length, 9)
  const sizes = group.icons.map(icon => {
    assert.equal(icon.width, icon.height)
    assert.equal(icon.bitCount, 32)
    return icon.width || 256 // En RT_GROUP_ICON, el ancho de 256 px se codifica como 0.
  })
  assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256])
})

test('Antes de ejecutar o publicar, Windows debe comprobar el instalador y la aplicación con Defender', async () => {
  const workflow = await readFile('.github/workflows/windows.yml', 'utf8')
  const scan = workflow.indexOf('./scripts/defender.ps1 -Mode $mode')
  assert.ok(scan > workflow.indexOf('npm run win:unsigned'))
  for (const step of ['& $engine --help', 'Start-Process', 'actions/upload-artifact', 'bash ../scripts/publish-windows.sh']) {
    assert.ok(workflow.indexOf(step) > scan)
  }
  const gate = await readFile('scripts/defender.ps1', 'utf8')
  assert.match(gate, /foreach \(\$path in @\(\$installer, \$app\)\)/)
  assert.match(gate, /Get-MpThreatDetection/)
  assert.match(gate, /RealTimeProtectionEnabled/)
  assert.doesNotMatch(gate, /(?:Set|Add|Remove)-MpPreference|DisableRemediation/i)
})

test('La VM exige protección antes de compilar y revisa la instalación antes de entregar', async () => {
  const workflow = await readFile('.github/workflows/windows.yml', 'utf8')
  const prepare = workflow.indexOf('run: ./scripts/ci-defender.ps1')
  const install = workflow.indexOf('Start-Process $exe[0].FullName')
  const scan = workflow.indexOf('Start-MpScan -ScanType CustomScan -ScanPath $target')
  const verify = workflow.lastIndexOf('./scripts/ci-defender.ps1 -VerifyOnly')
  assert.ok(prepare >= 0 && prepare < workflow.indexOf('npm ci'))
  assert.ok(install > workflow.indexOf('./scripts/defender.ps1 -Mode $mode') && scan > install)
  assert.ok(verify > scan && verify < workflow.indexOf('actions/upload-artifact'))
  const ci = await readFile('scripts/ci-defender.ps1', 'utf8')
  assert.match(ci, /Update-MpSignature/)
  assert.match(ci, /Get-MpThreatDetection/)
  assert.match(ci, /Set-MpPreference -DisableRealtimeMonitoring \$false/)
  assert.doesNotMatch(ci + workflow, /ExclusionPath|DisableRemediation|DisableRealtimeMonitoring\s+\$true/i)
})

test('Las nuevas versiones se publican tras Windows con o sin certificado', async () => {
  const workflow = await readFile('.github/workflows/windows.yml', 'utf8')
  const release = workflow.slice(workflow.indexOf('\n  release:'))
  assert.match(workflow, /refs\/heads\/main/)
  assert.match(workflow, /refs\/tags\/v/)
  assert.match(workflow, /PLANE_SIGNING_THUMBPRINT != '' && 'signed' \|\| 'unsigned'/)
  assert.match(release, /needs: windows/)
  assert.match(release, /github.repository == 'Serguiales16\/plane-desktop' && needs.windows.result == 'success'/)
  assert.match(release, /needs.windows.outputs.sha256/)
  const script = await readFile('scripts/publish-windows.sh', 'utf8')
  assert.ok(script.indexOf('gh release create') > script.indexOf('sha256sum --check --strict'))
  assert.match(script, /--target "\$SOURCE_SHA"/)
  assert.match(script, /--prerelease/)
  assert.match(script, /Sin firma Authenticode/)
})

test('El canal local genera solo el directorio x64 y conserva ASAR y los recursos', async () => {
  const config = await getConfig(process.cwd(), null, localConfig())
  await validateConfiguration(config, new DebugLogger(false))
  assert.equal(config.win?.target, 'dir')
  assert.equal(config.directories?.output, 'release/local')
  assert.equal(config.asar, true)
  assert.equal(config.publish, null)
  assert.equal(config.win?.signExecutable, false)
  assert.match(JSON.stringify(config.extraResources), /whisper-cli/)
})
