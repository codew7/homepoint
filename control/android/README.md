# App Android "Control"

App liviana con **dos funciones**: *Buscar artículo* (en qué pedidos está y marcarlo listo) y
*Control de pedido* (contar cada unidad del casillero con el lector o la cámara).

- Id: `ar.com.homepoint.control` — convive con "Pedidos Colector" y la app de tablets.
- **La página se carga desde el sitio**: `https://home-point-admin.com.ar/control/control.html`.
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
- **Menú Aplicaciones**: el ícono de puntos arriba a la derecha del inicio muestra las apps de
  HomePoint instaladas en el equipo y las abre. Una app nueva aparece sola si su `applicationId`
  empieza con `ar.com.homepoint.`, `ar.dev.homepoint.` o `ar.dev.signhp.` (`PREFIJOS_HOMEPOINT`
  en `MainActivity.java`). Para volver a Control: botón **Inicio** o **Recientes**.

## Publicar una versión nueva de la app

Doble clic en **`SUBIR APK.bat`** (esta carpeta). Calcula el número de versión, compila, verifica
la firma, sube el APK al release fijo `control-android` de GitHub y deja una copia en la carpeta `instaladores`.

- Cada equipo revisa al abrir la app y una vez por hora. Si hay versión nueva ofrece
  **Actualizar**; después Android pide confirmar con **Instalar** (no permite hacerlo en silencio).
  "Más tarde" la vuelve a ofrecer a las 24 horas.
- La primera vez, Android pide permitir que Control instale aplicaciones.
- Solo hace falta si cambia algo de Android (ícono, nombre, lector). Los cambios de
  `control.html` llegan solos al publicar la web.

## Firma

- Es la **misma clave de la app de Pedidos** (`pedidosv2/android/firma.properties`, fuera del repositorio).
- **Si se pierde la clave, los equipos no pueden actualizarse** (hay que desinstalar y reinstalar).
- Hasta la versión 1.3 se usaba otra clave (`homepoint-control.jks`) y la app no tenía
  actualizador: esos equipos necesitan **desinstalar Control e instalar la nueva a mano, una sola
  vez**, y volver a elegirla como app de inicio. `control/Control.apk` es esa versión vieja.
