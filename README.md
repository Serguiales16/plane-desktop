# Plane Desktop · Windows x64

Cliente personal **independiente** de Plane, no oficial. Las alfas anteriores no están firmadas. La entrega con [firma Authenticode](docs/firma-windows.md) requiere todavía un certificado autorizado. La ventana principal carga Plane CE real, no una copia del tablero. Los formularios de escritorio son locales. No hay integración ni credenciales de Azure. No requiere instalar Python, un modelo remoto o un servicio nuevo en el servidor.

## Primer inicio

1. Descarga el instalador y `SHA256SUMS.txt` desde Releases del repositorio oficial del cliente. Compara `Get-FileHash .\Plane-Desktop-*-x64*.exe -Algorithm SHA256` con el hash publicado. Las versiones `-unsigned.exe` se identifican como no firmadas y pueden mostrar avisos de SmartScreen. Para una versión firmada, [verifica también la firma y el editor](docs/firma-windows.md). Si no coincide el hash o la firma anunciada, o si Windows bloquea la instalación, detente. No desactives protecciones del sistema. Instala por usuario en un equipo personal autorizado.
2. Desde la bandeja abre Plane. Completa Cloudflare Access y el inicio de sesión propio de Plane. La sesión de un navegador externo no se transfiere. Si falla el inicio integrado, usa la opción del navegador para consultar el tablero; esto no autentica por sí solo la captura.
3. En Ajustes confirma `https://plane.serguialescloud.dev`, el slug del espacio (`personal`) y un nombre de perfil distinto para cada cuenta. Autoriza Cloudflare. El servidor de REMI valida la identidad y establece la misma sesión de Plane para tablero y captura. No hace falta una clave personal. No se crean proyectos ni se cambia un destino por otro. El espacio debe contener Personal o UPANGO para poder enviar. Si falta el destino, conserva el borrador.
4. Alt+Espacio abre la captura. Escribe el título y pulsa Enter para expandir. Elige Personal (Alt+1) o UPANGO (Alt+2), con flechas o ratón y confirma con Enter desde el título o Ctrl+Enter desde la descripción. Hay que elegir proyecto cada vez, incluso al recuperar un borrador. Si Windows u otro lanzador ocupa la combinación, abre la captura desde bandeja y cambia el atajo en Ajustes. Esc conserva borrador; durante la grabación cancela. Ctrl+Alt+V inicia/detiene el dictado. P muestra la principal, F busca, S recorta, B lee el portapapeles (todos con Ctrl+Alt). Atajos configurables mientras la app siga ejecutándose. Cierra a bandeja o usa Salir para terminar.
5. En Ajustes elige Base o Small multilingüe y descarga o importa el modelo verificado. Sin modelo funciona el teclado. El texto interpretado es una propuesta editable; revisa destino y fecha antes de aceptar. No hay alarmas ni envío automático al terminar de dictar.

## Recuperación y privacidad

La clave de contenido se protege con `safeStorage` (DPAPI bajo Windows). SQLite local usa transacciones y contenido cifrado AES-256-GCM. No hay fallback sin cifrar. El borrador no se sincroniza. Tras confirmar, la operación se conserva por perfil, cuenta y espacio antes de usar la red. No borres la carpeta del perfil ni su clave. Tras reiniciar usa el mismo perfil y cuenta y abre Pendientes. Si caducó el acceso, inicia sesión y revisa la clave. En un resultado incierto comprueba el identificador de referencia y la tarea en Plane; no vuelvas a crearla a ciegas. Descartar solo afecta a la cola local. Si un módulo o adjunto quedó en estado incierto puede requerir revisión manual. Los recibos locales recientes no sustituyen una copia del tablero. El modelo de voz se almacena aparte. No se registran contenidos ni se sube audio.

## Desarrollo y entrega

Node 24.22.3, npm, TypeScript estricto y Electron 45. `npm ci --ignore-scripts`, `npm test`, `npm run build`. Para ejecutar en desarrollo: `npx --no-install install-electron` y `npm run dev`. Para dictado en Windows: `npm run whisper`. `node:sqlite` es parte de Node, no un addon recompilado. El motor y DLL CPU van fuera de ASAR.

Cada versión nueva se publica automáticamente en Releases al ejecutar Windows x64 sobre `main` o subir su etiqueta `v<versión>`, después de superar las pruebas, Defender y la instalación. No se sobrescriben versiones. Las alfas se marcan como *prerelease*. La firma es opcional; sin certificado el instalador termina en `-unsigned.exe`. Los comandos locales no publican. En Ajustes → Actualizaciones puedes buscar, descargar e instalar versiones nuevas, incluidas alfas, sin cuenta de GitHub. Se comprueba el SHA-256 publicado por GitHub y el manifiesto antes de abrir el instalador tras tu confirmación. Ver [firma y distribución](docs/firma-windows.md).

Icono de Plane CE v1.5.3 © Plane Software, Inc. y colaboradores. Se incluye el [original](resources/icon.png), su conversión a ICO, [atribución](resources/Plane-NOTICE.txt) y [licencia AGPL-3.0-only](resources/Plane-AGPL-3.0.txt). El uso de la marca no indica patrocinio ni identifica al editor del cliente.

Ver [contrato](docs/api.md), [ventanas y límites](docs/shell.md) y [voz local](docs/voz.md). Las pruebas sintéticas no certifican el micrófono, la renovación de Access, el teclado español ni un equipo Windows físico. No usar datos de empresa en los ensayos.

### Novedades alfa 2

Dictado opcional mediante GPT-4o Transcribe a través de REMI. Requiere activación del receptor y código de dispositivo independiente. No introduzcas tu clave OpenAI en la aplicación. La alternativa local sigue disponible. [Privacidad y configuración](docs/voz.md).

[Capturas reales del renderizador con datos sintéticos](docs/screenshots/) · [Verificación y límites](docs/verificacion.md)
