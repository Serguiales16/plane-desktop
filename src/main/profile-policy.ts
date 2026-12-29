// DOM CSS pixels -> Electron device independent pixels. Never accept screen coordinates.
export function profileBounds(input: unknown, zoom: number, area: {width: number, height: number}) {
  if (!Array.isArray(input) || input.length !== 4 || !Number.isFinite(zoom) || zoom <= 0 ||
    !input.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 65536)) return
  const [x,y,w,h] = input.map(n => Math.round(n * zoom))
  const width = Math.min(w, area.width - x), height = Math.min(h, area.height - y)
  if (width < 160 || height < 90 || y < 16) return
  return {x,y,width,height}
}

const actions = new Set(['snapshot','configure','update','model','logout','browserLogin','external','voice','cancelVoice'])
export const profileAction = (key: string) => actions.has(key)
