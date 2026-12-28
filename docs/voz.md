# Dictado local en Windows x64

## Uso

En Ajustes → Voz elige **Small** (predeterminado) o **Base** (más ligero). Descarga el modelo solo si aceptas contactar con Hugging Face y su CDN, o importa el `.bin` multilingüe exacto. No se descargan modelos al arrancar. Una descarga interrumpida se reanuda al volver a solicitarla si el servidor admite `Range`; si responde con el archivo entero se reinicia. Eliminar quita el modelo y su descarga parcial. La entrada por teclado no exige tener motor ni modelo.

Selecciona un micrófono y prueba su nivel. Permite su uso en Windows. Pulsa **Ctrl+Alt+V** para iniciar y de nuevo para detener, o usa Detener. Esc descarta la grabación. El límite es 120 segundos; silencio = 0 desactiva el final automático por silencio. Si está activado se dan al menos seis segundos para empezar a hablar. Comprueba los nombres, destino y fecha en la vista previa antes de confirmar: **la voz no publica tareas**.

- «Upango, mañana revisar con Alfonso los pedidos duplicados de Shopify, prioridad alta». Una mención a Shopify no cambia el proyecto. UPANGO es solo Plane.
- «Revisar el pedido, estado Entrada, etiqueta Compras, módulo ERP, responsable Alba». Separa las propiedades con comas. Solo se proponen IDs con coincidencia inequívoca en el proyecto elegido. Si no existen, revisa el aviso y el texto.
- «Añade a la descripción que hay que revisar el error 429» amplía el borrador sin reinterpretar su contenido. Si ya hay título, el nuevo texto no lo reemplaza.
- Hoy, mañana, pasado mañana, días de la semana, `DD/MM/AAAA`, `AAAA-MM-DD` y «12 de mayo» se resuelven al capturar en Europe/Madrid. Si se dice el día de la semana actual, propone el siguiente con aviso. Si falta el año, propone la próxima ocurrencia y avisa. Las horas y franjas pasan a la descripción, no programan alarmas.

## Motor y privacidad

Web Audio en la ventana local entrega PCM mono a 16 kHz. No se graba a disco: se convierte a WAV PCM16 en memoria, se pasa por stdin (`-f -`) al ejecutable y se lee el texto por stdout. El proceso hijo usa CPU (`-ng`), español (`-l es`) y el vocabulario editable como `--prompt` (visible en los argumentos del proceso local; no introduzcas secretos). Se descarta stderr y no se registran audio ni transcripciones. El borrador de texto sí sigue las reglas normales de guardado de la aplicación. No se utiliza Python, servidor de dictado ni servicio remoto de voz. `Interpreter` define la función intercambiable de interpretación local; no hay adaptador REMI habilitado ni contrato autorizado.

El micrófono se suelta al terminar o cancelar. El proceso principal cancela en bloqueo, suspensión y salida. Cada dictado usa un proceso con límite de 180 segundos y libera el modelo al finalizar. `Voice.timings` conserva en RAM solo el primer tiempo y el último posterior por modelo, incluida la verificación. «Posterior» puede beneficiarse de la caché del sistema, no implica un modelo residente. El filtro de energía, variación y cruces por cero más los controles de silencio del motor son heurísticos; el ruido variable puede engañarlos y una voz muy baja puede no detectarse. La captura usa `ScriptProcessorNode` de Chromium (API obsoleta; revisar al actualizar Electron).

## Compilación y verificación

Con Node 24 y las dependencias de desarrollo del bloqueo instaladas (`unzipper` 0.12.5 está en el árbol de compilación), ejecuta `node scripts/whisper.mjs` antes de empaquetar. El script de Windows del proyecto ya incluye este paso. Usa [whisper.cpp v1.8.2 CPU x64](https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip), SHA-256 `b1514ebc099765e39fa37eb780b92a140a94c86bb0b3b3d98226b38825979732`. No uses variantes CUDA, Win32 o BLAS. Si tienes ese ZIP verificado, en PowerShell:

```powershell
$env:WHISPER_ZIP = 'C:\descargas\whisper-bin-x64.zip'
node scripts/whisper.mjs
```

El script verifica el ZIP antes de abrirlo, valida la arquitectura PE AMD64 del CLI y sus DLL, añade licencia y manifiesto y en Windows prueba `--help`. Los archivos van en `resources/whisper` y se distribuyen en `resources/client/whisper` fuera del ASAR. Si falla la preparación, se detiene el empaquetado. No se incluyen modelos en el instalador.

Modelos [ggerganov/whisper.cpp, revisión 5359861](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1):

| Archivo | Bytes | SHA-256 |
|---|---:|---|
| `ggml-small.bin` | 487601967 | `1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b` |
| `ggml-base.bin` | 147951465 | `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe` |

Se guardan en `models` bajo el directorio de datos de la app. Se verifica tamaño y SHA-256 antes de sustituir el archivo instalado y antes de cada ejecución del CLI. La lista rápida de instalados solo comprueba tipo y tamaño y excluye modelos ya detectados como corruptos. El progreso alcanza 100 únicamente al terminar la instalación.

## Evidencia y validaciones pendientes

`node --test test/voice.test.ts`: pruebas sin grabaciones ni modelos, con fechas inyectadas, entradas sintéticas y simulaciones de permisos, Web Audio y descarga parcial. Linux x64, Node 24.22.3: nueve pruebas correctas. El script rechazó un archivo con SHA incorrecto; la descarga de GitHub desde Node fue bloqueada por el proxy. No se ha certificado el ZIP extraído ni la ejecución en Windows.

Pendiente en Windows x64 limpio y autorizado: comprobar DLL y compatibilidad CPU, probar ambos modelos y el micrófono real sin red, cancelación por bloqueo, detección de silencio, frases de la sección 7, nombres con acentos y tiempos por modelo con el primer dictado y repeticiones de igual duración. Registrar la versión del sistema, CPU, RAM, duración y latencias, no las grabaciones. No se han medido tiempos reales de inferencia en Linux.

## Opción en línea: GPT-4o Transcribe vía REMI

En Ajustes → Voz está disponible el selector del motor. El predeterminado sigue siendo Whisper local. GPT-4o Transcribe necesita emparejamiento: el formulario acepta únicamente el código de dispositivo para el servicio de voz, nunca la clave de OpenAI o de Plane. El cliente no recibe la clave del proveedor. Desactivar la opción y guardar, o cerrar sesión, retira la credencial local. El coste de la API corresponde a la cuenta del servidor. La prueba de nivel del micrófono no transmite audio. El modo en línea no es offline: envía el WAV a REMI y de allí a OpenAI; no se produce cambio automático de proveedor. Cancelar después del envío no garantiza que el proveedor no haya procesado el audio. Revisar la tarjeta antes de aceptar.

La integración opcional `server/desktop_stt.py` se instala exclusivamente en el receptor de voz autorizado, NO dentro del instalador, mediante `app.include_router(router)`. Requiere OPENAI_APIKEY y una credencial PLANE_STT_DEVICE independiente (`pd_` y 32 bytes aleatorios en base64url sin relleno). No usar tokens del agente. Máximo 120 s, WAV 16 kHz mono PCM16, dos solicitudes simultáneas y 8/min o 60/h por proceso. El código de dispositivo es revocable en el servidor, no compartirlo en tickets. La aplicación comprueba el contrato y el modelo por HTTPS antes de guardar. La publicación del cliente no despliega el receptor automáticamente.
