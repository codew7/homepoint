# Consulta Precios (colector del salón)

App para el personal, en el colector **Yokoscan TC60**: se escanea un producto y aparece foto,
precio, oferta vigente y stock de Munro y Caseros. Convive con Caja Colector. No pide usuario y
no escribe en ninguna base.

- `index.html`: la pantalla (HTML + CSS + JS, sin build). `archivo.woff2` es su tipografía.
- `android/`: la app. Lleva la página adentro y guarda las fotos en el equipo.

## Qué se actualiza solo y qué no

| Cambio | Cómo llega al colector |
|---|---|
| Precios, stock y ofertas | Solo, cada 5 minutos y al volver a la app. |
| Fotos | Solo. Cada una se revisa a los 7 días. |
| La pantalla (`index.html`, `config.js`) | Solo, después de publicar la web. Se aplica al estar en el inicio. |
| La app (carpeta `android/`, tipografía, logos) | Doble clic en `android/SUBIR APK.bat`. |

**Orden:** conviene publicar la web **antes** de usar `SUBIR APK.bat`. Si un cambio de `index.html` necesita
algo nuevo de la app, subir el número de `consulta-precios:nivel` al final del archivo: así un APK nuevo no
cambia su página por una publicada más vieja.

## Instalación

1. Pasar `ConsultaPrecios-N.apk` al colector, abrirlo y aceptar "instalar apps desconocidas".
2. Abrirla con wifi. La primera vez baja unas 2.000 fotos (unos 130 MB); se puede usar mientras tanto.
   El avance se ve al final de la pantalla de inicio.

## Escáner

En la app del escáner del equipo, elegir **uno solo** de estos modos:

- **Emulación de teclado** con sufijo **Enter** (recomendado; el mismo de Caja Colector).
- **Difusión / Broadcast**: acción `ar.com.homepoint.precioscolector.ESCANEO`, dato `data`.

## Leer con la cámara (opcional)

Viene **apagado**. Se activa al final de la pantalla de inicio, en "Leer también con la cámara"; aparece
un botón **Cámara** en la barra de abajo. La primera vez Android pide permiso. Funciona sin internet, tiene
linterna y se cierra sola al minuto. La elección queda guardada en cada equipo. Sirve también para usar la
app en un celular común.

## De dónde salen los datos

- Hoja `Lista`: A categoría, B fotos (se usan la 1ª y la 4ª), C código, D nombre, G precio,
  L códigos de barras, R stock Munro, S stock Caseros. El stock negativo se muestra como 0.
- Ofertas: `articulos` de Firebase (`Oferta`, `OfertaDesde`, `OfertaHasta`, `OfertaSucursal`), con las
  mismas reglas que la caja: valen pagando todo en efectivo.
- En **Suma**, una oferta que rige en una sola sucursal no se incluye en el total, y se avisa.

## Detalles para quien toque el código

- `index.html` tiene que terminar con `<!-- consulta-precios:completa -->`: la app no acepta una
  descarga sin esa marca.
- La página se muestra con la dirección `home-point-admin.dev.ar` porque la clave de Google Sheets solo
  funciona ahí; los archivos los entrega `PaginaLocal.java` desde el equipo.
- Las versiones nuevas de la página se bajan de `home-point-admin.dev.ar`, el sitio de las demás apps.
- La app le pregunta a la página cada 2 s si responde. Si no contesta en unos 12 s se reinicia sola
  (`pulso` en `MainActivity.java`); la suma y los últimos consultados no se pierden.
- Las fotos las baja `FotosLocales.java` y no la página, porque `homepoint.uno` no habilita CORS.
