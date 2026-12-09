/* ==========================================================================
   schema.js · formato de la configuración de los catálogos
   --------------------------------------------------------------------------
   Fuente única del formato que escribe el panel y lee el runtime
   (CatalogoWeb/cms/catalogo-cms.js). Un campo vacío significa "usar lo que
   está en el código del catálogo": por eso los valores originales viven acá
   como referencia (placeholders y botón Restaurar) y no se guardan.
   ========================================================================== */

export const CATALOGOS = {
    mayorista: {
        id: 'mayorista',
        nombre: 'Mayorista',
        archivo: 'catalogo.html',
        descripcion: 'Distribuidora mayorista · envío y retiro en sucursal',
        color: '#376550',
        tieneDescuento: true,
        tieneRetiro: true,
        // Precio de oferta en la columna J de la hoja (vitrina, tarjetas y carrito)
        tieneOfertas: true,
        defaults: {
            minimo: { monto: 50000, unidades: 0 },
            descuento: { habilitado: true, umbral: 100000, unidades: 5, porcentaje: 10 }
        },
        whatsapp: [
            { clave: 'munro', etiqueta: 'Atención al público · Munro', ayuda: 'Menú de WhatsApp, pie de página y pedidos de retiro en Munro.', original: '5491121891006' },
            { clave: 'caseros', etiqueta: 'Sucursal Caseros', ayuda: 'Menú de WhatsApp, pie de página y pedidos de retiro en Caseros.', original: '5491124038349' },
            { clave: 'envios', etiqueta: 'Envíos y despachos', ayuda: 'Opción "Envíos & despachos" del menú de WhatsApp.', original: '5491176460030' }
        ],
        textos: [
            { grupo: 'Encabezado', clave: 'brandTag', etiqueta: 'Etiqueta junto al logo', original: 'Distribuidora Mayorista' },
            { grupo: 'Franja informativa', clave: 'infoBand1', etiqueta: 'Ítem 1', rico: true, icono: 'infoBand1Icono', iconoOriginal: 'fas fa-truck', ocultable: true, original: '<strong>Envíos a todo el país</strong> Rápidos y seguros' },
            { grupo: 'Franja informativa', clave: 'infoBand2', etiqueta: 'Ítem 2', rico: true, icono: 'infoBand2Icono', iconoOriginal: 'fas fa-dollar-sign', ocultable: true, original: 'Los valores publicados se encuentran <b>en pesos argentinos</b>' },
            { grupo: 'Bienvenida', clave: 'bienvenidaTitulo', etiqueta: 'Título del pop-up de bienvenida', original: 'Bienvenido al catálogo' },
            { grupo: 'Bienvenida', clave: 'bienvenidaSubtitulo', etiqueta: 'Subtítulo', original: 'PREGUNTAS FRECUENTES' },
            { grupo: 'Pantalla de carga', clave: 'cargando', etiqueta: 'Título', original: 'Cargando catálogo…' },
            { grupo: 'Pantalla de carga', clave: 'cargandoSub', etiqueta: 'Detalle', original: 'Estamos trayendo los productos y el stock actualizado desde el servidor.' },
            { grupo: 'Carrito', clave: 'descuentoNota', etiqueta: 'Nota bajo el descuento', original: 'No acumulable con otros descuentos o vouchers de compra' },
            { grupo: 'Ofertas · vitrina', clave: 'ofertasEyebrow', etiqueta: 'Etiqueta superior', original: 'Ofertas vigentes' },
            { grupo: 'Ofertas · vitrina', clave: 'ofertasTituloVarios', etiqueta: 'Título junto al número (varias)', ayuda: 'Va al lado de la cantidad de ofertas, por ejemplo «12 artículos a precio de oferta».', original: 'artículos a precio de oferta' },
            { grupo: 'Ofertas · vitrina', clave: 'ofertasTituloUno', etiqueta: 'Título junto al número (una sola)', original: 'artículo a precio de oferta' },
            { grupo: 'Ofertas · vitrina', clave: 'ofertasBajada', etiqueta: 'Bajada', largo: true, ocultable: true, ayuda: 'En celulares no se muestra.', original: 'Precios especiales sobre el valor de lista, hasta agotar stock.' },
            { grupo: 'Ofertas · vitrina', clave: 'ofertasBoton', etiqueta: 'Botón', original: 'Ver todas las ofertas' },
            { grupo: 'Ofertas · condiciones', clave: 'ofertasTicketTitulo', etiqueta: 'Encabezado del ticket (izquierda)', original: 'Condiciones' },
            { grupo: 'Ofertas · condiciones', clave: 'ofertasTicketMarca', etiqueta: 'Encabezado del ticket (derecha)', original: 'Importante' },
            { grupo: 'Ofertas · condiciones', clave: 'ofertasCond1', etiqueta: 'Condición 1', icono: 'ofertasCond1Icono', iconoOriginal: 'fas fa-money-bill-wave', ocultable: true, original: 'Solo pago en efectivo' },
            { grupo: 'Ofertas · condiciones', clave: 'ofertasCond2', etiqueta: 'Condición 2', icono: 'ofertasCond2Icono', iconoOriginal: 'fas fa-store', ocultable: true, original: 'Solo retirando en el local' },
            { grupo: 'Ofertas · condiciones', clave: 'ofertasNota', etiqueta: 'Letra chica', rico: true, largo: true, ocultable: true, original: '<strong>No acumulables</strong> con otros descuentos o beneficios. En pedidos con envío rige el precio de lista.' },
            { grupo: 'Ofertas · filtro', clave: 'ofertasChip', etiqueta: 'Chip de la barra de filtros', original: 'Ofertas' },
            { grupo: 'Ofertas · filtro', clave: 'ofertasAvisoTitulo', etiqueta: 'Aviso con el filtro activo · título', original: 'Mostrando ofertas' },
            { grupo: 'Ofertas · filtro', clave: 'ofertasAviso', etiqueta: 'Aviso con el filtro activo · texto', largo: true, original: 'Válidas únicamente abonando en efectivo y retirando por el local. No acumulables con otros descuentos o beneficios.' },
            { grupo: 'Ofertas · tarjeta y carrito', clave: 'ofertaEtiqueta', etiqueta: 'Etiqueta de la tarjeta', original: 'Oferta' },
            { grupo: 'Ofertas · tarjeta y carrito', clave: 'ofertaSello', etiqueta: 'Texto bajo el % del sello', original: 'Ahorro' },
            { grupo: 'Ofertas · tarjeta y carrito', clave: 'ofertaCondicion', etiqueta: 'Línea bajo el precio de oferta', original: 'Efectivo · retiro en local' },
            { grupo: 'Ofertas · tarjeta y carrito', clave: 'ofertaNotaCarrito', etiqueta: 'Nota del carrito con envío', ayuda: 'Se muestra después de «Oferta de $X» cuando el pedido es con envío y se cobra el precio de lista.', original: 'solo retirando en el local y abonando en efectivo.' },
            { grupo: 'Pie de página', clave: 'footerMarca', etiqueta: 'Descripción de la marca', largo: true, original: 'Distribuidora mayorista de artículos para el hogar y uso personal, con envíos a todo el país.' },
            { grupo: 'Pie de página', clave: 'legal1', etiqueta: 'Línea legal izquierda', original: 'HomePoint · Distribuidora Mayorista' },
            { grupo: 'Pie de página', clave: 'legal2', etiqueta: 'Línea legal derecha', original: 'Los valores publicados están sujetos a la cotización del día.' }
        ],
        lugares: [
            { clave: 'direccionMunro', etiqueta: 'Dirección Munro (pie)', original: 'Vélez Sarsfield 4127, Munro, Buenos Aires' },
            { clave: 'direccionCaseros', etiqueta: 'Dirección Caseros (pie)', original: 'Av. San Martín 2724, Caseros, Buenos Aires' },
            { clave: 'horario', etiqueta: 'Horario de atención (pie)', original: 'Lunes a sábados de 10 a 19 hs' }
        ],
        faq: [
            { clave: 'minimo', pregunta: '¿Cuál es el mínimo de compra?', respuesta: 'En nuestros locales <strong>no hay</strong> requisitos ni minimos de compra. Podés venir y llevarte todo lo que necesites.<br>* No aplicable a envios.' },
            { clave: 'envios', pregunta: '¿Hacen envíos?', respuesta: 'Sí, enviamos a todo el país por medio de <strong>motomensajeria y fletes</strong> o encomiendas a través de <strong>Expreso Viacargo y Correo Argentino</strong>.<br>El costo de las encomiendas es determinado por estas empresas, y varía según el peso y tamaño de la caja.<br><strong>Los envíos cuentan con un mínimo de compra de $50.000</strong>', nota: 'El monto del mínimo se actualiza solo con lo que definas en Condiciones.' },
            { clave: 'video', pregunta: '¿Cómo hago mi primera compra con envío?', soloOcultar: true, nota: 'Abre el video tutorial: sólo se puede ocultar.' },
            { clave: 'pagos', pregunta: '¿Cuáles son las formas de pago?', respuesta: 'Aceptamos pagos en <strong>Efectivo</strong> y <strong>Transferencia Bancaria</strong> o de <strong>MercadoPago</strong>.<br>Tarjetas únicamente acercándote a nuestros locales.' },
            { clave: 'ubicacion', pregunta: '¿Donde estan ubicados?', soloPregunta: true, nota: 'Incluye el mapa: se puede cambiar la pregunta u ocultarla.' },
            { clave: 'garantia', pregunta: '¿Los articulos cuentan con garantia?', respuesta: 'Sí, los productos cuentan con cambio o reparación por defectos de fabricación a corto plazo, sujeto a evaluación técnica previa.<br>Los tiempos de respuesta pueden variar según el producto en cuestión.<br><strong>La garantía no cubre costos de envío o despacho.</strong>' }
        ],
        banners: {
            principal: ['image2.jpg', 'image3.jpg'],
            pie: ['imagepie1.jpg', 'imagepie2.jpg', 'imagepie3.jpg', 'imagepie4.jpg', 'imagepie5.jpg']
        }
    },
    interior: {
        id: 'interior',
        nombre: 'Interior',
        archivo: 'catalogoInterior.html',
        descripcion: 'Envíos al interior del país · precio único de despacho',
        color: '#2a6a82',
        tieneDescuento: false,
        tieneRetiro: false,
        defaults: {
            minimo: { monto: 90000, unidades: 3 },
            descuento: { habilitado: false, umbral: 0, unidades: 0, porcentaje: 0 }
        },
        whatsapp: [
            { clave: 'envios', etiqueta: 'Envíos y despachos', ayuda: 'Botón de WhatsApp del encabezado y envío del pedido por WhatsApp.', original: '5491176460030' },
            { clave: 'munro', etiqueta: 'Contacto · pie de página', ayuda: 'Número que figura en el pie de página.', original: '5491121891006' }
        ],
        textos: [
            { grupo: 'Encabezado', clave: 'brandTag', etiqueta: 'Etiqueta junto al logo', original: 'Catálogo exclusivo Despachos' },
            { grupo: 'Franja informativa', clave: 'infoBand1', etiqueta: 'Ítem 1', rico: true, icono: 'infoBand1Icono', iconoOriginal: 'fas fa-truck', ocultable: true, original: '<strong>Envíos a todo el país</strong> Rápidos y seguros' },
            { grupo: 'Franja informativa', clave: 'infoBand2', etiqueta: 'Ítem 2', rico: true, icono: 'infoBand2Icono', iconoOriginal: 'fas fa-dollar-sign', ocultable: true, original: 'Los valores publicados se encuentran <b>en pesos argentinos</b>' },
            { grupo: 'Bienvenida · paso 1', clave: 'bienvenidaEtiqueta', etiqueta: 'Etiqueta superior', original: 'Catálogo del Interior' },
            { grupo: 'Bienvenida · paso 1', clave: 'bienvenidaTitulo', etiqueta: 'Título', rico: true, original: '¡Bienvenido a nuestro catálogo exclusivo para envíos al <span class="welcome-titulo-acento">Interior del País</span>!' },
            { grupo: 'Bienvenida · paso 1', clave: 'bienvenidaIntro', etiqueta: 'Introducción', original: 'Aquí vas a encontrar todos nuestros artículos con:' },
            { grupo: 'Bienvenida · paso 2', clave: 'faqTitulo', etiqueta: 'Título', original: 'Antes de empezar' },
            { grupo: 'Bienvenida · paso 2', clave: 'bienvenidaSubtitulo', etiqueta: 'Subtítulo', original: 'Preguntas frecuentes' },
            { grupo: 'Pantalla de carga', clave: 'cargando', etiqueta: 'Título', original: 'Cargando catálogo…' },
            { grupo: 'Pantalla de carga', clave: 'cargandoSub', etiqueta: 'Detalle', original: 'Estamos trayendo los productos y el stock actualizado desde el servidor.' },
            { grupo: 'Pie de página', clave: 'footerMarca', etiqueta: 'Descripción de la marca', largo: true, original: 'Distribuidora mayorista de artículos para el hogar y uso personal, con envíos a todo el país.' },
            { grupo: 'Pie de página', clave: 'legal1', etiqueta: 'Línea legal izquierda', original: 'HomePoint · Distribuidora Mayorista' },
            { grupo: 'Pie de página', clave: 'legal2', etiqueta: 'Línea legal derecha', original: 'Los valores publicados están sujetos a la cotización del día.' }
        ],
        lugares: [
            { clave: 'direccionMunro', etiqueta: 'Dirección (pie)', original: 'Vélez Sarsfield 4127, Munro, Buenos Aires' },
            { clave: 'horario', etiqueta: 'Horario de atención (pie)', original: 'Lunes a sábados de 10 a 19 hs' }
        ],
        faq: [
            { clave: 'minimo', pregunta: '¿Cuál es el mínimo de compra?', respuesta: 'El minimo de compra es de $90.000 y deben ser al menos 3 articulos (iguales o distintos) para poder realizar un pedido con envío.', nota: 'Monto y unidades se actualizan solos con lo que definas en Condiciones.' },
            { clave: 'envios', pregunta: '¿Como se hacen los envíos?', respuesta: 'Enviamos a todo el país por medio de encomiendas a través de <strong>Expreso Viacargo y Correo Argentino</strong>.<br>El costo de las encomiendas es determinado por estas empresas, y varía según el peso y tamaño que tenga finalmente el pedido.' },
            { clave: 'video', pregunta: '¿Cómo hago mi primera compra con envío?', soloOcultar: true, nota: 'Abre el video tutorial: sólo se puede ocultar.' },
            { clave: 'pagos', pregunta: '¿Cuáles son las formas de pago?', respuesta: 'Por el momento y para poder ofrecer el mejor precio posible, podes abonar mediante <strong>Transferencia Bancaria</strong> o de <strong>MercadoPago</strong>.<br>No contamos con opciones de financiación.' },
            { clave: 'ubicacion', pregunta: '¿Donde estan ubicados?', soloPregunta: true, nota: 'Incluye el mapa: se puede cambiar la pregunta u ocultarla.' },
            { clave: 'garantia', pregunta: '¿Los articulos cuentan con garantia?', respuesta: 'Sí, los productos cuentan con cambio o reparación por defectos de fabricación a corto plazo, sujeto a evaluación técnica previa.<br>Los tiempos de respuesta pueden variar según el producto en cuestión.<br><strong>La garantía no cubre costos de envío o despacho.</strong>' }
        ],
        banners: {
            principal: ['image3.jpg'],
            pie: ['imagepie1.jpg', 'imagepie2.jpg', 'imagepie3.jpg', 'imagepie4.jpg', 'imagepie5.jpg']
        }
    }
};

