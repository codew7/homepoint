# App Android de Reposición (APK)

App instalable de **Reposición** para los celulares del depósito y del salón.

La app muestra `https://home-point-admin.com.ar/reposicion/` desde el sitio publicado, así que
**los cambios de la página llegan solos**: si la app estaba abierta, aparece arriba el cartel
azul *"Hay una versión nueva · Actualizar"* y con un toque se recarga.

Lo que agrega la app sobre la página:

- **Etiquetas por Bluetooth directo** a la térmica (Nexus Z-NX 461 UB), sin programas extra.
  Usa Bluetooth clásico, el mismo con el que se empareja en Android.
- **Pantalla siempre encendida**, para no perderse los avisos entre depósito y salón.
- **Pistola lectora**: escribe directo en la app (USB con adaptador OTG o Bluetooth).
- **Cámara** para escanear, con su permiso.
- **Se actualiza sola**: ver abajo.

## Compilar y publicar

Doble clic en **`SUBIR APK.bat`** (en esta carpeta). Arma la APK en la PC, verifica que tenga la
firma de siempre (la misma clave que la app de Pedidos: toma `pedidosv2/android/firma.properties`)
y la sube al release fijo **reposicion-apk** como `Reposicion-<n>.apk` (para el actualizador) y
`Reposicion.apk` (link fijo del botón *Descargar la app* de la página). Deja una copia en la
carpeta `instaladores`.

El release está marcado como *pre-release* a propósito: así nunca figura como "último release".
El workflow *APK Reposicion* de GitHub Actions quedó solo manual.

Los cambios de `reposicion/index.html` **no** necesitan APK nueva: llegan solos al publicar la web.

## Instalar por primera vez

1. En el celular, abrí la página de Reposición en Chrome y tocá **Instalar en este celular**
   → **Descargar la app**. (Link directo:
   `https://github.com/codew7/homepoint/releases/download/reposicion-apk/Reposicion.apk`)
2. Abrí `Reposicion.apk`. Si Android pregunta, permití *instalar apps de esta fuente* y tocá
   **Instalar**.
3. Emparejá la impresora desde los **ajustes de Bluetooth de Android** (una sola vez). La
   primera vez que imprimas, la app pide elegirla de la lista.

## Actualizaciones de la app

La app revisa al abrirse y cada 15 minutos si hay un APK nuevo. Si lo hay, muestra
**Actualizar / Más tarde**. *Actualizar* lo baja y abre el instalador de Android, que pide un
toque para confirmar (Android no deja instalar sin ese toque fuera de Play Store). Se instala
encima, sin perder nada. *Más tarde* lo vuelve a ofrecer a las 4 horas.

## Cambiar cosas

| Qué                   | Dónde                                                                 |
|-----------------------|-----------------------------------------------------------------------|
| Dirección que abre    | `URL_APP` y `HOST_APP` en `app/src/main/java/ar/com/homepoint/reposicion/MainActivity.java` |
| Nombre bajo el ícono  | `app_name` en `app/src/main/res/values/strings.xml`                   |
| Colores               | `app/src/main/res/values/colors.xml`                                  |
| Ícono                 | los PNG de `app/src/main/res/mipmap-*` (salen de `reposicion/icon-maskable-512.png`) |
