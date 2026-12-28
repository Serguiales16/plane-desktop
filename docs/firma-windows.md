# Firma de Plane Desktop para Windows x64

**Estado:** no consta un certificado de firma de código autorizado para este cliente. Configurar la firma no firma las alfas anteriores. No distribuir resultados de compilaciones fallidas ni los de `release/unsigned/`.

## Preparar una entrega

En una máquina de firma autorizada con Windows x64, PowerShell 7 (`pwsh`), Node 24.22.3 y acceso a los servicios de validación y sellado:

1. Confirmar con el titular el editor y la huella del certificado **para Plane Desktop**, por un canal de confianza independiente. Usar un certificado de firma de código emitido por una CA de confianza para los destinatarios, vigente en `Cert:\CurrentUser\My`, con la clave disponible para SignTool (por ejemplo, mediante token o HSM). No usar certificados autofirmados ni de terceros. No exportar ni enviar la clave privada, PIN, PFX o contraseñas.
2. Revisar la fuente y usar un árbol de compilación limpio. La huella de Windows es el identificador público SHA-1 del certificado, 40 caracteres hexadecimales sin espacios. **La firma y el sello emplean SHA-256**, no SHA-1. Al renovar, confirmar la nueva huella antes de cambiarla.
3. En PowerShell, desde la raíz del proyecto, ejecutar cada paso solo si el anterior terminó correctamente:

```powershell
npm ci --ignore-scripts
npm test
$env:PLANE_SIGNING_THUMBPRINT = Read-Host 'Huella autorizada del editor'
npm run win
npm run win:verify
```

`npm run win` comprueba el certificado, compila, prepara whisper.cpp con su hash fijado y llama a electron-builder con `forceCodeSigning`, SignTool y sello RFC 3161 de DigiCert. La edición de recursos PE se hace antes de firmar. No se firma `whisper-cli.exe` como si fuera propio. El proceso descarta variables `CSC_*` y `WIN_CSC_*` heredadas y no publica. Si falla el certificado, el sello o la verificación, **no hay sustitución por una entrega sin firma**.

`npm run win:verify` no requiere clave privada. Comprueba en `release/` el ejecutable `win-unpacked/Plane Desktop.exe` y el instalador `Plane-Desktop-<versión>-x64.exe` con `Get-AuthenticodeSignature`: firma Authenticode incrustada, estado `Valid`, huella autorizada y certificado de sellado presente. También se ejecuta al terminar `npm run win`. Comprobar el resultado en otro equipo de destino sin instalar certificados raíz de prueba.

## Verificar una descarga antes de ejecutarla

Con un único instalador en la carpeta, comparar el SHA-256 con `SHA256SUMS.txt` y los datos del firmante con los confirmados por el titular. No tomar la huella del propio archivo como prueba de identidad.

```powershell
$exe = Get-Item .\Plane-Desktop-*-x64.exe
Get-FileHash $exe.FullName -Algorithm SHA256
$sig = Get-AuthenticodeSignature -LiteralPath $exe.FullName
$sig | Format-List Status,SignatureType,SignerCertificate,TimeStamperCertificate
```

Si falta el sello, no aparece `Valid` y `Authenticode`, falla el hash o no se puede confirmar el editor y su huella, no ejecutar. Una firma válida no garantiza reputación inmediata en SmartScreen. No desactivar las protecciones de Windows.

## Ensayos y CI

`npm run win:unsigned` genera **solo para pruebas** `release/unsigned/Plane-Desktop-<versión>-x64-unsigned.exe`. Conserva los iconos y metadatos, sin solicitar firma. Comprobar el icono de Plane en el Explorador, la ventana principal, la captura, la bandeja a varias escalas, NSIS y el desinstalador. La [atribución](../resources/Plane-NOTICE.txt), el original y la licencia viajan en `resources/client/`.

El flujo manual sobre una rama ejecuta el ensayo sin subir el instalador. Una etiqueta `v*` exige firma antes de probar, volver a verificar, calcular SHA-256 y subir artefactos. **El runner alojado actual no se aprovisiona con una clave**: la variable `PLANE_SIGNING_THUMBPRINT` no basta por sí sola. La entrega seguirá bloqueada hasta disponer de un entorno de firma expresamente autorizado. No añadir material privado al repositorio ni exponer la clave a código o etiquetas sin revisar. Antes de distribuir, revisar también las condiciones de uso de la marca y la licencia del icono.

## Comprobación antes de cualquier prueba en Windows

En un Windows de pruebas autorizado, compilar como usuario normal. Para la prueba local sin certificado: `npm run win:unsigned`. En PowerShell 7 elevado ejecutar únicamente el análisis, tras revisar el script: `./scripts/defender.ps1 -Mode unsigned` (o `signed` para un paquete de entrega firmado). El paso requiere Microsoft Defender activo y actualizado. No crea exclusiones ni cambia la configuración. El flujo Windows detiene la prueba antes de ejecutar la app empaquetada si el análisis falla o no se puede comprobar. Un entorno sin Defender no cuenta como aprobado.

El análisis estático no verifica la reputación de SmartScreen ni el comportamiento durante la instalación. Comprobar el mismo SHA-256 en un Windows 11 de pruebas limpio, descargando por el canal previsto, con la protección normal y sin elevación para instalar. Registrar por separado cualquier aviso de reputación, editor, directiva o detección. Ante un aviso, parar; si hay una detección revisar el historial, el origen de los binarios y las dependencias, sin restaurar archivos en cuarentena. Si se confirma un posible falso positivo, solicitar revisión a Microsoft con autorización antes de compartir el archivo. No instalar en un equipo corporativo sin permiso.

### Prueba privada en GitHub Actions

El flujo manual sobre `main` en el repositorio privado genera únicamente un ZIP de prueba de siete días, no una Release. En la VM efímera de GitHub, `ci-defender.ps1` activa la protección en tiempo real si hace falta y exige firmas vigentes de menos de 24 horas antes de compilar. Solo solicita una actualización si no cumplen ese requisito. El análisis local `defender.ps1` sigue sin modificar preferencias. Tras el análisis y el arranque de prueba, el flujo instala NSIS sin interacción en un directorio temporal nuevo, coteja los binarios y `app.asar`, analiza la instalación y vuelve a comprobar la protección y las detecciones. No reproduce la descarga interactiva desde un navegador ni los avisos de reputación de SmartScreen.