export const URL_SITIO = 'https://home-point.com.ar/';

/* ------------------------------------------------------------ opciones */

export const MODOS_ESTADO = [
    { valor: 'abierto', etiqueta: 'Abierto', icono: 'fa-solid fa-circle-check', ayuda: 'El catálogo funciona con normalidad.' },
    { valor: 'aviso', etiqueta: 'Aviso informativo', icono: 'fa-solid fa-circle-info', ayuda: 'Muestra un aviso al entrar, una vez por sesión. Los pedidos siguen habilitados.' },
    { valor: 'pausado', etiqueta: 'Pedidos en pausa', icono: 'fa-solid fa-circle-pause', ayuda: 'Se puede navegar el catálogo, pero no enviar pedidos. Ideal para feriados o inventario.' }
];

export const ESTILOS_ANUNCIO = [
    { valor: 'oscuro', etiqueta: 'Grafito', muestra: '#111827' },
    { valor: 'acento', etiqueta: 'Acento', muestra: 'var(--cat-color)' },
    { valor: 'alerta', etiqueta: 'Alerta', muestra: '#b42318' },
    { valor: 'suave', etiqueta: 'Suave', muestra: '#eef3f0' },
    { valor: 'festivo', etiqueta: 'Festivo', muestra: 'linear-gradient(100deg,#b91c1c,#166534)' }
];

