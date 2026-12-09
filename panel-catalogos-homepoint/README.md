# Panel Catálogos HomePoint

Administra la interfaz de `CatalogoWeb/catalogo.html` (Mayorista) y `CatalogoWeb/catalogoInterior.html` (Interior) sin tocar su código. Desde acá se manejan anuncios, pop-ups, banners, textos, FAQ, contacto, mínimos y descuento, pausa de pedidos, ofertas (sólo Mayorista), color de acento, decoración de temporada e insignias. Incluye borrador con autoguardado, vista previa en vivo, historial y plantillas.

No toca el registro de pedidos ni de clientes: la pausa sólo impide *enviar* desde la web.

## Cómo funciona

```
homepoint/panel-catalogos-homepoint (solo root)
  ├─ borrador  → catalogoCMS/borrador/{mayorista|interior}   (autosave)
  ├─ publicar  → catalogoCMS/publicado/{cat} + historial/{cat}/{id}
  └─ preview   → iframe del catálogo con ?cmsPreview=1 + postMessage
CatalogoWeb/cms/catalogo-cms.js
  lee publicado/{cat} en vivo, guarda copia en localStorage y la aplica.
  Sin configuración o ante cualquier error, el catálogo queda como siempre.
```

## Puesta en marcha (una sola vez)

1. **Reglas de Realtime Database** del proyecto `pedidos-87064`: publicar `homepoint/database.rules.munro.json`, que ya incluye el nodo `catalogoCMS`.
2. **Reglas de Storage**, sólo si la subida de imágenes da error de permisos. Agregar:
   ```
   match /catalogo-cms/{cat}/{archivo} {
     allow read: if true;
     allow write: if request.auth != null
                  && request.resource.size < 5 * 1024 * 1024
                  && request.resource.contentType.matches('image/.*');
   }
   ```
3. **Publicar `CatalogoWeb`** (push a GitHub Pages). Sube la carpeta `cms/`, los HTML con los atributos `data-cms` y el `catalogo.js` regenerado.
4. **Publicar `homepoint`**. El panel queda en **Administración → Panel Catálogos HomePoint** (carpeta `panel-catalogos-homepoint/`, que hasta el 2026-12-01 se llamaba `catalogos/`).

## Mantenimiento

- **`catalogo.js` está ofuscado.** Se edita `catalogoRAW.js` y después se corre `node scripts/ofuscar.mjs` (en CatalogoWeb).
- **`catalogoInterior.js` es legible** y se edita directo. Mantener `catalogoInteriorRAW.js` en paralelo.
- **Sumar un texto editable:**
  1. En el HTML del catálogo, ponerle `data-cms="clave"` al nodo.
  2. Agregar `{ clave, etiqueta, original }` en `CATALOGOS[cat].textos`, en `js/schema.js`.
- **Ofertas (Mayorista):** el precio de oferta se carga en la **columna J** de la hoja; el panel sólo lo lee (`Lista!A2:J`). Desde **Comercial → Ofertas** se pausan (`ofertas.pausadas`, con `desde`/`hasta` opcionales), se oculta la vitrina (`ocultar.ofertasVitrina`) y se editan los textos (grupos «Ofertas · …» en Textos).
  - Los textos de la vitrina llevan `data-cms` en `catalogo.html`. Los que arma el JS (etiqueta, sello, condición de la tarjeta, nota del carrito, título junto al número) se leen en `catalogoRAW.js` con `textoOferta()`. `#ofertasCuenta` y `#ofertasTitulo` no llevan `data-cms`: los reescribe el JS.
  - La pausa se resuelve en vivo: `catalogo-cms.js` expone `HPCMS.ofertasPausadas()`, y `catalogoRAW.js` (`ofertasActivas()`) redibuja vitrina, grilla y carrito cuando cambia. El carrito guarda `precioOferta` aunque estén pausadas, para cobrarlo al reanudarlas.
  - Para llevar a la vitrina: enlace `#ofertas` en anuncios o banners; en pop-ups, acción «Ver las ofertas» (`ctaTipo: 'ofertas'`).
  - Una sección con `disponible(meta)` en `editores.js` sólo aparece en los catálogos que cumplen (Ofertas usa `tieneOfertas` de `schema.js`).
- **Decoración de temporada:** 18 temporadas ilustradas (Navidad, Año Nuevo, Reyes, verano, Enamorados, Día de la Madre…) más los efectos simples de siempre.
  - Los dibujos y su puesta en escena están en `CatalogoWeb/scripts/generar-temporadas.mjs`; `node scripts/generar-temporadas.mjs` genera `cms/temporadas.json`. El catálogo lo baja sólo si hay una temporada activa, y el panel lo usa para las miniaturas.
  - **Sumar una temporada:** agregarla en ese script, correrlo y sumar la entrada en `TEMPORADAS` (`js/schema.js`) con el mismo nombre. `ventanas(año)` da las fechas sugeridas; si se quiere plantilla, una `campania()` más abajo.
  - Se anima sólo con `translate`, `transform` y `opacity`. «Sólo al entrar» dura 16 s, espera a que se cierre la bienvenida y no se repite hasta recargar. El interruptor `guirnalda` maneja los adornos del encabezado (o las luces, si no hay temporada).
  - Hay una sola decoración por catálogo: aplicar otra la reemplaza (el panel avisa).
- **Ocultar artículos (por catálogo):** reglas en `articulos[]` con `accion` (`ocultar` | `sinStock`), `tipo` (`categoria` | `nombre` | `codigos`), `valores`, `nota` y vigencia. No distinguen mayúsculas ni acentos; «nombre» busca el texto dentro del nombre. Si coinciden las dos acciones, gana ocultar.
  - El runtime las resuelve con `HPCMS.reglaArticulo(fila)` (cacheado por fila). Los catálogos (`catalogoRAW.js`, `catalogoInteriorRAW.js` y `catalogoInterior.js`) guardan la hoja completa en `productosHoja`, arman `productos` sin los ocultos y hacen que `getStockDe()` devuelva 0. Así también los frena `validarStockCarrito()`, que relee la hoja al enviar.
  - «Sin stock» se comporta como un agotado real: con «Solo disponibles» activado (el valor por defecto) no se ve; al apagarlo aparece con «Sin stock» y el botón bloqueado.
  - `catalogoInterior.js` sigue ocultando la categoría «Moda» en el código. Se puede reemplazar por una regla del panel: primero publicar la regla y después sacar esa línea.
- **Probar la vista previa contra un servidor local:** en la consola del panel, correr `localStorage.setItem('hpcms:urlBase', 'http://127.0.0.1:8000/')`. Se vuelve a producción con `localStorage.removeItem('hpcms:urlBase')`.

## Atajos

| Atajo | Acción |
|---|---|
| Ctrl/⌘ K | Buscar secciones y acciones |
| Ctrl/⌘ S | Guardar el borrador ya |
| Ctrl/⌘ Enter | Publicar |
| Ctrl/⌘ Z / Shift Z | Deshacer / rehacer |
| Ctrl/⌘ . | Mostrar u ocultar la vista previa |
