const base='https://audio.serguialescloud.dev/desktop/v1/'
export const model='gpt-4o-transcribe'
export async function remi(device:string,audio?:Buffer,abort?:AbortSignal,transport:typeof fetch=fetch):Promise<string>{
 if(!/^pd_[a-zA-Z0-9_-]{43}$/.test(device)) throw Error('Se requiere emparejamiento con REMI')
 const timeout=AbortSignal.timeout(audio?60000:10000)
 const response=await transport(base+(audio?'transcribe':'ready'),{method:audio?'POST':'GET',headers:{'X-Plane-Device':device,...(audio?{'Content-Type':'audio/wav'}:{})},body:audio?new Uint8Array(audio):undefined,signal:abort?AbortSignal.any([timeout,abort]):timeout,credentials:'omit',cache:'no-store',redirect:'error'})
 if(response.status!==200||response.redirected||!response.headers.get('content-type')?.startsWith('application/json'))throw Error('REMI no disponible')
 const result=await response.json() as {text?:unknown;model?:unknown}
 if(!audio&&result.model===model)return model
 if(audio&&typeof result.text==='string'&&result.text.length<12001)return result.text.trim()
 throw Error('Respuesta no válida')
}
