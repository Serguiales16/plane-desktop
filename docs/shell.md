# Ventana de Plane y recorte

`Shell` recibe la sesión persistente del perfil desde `main.ts`. Solo crea el contenedor y su `WebContentsView` al abrir Plane; `destroy()` libera ambos, no cierra la interfaz React ni borra cookies. Hay que destruir la instancia al cambiar de perfil y antes de salir. Con bandeja, cerrar oculta la ventana y los atajos siguen operativos mientras viva el proceso. Sin bandeja, cerrar la principal solicita salir. La gestión de la bandeja, los atajos y el borrado de la sesión pertenecen a `main.ts`.

## Navegación y autenticación

- La vista remota usa sandbox, aislamiento de contexto y seguridad web. Sin preload, Node, inyección en el tablero ni excepciones TLS. No se conceden permisos de cámara, micrófono, pantalla ni lectura del portapapeles. La escritura saneada requiere la vista enfocada y el marco principal del origen configurado. Copiar y pegar por acción del usuario sigue siendo nativo.
- Navegación principal solo por HTTPS al origen configurado y `steep-dust-b3b2.cloudflareaccess.com`. Se permite el marco de desafío `challenges.cloudflare.com`. El botón de Cloudflare inicia OAuth en `dash.cloudflare.com` únicamente desde la página de Access del servidor configurado, con PKCE S256 y retorno fijo a `oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback`. Solo se admiten las rutas de acceso en el marco principal y por un máximo de 15 minutos, hasta volver a Access o Plane. No se registran parámetros de sesión. La sesión web de Plane es independiente. No se importan cookies, no se reenvían claves y no hay retorno de autenticación desde el navegador externo.
- No se crean ventanas emergentes. Los enlaces internos GET se reabren en la vista. Los externos HTTPS válidos desde Plane requieren confirmación del destino en un diálogo nativo; no se abren redirecciones externas. La política de marcos no es un cortafuegos de los subrecursos de la web.
- Los adjuntos descargables requieren gesto de usuario, marco principal enfocado, nombre y extensión admitidos y cadena íntegra del mismo origen (incluido `blob:` de Plane). Se usa el diálogo de guardado, nunca se ejecuta lo descargado. Descargas por CDN ajena o sin gesto reconocido pueden quedar bloqueadas. No se inspecciona el contenido de documentos ni ZIP.
- Atrás/adelante: `Alt` + flecha izquierda/derecha o botones de navegación del ratón. Zoom: `Ctrl` + `+`, `-` o `0`. Recarga: `Ctrl+R` o `F5`. No se interceptan Ctrl+Alt, AltGr ni la composición de texto.
- Fallos de carga principal, redirecciones no admitidas y errores 5xx muestran una página local de reconexión con acceso a nueva tarea, pendientes y navegador. No detecta todos los fallos de API internos de una SPA ya cargada ni permite editar offline el tablero.
- Posición, monitor, tamaño y maximización en `userData/window-<hash>.json`, separados por origen, perfil y espacio. La última ruta se limita al espacio, sin consulta ni fragmento, y se cifra con `safeStorage`; sin almacén seguro no se conserva la ruta. Al faltar el monitor se reajusta al área útil disponible.

## Recorte

`resources/crop.html` es una superficie local sin scripts de página. El preload aislado `out/crop-preload.cjs` envía solo selección o cancelación. Se comprueban `WebContents`, marco, URL local, visibilidad, dimensiones y coordenadas. Se superpone una ventana por pantalla. Arrastra, marca dos esquinas o usa flechas y Enter (Mayús mueve 20 unidades). Esc, botón derecho, bloqueo, suspensión, cambios de pantalla o dos minutos de espera cancelan. El recorte es de **un monitor a la vez**, no une monitores.

La selección es en vivo. Se ocultan las ventanas y, solo al confirmar, `desktopCapturer` obtiene las imágenes en memoria. Si no puede asociar inequívocamente `display_id` y geometría, no adivina. Convierte coordenadas locales según el tamaño de imagen devuelto, redondea hacia dentro, descarta las referencias a fotogramas completos y devuelve solo el PNG en base64, máximo 5 MB. No persiste fotogramas ni sube nada. El contenido puede cambiar entre selección y captura: comprueba la miniatura antes de enviar. La vista previa y quitar el adjunto corresponden a React.

## Verificación

En Linux con Node 24, dependencias ya disponibles: `npm run typecheck`. Prueba mínima de las políticas sin iniciar Electron, acceder a la red ni capturar el escritorio:

```sh
node --experimental-transform-types --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {allowedNavigation as allow, accessOrigin, workspacePath, cropRect, safeDownload} from './src/main/shell-policy.ts'
const base='https://plane.example.org'
assert(allow(accessOrigin+'/login',base,true))
for(const url of ['file:///tmp/x','javascript:alert(1)',base+'.example.org','blob:'+base+'/x','https://other.cloudflareaccess.com/']) assert(!allow(url,base,true))
assert.equal(workspacePath(base+'/test/project/5?code=x#abc',base,'test'),'/test/project/5')
assert(!safeDownload([base+'/x'],'demo.pdf.exe',base))
assert(!safeDownload([base+'/x','https://other.example/x'],'demo.pdf',base))
const monitor={x:-1280,y:-250,width:1280,height:800}
assert.deepEqual(cropRect([10,20,60,80],monitor,{width:1920,height:1200}),{x:15,y:30,width:75,height:90})
assert(!cropRect([-2,0,50,50],monitor,monitor))
JS
```

Probados además con dobles en memoria: dos pantallas, marco IPC ajeno, selección, cancelación, cambio de pantalla y bloqueo. Pendiente en Windows x64 autorizado: OTP y renovación reales de Access y Plane, cierre de sesión entre perfiles, persistencia DPAPI, archivos de la instancia, editor/arrastre, AltGr, foco, bandeja, desconexión y encaje visual a 100/125/150 % en monitores físicos. Probar con datos sintéticos, incluyendo monitor izquierdo, superior y desconectado; comprobar que no aparecen el borde ni la interfaz propia en el PNG, que cancelar no adjunta nada y que se puede retirar la miniatura.
