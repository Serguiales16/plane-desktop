import type { Catalog, Destination, Draft, Option, Priority } from './types.ts'

export type Interpreter = (text: string, draft: Draft, catalog: Catalog, now?: Date) => {draft: Draft, warnings: string[]}

const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const clean = (s: string) => s.replace(/^[\s,.:;–-]+|[\s,.:;–-]+$/g, '').replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1')
const days = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const datePattern = new RegExp(String.raw`\b(?:para\s+)?(?:el\s+)?(?:pasado mañana|mañana|hoy|(?:pr[oó]ximo )?(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2} (?:de )?(?:${months.join('|')})(?: (?:de )?\d{4})?)\b`, 'gi')

// Treat the local calendar day as a UTC date for arithmetic, never add 24 h to the capture instant.
function madrid(now: Date) {
  const parts = new Intl.DateTimeFormat('es-ES', {timeZone: 'Europe/Madrid', year: 'numeric', month: 'numeric', day: 'numeric'}).formatToParts(now)
  const value = (type: string) => Number(parts.find(p => p.type === type)?.value)
  return new Date(Date.UTC(value('year'), value('month') - 1, value('day')))
}

function resolveDate(raw: string, today: Date, warnings: string[]) {
  const name = normalize(raw).replace(/^(?:para )?(?:el )?/, '')
  const relative = ['hoy', 'manana', 'pasado manana'].indexOf(name)
  const day = days.indexOf(name.replace(/^proximo /, ''))
  let result: Date
  if (relative >= 0 || day >= 0) {
    const offset = relative >= 0 ? relative : (day - today.getUTCDay() + 7) % 7
    if (!offset && day >= 0) warnings.push('Ese día también es hoy. Revisa la fecha de la próxima semana.')
    result = new Date(today)
    result.setUTCDate(today.getUTCDate() + (relative < 0 && !offset ? 7 : offset))
  } else {
    const parts = name.replaceAll(' de ', ' ').split(/[ /-]/)
    if (parts[0].length === 4) parts.reverse()
    const [d, m, y] = parts
    const month = Number(m) || months.indexOf(m) + 1
    let year = y ? Number(y) : today.getUTCFullYear()
    if (y && y.length !== 4) return
    result = new Date(Date.UTC(year, month - 1, Number(d)))
    if (!y && result < today) result = new Date(Date.UTC(++year, month - 1, Number(d)))
    if (result.getUTCFullYear() !== year || result.getUTCMonth() !== month - 1 || result.getUTCDate() !== Number(d)) return
    if (!y) warnings.push(`Falta el año; revisa la fecha propuesta (${year}).`)
    if (Number(d) <= 12 && Number(m) <= 12 && Number(d) !== month && !/^\d{4}-/.test(name)) warnings.push('Fecha numérica: he usado día/mes.')
    if (result < today) warnings.push('El vencimiento ya ha pasado.')
  }
  return result.toISOString().slice(0, 10)
}

function append(draft: Draft, value: string) {
  if (value) draft.description = [draft.description, value].filter(Boolean).join('\n')
}

function lookup(options: Option[] | undefined, name: string) {
  const matches = options?.filter(o => normalize(o.name.trim()) === normalize(name))
  return matches?.length === 1 ? matches[0].id : undefined
}

