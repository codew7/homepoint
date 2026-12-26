# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es esto

Kiosco de autoconsulta de precios de "HomePoint" para clientes, pensado para **tablets Android en vertical**. El cliente escanea el producto con un **lector de código de barras** (USB/Bluetooth en modo teclado) y ve foto, nombre y precio. **No hay ingreso manual** (se quitó el teclado numérico a pedido del usuario). Dos piezas:

- `index.html` — la página (HTML + CSS + JS inline, sin build, igual que el resto del repo). Publicada en GitHub Pages: `https://home-point-admin.com.ar/pantallaPrecios/`.
- `android/` — app Android mínima (Java, sin dependencias externas) que abre esa URL a pantalla completa en un WebView y se autoactualiza. `app/` contiene el APK publicado y `version.json`.

No hay login ni Firebase: es una pantalla pública. Diseño **"Góndola"** (elegido entre 3 variantes: Láser, Góndola, Vitrina): el precio aparece como una etiqueta amarilla de góndola, tipografía Archivo condensada (Google Fonts, con respaldo `sans-serif-condensed`), tema claro/oscuro.

## index.html

### Datos (Google Sheets)
- Credenciales: `<script src="../config.js">` → `GOOGLE_SHEETS_CONFIG` de la raíz. **La API key tiene restricción por referer**: solo funciona servida desde `home-point-admin.com.ar` (desde `file://` o `localhost` Sheets responde 403). Para probar hay que publicar, o pedir datos con `curl -H "Referer: https://home-point-admin.com.ar/"`.
- Rango recortado a `:L` con `FORMATTED_VALUE`. Columnas de la hoja `Lista` (mismo mapeo que `Articulos/imprimirEtiqueta.html`):
  - B (`row[1]`): imágenes, lista por comas → se usan la 1ª y la 4ª como respaldo, luego placeholder SVG.
  - C (`row[2]`): código interno (identifica el artículo; **no se muestra**, el usuario pidió quitarlo).
  - D (`row[3]`): nombre.
  - G (`row[6]`): **precio** mostrado. Viene formateado en-US (`6,221`); `parsePrecio()` acepta también formato es-AR. Se muestra como `$ 6.221` sin decimales.
  - L (`row[11]`): códigos de barras, lista por comas (varios por artículo; algunos tienen letras, p. ej. `JUET14568`).
- Cache del catálogo en `localStorage` (`kioscoPrecios.catalogo.v1`) para arranque instantáneo y funcionamiento sin internet. Recarga cada 10 min (`REFRESH_MS`) y al volver a primer plano. El pie muestra la hora de la última actualización.

### Lector y búsqueda
- El lector "tipea" el código en ráfaga y termina con Enter. `recibirTecla()` arma el código por velocidad: más de `GAP_LECTOR_MS` (120 ms) entre teclas empieza otro código; sin Enter, se cierra a los `CIERRE_MS` (160 ms) de silencio. Acepta letras (hay códigos como `JUET14568`). `document.body` mantiene el foco (`enfocar()`) para recibir las teclas.
- `buscarCodigo()`: coincidencia **exacta** contra un índice (`Map`) de códigos sin ceros iniciales; si no hay, respaldo por sufijo en ambos sentidos con mínimo 8 caracteres (lector que agrega/quita un dígito).
- 1 resultado → ficha. Varios (hay ~10 códigos completos compartidos por 2 artículos) → lista para tocar. 0 → "No encontramos este código".
- Escanear con una ficha abierta la reemplaza directo. Vuelta automática al reposo: ficha 20 s, lista 30 s, no encontrado 6 s (`DUR`), con barra que se vacía. Tocar la pantalla también vuelve.

### UI
- Todo se mide en `cqw` sobre `.app` (contenedor de proporción vertical, `width: min(100vw, 68dvh)`), así escala igual en cualquier tablet.
- Reposo: pictograma de código con línea roja, título "Escaneá el código / y mirá el precio" (la última línea es una etiqueta amarilla), barra de estado "Lector listo" + hora de los precios (en rojo si no hay conexión).
- Ficha: foto arriba (`flex: 1 1 0`, `img` absoluta con `object-fit: contain`: siempre completa y sin deformarse; no volver a `aspect-ratio`), etiqueta amarilla abajo con nombre en mayúsculas y precio enorme. `ajustarPrecio()` achica la fuente si el precio no entra. **Sin código interno ni la palabra "Precio"** (pedido del usuario).
- Tema claro/oscuro: botón luna/sol **discreto** (solo el ícono, tenue) arriba a la derecha; se guarda en `localStorage` (`kioscoPrecios.tema`) y se aplica antes de pintar. Los colores son tokens en `:root` / `:root[data-theme="dark"]`; la etiqueta queda amarilla en ambos y las fotos sobre blanco. Logos: `.logo-negro` = `../logo.png` (se ve en tema claro) y `.logo-blanco` = `../logoblanco.png` (tema oscuro).
- Salida oculta para el personal: 7 toques sobre el logo en menos de 4 s llaman a `window.Kiosco.salir()` (puente de la app).

