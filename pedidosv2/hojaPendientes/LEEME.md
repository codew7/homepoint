# Pedidos pendientes en Google Sheets

Una hoja de Google muestra todo lo que se sabe de los envíos pendientes de Munro, para consultarlos con Claude. El programa solo lee: no modifica nada en Firebase, en pedidosv2 ni en la planilla de artículos.

## Puesta en marcha (una sola vez, desde la computadora)

1. Entrá a https://sheets.new con la cuenta de Google que está conectada a Claude. Tiene que ser la misma que administra el proyecto de WhatsApp en Firebase. Usá una hoja nueva, no una que ya tenga datos.
2. Arriba a la izquierda ponele de nombre `Pedidos pendientes HomePoint`.
3. En el menú, tocá **Extensiones** → **Apps Script**. Se abre otra pestaña.
4. Seguí los pasos de **Actualizar el programa**.

## Actualizar el programa

En la hoja, **Extensiones** → **Apps Script**:

1. Abrí `Código.gs` (o `Codigo.gs`), borrá todo y pegá el contenido de `Codigo.gs`.
2. A la izquierda tocá el engranaje, **Configuración del proyecto**, y tildá **Mostrar el archivo de manifiesto "appsscript.json" en el editor**.
3. Volvé al editor (ícono **< >**), abrí `appsscript.json`, borrá todo y pegá el contenido de `appsscript.json`.
4. Guardá con **Ctrl + S**.
5. Arriba elegí la función **activar** y tocá **Ejecutar**.
6. Google pide permisos: **Revisar permisos** → elegí tu cuenta → **Configuración avanzada** → **Ir a...** → **Permitir**. Es tu propio programa. El permiso de Firebase es para leer los pedidos y los comprobantes; Google lo describe de forma amplia, pero el programa solo lee.
7. En la hoja, abrí la pestaña **Información**: las tres lecturas tienen que decir **Correcto**.

Desde ahí se actualiza sola, aunque la computadora esté apagada.

## Uso con Claude en el celular

En un chat nuevo, con el conector de Google Sheets activado, pegá el link de la hoja la primera vez. Ejemplos:

- "¿Qué pedidos vencen hoy?"
- "¿Qué pedidos tienen alertas?"
- "¿El pedido de Juan Pérez ya mandó el comprobante? ¿Está controlado?"
- "¿Qué mercadería me falta separar de los pagados y para cuál no alcanza el stock?"
- "¿Cuánta plata falta cobrar?"

Para no repetir el link, creá un **Proyecto** en Claude y pegá esto en sus instrucciones, con tu link:

> Para consultas de pedidos, leé siempre de nuevo esta hoja de Google: (link). Empezá por la pestaña Información, que explica cada dato y dice cuándo se actualizó. Pedidos tiene un envío pendiente por fila; Artículos, el detalle de cada uno; Mercadería, la suma de todos con el stock; Comprobantes, los pagos recibidos; Faltantes, lo que faltó o se quitó; Resumen, los totales. Leé todas las filas y columnas necesarias antes de responder. "Sin datos" significa que no se pudo leer, no que no exista. Para los vencimientos usá la columna "Vence" y la hora actual. Aclarame la hora de actualización y no modifiques la hoja.

## Qué muestra

- **Resumen**: cantidades y totales.
- **Pedidos**: próximo paso, alertas, plazo, pago, comprobantes, armado, control, despacho, dirección, teléfono e historial del cliente.
- **Artículos**: detalle de cada pedido, con lo separado, lo controlado, precios y stock.
- **Mercadería**: suma de todos los pedidos y si alcanza el stock.
- **Comprobantes**: cada pago recibido por WhatsApp y su verificación.
- **Faltantes**: artículos que faltaron o se quitaron, y dinero a devolver.
- **Información**: hora de actualización, errores y explicación de los datos.

Están todos los envíos abiertos y cerrados, con cualquier nota. Al entregarse o cancelarse desaparecen en la siguiente actualización. No incluye DNI ni correo.

## Consumo de Firebase

- Consulta cada 30 minutos, de 7 a 22. Fuera de ese horario no lee nada.
- Pedidos: descarga solo los pendientes, unos 40 a 60 KB por consulta, cerca de 55 MB por mes.
- Compras anteriores: una sola vez por pedido nuevo.
- Comprobantes: lee el listado, sin las imágenes, en la base de WhatsApp, que tiene su propio cupo.
- El stock sale de la planilla de artículos y no gasta Firebase. Preguntarle a Claude tampoco.

El horario se cambia en las primeras líneas de `Codigo.gs` (`HORA_DESDE` y `HORA_HASTA`).

## Menú HomePoint

Aparece en la hoja, al lado de Ayuda, después de recargarla:

- **Actualizar ahora**: consulta en el momento, a cualquier hora.
- **Activar** o **Pausar actualización automática**.

## Si algo falla

La pestaña **Información** muestra el motivo. Si no se pueden leer los pedidos, queda la última lista. Si falla otra lectura, los pedidos se actualizan igual y esas columnas dicen "Sin datos".

- **"Esta cuenta de Google no tiene permiso en la base de pedidos"**: lo mismo que el punto siguiente, pero en el proyecto `pedidos-87064`.
- **"Esta cuenta de Google no tiene permiso en la base de WhatsApp"**: en https://console.firebase.google.com abrí el proyecto `whatsappsync-e3245` con la cuenta que lo administra → engranaje → **Usuarios y permisos** → **Agregar miembro** → el correo de la cuenta de la hoja, con rol **Lector**.
- **Falla la lectura de stock**: compartí la planilla de artículos con la cuenta de la hoja, como lector.

No compartas la hoja con un link público: tiene nombres, teléfonos y direcciones de clientes.
