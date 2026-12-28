// Build step, not a runtime downloader. No models are bundled.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join, win32 } from 'node:path'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import unzipper from 'unzipper'

const version = 'v1.8.2'
const asset = 'whisper-bin-x64.zip'
const url = `https://github.com/ggml-org/whisper.cpp/releases/download/${version}/${asset}`
const expected = 'b1514ebc099765e39fa37eb780b92a140a94c86bb0b3b3d98226b38825979732'
const root = fileURLToPath(new URL('../resources/', import.meta.url))
const target = join(root, 'whisper')
const hash = data => createHash('sha256').update(data).digest('hex')
const license = `whisper.cpp ${version} · ${url}
MIT License

Copyright (c) 2023-2024 The ggml authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

async function obtain() {
  if (process.env.WHISPER_ZIP) return readFile(process.env.WHISPER_ZIP)
  const response = await fetch(url, {signal: AbortSignal.timeout(120000)})
  if (!response.ok || !response.body || !response.url.startsWith('https://')) throw Error(`Descarga fallida (${response.status})`)
  let length = 0
  const chunks = []
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > 16 * 1024 * 1024) throw Error('ZIP de tamaño inesperado')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function install() {
  const data = await obtain()
  if (hash(data) !== expected) throw Error(`SHA-256 incorrecto: se requiere ${asset} ${version}`)
  const zip = await unzipper.Open.buffer(data)
  await mkdir(root, {recursive: true})
  const staging = await mkdtemp(join(root, '.whisper-'))
  try {
    const files = {}
    for (const entry of zip.files) {
      const name = win32.basename(entry.path).toLowerCase()
      if (!/^(?:whisper-cli\.exe|[a-z0-9._-]+\.dll)$/.test(name)) continue
      if (files[name]) throw Error(`Archivo duplicado: ${name}`)
      const file = await entry.buffer()
      const pe = file.readUInt32LE(60)
      if (file.toString('ascii', 0, 2) !== 'MZ' || file.readUInt32LE(pe) !== 0x4550 || file.readUInt16LE(pe + 4) !== 0x8664) {
        throw Error(`Se esperaba un PE AMD64: ${name}`)
      }
      files[name] = hash(file)
      await writeFile(join(staging, name), file, {flag: 'wx'})
    }
    if (!files['whisper-cli.exe']) throw Error('Falta whisper-cli.exe')
    await writeFile(join(staging, 'LICENSE.txt'), license)
    await writeFile(join(staging, 'manifest.json'), JSON.stringify({version, url, sha256: expected, files}, null, 2))
    if (process.platform === 'win32') {
      execFileSync(join(staging, 'whisper-cli.exe'), ['--help'], {cwd: staging, timeout: 15000, windowsHide: true, stdio: 'ignore'})
    }
    await rm(target, {recursive: true, force: true})
    await rename(staging, target)
    console.log(`whisper.cpp ${version} CPU x64 · ${Object.keys(files).length} archivos PE verificados`)
  } finally { await rm(staging, {recursive: true, force: true}) }
}

install().catch(error => {
  console.error(`whisper.cpp: ${error.message}. Origen: ${url}. Para compilar sin red indica WHISPER_ZIP.`)
  process.exitCode = 1
})
