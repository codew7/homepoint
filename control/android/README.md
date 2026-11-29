# App Android "Control"

App liviana con **dos funciones**: *Buscar artículo* (en qué pedidos está y marcarlo listo) y
*Control de pedido* (contar cada unidad del casillero con el lector o la cámara).

- Id: `ar.com.homepoint.control` — convive con "Pedidos Colector" y la app de tablets.
- **La página se carga desde el sitio**: `https://home-point-admin.dev.ar/control/control.html`.
  Cualquier cambio en `control/control.html` llega solo, sin reinstalar el APK (hace falta
  que el cambio esté publicado en el sitio).
- Usa los mismos datos de Firebase que `pedidosv2`: un control hecho acá se ve igual en la
  tablet y en el colector, y al revés.
- **Lector**: en colectores, igual que "Pedidos Colector" (`LectorColector.java`). En un Zebra
  arma solo el perfil de DataWedge `ControlHomePoint`. En otros colectores, en la app de ajustes
  del lector poner salida **Broadcast**; si deja escribir la acción, usar
  `ar.com.homepoint.control.LECTURA` con el dato en `data`.
- **Cámara**: en celulares sin lector, el botón de escanear abre la cámara.
- Ícono: el pin de HomePoint oscuro sobre amarillo (`#FFC400`).
- **Modo kiosco**: la app se registra como *app de inicio* (HOME). Al instalarla y tocar el
  botón Inicio, Android pregunta qué app usar: elegir **Control** → **Siempre**. Así arranca al
  encender y el botón Inicio siempre vuelve a ella. Atrás nunca cierra la app.
  Para mantenimiento (WiFi, volver al launcher original): tocar **Atrás 7 veces seguidas**
  abre los Ajustes de Android (Ajustes → Apps → Apps predeterminadas → App de inicio).
- **Alternar con Pedidos (pedidosv2)**: en el inicio de Control aparece el botón **Pedidos**
  (solo si `ar.com.homepoint.pedidos` o `ar.com.homepoint.pedidos.t51` está instalada).
  Para volver a Control: botón **Inicio** (Control es la app de inicio) o **Recientes**.

## Firma

- Clave: `C:\Users\alero\android-tools\firma\homepoint-control.jks` (alias `control`).
  Contraseñas en `android/firma.properties` (copia en `android-tools\firma\control-firma.properties`).
  Ninguno de los dos va al repositorio.
- **Si se pierde la clave, los equipos no pueden actualizarse** (hay que desinstalar y reinstalar).
  Guardar una copia del `.jks` y las contraseñas fuera de esta PC.

## Compilar en esta PC

En Git Bash, dentro de `control/android`:

```bash
T=/c/Users/alero/android-tools
export JAVA_HOME="$T/jdk-17.0.21.1+2" ANDROID_HOME="C:/Users/alero/android-tools/sdk"
echo "sdk.dir=C:/Users/alero/android-tools/sdk" > local.properties
"$T/gradle-8.7/bin/gradle" --no-daemon assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../Control.apk
```

Solo hace falta recompilar si cambia algo de Android (ícono, nombre, lector), no la página.
