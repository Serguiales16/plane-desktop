import test from 'node:test'
import assert from 'node:assert/strict'
import { Plane, ApiError } from '../src/main/plane.ts'
import type { Settings, Row, Project } from '../src/shared/types.ts'

const origin = 'https://plane.example.test'
const key = 'synthetic-only'
const settings: Settings = {
  origin, workspace: 'sandbox', profile: 'demo', defaultProject: 'Personal', theme: 'system', startup: false,
  tray: true, keys: {}, model: 'base', device: '', vocab: '', silence: 2
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const project: Project = {
  id: id(1), identifier: 'DEMO', name: 'Personal', states: [{ id: id(2), name: 'Entrada' }],
  labels: [{ id: id(3), name: 'Avión' }], members: [{ id: id(4), name: 'Ada' }],
  modules: [{ id: id(5), name: 'Módulo' }], defaultState: id(2)
}
const row: Row = {
  id: id(6), projectId: project.id, created: 1, status: 'sending', draft: {
    project: 'Personal', title: 'Ejemplo', priority: 'high', description: '<img>\r\n&', state: id(2),
    labels: [id(3)], assignee: id(4), module: id(5), date: '2034-01-30',
    files: [{ name: 'demo.txt', mime: 'text/plain', data: 'YWJj' }]
  }
}
const item = {
  id: id(7), name: 'Ejemplo', sequence_id: 7, project: project.id, external_id: row.id,
  external_source: 'plane-desktop', labels: [id(3)], state: id(2), target_date: row.draft.date
}
const sent: Row = { ...row, remote: { id: item.id, title: item.name, key: 'DEMO-7', project: 'Personal', url: `${origin}/sandbox/browse/DEMO-7` } }
const projects = '/api/desktop/v1/workspaces/sandbox/projects/'
const base = `${projects}${project.id}/`
const items = `${base}work-items/`
const attachments = `${items}${item.id}/attachments/`
const attachment = {
  id: id(8), external_source: item.external_source, external_id: `${row.id}-file-0`,
  size: 3, project: project.id, issue: item.id, is_uploaded: false
}
const upload = {
  url: `${origin}/objects`, fields: { key: 'demo/key', 'Content-Type': 'text/plain', policy: 'test-policy' }
}
const reserved = { attachment, asset_id: attachment.id, upload_data: upload }
const ok = () => new Response(null, { status: 204 })
const json = (body: unknown, status = 200) => Response.json(body, { status })
const page = (results: unknown[], next?: string) => json({ results, next_page_results: !!next, next_cursor: next ?? '100:2:0' })
const deny = (kind: ApiError['kind']) => (e: unknown) => e instanceof ApiError && e.kind === kind && !e.message.includes(key)

// In-memory HTTP contract. Inspect calls outside of fetch: the adapter deliberately masks network errors.
function simulate(handle: (u: URL, init: RequestInit) => Response) {
  const calls: { url: URL; init: RequestInit }[] = []
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.pathname === '/auth/get-csrf-token/') return json({ csrf_token: 'a'.repeat(64) })
    calls.push({ url, init })
    return handle(url, init)
  }
  const api = new Plane(settings, fetcher)
  function verify() {
    for (const { url, init } of calls) {
      assert.equal(url.origin, origin)
      assert.equal(url.href.includes(key), false)
      assert.equal(init.redirect, 'manual')
      assert.equal(init.cache, 'no-store')
      const headers = new Headers(init.headers)
      assert.equal(headers.get('X-Api-Key'), null)
      assert.equal(init.credentials, 'include')
      const desktop = url.pathname.startsWith('/api/desktop/v1/')
      assert.equal(headers.get('X-Plane-Desktop'), desktop ? '1' : null)
      assert.equal(headers.get('X-CSRFToken'), desktop && init.method !== 'GET' ? 'a'.repeat(64) : null)
    }
  }
  return { api, calls, verify }
}

test('me y catálogo paginado con miembros no paginados; nunca sustituye un destino ausente', async () => {
  const { api, calls, verify } = simulate(url => {
    const person = { id: id(4), display_name: 'Ada' }
    switch (url.pathname) {
      case '/api/desktop/v1/users/me/': return json(person)
      case projects: return url.searchParams.get('cursor') === '100:1:0' ? page([project]) :
        page([{ name: 'UPANGO', archived_at: '2025-01-01' }, { name: 'Personal 2' }], '100:1:0')
      case `${base}states/`: return page([{ ...project.states[0], default: true }])
      case `${base}labels/`: return page(project.labels)
      case `${base}modules/`: return page(project.modules)
      case `${base}members/`: return json([person])
      default: return json({}, 404)
    }
  })
  assert.deepEqual(await api.me(), project.members[0])
  assert.deepEqual(await api.catalog(), { Personal: project })
  assert.equal(calls.length, 7)
  verify()
})