export const FORMATOS_POPUP = [
    { valor: 'modal', etiqueta: 'Modal', icono: 'fa-regular fa-window-maximize' },
    { valor: 'sheet', etiqueta: 'Hoja inferior', icono: 'fa-solid fa-mobile-screen' },
    { valor: 'toast', etiqueta: 'Aviso flotante', icono: 'fa-regular fa-message' }
];

export const DISPARADORES = [
    { valor: 'carga', etiqueta: 'Al entrar al catálogo' },
    { valor: 'tiempo', etiqueta: 'Después de unos segundos' },
    { valor: 'carrito', etiqueta: 'Al agregar un producto al carrito' },
    { valor: 'abrirCarrito', etiqueta: 'Al abrir el carrito' },
    { valor: 'scroll', etiqueta: 'Al recorrer la mitad de la página' },
    { valor: 'salida', etiqueta: 'Al intentar salir (escritorio)' }
];

export const FRECUENCIAS = [
    { valor: 'sesion', etiqueta: 'Una vez por visita' },
    { valor: 'unaVez', etiqueta: 'Una sola vez por persona' },
    { valor: 'dias', etiqueta: 'Cada cierta cantidad de días' },
    { valor: 'siempre', etiqueta: 'Cada vez que se cumpla' }
];

export const AUDIENCIAS = [
    { valor: 'todos', etiqueta: 'Todos' },
    { valor: 'movil', etiqueta: 'Sólo celular' },
    { valor: 'escritorio', etiqueta: 'Sólo computadora' }
];

export const ACCIONES_CTA = [
    { valor: 'cerrar', etiqueta: 'Cerrar el pop-up' },
    { valor: 'url', etiqueta: 'Abrir un enlace' },
    { valor: 'whatsapp', etiqueta: 'Escribir por WhatsApp' },
    { valor: 'categoria', etiqueta: 'Ir a una categoría' },
    { valor: 'ofertas', etiqueta: 'Ver las ofertas', soloOfertas: true }
];

export const ESTILOS_POPUP = [
    { valor: '', etiqueta: 'Claro' },
    { valor: 'festivo', etiqueta: 'Cálido' },
    { valor: 'oscuro', etiqueta: 'Oscuro' }
];

export const COLORES_INSIGNIA = [
    { valor: 'rojo', etiqueta: 'Rojo', muestra: '#b42318' },
    { valor: 'acento', etiqueta: 'Acento', muestra: 'var(--cat-color)' },
    { valor: 'ambar', etiqueta: 'Ámbar', muestra: '#b06a12' },
    { valor: 'azul', etiqueta: 'Azul', muestra: '#1d4ed8' },
    { valor: 'oscuro', etiqueta: 'Grafito', muestra: '#111827' },
    { valor: 'festivo', etiqueta: 'Festivo', muestra: 'linear-gradient(120deg,#b91c1c,#15803d)' }
];

export const ACCIONES_ARTICULO = [
    { valor: 'ocultar', etiqueta: 'Ocultar', icono: 'fa-solid fa-eye-slash' },
    { valor: 'sinStock', etiqueta: 'Mostrar sin stock', icono: 'fa-solid fa-ban' }
];

export const TIPOS_REGLA_ARTICULO = [
    { valor: 'categoria', etiqueta: 'Categorías' },
    { valor: 'nombre', etiqueta: 'Nombre contiene' },
    { valor: 'codigos', etiqueta: 'Códigos' }
];

export const ACENTOS = [
    { valor: '', etiqueta: 'Original del catálogo' },
    { valor: '#376550', etiqueta: 'Verde HomePoint' },
    { valor: '#2a6a82', etiqueta: 'Petróleo' },
    { valor: '#1e3a8a', etiqueta: 'Azul profundo' },
    { valor: '#9f1239', etiqueta: 'Bordó' },
    { valor: '#b91c1c', etiqueta: 'Rojo navidad' },
    { valor: '#c2410c', etiqueta: 'Naranja' },
    { valor: '#a16207', etiqueta: 'Dorado' },
    { valor: '#be185d', etiqueta: 'Rosa' },
    { valor: '#6d28d9', etiqueta: 'Violeta' },
    { valor: '#111827', etiqueta: 'Negro' }
];

// Efectos simples: caracteres que caen (SIMBOLOS en catalogo-cms.js).
export const EFECTOS = [
    { valor: 'ninguna', etiqueta: 'Ninguna', simbolo: '—' },
    { valor: 'nieve', etiqueta: 'Nieve', simbolo: '❄' },
    { valor: 'confeti', etiqueta: 'Confeti', simbolo: '◆' },
    { valor: 'estrellas', etiqueta: 'Estrellas', simbolo: '★' },
    { valor: 'corazones', etiqueta: 'Corazones', simbolo: '♥' },
    { valor: 'hojas', etiqueta: 'Hojas', simbolo: '🍂' },
    { valor: 'globos', etiqueta: 'Globos', simbolo: '🎈' }
];

/* ---- calendario (Argentina) */
const dia = (anio, mes, d) => new Date(anio, mes - 1, d);
const correr = (f, dias) => new Date(f.getFullYear(), f.getMonth(), f.getDate() + dias);
// Enésimo día de la semana del mes (0 = domingo)
function enesimo(anio, mes, semana, n) { const p = dia(anio, mes, 1); return dia(anio, mes, 1 + ((semana - p.getDay() + 7) % 7) + (n - 1) * 7); }
function pascua(a) {
    const b = a % 19, c = Math.floor(a / 100), d = a % 100, e = (19 * b + c - Math.floor(c / 4) - Math.floor((c - Math.floor((c + 8) / 25) + 1) / 3) + 15) % 30;
    const f = (32 + 2 * (c % 4) + 2 * Math.floor(d / 4) - e - (d % 4)) % 7, g = Math.floor((b + 11 * e + 22 * f) / 451);
    return dia(a, Math.floor((e + f - 7 * g + 114) / 31), ((e + f - 7 * g + 114) % 31) + 1);
}

