import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { interpret } from '../src/shared/interpret.ts'
import { Voice } from '../src/main/voice.ts'
import { startRecording } from '../src/ui/record.ts'
import type { Draft, Project, Settings } from '../src/shared/types.ts'

const blank: Draft = {title:'', description:'', priority:'none', project:'Personal'}
const personal: Project = {
  id:'p', name:'Personal', identifier:'P', states:[{id:'s',name:'Entrada'}],
  labels:[{id:'l',name:'Pruebas'}], modules:[{id:'m',name:'REMI'}], members:[{id:'a',name:'Alfonso'}]
}
const catalog = {Personal:personal, UPANGO:{...personal, id:'u', name:'UPANGO', modules:[], labels:[], states:[], members:[]}}
const monday = new Date('2026-12-28T22:59:00Z')
const parse = (s: string, d = blank) => interpret(s, d, catalog, monday)

test('UPANGO explícito, mañana y prioridad; sin asignación por mención', () => {
  const result = parse('Upango, mañana revisar con Alfonso los pedidos duplicados de Shopify, prioridad alta')
  assert.deepEqual(result.draft, {...blank, project:'UPANGO', title:'Revisar con Alfonso los pedidos duplicados de Shopify', priority:'high', date:'2026-12-29'})
  assert.match(result.warnings.join(' '), /Solo Plane/)
  assert.deepEqual(parse('Revisar Shopify').draft, {...blank,title:'Revisar Shopify'})
})

test('Viernes y sugerencia REMI solo con módulo disponible', () => {
  const s = 'Personal, el viernes revisar las copias de seguridad de REMI'
  assert.deepEqual(parse(s).draft, {...blank, module:'m', date:'2027-01-01', title:'Revisar las copias de seguridad de REMI'})
  assert.equal(interpret(s, blank, {}, monday).draft.module, undefined)
})

test('Destino predeterminado del borrador; añadir descripción no altera otras propiedades', () => {
  const draft = parse('Apunta comprar pilas', {...blank, project:'UPANGO'}).draft
  assert.deepEqual(draft, {...blank, title:'Comprar pilas', project:'UPANGO'})
  const existing = {...draft, description:'Primera línea', priority:'urgent' as const}
  assert.deepEqual(parse('Añade a la descripción que hay que revisar el error 429', existing).draft, {...existing, description:'Primera línea\nhay que revisar el error 429'})
  assert.equal(existing.description, 'Primera línea')
  assert.equal(parse('Dicta la descripción: mañana para Personal', existing).draft.project, 'UPANGO')
})

test('23:59 en Madrid, sin título ni alarmas, fecha ya materializada', () => {
  const result = parse('Para mañana por la mañana')
  assert.deepEqual(result.draft, {...blank, date:'2026-12-29', description:'por la mañana'})
  assert.match(result.warnings.join(' '), /título/)
  assert.equal(interpret('Hoy revisar', blank, {}, new Date('2026-07-07T22:01Z')).draft.date, '2026-07-08')
  assert.equal(interpret('Pasado mañana', blank, {}, new Date('2026-03-28T22:55Z')).draft.date, '2026-03-30')
  assert.equal(interpret('Mañana', blank, {}, new Date('2026-10-24T22:01Z')).draft.date, '2026-10-26')
})

test('Fechas explícitas, horas y ambigüedad', () => {
  for (const date of ['29/02/2028','29 de febrero de 2028','2028-02-29']) {
    assert.deepEqual(parse(`Llamar el ${date} a las 10:30`).draft, {...blank, title:'Llamar', date:'2028-02-29',description:'a las 10:30'})
  }
  for (const s of ['31 de febrero de 2027','mañana o el viernes','02/03/27']) {
    const result = parse('Llamar ' + s)
    assert.equal(result.draft.date, undefined)
    assert.ok(result.warnings.length)
  }
  assert.match(parse('Llamar el 02/03/2027').warnings.join(' '), /día\/mes/)
})

test('Solo IDs del catálogo; al cambiar de proyecto revalida o avisa', () => {
  const draft = parse('Revisar ERP, estado entrada, etiqueta Pruebas, módulo REMI, asigna a Alfonso').draft
  assert.deepEqual(draft, {...blank,title:'Revisar ERP', state:'s', labels:['l'], module:'m',assignee:'a'})
  assert.deepEqual(parse('Para Upango', draft).draft, {...blank, title:draft.title, project:'UPANGO',labels:[]})
  const other = parse('Revisar ERP, etiqueta inventada')
  assert.equal(other.draft.labels, undefined)
  assert.match(other.warnings.join(' '), /inventada/)
  const absent = interpret('Para Upango revisar', blank, {}, monday)
  assert.equal(absent.draft.project, 'UPANGO')
  assert.match(absent.warnings.join(' '), /catálogo/)
})

