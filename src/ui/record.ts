const rate = 16000
const maxSeconds = 120

export async function startRecording(
  device: string, silence: number, onLevel: (n: number) => void, onEnd: (samples: Float32Array) => void
): Promise<{stop(): void, cancel(): void}> {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: false, audio: {
      ...(device ? {deviceId: {exact: device}} : {}), channelCount: 1,
      noiseSuppression: true, echoCancellation: true, autoGainControl: true
    }})
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Permiso de micrófono denegado. Revisa Privacidad de Windows o usa el teclado.')
    }
    throw new Error('Micrófono no disponible. Elige otro dispositivo o usa el teclado.')
  }
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let node: ScriptProcessorNode | undefined
  let timer: number | undefined
  let closed = false
  let length = 0
  let lastSound = 0
  const samples = new Float32Array(rate * maxSeconds)
  const cancel = () => finish(false)
  const stop = () => finish(true)
  function finish(keep: boolean) {
    if (closed) return
    closed = true
    window.clearTimeout(timer)
    window.removeEventListener('pagehide', cancel)
    for (const track of stream.getTracks()) {
      track.removeEventListener('ended', stop)
      track.stop()
    }
    if (node) node.onaudioprocess = null
    source?.disconnect()
    node?.disconnect()
    void context?.close().catch(() => {})
    const result = keep && lastSound ? samples.slice(0, length) : new Float32Array()
    samples.fill(0)
    if (keep) onEnd(result)
  }
  try {
    if (document.hidden) throw new Error()
    window.addEventListener('pagehide', cancel, {once: true})
    for (const track of stream.getTracks()) track.addEventListener('ended', stop, {once: true})
    context = new AudioContext({sampleRate: rate})
    if (context.sampleRate !== rate) throw new Error()
    source = context.createMediaStreamSource(stream)
    // Chromium resamples to the context rate and mixes down to one input channel.
    // No generated worklet URL or relaxed CSP. Leave the output silent.
    node = context.createScriptProcessor(1024, 1, 1)
    node.onaudioprocess = ({inputBuffer}) => {
      if (closed) return
      const chunk = inputBuffer.getChannelData(0).subarray(0, samples.length - length)
      samples.set(chunk, length)
      length += chunk.length
      let power = 0
      for (const v of chunk) power += v * v
      const rms = Math.sqrt(power / chunk.length)
      onLevel(Math.min(1, rms * 8))
      if (rms > 0.009) lastSound = length
      const timeout = lastSound ? silence : Math.max(6, silence)
      if (length === samples.length || (silence > 0 && length - lastSound >= timeout * rate)) stop()
    }
    source.connect(node)
    node.connect(context.destination)
    timer = window.setTimeout(stop, maxSeconds * 1000)
    await context.resume()
    return {stop, cancel}
  } catch {
    cancel()
    throw new Error('No se pudo iniciar el micrófono. Puedes escribir la tarea.')
  }
}
