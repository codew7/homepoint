# Caja Colector (APK Android)

App para el colector de datos **Yokoscan TC60** (5,99", 720×1440, Android 14) que **toma pedidos**.
Es una ventana que muestra `ingresoColector.html` desde el sitio publicado
(`https://home-point-admin.com.ar/ingresoColector.html`).
Usa la misma lógica que la Caja Tablet (`ingresoTablet.js`) con disposición propia (`ingresoColector.css`).

## Qué se actualiza solo y qué no

| Cambio | Cómo llega al colector |
|---|---|
| Pantallas (`ingresoColector.*`, `historialColector.*`, `ingresoTablet.js`, `ingresoPedidoV2.js`, etc.) | Solo: alcanza con publicar la web. |
| La app en sí (esta carpeta: nombre, ícono, dirección, lector, permisos) | Doble clic en **`SUBIR APK.bat`**. |

## SUBIR APK.bat

1. Revisa Java, Gradle, el SDK y la firma (la misma clave de la app de Pedidos).
2. Calcula la versión siguiente a la publicada.
3. Arma la APK firmada y comprueba la firma.
4. La sube al release fijo **`colector-android`** de GitHub (pre-release, nunca
   "latest", que es de la Caja de Windows) y deja una copia en la carpeta `instaladores`.

Los colectores revisan al abrir la app y después cada hora: si hay una versión nueva
muestran "Actualización disponible" → **Actualizar** → **Instalar**.

## Primera instalación en un colector

1. Pasar `CajaColector-N.apk` al colector (cable, Drive o WhatsApp) y abrirlo.
2. Android pide permitir "instalar apps desconocidas" para esa app: aceptar.
3. Abrir **Caja Colector**, elegir la sucursal (una sola vez) e iniciar sesión.

## Escáner del colector (Yokoscan TC60)

El TC60 tiene dos gatillos de escaneo (uno de cada lado) y una app propia del escáner
("asistente de escaneo" / Scanner) donde se elige cómo entrega el código. Configurarla así:

1. Abrir la app del escáner del equipo → **Ajustes / Salida** (Output mode).
2. Elegir **"Emulación de teclado"** (o "Simular teclado" / "Rellenar cuadro de texto")
   y como sufijo **Enter**. Es lo más simple y no necesita nada más.
3. Si se prefiere **"Difusión" / Broadcast**: poner la acción
   `ar.com.homepoint.colector.ESCANEO` y el dato `data`. En este modo el código entra
   aunque el cursor no esté en el buscador.
4. Dejar activos el pitido y la vibración del escáner: la app ya no pita aparte al leer
   bien (sí avisa cuando el código no existe).


Usar uno solo de los dos modos (teclado o difusión), para que un código no entre dos veces.

## Escanear con la cámara (opcional, viene apagado)

Menú ☰ → **Escanear con la cámara** → queda en *Activado* y aparece un botón de cámara
abajo, junto a Escribir y Buscar. Se guarda en cada equipo; el gatillo sigue andando igual.

- **Android (app):** hace falta la APK con permiso de cámara (de la versión 2 en adelante). La primera
  vez Android pregunta si se permite: aceptar.
- **iPhone / iPad:** no hay app; se abre `https://home-point-admin.com.ar/ingresoColector.html`
  en Safari (iOS 16.4 o más nuevo) y se acepta el permiso de cámara.
- Cada código suma una vez. Para sumar otra unidad del mismo, sacarlo del recuadro un par
  de segundos y volver a mostrarlo, o cargar la cantidad antes.
- Archivos: `camaraColector.js` y la carpeta `zxing/` (motor de lectura).

## Recomendaciones de uso

- *Ajustes > Seguridad > Fijar aplicaciones*: deja el equipo trabado en la app.
- *Ajustes > Batería*: poner Caja Colector como "Sin restricciones".
- La pantalla queda siempre encendida mientras la app está abierta: usar con cargador.

## Modo kiosco (opcional, viene apagado)

Menú ☰ → **Modo kiosco** → contraseña (la misma de siempre de la caja).

- **Activar:** Caja Colector pasa a ser la pantalla de inicio (el botón Inicio vuelve a la
  app y arranca sola al prender el equipo), pantalla completa y Atrás no cierra la app.
  Al activarlo se abre el ajuste de Android para elegir "Caja Colector" como app de inicio.
- **Fijar la pantalla** (casilla opcional): bloquea también el botón de apps recientes.
  WhatsApp se sigue pudiendo abrir desde el Historial.
- **Desactivar:** el mismo botón del menú. Android vuelve a la pantalla de inicio de Samsung.
- Si la página no carga: tocar y mantener la pantalla de carga o de error abre el mismo panel.
