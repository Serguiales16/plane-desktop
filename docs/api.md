# Captura mediante REST · Plane Community v1.5.3

**Evidencia:** lectura del código fuente local de Plane y simulación HTTP en memoria. No se usaron credenciales, no se contactó con la instancia y no se realizaron altas reales. Falta validar en un espacio de pruebas autorizado la identidad, los permisos, la renovación de Access, el almacenamiento y el resultado de las automatizaciones del servidor. Este cliente no llama a Azure DevOps ni solicita su PAT; no controla los webhooks externos del servidor.

## Identidad y red

El proceso principal usa `session.fetch` de la misma partición que el tablero. Requiere la extensión de sesión de REMI, no incluida en Plane CE estándar. `POST session/` comprueba la identidad de Access y la cuenta permitida; `GET users/me/` debe coincidir con ella y con el perfil local. No se crea una cuenta nueva. El envío se bloquea si las identidades no coinciden. El borrador inicial se vincula en una transacción local.

Cada escritura obtiene CSRF de `/auth/get-csrf-token/`. No se envían claves personales, no se siguen redirecciones ni se registra el contenido de las respuestas. Los formularios firmados de adjuntos no reciben cabeceras de la API.

## Contrato contrastado

Prefijo `/api/desktop/v1/`. `P` = `workspaces/{slug}/projects/{projectId}/`, `T` = `P` + `work-items/{issueId}/`. Se conservan las barras finales.

| Operación | Petición y respuesta esperada |
| --- | --- |
| Identidad | `GET users/me/` → `id` y `display_name` o nombre disponible. |
| Destinos | `GET workspaces/{slug}/projects/`. Personal y UPANGO, identificados por nombre, mantienen los dos primeros atajos. Los otros proyectos visibles usan su UUID y se ordenan por nombre en la captura. Se excluyen archivados. Un proyecto ausente no se sustituye. |
| Propiedades | `GET P` + `states/`, `labels/`, `modules/` si están habilitados, y `members/`. Miembros devuelve un array directo; los otros listados usan `results`, `next_page_results`, `next_cursor`. No se fabrican estados ni etiquetas. |
| Crear | `POST P` + `work-items/` → **201**, UUID, proyecto, título, `sequence_id` y referencia externa coincidente. JSON: `name`, `priority`, opcionalmente `description_html` escapada, `state`, `labels`, `assignees`, `target_date`; los valores de relación son UUID. Sin estado explícito decide Plane. |
| Resolver un alta dudosa | `GET P` + `work-items/?external_id=…&external_source=plane-desktop` devuelve **un objeto**, no una página. Se verifica el par, el proyecto y se relee `GET T` comprobando también su UUID. |
| Buscar | `GET P` + `work-items/` paginado con campos seleccionados, sin descripciones. Filtrado en memoria por términos de título, UUID, clave, destino, estado, etiquetas e identificador externo. «Hoy» exige usuario API asignado y vencimiento de hoy en Europe/Madrid. Sin filtros PQL, no soportados por esta edición. Tope de 100 páginas de 100 elementos por listado; excederlo devuelve error, no éxito parcial. |
| Abrir | `/{slug}/browse/{identifier}-{sequence_id}`. La ruta web anterior por UUID redirige a esta forma. |
| Módulo | `GET P` + `modules/{moduleId}/module-issues/` para evitar repetir una asociación existente. Si falta, `POST` a la misma ruta con `issues: [issueId]`. Se comprueba que la respuesta contiene la relación de ese proyecto. Usar solo sobre la tarea recién creada: el servidor puede mover relaciones existentes. |

## Recuperación y límites

- El identificador durable de operación es `external_id`; `external_source` es `plane-desktop`, no Jira ni Azure. Plane consulta duplicados y puede devolver 409, pero no se observó una restricción de unicidad transaccional del par en el modelo de tareas. **No equivale a idempotencia.** No se usa `PUT` ni se busca por título. Un 404 al reconciliar significa «no identificado», nunca permiso para reenviar.
- `ApiError.kind`: `login` para acceso caducado o interceptado, `retry` para fallos transitorios de lectura o cuota con `Retry-After` si existe, `error` para datos/permisos inválidos y `uncertain` si una escritura pudo surtir efecto. Una respuesta 201 inválida, 409, 5xx o desconexión durante el alta exige reconciliar. Una consulta de reconciliación fallida conserva la incertidumbre. No hay reintentos internos de alta.
- Cada archivo usa `external_id={operación}-file-{índice}` sobre `T` + `attachments/`. Se consulta primero la lista de subidas confirmadas. Si falta, `POST` JSON con `name`, `type`, `size` en bytes y el par externo → `asset_id`, `attachment`, `upload_data`. Se comprueba el tamaño reservado; la API puede reducirlo al límite configurado. Se envían los campos firmados y al final `file` por `multipart/form-data` al bucket HTTPS del mismo origen. Se exige **204** antes de `PATCH T` + `attachments/{asset_id}/` con `is_uploaded: true` → **204**. Se rechazan buckets externos, rutas no previstas y redirecciones.
- Una reserva no confirmada no aparece en el listado. El formulario firmado solo vive en memoria en el mismo objeto `Plane`; si el cliente se reconstruye, caduca o se cierra durante la transferencia, la reserva puede quedar pendiente y devolver 409. Revisar la tarea en la web: no crear otro adjunto con una referencia distinta ni volver a crear la tarea. No se prometen subidas reanudables tras reinicio.

## Prueba reproducible

```sh
node --experimental-transform-types --test test/plane.test.ts
```

Resultado local: **10/10** en Linux x64, Node 24.22.3. Comprobación estricta de adaptador y pruebas sin errores. El simulador inyectado no abre puertos ni usa la red. Incluye cortes de respuesta tras guardar, IDs discordantes, permisos, HTML, redirecciones, 429, fallos de subida, deduplicación y restricción de origen. No sustituye una prueba de Electron o Windows.

Fuentes inspeccionadas bajo `apps/api/plane/`: `urls.py`, `api/urls/`, `api/middleware/api_authentication.py`, `api/views/{base,user,project,state,member,issue,module}.py`, `api/serializers/`, `utils/paginator.py`, `db/models/{issue,module,asset}.py` y `settings/storage.py`. Ruta web: `apps/web/app/(all)/[workspaceSlug]/(projects)/browse/[workItem]/` y redirección desde `projects/(detail)/[projectId]/issues/(detail)/[issueId]/page.tsx`.
