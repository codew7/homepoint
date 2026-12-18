# Correos a clientes

Un mismo programa envía dos correos desde `distribuidorahomepoint@gmail.com`:

- **Confirmación del pedido**: sale solo cuando un cliente confirma un pedido en el catálogo mayorista o en el del interior. Agradece la compra, avisa que está en verificación y lleva al pedido.
- **"No pudimos contactarte"**: lo envía el vendedor desde pedidosv2.

## Confirmación del pedido

- Se envía una sola vez por pedido. Para no repetirlo, el programa guarda la fecha en el pedido (`correoConfirmacion`); no se muestra en pedidosv2.
- No se envía en los pedidos de retiro, que se cierran por WhatsApp, ni al agregar artículos a un pedido existente.
- Quedan 10 envíos diarios reservados para "no pudimos contactarte". Si se llega al límite, el pedido se registra igual, pero sin correo.
- La dirección del programa está en `CORREO_PEDIDO_URL`, en `CatalogoWeb/config.js`. Es la misma que usa pedidosv2.
- Para ver una muestra: elegí la función **probarConfirmacion** y tocá **Ejecutar**.

## "No pudimos contactarte"

Desde un pedido, en el menú de WhatsApp, **Correo: no pudimos contactarte** le envía al cliente un correo desde `distribuidorahomepoint@gmail.com` con el link a su pedido y nuestro WhatsApp.

Es gratis. Gmail permite unos 100 destinatarios por día, sumando los dos correos.

## Puesta en marcha (una sola vez)

1. Abrí una ventana de incógnito y entrá a https://script.google.com con **distribuidorahomepoint@gmail.com**. La ventana de incógnito evita que se mezcle con otra cuenta.
2. Tocá **Nuevo proyecto**. Arriba, donde dice "Proyecto sin título", ponele `Correo de contacto`.
3. Borrá lo que aparece escrito, pegá todo el contenido de `Codigo.gs` y guardá con **Ctrl + S**.
4. En la barra de arriba elegí la función **probarCorreo** y tocá **Ejecutar**.
5. Google pide permisos: **Revisar permisos** → elegí la cuenta. Si avisa que no verificó la app, tocá **Configuración avanzada** → **Ir a Correo de contacto** → **Permitir**. Es tu propio programa.
6. Revisá el Gmail de esa cuenta: tiene que haber llegado el correo de muestra. El link al pedido de la muestra no abre un pedido real.
7. Arriba a la derecha: **Implementar** → **Nueva implementación** → en el engranaje elegí **Aplicación web**.
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier persona** (no "Cualquier persona con una cuenta de Google")
8. Tocá **Implementar** y copiá la dirección que termina en `/exec`.
9. Pegala entre las comillas de `CORREO_CONTACTO_URL`, en `pedidosv2/config.js`, y publicá los cambios.

"Cualquier persona" no deja que otros escriban a quien quieran: el programa solo le escribe al correo cargado en el pedido. "No pudimos contactarte" exige además una sesión iniciada en la app, y la confirmación solo sale una vez y para pedidos web de las últimas 24 horas.

## Cambiar el texto o el número

1. Editá el código en script.google.com y guardá. Hacé el mismo cambio en `Codigo.gs`, que es la copia de respaldo.
2. **Implementar** → **Gestionar implementaciones** → lápiz → Versión: **Nueva versión** → **Implementar**.

No uses "Nueva implementación": cambia la dirección y la app y los catálogos dejarían de enviar.

Para comprobar que quedó la versión nueva, abrí la dirección que termina en `/exec`: tiene que mencionar `confirmacion`.

## Si algo falla

- **"Falta configurar el envío de correos"**: no está cargada la dirección en `config.js`.
- **"La sesión venció"**: cerrá sesión en la app y volvé a entrar.
- **El cliente no lo recibió**: revisá "Enviados" y la bandeja de entrada de la cuenta. Si el correo estaba mal escrito, Gmail avisa con un mensaje de rebote.