test('captura validada, sin inyección HTML, URL canónica y reconciliación por par externo', async () => {
  const { api, calls, verify } = simulate((url, init) => {
    if (url.pathname === `${items}${item.id}/`) return json(item)
    if (url.pathname !== items) return json({}, 404)
    if (init.method === 'POST') return json(item, 201)
    return url.searchParams.get('external_id') === row.id && url.searchParams.get('external_source') === 'plane-desktop'
      ? json(item) : json({}, 404)
  })
  const hit = await api.create(row, project)
  assert.deepEqual(hit, { ...sent.remote, state: 'Entrada', date: row.draft.date, externalId: row.id, labels: ['Avión'] })
  assert.deepEqual(await api.reconcile(row, project), hit)
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    name: 'Ejemplo', priority: 'high', description_html: '<p>&lt;img&gt;<br>&amp;</p>',
    state: id(2), labels: [id(3)], assignees: [id(4)], target_date: '2034-01-30',
    external_id: row.id, external_source: 'plane-desktop'
  })
  assert.equal(calls.length, 3)
  assert.equal(calls[2].url.pathname, `${items}${item.id}/`)
  verify()
})

test('UPANGO solo Plane: basta el título; estado predeterminado resuelto en el servidor', async () => {
  const { api, calls, verify } = simulate(() => json(item, 201))
  const hit = await api.create({ ...row, draft: { project: 'UPANGO', title: 'Ejemplo', priority: 'none', description: '' } }, { ...project, name: 'UPANGO' })
  assert.equal(hit.project, 'UPANGO')
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    name: 'Ejemplo', priority: 'none', external_id: row.id, external_source: 'plane-desktop'
  })
  assert.equal(calls.length, 1)
  verify()
})

test('resultado perdido después de guardar: una escritura, consulta externa y relectura por UUID', async () => {
  let stored = false
  const { api, calls } = simulate((_, init) => {
    if (init.method === 'POST') { stored = true; throw Error(`timeout ${key}`) }
    return stored ? json(item) : json({}, 404)
  })
  await assert.rejects(api.create(row, project), deny('uncertain'))
  assert.equal((await api.reconcile(row, project))?.id, item.id)
  assert.deepEqual(calls.map(c => c.init.method), ['POST', 'GET', 'GET'])
  const mismatch = simulate(u => json(u.pathname === items ? item : { ...item, id: id(99) }))
  await assert.rejects(mismatch.api.reconcile(row, project), deny('uncertain'))
  for (const value of [{ ...item, external_source: 'other' }, { ...item, project: id(9) }, [item, item], { ...item, external_id: id(9) }]) {
    await assert.rejects(simulate(() => json(value)).api.reconcile(row, project), deny('uncertain'))
  }
  assert.equal(await simulate(() => json({}, 404)).api.reconcile(row, project), undefined)
  await assert.rejects(simulate(() => json({}, 503)).api.reconcile(row, project), deny('uncertain'))
})

test('fallos HTTP: login, permisos, cuota, red y respuesta ambigua de creación', async () => {
  const html = () => new Response('login', { headers: { 'Content-Type': 'text/html' } })
  const redirect = () => Response.redirect('https://access.example.test/', 302)
  for (const response of [redirect, html, () => json({}, 401), () => json({}, 403)]) {
    const { api, calls, verify } = simulate(response)
    await assert.rejects(api.me(), deny('login'))
    assert.equal(calls.length, 1)
    verify()
  }
  for (const status of [400, 403, 404]) await assert.rejects(simulate(() => json({ key }, status)).api.create(row, project), deny('error'))
  for (const response of [redirect, html, () => json({}, 409), () => json({}, 502), () => json({}, 201), () => json(item, 200)]) {
    await assert.rejects(simulate(response).api.create(row, project), deny('uncertain'))
  }
  await assert.rejects(simulate(() => { throw Error(key) }).api.me(), deny('retry'))
  const throttled = simulate(() => new Response(null, { status: 429, headers: { 'Retry-After': '11' } }))
  await assert.rejects(throttled.api.create(row, project), { kind: 'retry', retryMs: 11000 })
})

test('rechaza origen, proyecto, cursores y opciones manipulados antes de enviar secretos', async () => {
  for (const value of ['http://example.test', 'https://a.example.test@b.example.test', `${origin}/a`, `${origin}?b`, `${origin}#x`]) {
    assert.throws(() => new Plane({ ...settings, origin: value }, fetch), deny('error'))
  }
  assert.throws(() => new Plane({ ...settings, workspace: '../test' }, fetch), deny('error'))
  const { api, calls } = simulate(() => page([], 'https://example.test'))
  await assert.rejects(api.create(row, { ...project, id: id(123) }), deny('error'))
  await assert.rejects(api.create(row, { ...project, labels: [] }), deny('error'))
  await assert.rejects(api.create(sent, project), deny('uncertain'))
  assert.equal(calls.length, 0)
  await assert.rejects(api.catalog(), deny('error'))
  assert.equal(calls.length, 1)
})

