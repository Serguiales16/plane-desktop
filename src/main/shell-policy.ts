import { isIP } from 'node:net'
import type { Rectangle, Size } from 'electron'

export const accessOrigin = 'https://steep-dust-b3b2.cloudflareaccess.com'

/** Never use URL.origin alone: e.g. blob:https://plane.example/… inherits it. */
export function httpsUrl(raw: string): URL | undefined {
  if (typeof raw !== 'string' || raw.length > 32768 || !/^https:\/\//i.test(raw) || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' && !u.username && !u.password) return u
  } catch { /* malformed URL */ }
}

export function allowedNavigation(raw: string, origin: string, mainFrame: boolean): boolean {
  if (!mainFrame && (raw === 'about:blank' || raw === 'about:srcdoc')) return true
  const u = httpsUrl(raw)
  return !!u && (u.origin === origin || u.origin === accessOrigin ||
    (!mainFrame && u.origin === 'https://challenges.cloudflare.com'))
}

const dashboard = 'https://dash.cloudflare.com'
const callback = 'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback'

/** A short-lived navigation grant per web view. No OAuth values are persisted. */
export class AccessNavigation {
  private until = 0

  allows(raw: string, origin: string, main: boolean, source: string, now = Date.now()): boolean {
    if (allowedNavigation(raw, origin, main)) return true
    if (!main) return false
    const target = httpsUrl(raw)
    if (!target) return false
    if (target.origin === dashboard && target.pathname === '/oauth2/auth') {
      const from = httpsUrl(source)
      const q = target.searchParams
      const unique = (key: string) => q.getAll(key).length === 1 && q.get(key)
      if (from?.origin === accessOrigin && from.pathname === '/cdn-cgi/access/login/' + new URL(origin).hostname &&
          unique('redirect_uri') === callback && unique('response_type') === 'code' && unique('state') &&
          unique('client_id') && unique('code_challenge') && unique('code_challenge_method') === 'S256') {
        this.until = now + 15 * 60_000
        return true
      }
      if (q.has('redirect_uri') && unique('redirect_uri') !== callback) return false
    }
    if (now >= this.until) return false
    if (target.origin + target.pathname === callback) return true
    return target.origin === dashboard && /^\/(?:login|oauth2|two-factor|mfa|cdn-cgi)(?:\/|$)/.test(target.pathname)
  }

  committed(raw: string, origin: string) {
    const dest = httpsUrl(raw)?.origin
    if (dest === origin || dest === accessOrigin) this.until = 0
  }
}

/** External links require a second, native confirmation. No Access callbacks or credentials. */
export function externalLink(raw: string, origin: string): URL | undefined {
  const u = httpsUrl(raw)
  if (!u || u.origin === origin || u.port || u.href.length > 2048 || isIP(u.hostname) ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname) ||
      /(?:^|\.)(?:localhost|local|internal|invalid|cloudflareaccess\.com)$/.test(u.hostname) ||
      /\/cdn-cgi\/access\//i.test(u.pathname) ||
      [...u.searchParams.keys(), ...new URLSearchParams(u.hash.slice(1)).keys()]
        .some(k => /token|password|credential|secret|signature|^code$|^state$|^key$|api[-_]?key|authorization/i.test(k))) return
  return u
}

/** Only store a workspace pathname, never query parameters, fragments or authentication URLs. */
export function workspacePath(raw: string, origin: string, workspace: string): string | undefined {
  const u = httpsUrl(raw)
  if (u?.origin !== origin || u.pathname.length > 2048 || !/^[\w-]+$/.test(workspace)) return
  const parts = u.pathname.slice(1).split('/')
  if (parts[0] !== workspace || parts.some(p => !/^[\w.~-]{0,128}$/.test(p) ||
    /^(?:auth|login|logout|sign-in|oauth|callback|invite|reset-password|token|cdn-cgi)$/i.test(p))) return
  return u.pathname
}

export function safeDownload(chain: string[], name: string, origin: string): boolean {
  if (!chain.length || !chain.every(raw => raw.startsWith('blob:')
    ? httpsUrl(raw.slice(5))?.origin === origin : httpsUrl(raw)?.origin === origin)) return false
  return name.length <= 160 && !/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) &&
    !/^(?:[. ]|(?:con|aux|prn|nul|com\d|lpt\d)\s*\.)/i.test(name) &&
    /\.(?:png|jpe?g|gif|webp|bmp|avif|pdf|txt|md|csv|json|docx|xlsx|pptx|odt|ods|mp3|wav|m4a|mp4|webm|mov|zip)$/i.test(name)
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function fitBounds(work: Rectangle, saved?: Rectangle): Rectangle {
  const valid = saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isSafeInteger)
  const width = clamp(valid ? saved.width : 1300, 640, work.width)
  const height = clamp(valid ? saved.height : 860, 420, work.height)
  const x = valid ? saved.x : work.x + Math.floor((work.width - width) / 2)
  const y = valid ? saved.y : work.y + Math.floor((work.height - height) / 2)
  return {x: clamp(x, work.x, work.x + work.width - width), y: clamp(y, work.y, work.y + work.height - height), width, height}
}

/** Local coordinates in DIP; never multiply the global (possibly negative) origin by a scale factor. */
export function cropRect(input: unknown, viewport: Size, image: Size): Rectangle | undefined {
  if (!Array.isArray(input) || input.length !== 4 || !input.every(Number.isSafeInteger)) return
  const [left, top, right, bottom] = input
  if (left < 0 || top < 0 || right > viewport.width || bottom > viewport.height ||
      right - left < 2 || bottom - top < 2 || image.width <= 0 || image.height <= 0) return
  const sx = image.width / viewport.width, sy = image.height / viewport.height
  const x = Math.ceil(left * sx), y = Math.ceil(top * sy)
  const width = Math.floor(right * sx) - x, height = Math.floor(bottom * sy) - y
  if (width > 0 && height > 0) return {x, y, width, height}
}
