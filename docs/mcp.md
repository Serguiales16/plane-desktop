# Plane MCP en el escritorio

Configuración de código local, no una versión publicada ni una afirmación de disponibilidad del servidor. Para perfiles vinculados a una cuenta en `https://plane.serguialescloud.dev`, espacio `personal`, el único destino autorizado es `https://mcp-plane.serguialescloud.dev/mcp`. Guarda antes los cambios de Cuenta. No hay un selector de destino ni se toma la URL de una tarea o del token.

## Uso

Abre **Ajustes → Integraciones → Plane MCP**. Pega en **Token de Cloudflare Access** un único bloque como este (ejemplo ficticio):

```json
{"CF-Access-Client-Id":"<CLIENT_ID>","CF-Access-Client-Secret":"<CLIENT_SECRET>"}
```

- **Probar conexión** verifica la entrada sin guardarla; si dejas vacío el campo prueba la copia del perfil. No consulta ni modifica tareas.
- **Guardar** comprueba el token antes de almacenarlo. **Sustituir** hace la misma prueba con el nuevo y solo reemplaza el anterior al completarla. El campo queda vacío tras guardar. Limpia tu portapapeles después del pegado; no uses el atajo de captura desde el portapapeles con credenciales.
- **Eliminar** pide confirmación y borra la copia del perfil, sin acceder a la red. No revoca el token en Cloudflare. Cerrar la sesión del tablero no elimina el token independiente.

Se exige una sola línea, máximo 16 384 caracteres, dos claves exactas sin duplicados y dos textos no vacíos aptos para cabeceras HTTP. Si Access rechaza el token, comprueba la caducidad y la política. Si Plane no reconoce la identidad o deniega los permisos, revisa el vínculo del servicio y sus autorizaciones. Un fallo de red o una respuesta MCP inválida tampoco confirma la conexión.

## Límites de seguridad y transporte

El IPC `mcp` solo acepta peticiones validadas desde el marco principal del documento local. No expone un cliente HTTP ni devuelve el token, cuerpos de respuesta o herramientas al renderizador. El proceso principal usa el mismo almacén AES-256-GCM de la aplicación con clave protegida por `safeStorage` (DPAPI en Windows). El registro `mcp:access` se separa por instancia, espacio, perfil y cuenta. No hay almacenamiento alternativo en claro, cambios de esquema ni cambios en la sesión web o en el envío de capturas.

Solo al probar, guardar o sustituir, el proceso principal envía las dos cabeceras en cada POST HTTPS independiente de las sesiones de Electron. Sin cookies, seguimiento de redirecciones ni caché. Tiempo máximo total: 15 s. Streamable HTTP sin estado, respuestas JSON de hasta 1 MiB: `initialize` (ofrece `2025-11-25`, acepta también `2025-06-18` y `2025-03-26`), `notifications/initialized` (202) y `tools/list` (se exige al menos una herramienta). Las últimas dos peticiones usan la versión negociada. No se ejecutan herramientas. Se distinguen los 403 JSON `identity_not_linked` y `permission_denied` de los rechazos generales de Access.

## Verificación y reversión

Con las dependencias de desarrollo ya disponibles, en Linux:

```sh
npm test
npm run build
node --experimental-transform-types scripts/mcp-check.mjs
```

`test/mcp.test.ts` cubre formato, negociación, respuestas erróneas, redirecciones, aislamiento, persistencia cifrada y fallos de sustitución. El script usa Chromium con la interfaz compilada, puente de prueba, controlador real, SQLite temporal y transporte simulado. Comprueba el pegado sintético, guardado, recarga y reapertura de la base, sustitución y eliminación; también la acción de abrir el tablero y el envío de captura local sin token. No comprueba Cloudflare, el servidor real ni el escritorio nativo. En Windows queda ensayar con perfil de prueba el IPC de Electron, `safeStorage`/DPAPI tras reiniciar la aplicación, la sesión del tablero, los atajos globales y la respuesta del servidor autorizado.

Para revertir, elimina antes cualquier copia local que no quieras conservar desde el perfil correspondiente y vuelve al código anterior (`d9da8cb`) en una rama limpia. La versión anterior ignora el registro adicional. No borres la base, la clave ni el perfil.
