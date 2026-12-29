# Prompt para el agente local de Windows

Pega este encargo en tu agente de Windows junto con el SHA completo aprobado. Si solo quieres probar, indica «solo verificación».

```text
Prepara Plane Desktop en este Windows x64 desde https://github.com/Serguiales16/plane-desktop.git, rama feat/windows-local-build. Usa únicamente el SHA de 40 caracteres que te indico. Si falta o no coincide, detente y pregúntame. No ejecutes automáticamente la punta de la rama.

1. Comprueba Windows x64, Git, PowerShell 7 y Node 24 x64 >=24.14 con npm. No eleves privilegios ni instales requisitos sin mi autorización. Si Plane sigue abierto, pídeme salir desde la bandeja; no mates procesos.
2. Usa un clon limpio en una carpeta de usuario. Comprueba el remoto y que el commit pertenece a la rama. Preserva clones existentes y cambios sin confirmar. Selecciona ese SHA con git checkout --detach y verifica HEAD. Lee docs/windows-local.md y revisa Actualizar-Plane.ps1 y los scripts invocados antes de ejecutar.
3. En PowerShell 7 desde la raíz, asigna el SHA aprobado a $sha y ejecuta .\test\local-folders.ps1. Si pasa y he autorizado la activación, ejecuta .\Actualizar-Plane.ps1 -Commit $sha -Activar -AccesoDirecto. Para solo verificación, omite ambos interruptores. El script ya compila, prueba y ejecuta --smoke con perfil temporal. No arranques el perfil real, cambies el inicio de sesión ni crees tareas de prueba.
4. No uses instaladores, etiquetas, releases, Actions, credenciales de MCP ni cambios de servidor. No desinstales la copia anterior ni toques su perfil. No modifiques SmartScreen, Defender ni políticas de ejecución. Si Windows bloquea algo, detente y explícame el mensaje sin datos sensibles.
5. Si activaste, comprueba que plane-local.commit coincide con $sha en %LOCALAPPDATA%\PlaneDesktopLocal\current, que están el EXE y los recursos y que Plane Desktop (local).lnk apunta a ese EXE. Dime el SHA exacto, pruebas, ruta, acceso directo y si existe previous para volver atrás con .\Actualizar-Plane.ps1 -Revertir. Distingue lo comprobado de lo pendiente. No hagas cambios de código ni publiques nada.
```
