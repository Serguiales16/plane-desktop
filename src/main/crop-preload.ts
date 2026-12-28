import { ipcRenderer } from 'electron'

// Isolated world only. No bridge or image pixels are exposed to page scripts.
window.addEventListener('DOMContentLoaded', () => {
  const box = document.getElementById('area')!
  const point = document.getElementById('point')!
  const cancel = document.querySelector('button')!
  const status = document.querySelector('output')!
  let start: [number, number] | undefined
  let x = Math.round(innerWidth / 2), y = Math.round(innerHeight / 2)
  const stop = () => ipcRenderer.send('crop:cancel')
  const rect = () => [Math.min(start![0], x), Math.min(start![1], y), Math.max(start![0], x), Math.max(start![1], y)]

  function move(a: number, b: number, keyboard = false) {
    x = Math.min(innerWidth, Math.max(0, Math.round(a)))
    y = Math.min(innerHeight, Math.max(0, Math.round(b)))
    point.hidden = !keyboard
    if (keyboard) {
      point.style.left = `${x}px`
      point.style.top = `${y}px`
      status.value = `${start ? 'Segunda esquina' : 'Primera esquina'}: ${x}, ${y}`
    }
    if (!start) return
    const [left, top, right, bottom] = rect()
    document.body.classList.add('selecting')
    box.hidden = false
    Object.assign(box.style, {left: `${left}px`, top: `${top}px`, width: `${right-left}px`, height: `${bottom-top}px`})
  }
  function confirm() {
    if (!start) { start = [x, y]; move(x, y, true); return }
    const [l, t, r, b] = rect()
    if (r-l >= 2 && b-t >= 2) ipcRenderer.send('crop:select', [l,t,r,b])
  }
  cancel.addEventListener('click', stop)
  window.addEventListener('pointerdown', e => {
    if (e.target === cancel || !e.isPrimary || e.button !== 0) return
    document.body.setPointerCapture(e.pointerId)
    move(e.clientX, e.clientY)
    start ??= [x, y]
    move(x, y)
  })
  window.addEventListener('pointermove', e => { if (e.isPrimary) move(e.clientX, e.clientY) })
  window.addEventListener('pointerup', e => {
    if (!start || !e.isPrimary || e.button !== 0) return
    move(e.clientX, e.clientY)
    confirm()
  })
  window.addEventListener('pointercancel', stop)
  window.addEventListener('contextmenu', e => { e.preventDefault(); stop() })
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') return stop()
    const step = e.shiftKey ? 20 : 1
    switch (e.key) {
      case 'Enter': if (e.target === cancel || e.repeat) return; confirm(); break
      case 'ArrowLeft': move(x-step, y, true); break
      case 'ArrowRight': move(x+step, y, true); break
      case 'ArrowUp': move(x, y-step, true); break
      case 'ArrowDown': move(x, y+step, true); break
      default: return
    }
    e.preventDefault()
  })
})