// Temporadas ilustradas. Los dibujos están en CatalogoWeb/cms/temporadas.json
// (mismo nombre que «valor»). `ventanas(año)` da [desde, hasta] sugeridos.
export const TEMPORADAS = [
    { valor: 'navidad', etiqueta: 'Navidad', simbolo: '🎄', fondo: '#f6e3d3', detalle: 'Cruza el trineo con los renos. Bolas, estrellas y campanas colgando del encabezado.', ventanas: (a) => [[dia(a, 12, 8), dia(a, 12, 26)]] },
    { valor: 'anionuevo', etiqueta: 'Año Nuevo', simbolo: '🥂', fondo: '#232d52', detalle: 'Fuegos artificiales, brindis y el año que empieza en globos dorados (se actualiza solo).', ventanas: (a) => [[dia(a, 12, 27), dia(a + 1, 1, 2)]] },
    { valor: 'reyes', etiqueta: 'Reyes Magos', simbolo: '👑', fondo: '#e9dcf0', detalle: 'La caravana de camellos sigue a la estrella. Coronas, cofres y zapatos con pasto.', ventanas: (a) => [[dia(a, 1, 3), dia(a, 1, 6)]] },
    { valor: 'verano', etiqueta: 'Vacaciones de verano', simbolo: '🏖️', fondo: '#cdeaea', detalle: 'Toldo de playa, sol girando en la esquina y una pelota que pasa rebotando.', ventanas: (a) => [[dia(a, 1, 7), dia(a, 2, 28)]] },
    { valor: 'enamorados', etiqueta: 'Día de los Enamorados', simbolo: '💘', fondo: '#fbdfdf', detalle: 'Corazones de papel plegado, cartas y rosas que suben. Pasa la flecha de Cupido.', ventanas: (a) => [[dia(a, 2, 4), dia(a, 2, 14)]] },
    { valor: 'carnaval', etiqueta: 'Carnaval', simbolo: '🎭', fondo: '#e4d8f5', detalle: 'Murga: galeras, bombos, serpentinas y un antifaz que se asoma.', ventanas: (a) => { const p = pascua(a); return [[correr(p, -54), correr(p, -47)]]; } },
    { valor: 'escolar', etiqueta: 'Vuelta al cole', simbolo: '🎒', fondo: '#dbe6f7', detalle: 'Lápices, cuadernos y un avión de papel que deja su recorrido.', ventanas: (a) => [[dia(a, 2, 15), dia(a, 3, 10)]] },
    { valor: 'pascua', etiqueta: 'Pascua', simbolo: '🐰', fondo: '#f7e9c9', detalle: 'Huevos pintados y de chocolate, y un conejo que espía desde abajo.', ventanas: (a) => { const p = pascua(a); return [[correr(p, -14), p]]; } },
    { valor: 'patria', etiqueta: 'Fiestas patrias', simbolo: '🇦🇷', fondo: '#d8ebf7', detalle: 'Escarapelas, flor de ceibo, empanadas y pastelitos, con el Sol de Mayo.', ventanas: (a) => [[dia(a, 5, 18), dia(a, 5, 25)], [dia(a, 7, 1), dia(a, 7, 9)]] },
    { valor: 'padre', etiqueta: 'Día del Padre', simbolo: '👔', fondo: '#e2e6dc', detalle: 'Corbatas colgadas, bigotes, mates y un auto clásico cargado para el paseo.', ventanas: (a) => { const f = enesimo(a, 6, 0, 3); return [[correr(f, -12), f]]; } },
    { valor: 'invierno', etiqueta: 'Vacaciones de invierno', simbolo: '⛄', fondo: '#dcebf6', detalle: 'Carámbanos en el encabezado, chocolate caliente y un muñeco de nieve.', ventanas: (a) => [[dia(a, 7, 10), dia(a, 8, 1)]] },
    { valor: 'amigo', etiqueta: 'Día del Amigo', simbolo: '🧉', fondo: '#fbeac6', detalle: 'Mensajes, pizza y pulseras, con el mate y el termo listos para la ronda.', ventanas: (a) => [[dia(a, 7, 11), dia(a, 7, 20)]] },
    { valor: 'nino', etiqueta: 'Día del Niño', simbolo: '🪁', fondo: '#d7ecfa', detalle: 'Trencito cargado de juguetes, barrilete al viento, trompos y cohetes.', ventanas: (a) => { const f = enesimo(a, 8, 0, 3); return [[correr(f, -14), f]]; } },
    { valor: 'primavera', etiqueta: 'Primavera', simbolo: '🌷', fondo: '#dff0d8', detalle: 'Enredadera florida, pétalos y mariposas que cruzan aleteando.', ventanas: (a) => [[dia(a, 9, 14), dia(a, 9, 30)]] },
    { valor: 'madre', etiqueta: 'Día de la Madre', simbolo: '💐', fondo: '#fae3d6', detalle: 'Peonías colgadas del encabezado, pétalos y un gran ramo que se asoma.', ventanas: (a) => { const f = enesimo(a, 10, 0, 3); return [[correr(f, -16), f]]; } },
    { valor: 'halloween', etiqueta: 'Halloween', simbolo: '🎃', fondo: '#2c2140', detalle: 'Telarañas, murciélagos en bandada, una araña que baja y un fantasma tímido.', ventanas: (a) => [[dia(a, 10, 20), dia(a, 10, 31)]] },
    { valor: 'ofertas', etiqueta: 'Semana de ofertas', simbolo: '🏷️', fondo: '#fdecb4', detalle: 'Etiquetas de descuento colgando y bolsas. Para Black Friday, Hot Sale o liquidaciones.', ventanas: (a) => { const f = enesimo(a, 11, 5, 4); return [[correr(f, -4), correr(f, 3)]]; } },
    { valor: 'aniversario', etiqueta: 'Aniversario', simbolo: '🎂', fondo: '#f4dcea', detalle: 'Torta con velas, globos y gorritos. Para el cumpleaños del negocio.' }
];

const alCierre = (f) => new Date(f.getFullYear(), f.getMonth(), f.getDate(), 23, 59).getTime();

// Próxima fecha sugerida (o la que está en curso): { desde, hasta, ahora } o null.
export function proximaVentana(valor, ahora = Date.now()) {
    const t = TEMPORADAS.find((x) => x.valor === valor);
    if (!t || !t.ventanas) return null;
    const anio = new Date(ahora).getFullYear();
    const todas = [anio - 1, anio, anio + 1].flatMap((a) => t.ventanas(a)).map(([d, h]) => ({ desde: d.getTime(), hasta: alCierre(h) }));
    const v = todas.filter((x) => x.hasta > ahora).sort((x, y) => x.desde - y.desde)[0];
    return v ? Object.assign(v, { ahora: v.desde <= ahora }) : null;
}

// Ordenadas por cercanía; las que no tienen fecha, al final.
export function temporadasPorFecha(ahora = Date.now()) {
    return TEMPORADAS.map((t) => ({ t, v: proximaVentana(t.valor, ahora) }))
        .sort((x, y) => (x.v ? x.v.desde : Infinity) - (y.v ? y.v.desde : Infinity) || 0);
}

export function nombreDecoracion(valor) {
    const d = TEMPORADAS.concat(EFECTOS).find((x) => x.valor === valor);
    return d ? d.etiqueta : valor;
}

