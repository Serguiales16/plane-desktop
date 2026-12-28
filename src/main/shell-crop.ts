import { BrowserWindow, desktopCapturer, powerMonitor, screen } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import type { FileData } from '../shared/types.ts'
import { cropRect } from './shell-policy.ts'

type Selection = {display: Electron.Display; input: unknown}

/** No frame is acquired until the user finishes selecting. Never send desktop pixels to a renderer. */
async function snapshot({display, input}: Selection, cancelled: () => boolean): Promise<FileData | undefined> {
  const {width, height} = display.bounds
  const thumbnailSize = {width: Math.round(width * display.scaleFactor), height: Math.round(height * display.scaleFactor)}
  const sources = await desktopCapturer.getSources({types: ['screen'], thumbnailSize, fetchWindowIcons: false})
  try {
    if (cancelled()) return
    const matches = sources.filter(source => source.display_id === String(display.id))
    const image = matches.length === 1 ? matches[0].thumbnail : undefined
    if (!image || image.isEmpty()) throw new Error('No se pudo identificar la pantalla. Revisa los permisos de captura.')
    const size = image.getSize()
    const rect = cropRect(input, display.bounds, size)
    if (!rect || Math.abs(size.width / width - size.height / height) > 0.01) {
      throw new Error('La imagen no corresponde al monitor seleccionado. Vuelve a intentarlo.')
    }
    const clipped = image.crop(rect)
    const png = clipped.toPNG()
    if (!png.length) throw new Error('No se pudo obtener el recorte.')
    if (png.length > 5_000_000) throw new Error('El recorte supera los 5 MB. Selecciona una región más pequeña.')
    return {name: `captura-${Date.now()}.png`, mime: 'image/png', data: png.toString('base64')}
  } finally { sources.length = 0 }
}

export async function selectRegion(resources: string, windows: BrowserWindow[], signal: AbortSignal): Promise<FileData | undefined> {
  if (signal.aborted) return
  const url = pathToFileURL(join(resources, 'crop.html')).href
  const screens = screen.getAllDisplays()
  const active = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const previous = windows.filter(w => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
  const focused = previous.find(w => w.isFocused())
  const overlays: BrowserWindow[] = []
  let finish!: (value?: Selection) => void
  const selection = new Promise<Selection | undefined>(resolve => { finish = resolve })
  let cancelled = false, locked = false
  const cancel = () => { cancelled = true; finish() }
  const lock = () => { locked = true; cancel() }
  const timer = setTimeout(cancel, 120_000)
  signal.addEventListener('abort', cancel, {once: true})
  powerMonitor.on('lock-screen', lock)
  powerMonitor.on('suspend', lock)
  screen.on('display-added', cancel)
  screen.on('display-removed', cancel)
  screen.on('display-metrics-changed', cancel)
  try {
    for (const w of previous) w.hide()
    for (const w of windows) if (!w.isDestroyed()) w.on('show', cancel)
    let primary: BrowserWindow | undefined
    const loaded = screens.map(display => {
      const win = new BrowserWindow({
        icon: join(resources, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
        ...display.bounds, show: false, frame: false, transparent: true, alwaysOnTop: true,
        skipTaskbar: true, hasShadow: false, resizable: false, movable: false, minimizable: false,
        maximizable: false, fullscreenable: false, backgroundColor: '#00000000',
        webPreferences: {
          preload: join(__dirname, 'crop-preload.cjs'), partition: 'plane-crop', sandbox: true,
          contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false,
          navigateOnDragDrop: false, devTools: false, disableDialogs: true
        }
      })
      overlays.push(win)
      if (display.id === active.id) primary = win
      win.setMenu(null)
      win.setBounds(display.bounds)
      win.setAlwaysOnTop(true, 'screen-saver')
      win.once('closed', cancel)
      const wc = win.webContents
      wc.setWindowOpenHandler(() => ({action: 'deny'}))
      wc.on('will-frame-navigate', e => e.preventDefault())
      wc.once('render-process-gone', cancel)
      wc.once('preload-error', cancel)
      const trusted = (e: Electron.IpcMainEvent) => !cancelled && !win.isDestroyed() && win.isVisible() &&
        e.sender === wc && e.senderFrame === wc.mainFrame && e.senderFrame.url === url && wc.getURL() === url
      wc.ipc.on('crop:cancel', e => { if (trusted(e)) cancel() })
      wc.ipc.on('crop:select', (e, input: unknown) => {
        if (!trusted(e)) return
        const {x, y, width, height} = win.getContentBounds()
        const b = display.bounds
        if (x !== b.x || y !== b.y || width !== b.width || height !== b.height || !cropRect(input, b, b)) return cancel()
        finish({display, input})
      })
      return win.loadURL(url)
    })
    await Promise.race([Promise.all(loaded), selection])
    if (cancelled || !primary) return
    for (const win of overlays) if (win !== primary) win.showInactive()
    primary.show()
    primary.focus()
    const choice = await selection
    if (!choice || cancelled) return
    for (const win of overlays) win.hide()
    // Let the compositor remove the selection border before reading the frame.
    await delay(100)
    if (cancelled) return
    return await snapshot(choice, () => cancelled)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    powerMonitor.off('lock-screen', lock)
    powerMonitor.off('suspend', lock)
    screen.off('display-added', cancel)
    screen.off('display-removed', cancel)
    screen.off('display-metrics-changed', cancel)
    for (const win of overlays) if (!win.isDestroyed()) win.destroy()
    for (const win of windows) if (!win.isDestroyed()) win.off('show', cancel)
    if (!signal.aborted && !locked) {
      for (const w of previous) if (!w.isDestroyed()) w.showInactive()
      if (focused && !focused.isDestroyed()) focused.focus()
    }
  }
}
