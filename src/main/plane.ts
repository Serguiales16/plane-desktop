import type { Catalog, Destination, Hit, Option, Project, Row, Settings, User } from '../shared/types.ts'

export class ApiError extends Error {
  constructor(public readonly kind: 'login' | 'retry' | 'uncertain' | 'error', message: string, public readonly retryMs?: number) {
    super(message)
    this.name = 'ApiError'
  }
}

type Obj = Record<string, unknown>
const source = 'plane-desktop'
const destinations: Destination[] = ['Personal', 'UPANGO']
const invalid = () => new ApiError('error', 'Respuesta de Plane no válida. Revisa la versión y los permisos.')
const uncertain = () => new ApiError('uncertain', 'Resultado incierto. Verifica la operación en Plane antes de repetirla.')
const login = () => new ApiError('login', 'Vuelve a iniciar sesión con Cloudflare.')
const incompatible = () => new ApiError('error', 'Revisa el proyecto y sus propiedades. Actualiza el catálogo.')

function object(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  return value as Obj
}
function records(value: unknown): Obj[] {
  if (!Array.isArray(value)) throw invalid()
  return value.map(object)
}
function string(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw invalid()
  return value
}
function uuid(value: unknown): string {
  const id = string(value)
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw invalid()
  return id
}
function option(value: Obj): Option { return { id: uuid(value.id), name: string(value.name) } }
function user(value: Obj): User {
  const id = uuid(value.id)
  const fullName = [value.first_name, value.last_name].filter(Boolean).map(string).join(' ')
  return { id, name: string(value.display_name || fullName || value.email || id) }
}
function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()
}
function html(text: string) {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<p>${escaped.replace(/\r\n?|\n/g, '<br>')}</p>`
}
function waitTime(value: string | null): number | undefined {
  if (!value) return
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  if (Number.isFinite(ms)) return Math.max(0, ms)
}
function ensureChoice(id: string | undefined, options: Option[]) {
  if (id && !options.some(o => o.id === id)) throw incompatible()
}

// Only the main process constructs a Plane. Its fetcher belongs to this profile's Electron session.
export class Plane {
  readonly #origin: string
  readonly #workspace: string
  readonly #projects: string
  readonly #fetcher: typeof fetch
  // Reuse a reservation after a failed transfer. Signed forms stay in memory, never in the queue.
  readonly #reservations = new Map<string, Obj>()

  constructor(settings: Settings, fetcher: typeof fetch) {
    const { origin, workspace } = settings
    const parsed = URL.parse(origin)
    if (!parsed || parsed.protocol !== 'https:' || !/^https:\/\/[^/\\?#@\s]+\/?$/i.test(origin) ||
        !/^[\w-]{1,100}$/.test(workspace)) {
      throw new ApiError('error', 'Indica un origen HTTPS sin rutas y un espacio válido.')
    }
    this.#origin = parsed.origin
    this.#workspace = workspace
    this.#projects = `workspaces/${workspace}/projects/`
    this.#fetcher = fetcher
  }

  async #send(url: URL, init: RequestInit, storage = false): Promise<Response> {
    const writing = init.method !== 'GET'
    let res: Response
    try {
      res = await this.#fetcher(url.href, {
        ...init, redirect: 'manual', credentials: 'include', cache: 'no-store',
        signal: AbortSignal.timeout(storage ? 120_000 : 25_000)
      })
    } catch {
      if (writing && !storage) throw uncertain()
      throw new ApiError('retry', 'No se pudo conectar. Comprueba la red y la sesión.')
    }
    const status = res.status
    const isHtml = /text\/html/i.test(res.headers.get('content-type') ?? '')
    if (res.redirected || res.type === 'opaqueredirect' || (status >= 300 && status < 400) ||
        (res.url && res.url !== url.href)) {
      if (writing && !storage) throw uncertain()
      throw login()
    }
    if (status === 429 || status >= 500 || status === 408) {
      if (writing && !storage && status !== 429) throw uncertain()
      throw new ApiError('retry', `Plane no disponible (${status}).`, waitTime(res.headers.get('retry-after')))
    }
    if (status === 401 || (status === 403 && (isHtml || url.pathname === '/api/desktop/v1/users/me/'))) throw login()
    if (status === 403) throw new ApiError('error', 'Sin permisos para esta operación en Plane.')
    if (status === 409 && writing) throw uncertain()
    if (isHtml) {
      if (writing && !storage && res.ok) throw uncertain()
      throw login()
    }
    if (!res.ok && status !== 404) throw new ApiError('error', `Plane rechazó la operación (${status}). Revisa los datos.`)
    return res
  }

  async #api(path: string, body?: Obj, expected = 200, allowMissing = false): Promise<unknown> {
    const url = new URL(`/api/desktop/v1/${path}`, this.#origin)
    if (url.origin !== this.#origin || !url.pathname.startsWith('/api/desktop/v1/')) throw invalid()
    const writeHeaders: Record<string, string> = {}
    if (body) {
      const csrf = await this.#send(new URL('/auth/get-csrf-token/', this.#origin), {method:'GET', headers:{Accept:'application/json'}})
      if (!csrf.ok) throw login()
      const token = object(await csrf.json()).csrf_token
      if (typeof token !== 'string' || !/^[a-zA-Z0-9]{64}$/.test(token)) throw login()
      writeHeaders['X-CSRFToken'] = token
      writeHeaders['Content-Type'] = 'application/json'
      writeHeaders.Origin = this.#origin
      writeHeaders.Referer = this.#origin + '/'
    }
    const res = await this.#send(url, {
      method: !body ? 'GET' : expected === 204 ? 'PATCH' : 'POST',
      headers: { 'X-Plane-Desktop':'1', Accept:'application/json', ...writeHeaders },
      body: body && JSON.stringify(body)
    })
    if (res.status === 404) {
      if (allowMissing) return undefined
      throw new ApiError('error', 'No se encontró el recurso de Plane. Revisa el espacio, proyecto y tarea.')
    }
    if (res.status !== expected) throw body ? uncertain() : invalid()
    if (expected === 204) return
    if (!/^application\/json\b/i.test(res.headers.get('content-type') ?? '')) throw body ? uncertain() : invalid()
    try { return await res.json() as unknown } catch { throw body ? uncertain() : invalid() }
  }

  async #list(path: string, fields: string): Promise<Obj[]> {
    const all: Obj[] = []
    const query = new URLSearchParams({ per_page: '100', fields })
    const seen = new Set<string>()
    for (let page = 0; page < 100; page++) {
      const data = object(await this.#api(`${path}?${query}`))
      all.push(...records(data.results))
      if (data.next_page_results === false) return all
      const cursor = string(data.next_cursor)
      if (data.next_page_results !== true || !/^\d+:\d+:0$/.test(cursor) || seen.has(cursor)) throw invalid()
      seen.add(cursor)
      query.set('cursor', cursor)
    }
    throw new ApiError('error', 'Demasiadas páginas de resultados. No se pudo completar la consulta.')
  }

  async connect(expected?: string): Promise<User> {
    const id = uuid(object(await this.#api('session/', {})).id)
    if (expected && id !== expected) throw new ApiError('login', 'La sesión pertenece a otra cuenta. Usa un perfil distinto.')
    const who = await this.me()
    if (who.id !== id) throw login()
    return who
  }

  async me(): Promise<User> { return user(object(await this.#api('users/me/'))) }

  async catalog(): Promise<Catalog> {
    const catalog: Catalog = {}
    const projects = await this.#list(this.#projects, 'id,name,identifier,archived_at,module_view,default_state')
    for (const project of projects) {
      if (project.archived_at || !project.id) continue
      const name = string(project.name).trim().toLowerCase()
      const dest: Destination = destinations.find(d => d.toLowerCase() === name) ?? `project:${uuid(project.id)}`
      if (catalog[dest]) throw incompatible()
      const base = `${this.#projects}${uuid(project.id)}/`
      const [states, labels, modules, members] = await Promise.all([
        this.#list(`${base}states/`, 'id,name,default'),
        this.#list(`${base}labels/`, 'id,name'),
        project.module_view === false ? [] : this.#list(`${base}modules/`, 'id,name'),
        this.#api(`${base}members/`)
      ])
      const def = states.find(s => s.id === project.default_state) ?? states.find(s => s.default === true)
      catalog[dest] = {
        ...option(project), identifier: string(project.identifier), defaultState: def && uuid(def.id),
        states: states.map(option), labels: labels.map(option), modules: modules.map(option), members: records(members).map(user)
      }
    }
    return catalog
  }

  #hit(item: Obj, dest: Destination, project: Project): Hit {
    if (item.project !== project.id || !Number.isSafeInteger(item.sequence_id) || Number(item.sequence_id) < 1) throw invalid()
    const key = `${string(project.identifier)}-${item.sequence_id}`
    const labelIds = item.labels ?? []
    if (!Array.isArray(labelIds)) throw invalid()
    return {
      id: uuid(item.id), title: string(item.name), key, project: dest,
      url: `${this.#origin}/${this.#workspace}/browse/${encodeURIComponent(key)}`,
      date: item.target_date ? string(item.target_date) : undefined,
      state: project.states.find(s => s.id === item.state)?.name,
      labels: project.labels.filter(l => labelIds.includes(l.id)).map(l => l.name),
      externalId: item.external_id ? string(item.external_id) : undefined
    }
  }

  async search(text: string, today: boolean, catalog: Catalog): Promise<Hit[]> {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date())
    const owner = today && await this.me()
    const terms = normalize(text).split(/\s+/)
    const hits = new Map<string, Hit>()
    for (const dest of Object.keys(catalog) as Destination[]) {
      const project = catalog[dest]
      if (!project) continue
      const path = `${this.#projects}${uuid(project.id)}/work-items/`
      const items = await this.#list(path, 'id,project,name,sequence_id,state,labels,target_date,external_id' + (today ? ',assignees' : ''))
      for (const item of items) {
        if (owner && (item.target_date !== day || !Array.isArray(item.assignees) || !item.assignees.includes(owner.id))) continue
        const hit = this.#hit(item, dest, project)
        const haystack = normalize([hit.title, hit.project, hit.key, hit.id, hit.externalId, hit.state, ...hit.labels ?? []].join(' '))
        if (terms.every(term => haystack.includes(term))) hits.set(hit.id, hit)
      }
    }
    return [...hits.values()]
  }

  #items(row: Row, project: Project): string {
    if (row.projectId && row.projectId !== project.id || (row.draft.project.startsWith('project:') ? row.draft.project !== `project:${project.id}` :
        project.name.trim().toLowerCase() !== row.draft.project.toLowerCase()) ||
        !/^[\w-]{1,180}$/.test(row.id) || row.remote && row.remote.project !== row.draft.project) throw incompatible()
    return `${this.#projects}${uuid(project.id)}/work-items/`
  }

  #confirmed(value: unknown, row: Row, project: Project): Hit {
    try {
      const item = object(value)
      if (item.external_source !== source || item.external_id !== row.id || item.archived_at || item.deleted_at) throw uncertain()
      return this.#hit(item, row.draft.project, project)
    } catch { throw uncertain() }
  }

  async create(row: Row, project: Project): Promise<Hit> {
    const path = this.#items(row, project)
    const d = row.draft
    if (row.remote || row.status === 'uncertain' || row.status === 'done') throw uncertain()
    if (!d.title.trim() || d.title.trim().length > 255) throw new ApiError('error', 'El título debe tener entre 1 y 255 caracteres.')
    ensureChoice(d.state, project.states)
    ensureChoice(d.module, project.modules)
    ensureChoice(d.assignee, project.members)
    d.labels?.forEach(id => ensureChoice(id, project.labels))
    const item = await this.#api(path, {
      name: d.title.trim(), priority: d.priority, description_html: d.description ? html(d.description) : undefined,
      state: d.state || undefined, labels: d.labels, assignees: d.assignee ? [d.assignee] : undefined, target_date: d.date || undefined,
      external_source: source, external_id: row.id
    }, 201)
    return this.#confirmed(item, row, project)
  }

  async reconcile(row: Row, project: Project): Promise<Hit | undefined> {
    const query = new URLSearchParams({ external_id: row.id, external_source: source })
    const path = this.#items(row, project)
    // A failed lookup after an interrupted POST is not a retryable creation.
    try {
      const value = await this.#api(`${path}?${query}`, undefined, 200, true)
      if (value === undefined) return undefined // Not evidence that an earlier POST failed.
      const found = this.#confirmed(value, row, project)
      const verified = this.#confirmed(await this.#api(`${path}${found.id}/`), row, project)
      if (verified.id !== found.id) throw uncertain()
      return verified
    } catch { throw uncertain() }
  }

  async addModule(row: Row, project: Project): Promise<void> {
    this.#items(row, project)
    const issue = uuid(row.remote?.id)
    const id = uuid(row.draft.module)
    ensureChoice(id, project.modules)
    const path = `${this.#projects}${project.id}/modules/${id}/module-issues/`
    if ((await this.#list(path, 'id')).some(i => i.id === issue)) return
    const links = records(await this.#api(path, { issues: [issue] }))
    if (!links.some(link => link.issue === issue && link.module === id && link.project === project.id)) throw uncertain()
  }

  async attach(row: Row, project: Project, index: number): Promise<void> {
    const path = `${this.#items(row, project)}${uuid(row.remote?.id)}/attachments/`
    const file = row.draft.files?.[index]
    if (!file || !file.name || !file.mime || !file.data) throw new ApiError('error', 'Adjunto vacío o inválido.')
    const bytes = Buffer.from(file.data, 'base64')
    if (!bytes.length || bytes.toString('base64') !== file.data) throw new ApiError('error', 'Contenido del adjunto inválido.')
    const externalId = `${row.id}-file-${index}`
    const slot = `${path}${externalId}`
    const existing = records(await this.#api(path)).filter(a => a.external_source === source && a.external_id === externalId)
    const matches = (a: Obj) => a.issue === row.remote?.id && a.project === project.id && a.size === bytes.length
    if (existing.length) {
      if (existing.length !== 1 || !matches(existing[0]) || existing[0].is_uploaded !== true) throw uncertain()
      this.#reservations.delete(slot)
      return
    }
    let reservation = this.#reservations.get(slot)
    if (!reservation) {
      reservation = object(await this.#api(path, {
        name: file.name, size: bytes.length, type: file.mime, external_id: externalId, external_source: source
      }))
      const asset = object(reservation.attachment)
      if (!matches(asset) || asset.id !== uuid(reservation.asset_id) || asset.external_id !== externalId || asset.external_source !== source) {
        throw new ApiError('error', 'Reserva de adjunto inválida. Revisa el límite de tamaño en Plane.')
      }
      this.#reservations.set(slot, reservation)
    }
    const data = object(reservation.upload_data)
    const url = URL.parse(string(data.url))
    if (!url || url.origin !== this.#origin || url.username || url.password || url.search || url.hash ||
        !/^\/[a-z\d][a-z\d.-]{1,61}[a-z\d]\/?$/.test(url.pathname) || /^\/(?:api|auth)\/?$/.test(url.pathname)) {
      throw new ApiError('error', 'Almacenamiento no autorizado. Requiere un bucket HTTPS en la misma instancia.')
    }
    const fields = object(data.fields)
    if (fields['Content-Type'] !== file.mime || !fields.key || !fields.policy) throw invalid()
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) {
      if (/^(x-api-key|file)$/i.test(key)) throw invalid()
      form.append(key, string(value))
    }
    form.append('file', new Blob([bytes], { type: file.mime }), file.name)
    // Never use #api here. The signed form is the storage credential, never attach desktop headers.
    const uploaded = await this.#send(url, { method: 'POST', body: form }, true)
    if (uploaded.status !== 204) throw new ApiError('error', 'El almacenamiento no confirmó el adjunto.')
    await this.#api(`${path}${uuid(reservation.asset_id)}/`, { is_uploaded: true }, 204)
    this.#reservations.delete(slot)
  }
}