export const ICONOS = [
    'fas fa-truck', 'fas fa-truck-fast', 'fas fa-box-open', 'fas fa-gift', 'fas fa-tags', 'fas fa-tag', 'fas fa-percent',
    'fas fa-fire', 'fas fa-bolt', 'fas fa-star', 'fas fa-heart', 'fas fa-snowflake', 'fas fa-tree', 'fas fa-sun',
    'fas fa-calendar-days', 'fas fa-clock', 'fas fa-store', 'fas fa-dollar-sign', 'fas fa-credit-card', 'fas fa-circle-info',
    'fas fa-triangle-exclamation', 'fas fa-bullhorn', 'fas fa-champagne-glasses', 'fas fa-cake-candles', 'fab fa-whatsapp',
    'fas fa-shield-halved', 'fas fa-thumbs-up', 'fas fa-cart-shopping'
];

/* ------------------------------------------------------- estructura */

export function configVacia() {
    return {
        version: 1,
        estado: { modo: 'abierto', titulo: '', mensaje: '', desde: 0, hasta: 0, rev: 0 },
        anuncios: { estilo: 'oscuro', modo: 'rotar', intervalo: 5, velocidad: 60, cerrable: true, items: [] },
        popups: [],
        banners: {
            principal: { usar: false, intervalo: 5, items: [] },
            pie: { usar: false, intervalo: 5, items: [] }
        },
        textos: {},
        ocultar: {},
        faq: { ocultar: {}, cambios: {}, extra: [] },
        condiciones: { minimo: {}, descuento: {} },
        contacto: { whatsapp: {}, email: '', instagram: '', tiktok: '' },
        apariencia: { acento: '', decoracion: { tipo: 'ninguna', intensidad: 'sutil', guirnalda: false, desde: 0, hasta: 0 } },
        insignias: [],
        // Pausa de las ofertas de la columna J (sólo catálogos con tieneOfertas).
        // desde/hasta acotan la pausa: vacío = desde ya / hasta que se reanuden a mano.
        ofertas: { pausadas: false, desde: 0, hasta: 0 },
        // Reglas por catálogo: ocultar artículos o mostrarlos sin stock (ver nuevaReglaArticulo)
        articulos: []
    };
}

const LISTAS = ['anuncios.items', 'popups', 'banners.principal.items', 'banners.pie.items', 'faq.extra', 'insignias', 'articulos'];

