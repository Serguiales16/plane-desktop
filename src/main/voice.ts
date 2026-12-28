import { remi } from './remi.ts'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, lstatSync } from 'node:fs'
import { lstat, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setImmediate } from 'node:timers/promises'
import type { Settings } from '../shared/types.ts'

const revision = '5359861c739e955e79d9a303bcbc70fb988958b1'
const models = {
  small: {bytes: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'},
  base: {bytes: 147951465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'}
}
type Size = keyof typeof models
const rate = 16000
const invalidModel = 'Modelo dañado o incompatible. Importa o descarga el modelo multilingüe de nuevo.'
const engineError = 'No se pudo ejecutar whisper.cpp. Comprueba el motor x64 y el modelo, o usa el teclado.'

async function verify(path: string, size: Size, signal: AbortSignal) {
  const file = await lstat(path)
  if (!file.isFile() || file.size !== models[size].bytes) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, {signal, highWaterMark: 1024 * 1024})) hash.update(chunk)
  return hash.digest('hex') === models[size].sha256
}

async function download(size: Size, offset: number, signal: AbortSignal) {
  const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${revision}/ggml-${size}.bin`
  const bytes = models[size].bytes
  const res = await fetch(url, {
    headers: {'Accept-Encoding': 'identity', ...(offset ? {Range: `bytes=${offset}-`} : {})},
    credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)])
  })
  const resumed = res.status === 206 && res.headers.get('content-range') === `bytes ${offset}-${bytes - 1}/${bytes}`
  if (!res.body || (!resumed && res.status !== 200) || !res.url.startsWith('https://')) {
    await res.body?.cancel()
    throw new Error('No se pudo descargar el modelo. Reintenta o importa el archivo verificado.')
  }
  return {stream: res.body, start: resumed ? offset : 0}
}

// Convert to PCM16 in short batches. Reject DC, brief clicks, unmodulated noise and silence
// before loading a model. This gate complements, rather than replaces, Whisper's speech test.
async function wav(samples: Float32Array, signal: AbortSignal) {
  if (!(samples instanceof Float32Array) || samples.length > rate * 120) throw new Error('Audio no válido o demasiado largo.')
  if (samples.length < 3200) return
  const data = Buffer.alloc(44 + samples.length * 2)
  data.write('RIFF', 0)
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(data.length - 44, 40)
  let active = 0, min = Infinity, max = 0
  for (let i = 0; i < samples.length; i += 320) {
    if (i % 64000 === 0) {
      await setImmediate()
      signal.throwIfAborted()
    }
    let power = 0, sum = 0, crossings = 0
    const end = Math.min(samples.length, i + 320)
    for (let j = i; j < end; j++) {
      const v = Math.max(-1, Math.min(1, samples[j]))
      if (!Number.isFinite(v)) throw new Error('Audio no válido.')
      if (j > i && v * samples[j - 1] < 0) crossings++
      power += v * v
      sum += v
      data.writeInt16LE(Math.round(v * 32767), 44 + 2 * j)
    }
    if (end - i < 320) break
    const rms = Math.sqrt(Math.max(0, power / 320 - (sum / 320) ** 2))
    if (rms > 0.008 && crossings < 120) active++
    min = Math.min(min, rms)
    max = Math.max(max, rms)
  }
  if (active >= 7 && max > 1.5 * min) return data
  data.fill(0)
}

function run(dir: string, path: string, data: Buffer, vocabulary: string, signal: AbortSignal): Promise<string> {
  const prompt = vocabulary.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 600)
  const args = ['-m', path, '-l', 'es', '-ng', '-nt', '-np', '-sns', '-nf', '-nth', '0.5',
    ...(prompt ? ['--prompt', prompt] : []), '-f', '-']
  return new Promise((resolve, reject) => {
    const child = spawn(join(dir, 'whisper-cli.exe'), args, {
      cwd: dir, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 180000, signal
    })
    let text = '', failed = false
    const fail = () => { failed = true; child.kill() }
    child.once('error', () => { failed = true })
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    child.stdout.setEncoding('utf8').on('data', (part: string) => {
      if (text.length + part.length > 32768) fail()
      else text += part
    })
    child.once('close', code => {
      if (failed || code !== 0 || signal.aborted) return reject(new Error(engineError))
      const value = text.replace(/\s+/g, ' ').trim()
      const noise = /^(?:\[[^\]]+\]|\([^)]*\)|[\p{P}\s♪♫]|silencio|música|ruido|gracias por ver el v[ií]deo|subtítulos realizados por la comunidad de amara.org)+$/iu
      resolve(!/[\p{L}\p{N}]/u.test(value) || noise.test(value) || value === prompt ? '' : value)
    })
    child.stdin.end(data)
  })
}

export class Voice {
  private dir: string
  private engine: string
  private progress: (percent: number) => void
  private operation?: AbortController
  private invalid = new Set<Size>()
  // Timings only, per model and for this session; no transcript or audio in diagnostics.
  readonly timings: Partial<Record<Size, {firstMs: number, subsequentMs?: number}>> = {}

  constructor(dir: string, resources: string, progress: (percent: number) => void) {
    this.dir = join(dir, 'models')
    this.engine = join(resources, 'whisper')
    this.progress = progress
  }

  private path(size: Size) {
    if (size !== 'small' && size !== 'base') throw new Error('Modelo desconocido.')
    return join(this.dir, `ggml-${size}.bin`)
  }

  ready(): string[] {
    return (['small', 'base'] as const).filter(size => {
      try {
        const info = lstatSync(this.path(size), {throwIfNoEntry: false})
        return !this.invalid.has(size) && info?.isFile() && info.size === models[size].bytes
      } catch { return false }
    })
  }

  cancel(): void { this.operation?.abort() }

  private async exclusive<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.operation) throw new Error('Ya hay una operación de voz en curso.')
    const control = this.operation = new AbortController()
    try { return await fn(control.signal) }
    catch (error) {
      if (control.signal.aborted) throw new Error('Voz cancelada.')
      throw error
    } finally { this.operation = undefined }
  }

  async model(action: 'download' | 'delete' | 'import', size: Size, importPath?: string): Promise<void> {
    const file = this.path(size)
    const part = file + '.part'
    const staging = file + '.import'
    await this.exclusive(async signal => {
      await mkdir(this.dir, {recursive: true, mode: 0o700})
      await rm(staging, {force: true})
      if (action === 'delete') {
        await rm(file, {force: true})
        await rm(part, {force: true})
        this.invalid.delete(size)
        delete this.timings[size]
        return
      }
      if (action !== 'download' && action !== 'import') throw new Error('Operación no válida.')
      const local = action === 'import'
      const temp = local ? staging : part
      const bytes = models[size].bytes
      const existing = lstatSync(temp, {throwIfNoEntry: false})
      if (existing && (!existing.isFile() || existing.nlink > 1 || existing.size > bytes)) throw new Error('Elimina primero la descarga parcial inválida.')
      let count = existing?.size ?? 0
      let previous = -1
      const notify = () => {
        const percent = Math.floor(count * 99 / bytes)
        if (previous !== percent) this.progress(previous = percent)
      }
      try {
        if (count < bytes) {
          let input: AsyncIterable<Uint8Array>
          if (local) {
            if (!importPath) throw new Error('Selecciona el archivo del modelo.')
            const info = await lstat(importPath)
            if (!info.isFile() || info.size !== bytes) throw new Error(invalidModel)
            input = createReadStream(importPath, {signal})
          } else {
            const result = await download(size, count, signal)
            count = result.start
            input = result.stream
          }
          notify()
          await pipeline(input, async function* (stream) {
            for await (const chunk of stream) {
              count += chunk.length
              if (count > bytes) throw new Error(invalidModel)
              notify()
              yield chunk
            }
          }, createWriteStream(temp, {flags: count ? 'a' : 'w', mode: 0o600}), {signal})
        }
        if (count !== bytes) throw new Error('Descarga incompleta. Reintenta para reanudar.')
        if (!await verify(temp, size, signal)) {
          await rm(temp, {force: true})
          throw new Error(invalidModel)
        }
        signal.throwIfAborted()
        await rename(temp, file)
        this.invalid.delete(size)
        delete this.timings[size]
        if (local) await rm(part, {force: true})
        this.progress(100)
      } catch (error) {
        if (local) await rm(staging, {force: true})
        if (error instanceof Error && (error.message === invalidModel || error.message.startsWith('Descarga incompleta'))) throw error
        throw new Error(local ? 'No se pudo importar el modelo.' : 'No se pudo descargar el modelo. Reintenta para reanudar o impórtalo.')
      }
    })
  }

  async transcribe(samples: Float32Array, settings: Settings, deviceKey?:string): Promise<string> {
    return this.exclusive(async signal => {
      const start = performance.now()
      const data = await wav(samples, signal)
      if (!data) return ''
      try {
        if(settings.engine==='openai')return await remi(deviceKey??'',data,signal)
        const size = settings.model
        const file = this.path(size)
        if (!this.ready().includes(size)) throw new Error('Modelo ausente o dañado. Descárgalo en Ajustes o usa el teclado.')
        if (!await verify(file, size, signal)) {
          this.invalid.add(size)
          throw new Error(invalidModel)
        }
        signal.throwIfAborted()
        const value = await run(this.engine, file, data, settings.vocab, signal)
        const ms = Math.round(performance.now() - start)
        const previous = this.timings[size]
        if (previous) previous.subsequentMs = ms
        else this.timings[size] = {firstMs: ms}
        return value
      } finally { data.fill(0) }
    })
  }
}
