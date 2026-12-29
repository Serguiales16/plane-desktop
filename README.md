# Plane Desktop · Windows x64

Cliente personal **independiente** de Plane, no oficial. Las alfas anteriores no están firmadas. La entrega con [firma Authenticode](docs/firma-windows.md) requiere todavía un certificado autorizado. La ventana principal carga Plane CE real, no una copia del tablero. Los formularios de escritorio son locales. No hay integración ni credenciales de Azure. No requiere instalar Python, un modelo remoto o un servicio nuevo en el servidor.

## Compilación local para uso personal (Windows x64)

[Guía de compilación, actualización y reversión](docs/windows-local.md) · [Prompt para el agente de Windows](docs/agente-windows.md). Usa `Actualizar-Plane.ps1` con un commit revisado. Este canal no usa instalador, no publica y no se actualiza desde Releases. La alternativa de abajo es para el canal de distribución.

## Ajustes locales sin atajo

En la ventana principal abre el avatar → Ajustes del perfil → **Escritorio**. Cuenta, General, Atajos, Voz y Actualizaciones se editan en el propio perfil, sin abrir otra ventana. La vista local aislada comparte el formulario de la bandeja, también con la ventana estrecha. El navegador no muestra esta opción. Requiere el cliente y el frontend compatibles. La web no recibe los valores de configuración ni credenciales.

## Primer inicio

1. Descarga el instalador y `SHA256SUMS.txt` desde Releases del repositorio oficial del cliente. Compara `Get-FileHash .\Plane-Desktop-*-x64*.exe -Algorithm SHA256` con el hash publicado. Las versiones `-unsigned.exe` se identifican como no firmadas y pueden mostrar avisos de SmartScreen. Para una versión firmada, [verifica también la firma y el editor](docs/firma-windows.md). Si no coincide el hash o la firma anunciada, o si Windows bloquea la instalación, detente. No desactives protecciones del sistema. Instala por usuario en un equipo personal autorizado.
2. Si ya autorizaste Cloudflare desde la aplicación, al arrancar se comprueba la sesión del perfil. Si falta o ha caducado, abre **Ajustes → Cuenta → Iniciar sesión en el navegador** y autoriza el acceso. Vuelve a Plane Desktop y comprueba que aparece tu cuenta.
3. El servidor predeterminado (`https://plane.serguialescloud.dev`, espacio `personal`) valida tu identidad y establece la misma sesión de Plane para tablero y captura. No hace falta una clave personal. Se requiere la extensión de sesión del servidor; no viene con Plane CE estándar. Usa un perfil distinto para cada cuenta.
4. Alt+Espacio abre la captura. Si Windows no permite registrarlo, la app intenta Ctrl+Alt+Espacio; consulta el atajo activo en la bandeja o en Ajustes. Escribe el título y pulsa Enter para expandir. Elige Personal (Alt+1), UPANGO (Alt+2) u otro proyecto disponible (Alt+3 en adelante), también con flechas o ratón. Confirma con Enter desde el título o Ctrl+Enter desde la descripción. Hay que elegir proyecto cada vez, incluso al recuperar un borrador. Si falta un destino, conserva el borrador; no se sustituye por otro. Esc conserva borrador; durante la grabación cancela. Ctrl+Alt+V inicia/detiene el dictado. P muestra la principal, F busca, S recorta, B lee el portapapeles (todos con Ctrl+Alt). Atajos configurables mientras la app siga ejecutándose. Cierra a bandeja o usa Salir para terminar.
5. En Ajustes elige Base o Small multilingüe y descarga o importa el modelo verificado. Sin modelo funciona el teclado. El texto interpretado es una propuesta editable; revisa destino y fecha antes de aceptar. No hay alarmas ni envío automático al terminar de dictar.

## Recuperación y privacidad

La clave de contenido se protege con `safeStorage` (DPAPI bajo Windows). SQLite local usa transacciones y contenido cifrado AES-256-GCM. No hay fallback sin cifrar. El borrador no se sincroniza. Tras confirmar, la operación se conserva por perfil, cuenta y espacio antes de usar la red. No borres la carpeta del perfil ni su clave. Tras reiniciar usa el mismo perfil y cuenta y abre Pendientes. Si caducó el acceso, vuelve a autorizar Cloudflare. En un resultado incierto comprueba el identificador de referencia y la tarea en Plane; no vuelvas a crearla a ciegas. Descartar solo afecta a la cola local. Si un módulo o adjunto quedó en estado incierto puede requerir revisión manual. Los recibos locales recientes no sustituyen una copia del tablero. El modelo de voz se almacena aparte. No se registran contenidos ni se sube audio.

## Desarrollo y entrega

Node 24.22.3, npm, TypeScript estricto y Electron 45. `npm ci --ignore-scripts`, `npm test`, `npm run build`. Para ejecutar en desarrollo: `npx --no-install install-electron` y `npm run dev`. Para dictado en Windows: `npm run whisper`. `node:sqlite` es parte de Node, no un addon recompilado. El motor y DLL CPU van fuera de ASAR.

Cada versión nueva se publica automáticamente en Releases al ejecutar Windows x64 sobre `main` o subir su etiqueta `v<versión>`, después de superar las pruebas, Defender y la instalación. No se sobrescriben versiones. Las alfas se marcan como *prerelease*. La firma es opcional; sin certificado el instalador termina en `-unsigned.exe`. Los comandos locales no publican. En Ajustes → Actualizaciones puedes buscar, descargar e instalar versiones nuevas, incluidas alfas, sin cuenta de GitHub. Se comprueba el SHA-256 publicado por GitHub y el manifiesto antes de abrir el instalador tras tu confirmación. Ver [firma y distribución](docs/firma-windows.md).

Icono de Plane CE v1.5.3 © Plane Software, Inc. y colaboradores. Se incluye el [original](resources/icon.png), su conversión a ICO, [atribución](resources/Plane-NOTICE.txt) y [licencia AGPL-3.0-only](resources/Plane-AGPL-3.0.txt). El uso de la marca no indica patrocinio ni identifica al editor del cliente.

Ver [contrato](docs/api.md), [ventanas y límites](docs/shell.md) y [voz local](docs/voz.md). Las pruebas sintéticas no certifican el micrófono, la renovación de Access, el teclado español ni un equipo Windows físico. No usar datos de empresa en los ensayos.

### Novedades alfa 2

Dictado opcional mediante GPT-4o Transcribe a través de REMI. Requiere activación del receptor y código de dispositivo independiente. No introduzcas tu clave OpenAI en la aplicación. La alternativa local sigue disponible. [Privacidad y configuración](docs/voz.md).

[Capturas reales del renderizador con datos sintéticos](docs/screenshots/) · [Verificación y límites](docs/verificacion.md)
