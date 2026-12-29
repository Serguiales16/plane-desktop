# Plane Desktop local · Windows x64

Requisitos: Windows x64, PowerShell 7 (`pwsh`), Git, Node 24 x64 (24.14 o superior de la rama 24; referencia 24.22.3), npm y red para GitHub, npm, Electron y Whisper. Usa una sesión normal, no elevada. Sal de Plane Desktop desde la bandeja. No desinstales la otra copia. No uses las dos a la vez: al abrir normalmente comparten perfil, sesión, pendientes y atajos. El acceso directo de una instalación previa y su inicio automático pueden seguir apuntando a la otra copia.

## Primera vez

En PowerShell 7, desde una carpeta propia que no contenga ya ese clon:

```powershell
git clone --single-branch --branch feat/windows-local-build https://github.com/Serguiales16/plane-desktop.git plane-desktop-local
cd plane-desktop-local
git status -sb
git log -1 --format='%H %s'
```

Contrasta el SHA completo con el que aprobaste. Revisa los scripts antes de ejecutarlos. Con un clon limpio, selecciona el commit aprobado, no el último por defecto. Detente ante cualquier fallo:

```powershell
$sha = Read-Host 'SHA aprobado (40 caracteres)'
git checkout --detach $sha
if ($LASTEXITCODE -ne 0 -or (git rev-parse HEAD) -ne $sha) { throw 'Revisión incorrecta' }
.\test\local-folders.ps1
.\Actualizar-Plane.ps1 -Commit $sha -Activar -AccesoDirecto
```

Sin `-Activar` ni `-AccesoDirecto`, el comando solo compila, prueba y descarta la copia temporal. Con `-Activar`, deja la carpeta completa en `%LOCALAPPDATA%\PlaneDesktopLocal\current`. El acceso opcional **Plane Desktop (local)** apunta a `current\Plane Desktop.exe`. No muevas el EXE por separado. El acceso no arranca automáticamente la aplicación. En Ajustes → Actualizaciones debe aparecer «Compilación local». No necesitas abrir una terminal para usarla.

## Actualización manual

En el clon limpio, `git fetch --no-tags origin feat/windows-local-build` y `git log --oneline HEAD..origin/feat/windows-local-build`. Revisa los cambios, repite el bloque de selección y activación con el nuevo SHA. No hay tareas programadas ni consultas al canal de Releases desde esta copia. Si el código ya se ha integrado en `main`, usa un clon de esa rama y añade `-Rama main` al comando de compilación. No actualices el escritorio por cambios exclusivos del servidor o MCP.

Cada ejecución usa un clon temporal del repositorio fijado y comprueba la pertenencia del SHA a la rama. No incluye tus cambios sin publicar. Corre `npm ci --ignore-scripts --include=dev`, `npm test` y `npm run win:local` (TypeScript, Vite, Whisper con SHA-256 fijado y electron-builder en modo `dir`, sin NSIS ni publicación). Comprueba los archivos y ejecuta `--smoke` con perfil temporal, sin enviar tareas. No es una prueba de tu sesión real. El marcador `plane-local.commit` identifica la revisión, no es una firma. Si repites el mismo SHA se conserva la copia activa y su respaldo.

## Volver atrás

Con la aplicación cerrada y una versión local anterior ya guardada:

```powershell
.\Actualizar-Plane.ps1 -Revertir
```

Comprueba el arranque de `previous` e intercambia `current` y `previous` sin red. Solo conserva una versión anterior. No revierte migraciones del perfil ni sustituye una copia de seguridad de datos. En el primer uso sin respaldo, sal y vuelve a tu aplicación original. Si un corte deja `switching` o `retired`, no borres carpetas: conserva las copias y revisa sus marcadores antes de recuperar. Si falla solo el acceso directo, comprueba el SHA activo antes de repetir: la activación ya puede haber terminado.

Esta compilación no tiene firma Authenticode. SmartScreen, Defender o las políticas del equipo pueden bloquearla. No desactives protecciones ni añadas excepciones. Si hay detección o bloqueo, detente y revisa el aviso; no sigas con la activación. Para distribución, consulta [firma de Windows](firma-windows.md).
