import {test} from 'node:test';import assert from 'node:assert/strict';import {remi,model} from '../src/main/remi.ts'
const device='pd_'+'X'.repeat(43)
test('STT online solo al origen fijo, sin PAT, cookies ni reenvíos',async()=>{
 const network:typeof fetch=async (url,options)=>{assert.equal(url,'https://audio.serguialescloud.dev/desktop/v1/transcribe');assert.equal(options?.credentials,'omit');assert.equal(options?.redirect,'error');assert.deepEqual(Object.keys(options!.headers!).sort(),['Content-Type','X-Plane-Device']);return Response.json({text:'  Prueba  '})};assert.equal(await remi(device,Buffer.alloc(10),undefined,network),'Prueba')})
test('Una clave del proveedor nunca se acepta como código del dispositivo',async()=>{let called=false;await assert.rejects(remi('sk-invalid',undefined,undefined,async()=>{called=true;return Response.json({model})}));assert(!called)})
test('No aceptar HTML ni seguir redirecciones en STT',async()=>{for(const r of [new Response('<html>'),new Response('',{status:302})])await assert.rejects(remi(device,undefined,undefined,async()=>r))})
