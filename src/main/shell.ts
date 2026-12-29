import { profileBounds } from './profile-policy.ts'
import { browserLogin, browserLoginTarget, desktopOrigin } from './browser-login.ts'
import { app, BrowserWindow, dialog, Menu, safeStorage, screen, shell, WebContentsView } from 'electron'
import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventData, FileData, Settings } from '../shared/types.ts'
import { accessOrigin, AccessNavigation, externalLink, fitBounds, httpsUrl, safeDownload, workspacePath } from './shell-policy.ts'
import { selectRegion } from './shell-crop.ts'

const isolated = {
  sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
  webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, navigateOnDragDrop: false,
  devTools: false, safeDialogs: true, spellcheck: false
}

// This document is behind the view, never loaded into the authenticated session.
const recovery = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-cGxhbmU='; base-uri 'none'; form-action 'none'">
<title>Plane Desktop</title><style nonce="cGxhbmU=">
:root {color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
body {display:grid;place-items:center;min-height:100vh;margin:0} main {max-width:34rem;padding:2rem}
h1 {font-size:1.55rem;letter-spacing:-.03em} p {margin-bottom:1.5rem}
nav {display:flex;flex-wrap:wrap;gap:.65rem} a {color:inherit;text-decoration:none;padding:.6rem 1rem;border:1px solid #8889;border-radius:8px;font-weight:500}
a:hover {background:#8882} a:first-child {background:#2952ce;color:white} a:first-child:hover {background:#1d40b5}
a:focus-visible {outline:3px solid #5885ff;outline-offset:3px}
</style></head><body><main><h1>No se pudo abrir Plane</h1>
<p>Comprueba la conexión o vuelve a iniciar sesión. Mientras tanto puedes crear tareas en este equipo y revisar los envíos pendientes.</p>
<nav><a href="https://offline.invalid/retry">Reintentar</a><a href="https://offline.invalid/capture">Nueva tarea</a>
<a href="https://offline.invalid/queue">Pendientes</a><a href="https://offline.invalid/browser">Abrir Plane en el navegador</a></nav>
</main></body></html>`)

type State = { bounds?: Electron.Rectangle; display?: number; maximized?: boolean; route?: string }

function canEncrypt() {
  return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' ||
    !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()))
}

export class Shell {
  private readonly origin: string
  private readonly stateFile: string
  private main?: BrowserWindow
  private view?: WebContentsView
  private path = '/'
  private offline = false
  private destroyed = false
  private prompting = false
  private readonly access = new AccessNavigation()
  private timer?: ReturnType<typeof setTimeout>
  private crop?: AbortController
  private signingIn?: AbortController

  constructor(private settings: Settings, private readonly session: Electron.Session,
    private readonly local: BrowserWindow, private readonly onEvent: (event: EventData) => void,
    private readonly resources: string, private readonly afterAccess: () => Promise<void>) {
    this.origin = httpsUrl(settings.origin)?.origin ?? ''
    const id = createHash('sha256').update(JSON.stringify([this.origin, settings.profile, settings.workspace])).digest('hex')
    this.stateFile = join(app.getPath('userData'), `window-${id}.json`)
  }

  open(url?: string): void {
    if (this.destroyed || this.crop) return
    if (!this.origin) return this.onEvent({action: 'settings'})
    const target = url === undefined ? undefined : httpsUrl(url.startsWith('/') ? this.origin + url : url)
    if (url !== undefined && target?.origin !== this.origin) return
    const first = !this.main
    if (first) this.create()
    const win = this.main!
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (target || first || this.offline) this.load(target?.href ?? this.origin + this.path)
    this.view!.webContents.focus()
  }

  toggle(): void {
    if (this.main?.isVisible() && !this.main.isMinimized()) this.hide()
    else this.open()
  }

  hide(): void { this.main?.hide() }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.signingIn?.abort()
    this.crop?.abort()
    this.save()
    this.closeProfile()
    this.main?.destroy()
  }

  async screen(): Promise<FileData | undefined> {
    if (this.destroyed || this.crop) return
    const task = this.crop = new AbortController()
    try {
      return await selectRegion(this.resources, [this.local, ...(this.main ? [this.main] : [])], task.signal)
    } finally { this.crop = undefined }
  }

  async signIn(): Promise<void> {
    if (this.destroyed || this.signingIn || this.origin !== desktopOrigin || this.crop) return
    this.open()
    const win = this.main!
    const controller = this.signingIn = new AbortController()
    const waiting = new AbortController()
    try {
      const cookie = await browserLogin(async url => {
        if (this.destroyed || controller.signal.aborted) throw Error()
        void dialog.showMessageBox(win, {
          type: 'info', title: 'Plane Desktop', message: 'Continúa en tu navegador',
          detail: 'Autoriza el acceso a Plane en Cloudflare. Esta ventana volverá a abrirse al terminar. Tienes cinco minutos.',
          buttons: ['Cancelar'], cancelId: 0, signal: waiting.signal
        }).then(() => { if (!waiting.signal.aborted) controller.abort() }, () => controller.abort())
        await shell.openExternal(url)
      }, controller.signal)
      if (this.destroyed || controller.signal.aborted) return
      waiting.abort()
      await this.session.cookies.set(cookie)
      if (this.destroyed || controller.signal.aborted) return
      await this.afterAccess()
      if (this.destroyed || controller.signal.aborted) return
      this.open(this.origin + this.path)
    } catch {
      waiting.abort()
      if (!this.destroyed && !controller.signal.aborted && !win.isDestroyed()) {
        win.show()
        void dialog.showMessageBox(win, {type:'warning', message:'No se pudo completar el acceso con Cloudflare',
          detail:'Vuelve a iniciar sesión desde Ajustes → Cuenta. Comprueba que has autorizado Plane en el navegador antes de que pasen cinco minutos.',
          buttons:['Aceptar']}).catch(() => {})
      }
    } finally {
      waiting.abort()
      this.signingIn = undefined
    }
  }

  private restore(): State {
    try {
      const state: State = JSON.parse(readFileSync(this.stateFile, 'utf8'))
      if (state.route && canEncrypt()) {
        const path = safeStorage.decryptString(Buffer.from(state.route, 'base64'))
        this.path = workspacePath(this.origin + path, this.origin, this.settings.workspace) ?? '/'
      }
      return state ?? {}
    } catch { return {} }
  }

  private scheduleSave = () => {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), 400)
  }

  private save() {
    clearTimeout(this.timer)
    const win = this.main
    if (!win || win.isDestroyed()) return
    try {
      const bounds = win.getNormalBounds()
      const state: State = {bounds, display: screen.getDisplayMatching(bounds).id, maximized: win.isMaximized()}
      if (this.path !== '/' && canEncrypt()) state.route = safeStorage.encryptString(this.path).toString('base64')
      writeFileSync(this.stateFile + '.tmp', JSON.stringify(state), {mode: 0o600})
      renameSync(this.stateFile + '.tmp', this.stateFile)
    } catch { /* Geometry is optional. Do not log paths or fall back to plaintext. */ }
  }

  private panel?: WebContentsView
  get profileContents() { return this.panel?.webContents }
  get settingsOwner() { return this.panel && this.main ? this.main : this.local }
  applySettings(settings: Settings) { this.settings = settings }

  private closeProfile() {
    const panel = this.panel
    this.panel = undefined
    if (!panel) return
    if (this.main && !this.main.isDestroyed()) this.main.contentView.removeChildView(panel)
    if (!panel.webContents.isDestroyed()) panel.webContents.close({waitForBeforeUnload: false})
  }

  private placeProfile(win: BrowserWindow, bounds: Electron.Rectangle) {
    if (!this.panel) {
      const panel = this.panel = new WebContentsView({webPreferences: {
        ...isolated, partition: 'local-ui', preload: join(__dirname, 'preload.cjs')
      }})
      const wc = panel.webContents
      wc.on('will-frame-navigate', e => e.preventDefault())
      wc.setWindowOpenHandler(() => ({action:'deny'}))
      wc.on('will-attach-webview', e => e.preventDefault())
      const failed = () => { if (this.panel === panel) this.closeProfile() }
      wc.once('render-process-gone', failed)
      win.contentView.addChildView(panel)
      void wc.loadFile(join(__dirname, '../dist/index.html'), {hash:'profile-settings'}).catch(failed)
    }
    this.panel.setBounds(bounds)
    this.panel.setVisible(true)
  }

  private create() {
    const saved = this.restore()
    const display = screen.getAllDisplays().find(d => d.id === saved.display)
    const work = (display ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea
    const win = this.main = new BrowserWindow({
      icon: join(this.resources, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      ...fitBounds(work, saved.bounds), show: false, title: 'Plane Desktop', autoHideMenuBar: true,
      minWidth: Math.min(640, work.width), minHeight: Math.min(420, work.height),
      webPreferences: {...isolated, partition: 'plane-recovery'}
    })
    const view = this.view = new WebContentsView({webPreferences: {
      ...isolated, session: this.session,
      preload: this.origin === desktopOrigin ? join(__dirname, 'profile-preload.cjs') : undefined
    }})
    const wc = view.webContents
    wc.ipc.on('profile:bounds', (event, rect: unknown) => {
      if (this.destroyed || this.offline || this.view !== view || this.origin !== desktopOrigin ||
          wc.isDestroyed() || event.sender !== wc || event.senderFrame !== wc.mainFrame ||
          httpsUrl(wc.getURL())?.origin !== desktopOrigin) return
      if (rect === null) return this.closeProfile()
      const bounds = profileBounds(rect, wc.getZoomFactor(), win.getContentBounds())
      if (!bounds) return this.panel?.setVisible(false)
      if (!this.panel && (!win.isFocused() || !wc.isFocused() || this.signingIn || this.crop)) return
      this.placeProfile(win, bounds)
    })
    wc.on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (main && !inPlace) this.closeProfile()
    })
    this.protect(wc, win)
    win.setMenu(null)
    win.contentView.addChildView(view)
    const resize = () => {
      const {width, height} = win.getContentBounds()
      view.setBounds({x: 0, y: 0, width, height})
      this.scheduleSave()
    }
    const reposition = () => {
      if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) {
        const bounds = win.getBounds()
        win.setBounds(fitBounds(screen.getDisplayMatching(bounds).workArea, bounds))
      }
    }
    screen.on('display-removed', reposition)
    screen.on('display-metrics-changed', reposition)
    win.on('move', this.scheduleSave)
    win.on('resize', resize)
    win.on('maximize', this.scheduleSave)
    win.on('unmaximize', this.scheduleSave)
    win.on('focus', () => { if (!this.offline && !wc.isDestroyed()) wc.focus() })
    win.on('app-command', (e, command) => {
      if (command === 'browser-backward' || command === 'browser-forward') {
        e.preventDefault()
        this.history(command === 'browser-forward')
      }
    })
    win.on('close', e => {
      if (this.destroyed) return
      e.preventDefault()
      this.signingIn?.abort()
      if (this.settings.tray) this.hide()
      else { this.destroy(); app.quit() }
    })
    win.once('closed', () => {
      this.closeProfile()
      clearTimeout(this.timer)
      screen.off('display-removed', reposition)
      screen.off('display-metrics-changed', reposition)
      this.session.off('will-download', this.download)
      this.session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
      this.session.setPermissionCheckHandler(() => false)
      this.view = undefined
      this.main = undefined
      if (!wc.isDestroyed()) wc.close({waitForBeforeUnload: false})
    })
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
    win.webContents.on('will-frame-navigate', e => {
      e.preventDefault()
      if (!e.isMainFrame || !this.offline || this.destroyed) return
      switch (e.url) {
        case 'https://offline.invalid/retry': this.open(); break
        case 'https://offline.invalid/capture': this.onEvent({action: 'capture'}); break
        case 'https://offline.invalid/queue': this.onEvent({action: 'queue'}); break
        case 'https://offline.invalid/browser': void shell.openExternal(this.origin + '/').catch(() => {}); break
      }
    })
    void win.loadURL(recovery).catch(() => {})
    resize()
    if (saved.maximized === true) win.maximize()
  }

  private load(url: string) {
    if (this.destroyed || !this.view || !this.access.allows(url, this.origin, true, this.view.webContents.getURL())) return
    this.view.setVisible(true)
    this.offline = false
    // did-fail-load handles errors; avoid logging URLs, including Access callbacks.
    void this.view.webContents.loadURL(url).catch(() => {})
  }

  private failed = () => {
    if (this.destroyed) return
    this.closeProfile()
    this.offline = true
    this.view?.setVisible(false)
    if (this.main?.isFocused()) this.main.webContents.focus()
  }

  private remember(url: string) {
    const path = workspacePath(url, this.origin, this.settings.workspace)
    if (path && path !== this.path) {
      this.path = path
      this.scheduleSave()
    }
  }

  private history(forward: boolean) {
    const history = this.view?.webContents.navigationHistory
    if (!history || this.offline) return
    if (forward && history.canGoForward()) history.goForward()
    else if (!forward && history.canGoBack()) history.goBack()
  }

  private async external(raw: string) {
    const win = this.main
    const wc = this.view?.webContents
    const url = externalLink(raw, this.origin)
    if (!win?.isFocused() || !url || this.prompting || !wc || httpsUrl(wc.getURL())?.origin !== this.origin) return
    this.prompting = true
    try {
      const {response} = await dialog.showMessageBox(win, {type: 'question', buttons: ['Cancelar', 'Abrir'],
        defaultId: 0, cancelId: 0, message: `¿Abrir ${url.hostname} en el navegador?`, detail: url.href})
      if (response === 1 && !this.destroyed && win.isVisible()) await shell.openExternal(url.href)
    } catch { /* Cancel on OS errors. */ } finally { this.prompting = false }
  }

  private download = (event: Electron.Event, item: Electron.DownloadItem, wc: Electron.WebContents,
    frame: Electron.WebFrameMain | null) => {
    if (this.destroyed || !wc || wc !== this.view?.webContents || !wc.isFocused() || frame !== wc.mainFrame ||
        httpsUrl(wc.getURL())?.origin !== this.origin || !item.hasUserGesture() ||
        !safeDownload([...item.getURLChain(), item.getURL()], item.getFilename(), this.origin)) {
      event.preventDefault()
      return
    }
    item.setSaveDialogOptions({title: 'Guardar adjunto de Plane', defaultPath: join(app.getPath('downloads'), item.getFilename())})
  }

  private protect(wc: Electron.WebContents, win: BrowserWindow) {
    const allowCopy = (sender: Electron.WebContents | null, permission: string, url: string, main: boolean) =>
      sender === wc && !wc.isDestroyed() && wc.isFocused() && main && permission === 'clipboard-sanitized-write' &&
      httpsUrl(url)?.origin === this.origin && httpsUrl(wc.getURL())?.origin === this.origin
    this.session.setPermissionCheckHandler((sender, permission, origin, details) =>
      allowCopy(sender, permission, origin, details.isMainFrame))
    this.session.setPermissionRequestHandler((sender, permission, reply, details) =>
      reply(allowCopy(sender, permission, details.requestingUrl, details.isMainFrame)))
    this.session.setDisplayMediaRequestHandler((_request, reply) => reply(null))
    this.session.on('will-download', this.download)
    wc.on('will-attach-webview', event => event.preventDefault())
    wc.on('will-frame-navigate', e => {
      if (e.isMainFrame && browserLoginTarget(this.origin, wc.getURL(), e.url)) {
        e.preventDefault()
        if (win.isFocused() && (!e.initiator || e.initiator === wc.mainFrame)) void this.signIn()
        return
      }
      if (this.access.allows(e.url, this.origin, e.isMainFrame, wc.getURL())) return
      e.preventDefault()
      if (e.isMainFrame && (!e.initiator || e.initiator === wc.mainFrame)) {
        const source = httpsUrl(wc.getURL())?.origin
        if (source === accessOrigin || source === 'https://dash.cloudflare.com') {
          if (!this.prompting && win.isFocused()) {
            this.prompting = true
            void dialog.showMessageBox(win, { type: 'warning', message: 'No se pudo continuar el inicio de sesión',
              detail: 'Cloudflare solicitó un destino no permitido. Pulsa F5 para volver a intentarlo.', buttons: ['Aceptar'] })
              .catch(() => {}).finally(() => { this.prompting = false })
          }
        } else void this.external(e.url)
      }
    })
    wc.on('will-redirect', e => {
      if (!this.access.allows(e.url, this.origin, e.isMainFrame, wc.getURL())) {
        e.preventDefault()
        if (e.isMainFrame) this.failed()
      }
    })
    wc.setWindowOpenHandler(({url, postBody}) => {
      if (!postBody && wc.isFocused()) {
        if (browserLoginTarget(this.origin, wc.getURL(), url)) void this.signIn()
        else if (this.access.allows(url, this.origin, true, wc.getURL())) setImmediate(() => this.load(url))
        else void this.external(url)
      }
      return {action: 'deny'}
    })
    wc.on('did-fail-load', (_e, code, _description, _url, main) => {
      if (main && code !== -3) this.failed() // ERR_ABORTED also means download or superseded navigation
    })
    wc.on('render-process-gone', this.failed)
    wc.on('did-navigate', (_e, url, status) => {
      if (!this.access.allows(url, this.origin, true, wc.getURL()) || status >= 500) return this.failed()
      this.access.committed(url, this.origin)
      if (status >= 200 && status < 400) this.remember(url)
    })
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main) this.remember(url) })
    const zoom = (steps: number) => wc.setZoomLevel(steps ? Math.max(-3, Math.min(5, wc.getZoomLevel() + steps)) : 0)
    wc.on('zoom-changed', (_e, direction) => zoom(direction === 'in' ? 1 : -1))
    wc.on('before-input-event', (e, key) => {
      if (key.type !== 'keyDown' || key.isComposing || key.meta || key.modifiers.includes('isAltGr')) return
      if (key.alt && !key.control && !key.shift && ['ArrowLeft', 'ArrowRight'].includes(key.key)) {
        e.preventDefault()
        this.history(key.key === 'ArrowRight')
      } else if (key.control && !key.alt && ['+', '=', '-', '0'].includes(key.key)) {
        e.preventDefault()
        zoom(key.key === '0' ? 0 : key.key === '-' ? -1 : 1)
      } else if (!key.alt && !key.shift && (key.key === 'F5' || (key.control && key.key.toLowerCase() === 'r'))) {
        e.preventDefault()
        wc.reload()
      }
    })
    wc.on('context-menu', (_e, {editFlags, isEditable, selectionText}) => {
      if (!isEditable && !selectionText) return
      Menu.buildFromTemplate([
        {label: 'Cortar', enabled: editFlags.canCut, click: () => wc.cut()},
        {label: 'Copiar', enabled: editFlags.canCopy, click: () => wc.copy()},
        {label: 'Pegar', enabled: editFlags.canPaste, click: () => wc.paste()},
        {label: 'Seleccionar todo', enabled: editFlags.canSelectAll, click: () => wc.selectAll()}
      ]).popup({window: win})
    })
  }
}
