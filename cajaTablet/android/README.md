# Caja Tablet (APK Android)

App para la tablet Samsung de 8,7" (Galaxy Tab A7 Lite) que **toma pedidos**.
Es una ventana que muestra `ingresoTablet.html` desde el sitio publicado
(`https://home-point-admin.com.ar/ingresoTablet.html`).

## Qué se actualiza solo y qué no

| Cambio | Cómo llega a la tablet |
|---|---|
| Pantallas (`ingresoTablet.*`, `historialTablet.*`, `ingresoPedidoV2.js`, etc.) | Solo: alcanza con publicar la web. |
| La app en sí (esta carpeta: nombre, ícono, dirección, lector, permisos) | Doble clic en **`SUBIR APK.bat`**. |

## SUBIR APK.bat

1. Revisa Java, Gradle, el SDK y la firma (la misma clave de la app de Pedidos).
2. Calcula la versión siguiente a la publicada.
3. Arma la APK firmada y comprueba la firma.
4. La sube al release fijo **`caja-tablet-android`** de GitHub (pre-release, nunca
   "latest", que es de la Caja de Windows) y deja una copia en la carpeta `instaladores`.

Las tablets revisan al abrir la app y después cada hora: si hay una versión nueva
muestran "Actualización disponible" → **Actualizar** → **Instalar**.

## Primera instalación en una tablet

1. Pasar `CajaTablet-N.apk` a la tablet (cable, Drive o WhatsApp) y abrirlo.
2. Android pide permitir "instalar apps desconocidas" para esa app: aceptar.
3. Abrir **Caja Tablet**, elegir la sucursal (una sola vez) e iniciar sesión.

## Lector de códigos Bluetooth

- Usar un lector en **modo teclado (HID)**, con **Enter** al final y teclado **US**.
- Emparejarlo desde *Ajustes > Conexiones > Bluetooth*.
- En *Ajustes > Administración general > Teclado físico*, apagar
  "Mostrar teclado en pantalla" para que no aparezca el teclado de Android.
- La pantalla muestra "Lector conectado" o "Lector sin conexión".

## Recomendaciones de uso

- *Ajustes > Seguridad > Fijar aplicaciones*: deja la tablet trabada en la app.
- *Ajustes > Batería*: poner Caja Tablet como "Sin restricciones".
- La pantalla queda siempre encendida mientras la app está abierta: usar con cargador.

## Modo kiosco (opcional, viene apagado)

Menú ☰ → **Modo kiosco** → contraseña (la misma de siempre de la caja).

- **Activar:** Caja Tablet pasa a ser la pantalla de inicio (el botón Inicio vuelve a la
  app y arranca sola al prender la tablet), pantalla completa y Atrás no cierra la app.
  Al activarlo se abre el ajuste de Android para elegir "Caja Tablet" como app de inicio.
- **Fijar la pantalla** (casilla opcional): bloquea también el botón de apps recientes.
  WhatsApp se sigue pudiendo abrir desde el Historial.
- **Desactivar:** el mismo botón del menú. Android vuelve a la pantalla de inicio de Samsung.
- Si la página no carga: tocar y mantener la pantalla de carga o de error abre el mismo panel.