test('búsqueda por propiedades, identificador externo y mis tareas con vencimiento hoy en Madrid', async () => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date())
  const { api, calls, verify } = simulate(u => u.pathname === '/api/desktop/v1/users/me/' ? json({ id: id(4) }) : page([
    { ...item, target_date: today, assignees: [id(4)] },
    { ...item, id: id(9), name: 'Texto', target_date: today, external_id: 'externo-123', assignees: [] },
    { ...item, id: id(10), name: 'Otra', target_date: '2000-01-01', assignees: [id(4)] }
  ]))
  const catalog = { Personal: project }
  assert.deepEqual((await api.search('avion entrada demo-7 personal ejemplo', false, catalog)).map(h => h.id), [item.id])
  assert.equal((await api.search('externo-123', false, catalog))[0].id, id(9))
  assert.deepEqual((await api.search('', true, catalog)).map(h => h.id), [item.id])
  assert.ok(calls.every(c => !c.url.search.includes('externo-123')))
  verify()
})

test('módulo: comprobar pertenencia, añadir solo el ID creado y evitar segundo POST', async () => {
  let linked = false
  const { api, calls, verify } = simulate((_, init) => {
    if (init.method === 'GET') return page(linked ? [item] : [])
    linked = true
    return json([{ module: id(5), issue: item.id, project: project.id }])
  })
  await api.addModule(sent, project)
  await api.addModule(sent, project)
  assert.deepEqual(calls.map(c => c.init.method), ['GET', 'POST', 'GET'])
  assert.equal(calls[1].url.pathname, `${base}modules/${id(5)}/module-issues/`)
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { issues: [item.id] })
  verify()
})

test('adjunto: reserva, fallo transitorio, reuso de formulario sin API key, confirmación y deduplicación', async () => {
  let transferred = false, confirmed = false
  const { api, calls, verify } = simulate((u, init) => {
    if (u.pathname === attachments && init.method === 'GET') return json(confirmed ? [{ ...attachment, is_uploaded: true }] : [])
    if (u.pathname === attachments && init.method === 'POST') return json(reserved)
    if (u.pathname === '/objects') {
      if (!transferred) { transferred = true; return json({}, 503) }
      return ok()
    }
    if (u.pathname === `${attachments}${attachment.id}/` && init.method === 'PATCH') { confirmed = true; return ok() }
    return json({}, 404)
  })
  await assert.rejects(api.attach(sent, project, 0), deny('retry'))
  await api.attach(sent, project, 0)
  await api.attach(sent, project, 0)
  assert.deepEqual(calls.map(c => c.init.method), ['GET', 'POST', 'POST', 'GET', 'POST', 'PATCH', 'GET'])
  const body = calls[4].init.body
  assert.ok(body instanceof FormData)
  const file = body.get('file')
  assert.ok(file instanceof Blob)
  assert.equal(await file.text(), 'abc')
  assert.equal(body.get('policy'), 'test-policy')
  assert.equal(JSON.parse(String(calls[1].init.body)).size, 3)
  assert.deepEqual(JSON.parse(String(calls[5].init.body)), { is_uploaded: true })
  verify()
})

test('no entrega adjuntos a terceros, redirecciones ni endpoints de autenticación', async () => {
  for (const url of ['https://storage.example.test/bucket', 'http://plane.example.test/files', `${origin}/api/desktop/v1/`, `${origin}/auth`]) {
    const { api, calls, verify } = simulate((_, init) => init.method === 'GET' ? json([]) : json({ ...reserved, upload_data: { ...upload, url } }))
    await assert.rejects(api.attach(sent, project, 0), deny('error'))
    assert.equal(calls.length, 2)
    verify()
  }
  const { api, calls, verify } = simulate((u, init) => u.pathname === '/objects' ? Response.redirect('https://storage.example.test/', 307) : init.method === 'GET' ? json([]) : json(reserved))
  await assert.rejects(api.attach(sent, project, 0), deny('login'))
  assert.equal(calls.length, 3)
  verify()
})

test('Access: la cuenta del tablero debe coincidir con la sesión y el perfil, sin claves', async () => {
  const who = { id: id(4), display_name: 'Ada' }
  const { api, calls, verify } = simulate(u => u.pathname.endsWith('/session/') ? json({id:who.id}) : json(who))
  assert.equal((await api.connect()).id, who.id)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[1].url.pathname, '/api/desktop/v1/users/me/')
  await assert.rejects(api.connect(id(2)), deny('login'))
  verify()
  const other = simulate(u => u.pathname.endsWith('/session/') ? json({id:id(2)}) : json(who))
  await assert.rejects(other.api.connect(), deny('login'))
})

test('Los proyectos adicionales se eligen por ID, sin renombrar ni sustituir los destinos fijos',async()=>{
 const third={...project, name:'Proyecto de prueba'}
 const dest=`project:${project.id}` as const
 const {api,verify}=simulate(url=>{
  if(url.pathname===projects)return page([third])
  if(url.pathname===`${base}members/`)return json([])
  if(url.pathname===items)return json(item,201)
  return page([])
 })
 const catalog=await api.catalog()
 assert.equal(catalog[dest]?.name,third.name)
 assert.equal(catalog.Personal,undefined)
 const draft={title:'Prueba',description:'',priority:'none' as const,project:dest}
 assert.equal((await api.create({...row,draft},catalog[dest]!)).project,dest)
 await assert.rejects(api.create({...row,draft:{...draft,project:`project:${id(8)}`}},third))
 verify()
})