### Integración con la app
- Si el user-agent contiene `HomePointKiosco` (lo agrega la app), se oculta el botón de pantalla completa.
- `chequearPagina()`: cada 5 min hace `HEAD` con `no-store` y compara `ETag`/`Last-Modified`; si cambió y la pantalla está en reposo, recarga. Así los cambios publicados llegan solos a las tablets (GitHub Pages cachea 10 min).

## android/ (APK)

- Paquete `ar.dev.homepoint.precios`, `minSdk 24`, `targetSdk/compileSdk 34`, AGP 8.5.2, Gradle 8.7, JDK 17. Sin AndroidX.
- `MainActivity`: WebView a `BuildConfig.KIOSK_URL`; inmersivo, pantalla siempre encendida, `textZoom 100`, Atrás deshabilitado, el WebView pide el foco (al crear, al cargar, en `onResume` y al recuperar foco) para recibir las teclas del lector, no navega fuera de `/pantallaPrecios/`. Sin internet: primero intenta la copia en cache (`LOAD_CACHE_ELSE_NETWORK`), si no hay, pantalla "Sin conexión" con reintento cada 15 s; vuelve a modo online cada 60 s si detecta red.
- **Modo kiosco** (`Kiosco.java`, lock task):
  - **Completo (recomendado)**: con la app como *device owner* (`KioscoAdmin`). En una tablet recién reseteada, sin cuentas de Google cargadas: instalar el APK y ejecutar `adb shell dpm set-device-owner ar.dev.homepoint.precios/.KioscoAdmin`. La app queda fija como pantalla de inicio (`addPersistentPreferredActivity`), sin Inicio/Recientes/notificaciones/barra de estado (`LOCK_TASK_FEATURE_NONE`), sin pantalla de bloqueo, pantalla encendida si está enchufada, y las actualizaciones se instalan sin preguntar.
  - **Sin device owner**: usa la fijación de pantalla de Android (pide confirmar una vez por arranque; si la rechazan no insiste). Conviene elegirla además como app de inicio (HOME) para que arranque al encender.
  - Salida del personal: 7 toques sobre el logo → `Kiosco.salir()` suelta el bloqueo y abre Ajustes; al volver a la app (Inicio) se bloquea de nuevo. Para quitar el device owner del todo hay que resetear la tablet.
  - Si Android pide confirmar una actualización o el permiso de instalar, `Kiosco.soltar()` libera el bloqueo antes (`InstallReceiver` pasa la confirmación a `MainActivity.onNewIntent`).
- `Updater`: cada 6 h (primer chequeo a los 20 s) lee `BuildConfig.VERSION_URL` (`pantallaPrecios/app/version.json`); si `versionCode` remoto > instalado, descarga el APK y lo instala con `PackageInstaller` (`InstallReceiver` abre la confirmación si Android la pide). Primera vez: permiso "instalar apps desconocidas" + confirmación; en Android 12+ las siguientes pueden ser silenciosas (`USER_ACTION_NOT_REQUIRED` + `UPDATE_PACKAGES_WITHOUT_USER_ACTION`).
- Ícono: vector propio (`res/drawable/ic_glifo.xml`, etiqueta con código de barras), adaptativo en 26+.

### Compilar / publicar una versión nueva del APK
1. Subir `versionCode` (y `versionName`) en `android/app/build.gradle`.
2. Ejecutar `android/compilar.ps1` (PowerShell). Deja `app/HomePointPrecios.apk` y regenera `app/version.json` (UTF-8 sin BOM).
3. Commit + push (solo cuando el usuario lo pida).

Solo hace falta un APK nuevo si cambia la app nativa; los cambios de `index.html` llegan solos.

### Herramientas y firma (fuera del repo)
- Todo en `C:\Users\alero\android-tools\` (si falta, se reinstala: JDK 17 de Adoptium, Gradle 8.7, cmdline-tools + `platforms;android-34`, `build-tools;34.0.0`, `platform-tools`): `jdk-17.*`, `gradle-8.7`, `sdk` (platform 34, build-tools 34.0.0, platform-tools). `compilar.ps1` las localiza solo. Para instalar paquetes del SDK, aceptar licencias con `yes | sdkmanager.bat --licenses` desde Bash (el pipe desde PowerShell no funciona).
- **Firma**: `android-tools\firma\homepoint-precios.jks` + `firma.properties` (contraseñas), leídos por `app/build.gradle` (ruta alternativa con la variable `HOMEPOINT_FIRMA`). **Si se pierde la clave, las tablets no pueden actualizarse** (hay que desinstalar y reinstalar). `compilar.ps1` se detiene si no la encuentra. Nunca moverla al repo; `android/.gitignore` excluye `*.jks`, `firma.properties`, `local.properties` y `build/`.
