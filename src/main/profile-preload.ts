import { ipcRenderer } from 'electron'

// Only geometry crosses this isolated world. No web API or response channel.
if (process.isMainFrame && location.origin === 'https://plane.serguialescloud.dev') {
  const ready = () => {
    document.documentElement.dataset.planeDesktopSettings = 'inline-v1'
    window.dispatchEvent(new Event('plane-desktop-ready'))
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true })
  else ready()
  let frame = 0, last = ''
  const clear = () => {
    cancelAnimationFrame(frame)
    if (last) ipcRenderer.send('profile:bounds', null)
    last = ''
  }
  document.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || !document.hasFocus() || !(event.target instanceof Element)) return
    const button = event.target.closest('button[data-plane-desktop-tab="inline-v1"]')
    if (!button || button.matches(':disabled')) return
    cancelAnimationFrame(frame)
    const deadline = performance.now() + 1000
    let pane: Element | undefined
    const track = () => {
      if (!pane) pane = Array.from(document.querySelectorAll('[data-plane-desktop-pane="inline-v1"]'))
        .find(node => node.getClientRects().length && !node.closest('[inert], [aria-hidden="true"]'))
      if (!pane && performance.now() < deadline) { frame = requestAnimationFrame(track); return }
      if (!pane?.isConnected) return clear()
      const {x, y, width, height} = pane.getBoundingClientRect()
      const visible = width > 0 && height > 0 && pane.contains(document.elementFromPoint(x + width/2, y + height/2))
      const rect = visible ? [x,y,width,height].map(Math.round) : []
      const key = rect.join(',') + ':' + window.devicePixelRatio
      if (key !== last) {
        ipcRenderer.send('profile:bounds', rect)
        last = key
      }
      frame = requestAnimationFrame(track)
    }
    frame = requestAnimationFrame(track)
  }, true)
  window.addEventListener('pagehide', clear)
}