export function interpret(text: string, draft: Draft, catalog: Catalog, now = new Date()): {draft: Draft, warnings: string[]} {
  const out = {...draft}
  const warnings: string[] = []
  const finish = () => {
    if (!out.title.trim()) warnings.push('Falta el título. Escríbelo antes de crear la tarea.')
    return {draft: out, warnings}
  }
  let rest = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!/[\p{L}\p{N}]/u.test(rest) || /^\W*(?:silencio|ruido|música|inaudible)\W*$/i.test(rest)) {
    return {draft: out, warnings: ['No se ha detectado voz clara. Prueba otra vez o escribe.']}
  }
  const description = /^(?:(?:añade|agrega|apunta|dicta|dictar)(?: a)? (?:la )?)?descripci[oó]n\b[\s,:]*(?:que\s+)?/i.exec(rest)
  if (description) {
    const value = rest.slice(description[0].length).trim()
    if (value) append(out, value)
    else warnings.push('Falta el texto de la descripción.')
    return finish()
  }
  rest = clean(rest.replace(/^(?:apunta|anota|crea(?: una)? tarea)\b/i, ''))
  const detail = /(?:^|[,;.]?\s+)descripci[oó]n\b[\s,:]+(.+)$/i.exec(rest)
  if (detail) {
    append(out, detail[1])
    rest = rest.slice(0, detail.index)
  }

  const destination = /(?:^(?:(?:para|proyecto) )?|\b(?:para|proyecto) )(upango|personal)\b/gi
  const targets = [...rest.matchAll(destination)].map(m => normalize(m[1]))
  if (new Set(targets).size > 1 || /\b(?:upango o personal|personal o upango)\b/i.test(rest)) {
    warnings.push('Destino ambiguo. Elige Personal o UPANGO.')
  } else if (targets.length) {
    const project: Destination = targets[0] === 'personal' ? 'Personal' : 'UPANGO'
    if (out.project !== project) {
      warnings.push(`Cambio de destino: ${out.project} → ${project === 'UPANGO' ? 'UPANGO · Solo Plane' : project}.`)
      out.project = project
      const p = catalog[project]
      const incompatible = 'Se han quitado propiedades incompatibles del proyecto anterior. Revísalas.'
      for (const [field, options] of [['state', p?.states], ['module', p?.modules], ['assignee', p?.members]] as const) {
        if (out[field] && !options?.some(o => o.id === out[field])) {
          delete out[field]
          if (!warnings.includes(incompatible)) warnings.push(incompatible)
        }
      }
      if (out.labels) {
        const valid = out.labels.filter(id => p?.labels.some(o => o.id === id))
        if (valid.length !== out.labels.length && !warnings.includes(incompatible)) warnings.push(incompatible)
        out.labels = valid
      }
    }
    if (!catalog[project]) warnings.push(`No se puede verificar ${project} en el catálogo. Se conserva el destino.`)
    rest = rest.replace(destination, ' ')
  }

  const priority: Record<string, Priority> = {urgente: 'urgent', alta: 'high', media: 'medium', baja: 'low', ninguna: 'none'}
  rest = rest.replace(/\b(?:con )?prioridad (urgente|alta|media|baja|ninguna)\b/gi, (_, value: string) => {
    out.priority = priority[normalize(value)]
    return ' '
  })
  const p = catalog[out.project]
  rest = rest.replace(/\b(?:con )?(estado|etiqueta|m[oó]dulo|responsable|asigna(?:do)? a)[: ]+([^,;.]+)/gi, (whole, key: string, value: string) => {
    const field = normalize(key)
    const options = field === 'estado' ? p?.states : field === 'etiqueta' ? p?.labels : field === 'modulo' ? p?.modules : p?.members
    const id = lookup(options, value.trim())
    if (!id) {
      warnings.push(`No se reconoce «${whole.trim()}» de forma inequívoca en ${out.project}.`)
      return whole
    }
    if (field === 'estado') out.state = id
    else if (field === 'etiqueta') out.labels = [...new Set([...(out.labels ?? []), id])]
    else if (field === 'modulo') out.module = id
    else out.assignee = id
    return ' '
  })
  if (!out.module && out.project === 'Personal' && /\bREMI\b/i.test(rest)) {
    const id = lookup(p?.modules, 'REMI')
    if (id) {
      out.module = id
      warnings.push('Módulo REMI sugerido. Confirma si corresponde.')
    }
  }

  // Remove time-of-day first so «por la mañana» is not interpreted as another day.
  rest = rest.replace(/\b(?:a (?:la|las) (?:\d{1,2}(?::\d{2})?|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?: y (?:media|cuarto))?(?: de la (?:mañana|tarde|noche))?|(?:por|de) la (?:mañana|tarde|noche)|al mediodía)\b/gi, value => {
    append(out, value)
    warnings.push('La hora se conserva como texto, sin alarma.')
    return ' '
  })
  const dates = rest.match(datePattern) ?? []
  if (dates.length === 1) {
    const date = resolveDate(dates[0], madrid(now), warnings)
    if (date) {
      out.date = date
      rest = rest.replace(datePattern, ' ')
    } else warnings.push('Fecha no válida o incompleta. Revisa el vencimiento.')
  } else if (dates.length > 1 || /\b(?:próxima semana|semana que viene|el día \d+|este mes)\b/i.test(rest)) {
    warnings.push('Fecha ambigua. Elige el vencimiento.')
  }
  const title = clean(rest.replace(/[,;.]\s*[,;.]+/g, ','))
  if (title) {
    if (out.title.trim()) {
      append(out, title)
      warnings.push('Se conserva el título actual. El texto se ha añadido a la descripción.')
    } else out.title = title[0].toLocaleUpperCase('es-ES') + title.slice(1)
  }
  return finish()
}