const settings = {model:'base',vocab:''} as Settings
const signal = () => Float32Array.from({length:16000}, (_,i) => i < 5000 ? 0 : 0.1 * Math.sin(i / 10))

test('No inicia el motor para silencio, ruido estacionario o pulsos; se puede cancelar', async () => {
  const voice = new Voice('unused', 'unused', () => {})
  const pulse = new Float32Array(5000)
  pulse[400] = 1
  for (const samples of [new Float32Array(16000), pulse, new Float32Array(16000).fill(.1), Float32Array.from({length:16000}, (_,i) => i % 2 ? .4 : -.4)]) {
    assert.equal(await voice.transcribe(samples, settings), '')
  }
  assert.deepEqual(parse('[silencio]').draft, blank)
  const pending = voice.transcribe(signal(), settings)
  voice.cancel()
  await assert.rejects(pending, /cancelada/)
  await assert.rejects(voice.transcribe(signal(), settings), /Modelo ausente/)
  await assert.rejects(voice.transcribe(new Float32Array(16000 * 121), settings), /demasiado largo/)
})

test('Importación dañada, descarga parcial y reanudación simulada, borrado', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'plane-voice-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const progress: number[] = []
  const voice = new Voice(dir, dir, n => progress.push(n))
  const bogus = join(dir, 'mal.bin')
  await writeFile(bogus, 'invalid')
  await assert.rejects(voice.model('import','base',bogus), /dañado/)
  assert.deepEqual(voice.ready(), [])
  const ranges: (string|null)[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /^https:\/\/huggingface.co\/ggerganov\/whisper.cpp\/resolve\/[a-f0-9]{40}\/ggml-base.bin$/)
    ranges.push(new Headers(init.headers).get('Range'))
    const response = ranges.length === 1 ? new Response('abc') : new Response('def', {status:206, headers:{'content-range':'bytes 3-147951464/147951465'}})
    return Object.defineProperty(response, 'url', {value:url})
  })
  await assert.rejects(voice.model('download','base'), /incompleta/)
  await assert.rejects(voice.model('download','base'), /incompleta/)
  assert.deepEqual(ranges, [null,'bytes=3-'])
  assert.equal(await readFile(join(dir,'models','ggml-base.bin.part'),'utf8'), 'abcdef')
  assert.ok(progress.every(n => n < 100))
  assert.deepEqual(voice.ready(), [])
  await voice.model('delete','base')
  assert.deepEqual(await readdir(join(dir,'models')), [])
})

test('Micrófono simulado: permiso, dispositivo, nivel, corte y liberación al cancelar', async t => {
  function replace(key: string, value: unknown) {
    const original = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(() => { if (original) Object.defineProperty(globalThis,key,original); else Reflect.deleteProperty(globalThis,key) })
  }
  let denied = true, stopped = 0, closed = 0, level = 0
  let processBlock: (e: unknown) => void
  const results: Float32Array[] = []
  const track = Object.assign(new EventTarget(),{stop:()=>stopped++})
  replace('navigator', {mediaDevices:{getUserMedia:async (params: MediaStreamConstraints) => {
    assert.deepEqual((params.audio as MediaTrackConstraints).deviceId, {exact:'mic'})
    if (denied) throw new DOMException('Denied', 'NotAllowedError')
    return {getTracks:()=>[track]}
  }}})
  replace('window', Object.assign(new EventTarget(),{setTimeout,clearTimeout}))
  replace('document', {hidden:false})
  replace('AudioContext', class {
    sampleRate = 16000
    createMediaStreamSource() { return {connect(){},disconnect(){}} }
    createScriptProcessor() { return {connect(){}, disconnect(){}, set onaudioprocess(fn: typeof processBlock) { processBlock = fn }} }
    async resume() {}
    async close() { closed++ }
  })
  const open = () => startRecording('mic', .1, n => {level = n}, samples => results.push(samples))
  await assert.rejects(open(), /denegado/)
  denied = false
  const recorder = await open()
  function feed(n: number) { processBlock({inputBuffer:{getChannelData:()=>new Float32Array(1024).fill(n)}}) }
  feed(.05)
  assert.ok(level > 0 && level <= 1)
  feed(0); feed(0)
  recorder.stop()
  assert.equal(results[0].length, 3072)
  const next = await open()
  feed(.1); next.cancel(); next.stop()
  assert.equal(results.length, 1)
  assert.equal(stopped, 2)
  assert.equal(closed, 2)
})