function esObjeto(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function fusionar(base, extra) {
    if (!esObjeto(extra)) return base;
    Object.keys(extra).forEach((k) => {
        if (esObjeto(base[k]) && esObjeto(extra[k])) fusionar(base[k], extra[k]);
        else if (extra[k] !== undefined) base[k] = extra[k];
    });
    return base;
}

export function aLista(v) {
    if (Array.isArray(v)) return v.filter(Boolean);
    if (esObjeto(v)) return Object.keys(v).sort((a, b) => Number(a) - Number(b)).map((k) => v[k]).filter(Boolean);
    return [];
}

export function leer(obj, ruta) {
    return String(ruta).split('.').reduce((v, k) => (v == null ? undefined : v[k]), obj);
}

export function escribir(obj, ruta, valor) {
    const partes = String(ruta).split('.');
    let v = obj;
    for (let i = 0; i < partes.length - 1; i++) {
        if (!esObjeto(v[partes[i]]) && !Array.isArray(v[partes[i]])) v[partes[i]] = {};
        v = v[partes[i]];
    }
    v[partes[partes.length - 1]] = valor;
}

// Lleva cualquier cosa que venga de RTDB (arrays como objetos, ramas faltantes) al formato completo.
export function normalizar(cfg) {
    const n = fusionar(configVacia(), clonar(cfg || {}));
    LISTAS.forEach((ruta) => escribir(n, ruta, aLista(leer(n, ruta))));
    return n;
}

export function clonar(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

// Lo que se guarda en la base: sin undefined, sin metadatos locales.
export function paraGuardar(cfg) {
    const c = clonar(cfg);
    delete c.meta;
    return c;
}

export function nuevoId(prefijo = 'i') {
    return prefijo + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function nuevoAnuncio() {
    return { id: nuevoId('a'), activo: true, texto: '', icono: '', enlace: '', enlaceTexto: '', cuentaRegresiva: 0, desde: 0, hasta: 0 };
}

export function nuevoPopup() {
    return {
        id: nuevoId('p'), activo: true, nombre: 'Nuevo pop-up', formato: 'modal', estilo: '',
        etiqueta: '', icono: 'fas fa-gift', titulo: '', cuerpo: '', imagen: '', codigo: '', cuentaRegresiva: 0,
        ctaTexto: 'Ver productos', ctaTipo: 'cerrar', ctaValor: '', ctaMensaje: '',
        disparador: 'carga', segundos: 8, frecuencia: 'sesion', dias: 3, audiencia: 'todos',
        prioridad: 0, desde: 0, hasta: 0, rev: 0
    };
}

export function nuevoBanner() {
    return { id: nuevoId('b'), activo: true, desktop: '', mobile: '', alt: '', enlace: '', desde: 0, hasta: 0 };
}

export function nuevaInsignia() {
    // No «Oferta»: las ofertas reales salen de la columna J y tienen su propia etiqueta
    return { id: nuevoId('n'), activo: true, texto: 'Nuevo', color: 'acento', tipo: 'codigos', valores: '', desde: 0, hasta: 0 };
}

// accion: 'ocultar' | 'sinStock' · tipo: 'categoria' | 'nombre' | 'codigos'
// valores: separados por coma o renglón. «nombre» busca el texto dentro del nombre
// del artículo, sin distinguir mayúsculas ni acentos.
export function nuevaReglaArticulo() {
    return { id: nuevoId('r'), activo: true, accion: 'ocultar', tipo: 'categoria', valores: '', nota: '', desde: 0, hasta: 0 };
}

export function nuevaPregunta() {
    return { id: nuevoId('q'), activo: true, pregunta: '', respuesta: '', posicion: 'inicio', desde: 0, hasta: 0 };
}

/* ------------------------------------------------------- vigencias */

export function estadoVigencia(o, ahora = Date.now()) {
    if (!o) return 'inactivo';
    if (o.activo === false) return 'inactivo';
    const desde = Number(o.desde) || 0;
    const hasta = Number(o.hasta) || 0;
    if (hasta && ahora > hasta) return 'vencido';
    if (desde && ahora < desde) return 'programado';
    return 'activo';
}

/* ---------------------------------------------------------- diferencias */

const ETIQUETAS_SECCION = {
    estado: 'Estado del sitio',
    anuncios: 'Anuncios',
    popups: 'Pop-ups',
    banners: 'Banners',
    textos: 'Textos',
    ocultar: 'Textos',
    faq: 'Preguntas frecuentes',
    condiciones: 'Condiciones',
    contacto: 'Contacto',
    apariencia: 'Apariencia',
    insignias: 'Insignias',
    ofertas: 'Ofertas',
    articulos: 'Ocultar artículos'
};

function aplanar(obj, prefijo = '', salida = {}) {
    if (Array.isArray(obj)) {
        obj.forEach((v, i) => aplanar(v, `${prefijo}[${v && v.id ? v.id : i}]`, salida));
        if (!obj.length) salida[prefijo] = '[]';
    } else if (esObjeto(obj)) {
        const claves = Object.keys(obj);
        claves.forEach((k) => aplanar(obj[k], prefijo ? `${prefijo}.${k}` : k, salida));
    } else {
        const vacio = obj === undefined || obj === null || obj === '' || obj === 0 || obj === false;
        if (!vacio) salida[prefijo] = obj;
    }
    return salida;
}

// Devuelve cambios agrupados por sección: [{ seccion, etiqueta, cambios: [ruta…] }]
export function diferencias(a, b) {
    const fa = aplanar(normalizar(a));
    const fb = aplanar(normalizar(b));
    // version y meta (autor, fecha del servidor) no son cambios de contenido
    Object.keys(fa).concat(Object.keys(fb)).forEach((k) => { if (k === 'version' || /^meta\./.test(k)) { delete fa[k]; delete fb[k]; } });
    const rutas = new Set([...Object.keys(fa), ...Object.keys(fb)]);
    const porSeccion = {};
    rutas.forEach((r) => {
        if (JSON.stringify(fa[r]) === JSON.stringify(fb[r])) return;
        if (/\.rev$/.test(r)) return;
        const sec = r.split(/[.[]/)[0];
        (porSeccion[sec] = porSeccion[sec] || []).push({ ruta: r, antes: fa[r], despues: fb[r] });
    });
    return Object.keys(porSeccion).map((s) => ({ seccion: s, etiqueta: ETIQUETAS_SECCION[s] || s, cambios: porSeccion[s] }));
}

export function contarCambios(a, b) {
    return diferencias(a, b).reduce((n, g) => n + g.cambios.length, 0);
}

/* ------------------------------------------------------- validación */

export function validar(cfg) {
    const errores = [];
    const c = normalizar(cfg);
    const esUrl = (u) => !u || /^https:\/\//i.test(u) || /^#[\w-]*$/.test(u);
    const esImg = (u) => !u || /^https:\/\//i.test(u) || /^[\w\-./]+\.(jpe?g|png|webp|gif|avif|svg)$/i.test(u);
    const rango = (o, donde) => { if (o.desde && o.hasta && Number(o.hasta) <= Number(o.desde)) errores.push(`${donde}: la fecha de fin es anterior al inicio.`); };

    rango(c.estado, 'Estado del sitio');
    if (c.estado.modo !== 'abierto' && !String(c.estado.mensaje || '').trim() && c.estado.modo === 'aviso') errores.push('Estado del sitio: el aviso informativo necesita un mensaje.');
    c.anuncios.items.forEach((a, i) => {
        if (!String(a.texto || '').trim()) errores.push(`Anuncio ${i + 1}: falta el texto.`);
        if (!esUrl(a.enlace)) errores.push(`Anuncio ${i + 1}: el enlace debe empezar con https://`);
        rango(a, `Anuncio ${i + 1}`);
    });
    c.popups.forEach((p) => {
        const n = p.nombre || 'Pop-up';
        if (!String(p.titulo || '').trim() && !String(p.cuerpo || '').trim() && !p.imagen) errores.push(`${n}: necesita título, texto o imagen.`);
        if (p.ctaTipo === 'url' && p.ctaTexto && !/^https:\/\//i.test(p.ctaValor || '')) errores.push(`${n}: el enlace del botón debe empezar con https://`);
        if (p.ctaTipo === 'categoria' && p.ctaTexto && !String(p.ctaValor || '').trim()) errores.push(`${n}: elegí la categoría del botón.`);
        if (p.ctaTipo === 'whatsapp' && p.ctaTexto && String(p.ctaValor || '').replace(/\D/g, '').length < 10) errores.push(`${n}: el número de WhatsApp del botón no es válido.`);
        if (!esImg(p.imagen)) errores.push(`${n}: la imagen debe ser una URL https.`);
        rango(p, n);
    });
    ['principal', 'pie'].forEach((k) => {
        c.banners[k].items.forEach((b, i) => {
            if (!b.desktop && !b.mobile) errores.push(`Banner ${k} ${i + 1}: falta la imagen.`);
            if (!esImg(b.desktop) || !esImg(b.mobile)) errores.push(`Banner ${k} ${i + 1}: las imágenes deben ser URL https.`);
            if (!esUrl(b.enlace)) errores.push(`Banner ${k} ${i + 1}: el enlace debe empezar con https://`);
            rango(b, `Banner ${k} ${i + 1}`);
        });
    });
    const m = c.condiciones.minimo;
    if (m.monto !== undefined && m.monto !== '' && (!(Number(m.monto) >= 0))) errores.push('Condiciones: el monto mínimo no es válido.');
    const d = c.condiciones.descuento;
    if (d.porcentaje !== undefined && d.porcentaje !== '' && (Number(d.porcentaje) < 0 || Number(d.porcentaje) > 90)) errores.push('Condiciones: el porcentaje de descuento debe estar entre 0 y 90.');
    Object.entries(c.contacto.whatsapp || {}).forEach(([k, v]) => {
        if (v && String(v).replace(/\D/g, '').length < 10) errores.push(`Contacto: el WhatsApp "${k}" parece incompleto.`);
    });
    c.insignias.forEach((n, i) => { if (!n.texto) errores.push(`Insignia ${i + 1}: falta el texto.`); rango(n, `Insignia ${i + 1}`); });
    if (c.apariencia.acento && !/^#[0-9a-f]{6}$/i.test(c.apariencia.acento)) errores.push('Apariencia: el color de acento no es válido.');
    if (c.ofertas.pausadas) rango(c.ofertas, 'Pausa de ofertas');
    c.articulos.forEach((r, i) => {
        const n = `Regla de artículos ${i + 1}${r.nota ? ' («' + r.nota + '»)' : ''}`;
        if (r.activo !== false && !valoresRegla(r).length) errores.push(`${n}: falta indicar qué artículos.`);
        rango(r, n);
    });
    return errores;
}

/* ------------------------------------------------------- plantillas */

function enDias(n) { const f = new Date(); f.setDate(f.getDate() + n); f.setHours(23, 59, 0, 0); return f.getTime(); }

// Campaña completa de una temporada: decoración + anuncio + pop-up + acento.
// Si la fecha todavía no llegó queda programada: el anuncio, el pop-up y la
// decoración llevan «desde», y no se tocan el acento ni el estilo de la barra,
// que no tienen vigencia y cambiarían el catálogo hoy mismo.
function campania(tema, { nombre, resumen, fondo, acento, estilo = 'acento', anuncio, popup, dias = 10 }) {
    const t = TEMPORADAS.find((x) => x.valor === tema);
    return {
        id: tema, tema, nombre: nombre || t.etiqueta, resumen: resumen || t.detalle, fondo, emoji: t.simbolo,
        aplicar: () => {
            const v = proximaVentana(tema) || { desde: 0, hasta: enDias(dias), ahora: true };
            const fechas = { desde: v.ahora ? 0 : v.desde, hasta: v.hasta };
            return Object.assign({
                anuncio: Object.assign({}, anuncio, fechas),
                popup: Object.assign({ nombre: nombre || t.etiqueta, estilo: 'festivo', ctaTexto: 'Ver productos', ctaTipo: 'cerrar', disparador: 'tiempo', segundos: 6, frecuencia: 'sesion' }, popup, fechas),
                decoracion: Object.assign({ tipo: tema, intensidad: 'sutil', guirnalda: true }, fechas)
            }, v.ahora ? { anunciosEstilo: estilo, acento } : { programada: v.desde });
        }
    };
}

// Cada plantilla devuelve los cambios que aplica sobre el borrador.
const CAMPANIAS = [
    campania('navidad', {
        fondo: 'linear-gradient(135deg,#7f1d1d,#b91c1c 45%,#166534)', acento: '#b91c1c', estilo: 'festivo',
        anuncio: { texto: '🎄 <b>Felices fiestas</b> · Encontrá los regalos para esta Navidad' },
        popup: { icono: 'fas fa-gift', etiqueta: 'Navidad', titulo: '¡Feliz Navidad!', cuerpo: 'Encontrá regalos para toda la familia. <b>Hacé tu pedido con tiempo.</b>' }
    }),
    campania('anionuevo', {
        fondo: 'linear-gradient(135deg,#182345,#2b3f78 55%,#d1961c)', acento: '#1e3a8a',
        anuncio: { texto: '🥂 <b>¡Feliz Año Nuevo!</b> · Gracias por acompañarnos' },
        popup: { icono: 'fas fa-champagne-glasses', etiqueta: 'Año Nuevo', titulo: '¡Feliz Año Nuevo!', cuerpo: 'Gracias por elegirnos este año. Brindamos por todo lo que viene.', disparador: 'carga', ctaTexto: 'Ver el catálogo' }
    }),
    campania('reyes', {
        fondo: 'linear-gradient(135deg,#5d2a70,#7b3f8f 50%,#f0b93a)', acento: '#6d28d9',
        anuncio: { texto: '👑 <b>Llegan los Reyes</b> · Ideas para dejar junto a los zapatos' },
        popup: { icono: 'fas fa-star', etiqueta: 'Reyes', titulo: 'Los Reyes ya están en camino', cuerpo: 'Juguetes y regalos para la noche más esperada de enero.', ctaTexto: 'Ver regalos' }
    }),
    campania('verano', {
        fondo: 'linear-gradient(135deg,#157c82,#23a3a8 50%,#f9c62f)', acento: '#2a6a82',
        anuncio: { texto: '🏖️ <b>Vacaciones de verano</b> · Todo para la playa, la pile y el camping' },
        popup: { icono: 'fas fa-sun', etiqueta: 'Verano', titulo: '¡Llegó el verano!', cuerpo: 'Encontrá todo para disfrutar el calor al aire libre.', frecuencia: 'unaVez' }
    }),
    campania('enamorados', {
        fondo: 'linear-gradient(135deg,#7f1233,#e5344f 55%,#f9b7bf)', acento: '#9f1239',
        anuncio: { texto: '💘 <b>Día de los Enamorados</b> · Detalles para sorprender' },
        popup: { icono: 'fas fa-heart', etiqueta: '14 de febrero', titulo: 'Un detalle dice mucho', cuerpo: 'Elegí un regalo para esa persona especial.', ctaTexto: 'Ver ideas' }
    }),
    campania('carnaval', {
        fondo: 'linear-gradient(135deg,#4f2a8e,#e0367f 55%,#f5c542)', acento: '#6d28d9',
        anuncio: { texto: '🎭 <b>¡Es Carnaval!</b> · Disfraces, espuma y cotillón' },
        popup: { icono: 'fas fa-star', etiqueta: 'Carnaval', titulo: '¡Que empiece la murga!', cuerpo: 'Todo lo que necesitás para festejar el fin de semana largo.' }
    }),
    campania('escolar', {
        fondo: 'linear-gradient(135deg,#1e3a8a,#2563eb 55%,#93c5fd)', acento: '#1e3a8a',
        anuncio: { texto: '🎒 <b>Vuelta al cole</b> · Todo para empezar el año' },
        popup: { icono: 'fas fa-star', etiqueta: 'Temporada escolar', titulo: 'Todo para la vuelta al cole', cuerpo: 'Encontrá artículos para la temporada escolar a precio mayorista.', disparador: 'carga', frecuencia: 'unaVez', estilo: '' }
    }),
    campania('pascua', {
        fondo: 'linear-gradient(135deg,#8f6cc2,#f08a5d 55%,#f9d56e)', acento: '#c2410c',
        anuncio: { texto: '🐰 <b>Felices Pascuas</b> · Sorpresas para compartir en familia' },
        popup: { icono: 'fas fa-gift', etiqueta: 'Pascua', titulo: '¡Felices Pascuas!', cuerpo: 'Encontrá ideas para la mesa y para la búsqueda de huevos.', ctaTexto: 'Ver ideas' }
    }),
    campania('patria', {
        fondo: 'linear-gradient(135deg,#4e93c4,#74b4df 45%,#f2b632)', acento: '#2a6a82',
        anuncio: { texto: '🇦🇷 <b>¡Viva la Patria!</b> · Celebramos con vos' },
        popup: { icono: 'fas fa-sun', etiqueta: 'Fecha patria', titulo: '¡Viva la Patria!', cuerpo: 'Todo listo para el locro, los pastelitos y la mesa compartida.' }
    }),
    campania('padre', {
        fondo: 'linear-gradient(135deg,#1b4262,#2f6a98 55%,#e8a33d)', acento: '#1e3a8a',
        anuncio: { texto: '👔 <b>Día del Padre</b> · Regalos para sorprenderlo' },
        popup: { icono: 'fas fa-gift', etiqueta: 'Día del Padre', titulo: 'Un regalo para papá', cuerpo: 'Herramientas, mates, tecnología y mucho más. <b>Pedí con tiempo.</b>', ctaTexto: 'Ver ideas' }
    }),
    campania('invierno', {
        fondo: 'linear-gradient(135deg,#1e5f6a,#3f86bd 50%,#dcf0fb)', acento: '#2a6a82',
        anuncio: { texto: '⛄ <b>Vacaciones de invierno</b> · Planes para adentro y para abrigarse' },
        popup: { icono: 'fas fa-snowflake', etiqueta: 'Invierno', titulo: 'Vacaciones de invierno', cuerpo: 'Juegos, abrigo y todo para pasar el frío en casa.' }
    }),
    campania('amigo', {
        fondo: 'linear-gradient(135deg,#1f7a74,#2f9c95 45%,#f5b93a)', acento: '#376550',
        anuncio: { texto: '🧉 <b>Día del Amigo</b> · Un detalle para los de siempre' },
        popup: { icono: 'fas fa-heart', etiqueta: '20 de julio', titulo: '¡Feliz Día del Amigo!', cuerpo: 'Para la juntada, la mateada o un regalo de último momento.', ctaTexto: 'Ver ideas' }
    }),
    campania('nino', {
        fondo: 'linear-gradient(135deg,#2f7fd0,#2aa876 50%,#f5c542)', acento: '#1e3a8a',
        anuncio: { texto: '🪁 <b>Día del Niño</b> · Juguetes y juegos para su día' },
        popup: { icono: 'fas fa-gift', etiqueta: 'Día del Niño', titulo: '¡A jugar!', cuerpo: 'Encontrá juguetes y regalos para todas las edades. <b>Pedí con tiempo.</b>', ctaTexto: 'Ver juguetes' }
    }),
    campania('primavera', {
        fondo: 'linear-gradient(135deg,#3f8540,#5fb05a 45%,#f5a3bb)', acento: '#376550',
        anuncio: { texto: '🌷 <b>Llegó la primavera</b> · Renová tu casa y el jardín' },
        popup: { icono: 'fas fa-sun', etiqueta: 'Primavera', titulo: '¡Llegó la primavera!', cuerpo: 'Novedades para el jardín, el balcón y los días de sol.' }
    }),
    campania('madre', {
        fondo: 'linear-gradient(135deg,#832a4c,#dd5f50 55%,#f7cfa6)', acento: '#9f1239',
        anuncio: { texto: '💐 <b>Día de la Madre</b> · Regalos para sorprenderla' },
        popup: { icono: 'fas fa-heart', etiqueta: 'Día de la Madre', titulo: 'Un regalo para mamá', cuerpo: 'Elegí algo lindo para su día. <b>Pedí con tiempo.</b>', ctaTexto: 'Ver ideas' }
    }),
    campania('halloween', {
        fondo: 'linear-gradient(135deg,#2c2140,#6d4aa1 55%,#f58a2e)', acento: '#6d28d9', estilo: 'oscuro',
        anuncio: { texto: '🎃 <b>Halloween</b> · Decoración y disfraces de miedo' },
        popup: { estilo: 'oscuro', icono: 'fas fa-star', etiqueta: 'Halloween', titulo: '¿Dulce o truco?', cuerpo: 'Encontrá todo para decorar y disfrazarte.' }
    }),
    campania('aniversario', {
        resumen: 'Torta, globos y banderines para el cumpleaños del negocio.', fondo: 'linear-gradient(135deg,#5b3fab,#e8567c 55%,#f5b93a)', acento: '#be185d',
        anuncio: { texto: '🎂 <b>¡Estamos de aniversario!</b> · Gracias por acompañarnos' },
        popup: { icono: 'fas fa-cake-candles', etiqueta: 'Aniversario', titulo: '¡Cumplimos años!', cuerpo: 'Gracias por ser parte. Festejamos con vos durante estos días.', disparador: 'carga' }
    })
];

const COMERCIALES = [
    {
        id: 'blackfriday', tema: 'ofertas', nombre: 'Black Friday', resumen: 'Estética negra, cuenta regresiva, etiquetas de descuento y pop-up que lleva a las ofertas.',
        fondo: 'linear-gradient(135deg,#0a0a0a,#262626 60%,#facc15)', emoji: '🖤',
        aplicar: () => {
            const hasta = enDias(4);
            return {
                anuncio: { texto: '<b>BLACK FRIDAY</b> · Precios especiales por tiempo limitado', cuentaRegresiva: hasta, hasta, enlace: '#ofertas', enlaceTexto: 'Ver ofertas' },
                anunciosEstilo: 'oscuro',
                popup: { nombre: 'Black Friday', estilo: 'oscuro', icono: 'fas fa-bolt', etiqueta: 'Black Friday', titulo: 'Ofertas por tiempo limitado', cuerpo: 'Aprovechá los precios especiales antes de que termine la promoción.', cuentaRegresiva: hasta, ctaTexto: 'Quiero verlas', ctaTipo: 'ofertas', disparador: 'tiempo', segundos: 5, frecuencia: 'sesion', hasta },
                acento: '#111827',
                decoracion: { tipo: 'ofertas', intensidad: 'sutil', guirnalda: true, hasta }
            };
        }
    },
    {
        id: 'hotsale', tema: 'ofertas', nombre: 'Hot Sale', resumen: 'Anuncio con enlace a las ofertas, acento naranja y etiquetas de descuento.',
        fondo: 'linear-gradient(135deg,#9a3412,#ea580c 55%,#fbbf24)', emoji: '🔥',
        aplicar: () => {
            const hasta = enDias(3);
            return {
                anuncio: { texto: '🔥 <b>HOT SALE</b> · Precios especiales en productos seleccionados', cuentaRegresiva: hasta, hasta, enlace: '#ofertas', enlaceTexto: 'Ver ofertas' },
                anunciosEstilo: 'acento',
                popup: { nombre: 'Hot Sale', icono: 'fas fa-fire', etiqueta: 'Hot Sale', titulo: '¡Llegó el Hot Sale!', cuerpo: 'Durante estos días encontrás <b>precios especiales</b> en una selección de productos.', ctaTexto: 'Ver las ofertas', ctaTipo: 'ofertas', disparador: 'carga', frecuencia: 'sesion', hasta },
                acento: '#c2410c',
                decoracion: { tipo: 'ofertas', intensidad: 'sutil', guirnalda: true, hasta }
            };
        }
    },
    {
        id: 'feriado', nombre: 'Feriado o cierre', resumen: 'Pausa los pedidos con un mensaje claro y anuncio de alerta.',
        fondo: 'linear-gradient(135deg,#78350f,#b45309 60%,#fde68a)', emoji: '📅',
        aplicar: () => {
            const hasta = enDias(1);
            return {
                anuncio: { texto: '📅 <b>Feriado</b> · Los pedidos web se retoman el próximo día hábil', hasta },
                anunciosEstilo: 'alerta',
                estado: { modo: 'pausado', titulo: 'Pedidos en pausa por feriado', mensaje: 'Podés seguir viendo el catálogo. Los pedidos se retoman el próximo día hábil.', hasta }
            };
        }
    }
];

// Primero la temporada en curso o la que viene; después las comerciales y las sin fecha.
export function plantillasOrdenadas(ahora = Date.now()) {
    const conFecha = temporadasPorFecha(ahora).filter((x) => x.v).map((x) => CAMPANIAS.find((c) => c.id === x.t.valor)).filter(Boolean);
    return conFecha.concat(COMERCIALES, CAMPANIAS.filter((c) => !conFecha.includes(c)));
}

/* --------------------------------------------------------- ofertas (col. J) */

// Mismo criterio que parsearMonto() de CatalogoWeb/catalogoRAW.js: "11,210",
// "$ 11.210" y "8.900,50" se leen como montos argentinos.
export function parsearMonto(valor) {
    const limpio = String(valor ?? '').replace(/[^0-9.,-]+/g, '');
    if (/^-?\d{1,3}([.,]\d{3})+$/.test(limpio)) return parseFloat(limpio.replace(/[.,]/g, '')) || 0;
    if (/^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(limpio)) return parseFloat(limpio.replace(/\./g, '').replace(',', '.')) || 0;
    return parseFloat(limpio.replace(/,/g, '')) || 0;
}

// Fila de la hoja (Lista!A:J) → oferta, o null si la columna J está vacía.
export function ofertaDeFila(f) {
    if (!f || !f[3]) return null;
    const crudo = f[9];
    if (crudo === undefined || crudo === null || String(crudo).trim() === '') return null;
    const oferta = parsearMonto(crudo);
    if (oferta <= 0) return null;
    const lista = parsearMonto(f[6]);
    return {
        codigo: String(f[2] || '').trim(),
        nombre: String(f[3] || '').trim(),
        categoria: String(f[0] || '').trim(),
        lista, oferta,
        ahorroPct: lista > oferta ? Math.round((1 - oferta / lista) * 100) : 0
    };
}

// Pausa vigente ahora (mismo criterio que ofertasPausadas() del runtime)
export function ofertasPausadasAhora(cfg, ahora = Date.now()) {
    const o = cfg && cfg.ofertas;
    if (!o || o.pausadas !== true) return false;
    return estadoVigencia({ desde: o.desde, hasta: o.hasta }, ahora) === 'activo';
}

/* --------------------------------------------- reglas de artículos (panel) */

// Mismo criterio que reglaArticulo() de CatalogoWeb/cms/catalogo-cms.js
export function normalizarTxt(v) {
    let t = String(v == null ? '' : v).toLowerCase();
    try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* nada */ }
    return t.replace(/\s+/g, ' ').trim();
}

export function valoresRegla(r) {
    return String((r && r.valores) || '').split(/[,\n;]+/).map(normalizarTxt).filter(Boolean);
}

// fila: { categoria, codigo, nombre }
export function coincideRegla(r, fila, valores = valoresRegla(r)) {
    if (!valores.length || !fila) return false;
    if (r.tipo === 'categoria') return valores.includes(normalizarTxt(fila.categoria));
    if (r.tipo === 'nombre') { const n = normalizarTxt(fila.nombre); return valores.some((v) => n.includes(v)); }
    return valores.includes(normalizarTxt(fila.codigo));
}

// Resultado de todas las reglas vigentes sobre una fila: 'ocultar' gana a 'sinStock'
export function reglaDeFila(reglas, fila, ahora = Date.now()) {
    let res = null;
    for (const r of reglas) {
        if (estadoVigencia(r, ahora) !== 'activo' || !coincideRegla(r, fila)) continue;
        res = r.accion === 'sinStock' ? 'sinStock' : 'ocultar';
        if (res === 'ocultar') break;
    }
    return res;
}
