/**
 * PEDIDOS PENDIENTES DE ENVÍO -> GOOGLE SHEETS
 *
 * Vive dentro de la hoja de Google (Extensiones > Apps Script), junto con
 * appsscript.json. Estos archivos son la copia de referencia: si se cambian acá
 * hay que volver a pegarlos allá. Instalación paso a paso: LEEME.md.
 *
 * Solo LEE Firebase, nunca escribe. La hoja se rehace entera en cada corrida:
 * lo que se escriba a mano en ella se pierde.
 *
 * Consumo de Firebase: se piden únicamente los pedidos ABIERTO y CERRADO (por
 * índice), nunca el historial, cada 30 minutos y solo en el horario de abajo.
 * De WhatsApp se lee el índice de comprobantes, sin las imágenes. Las compras
 * anteriores de cada cliente se consultan una sola vez por pedido.
 *
 * Varias reglas (pago, plazo, separados, control, comprobantes, despacho) son
 * copia de pedidosv2.html, para que la hoja diga lo mismo que la pantalla. Cada
 * una nombra la función original: si cambia una, cambiar la otra.
 */

var MINUTOS = 30;                 // solo admite 1, 5, 10, 15 o 30
var HORA_DESDE = 7;               // primera hora en que consulta
var HORA_HASTA = 22;              // a partir de esta hora no consulta
var ZONA = 'America/Argentina/Buenos_Aires';

var BASE = 'https://pedidos-87064-default-rtdb.firebaseio.com';
var BASE_WHATSAPP = 'https://whatsappsync-e3245-default-rtdb.firebaseio.com/lineas/envios';
var PLANILLA_ARTICULOS = '1cD50d0-oSTogEe9tYo9ABUSP1ONCy3SAV92zsYYIG84';
var LINK_PEDIDO = 'https://www.home-point.com.ar/pedidos.html?id=';

var SIN_DATOS = 'Sin datos';      // no se pudo leer: distinto de "No"
var HORA_MS = 3600000;
var PLAZO_HORAS = 48;             // PP_PLAZO_HORAS de pedidosv2.html
var DIAS_VIEJO = 7;               // PEDIDO_VIEJO_DIAS de pedidosv2.html

// ---------- Menú ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('HomePoint')
    .addItem('Actualizar ahora', 'actualizarAhora')
    .addItem('Activar actualización automática', 'activar')
    .addItem('Pausar actualización automática', 'pausar')
    .addToUi();
}

function activar() {
  borrarProgramacion();
  ScriptApp.newTrigger('actualizacionProgramada').timeBased().everyMinutes(MINUTOS).create();
  actualizar();
}

function pausar() {
  borrarProgramacion();
}

function borrarProgramacion() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'actualizacionProgramada') ScriptApp.deleteTrigger(t);
  });
}

function actualizarAhora() {
  actualizar();
}

function actualizacionProgramada() {
  var hora = Number(Utilities.formatDate(new Date(), ZONA, 'H'));
  if (hora < HORA_DESDE || hora >= HORA_HASTA) return;
  actualizar();
}

// ---------- Actualización ----------

function actualizar() {
  var candado = LockService.getScriptLock();
  if (!candado.tryLock(1000)) return;   // ya hay otra corrida en curso
  try {
    var pedidos = leerPendientes();
    // Cada fuente falla por separado: los pedidos se actualizan igual.
    var fuentes = {
      whatsapp: intentar(function () { return leerWhatsapp(pedidos); }),
      stock: intentar(leerStock),
      historial: intentar(function () { return leerHistorial(pedidos); })
    };
    var fichas = pedidos.map(function (x) { return ficha(x, fuentes); });
    escribir('Resumen', COL_RESUMEN, filasResumen(fichas));
    escribir('Pedidos', COL_PEDIDOS, fichas);
    escribir('Artículos', COL_ARTICULOS, filasArticulos(fichas));
    escribir('Mercadería', COL_MERCADERIA, filasMercaderia(fichas));
    escribir('Comprobantes', COL_COMPROBANTES, filasComprobantes(fichas));
    escribir('Faltantes', COL_FALTANTES, filasFaltantes(fichas));
    escribirInformacion(pedidos.length, fuentes);
  } catch (e) {
    // Si algo falla no se borra nada: queda la última lista, con el aviso.
    informarFalla(String((e && e.message) || e));
    throw e;
  } finally {
    candado.releaseLock();
  }
}

function intentar(leer) {
  try {
    return { datos: leer(), error: '' };
  } catch (e) {
    console.error(e);
    return { datos: null, error: String((e && e.message) || e) };
  }
}

// ÚNICA puerta de salida hacia Firebase: solo lectura. Recibe direcciones, nunca
// opciones, y el método está fijo en GET, que en Firebase no puede crear, cambiar
// ni borrar nada. No llamar a UrlFetchApp desde ningún otro lugar.
// Las dos bases se leen con el permiso de la cuenta de la hoja (ver LEEME.md).
function soloLeer(direcciones) {
  var permiso = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  return UrlFetchApp.fetchAll(direcciones.map(function (url) {
    var whatsapp = url.indexOf(BASE_WHATSAPP + '/') === 0;
    if (!whatsapp && url.indexOf(BASE + '/pedidos.json?') !== 0) throw new Error('Dirección no permitida');
    return {
      url: url,
      method: 'get',
      headers: permiso,
      muteHttpExceptions: true
    };
  }));
}

function leerPendientes() {
  var respuestas = soloLeer(['ABIERTO', 'CERRADO'].map(function (estado) {
    return BASE + '/pedidos.json?orderBy=%22status%22&equalTo=%22' + estado + '%22';
  }));
  var porId = {};
  respuestas.forEach(function (r) {
    if (r.getResponseCode() === 401 || r.getResponseCode() === 403) {
      throw new Error('Esta cuenta de Google no tiene permiso en la base de pedidos');
    }
    if (r.getResponseCode() !== 200) {
      throw new Error('Firebase no permitió leer los pedidos (código ' + r.getResponseCode() + ')');
    }
    var datos = JSON.parse(r.getContentText()) || {};
    Object.keys(datos).forEach(function (id) {
      if (esEnvio(datos[id])) porId[id] = { id: id, p: datos[id] };
    });
  });
  var pedidos = Object.keys(porId).map(function (id) { return porId[id]; });

  // Los más viejos primero: son los que hace más que esperan.
  return pedidos.sort(function (a, b) { return (a.p.timestamp || 0) - (b.p.timestamp || 0); });
}

// Los del mostrador llevan createdby 'admin'. Un pedido web sin medio de envío
// elegido ("Lo decido después") se incluye: el retiro no se registra en la web.
function esEnvio(p) {
  return !!p && p.createdby === 'web' && p.tipoEntrega !== 'Retiro en local';
}

// ---------- Otras fuentes ----------

// La base de WhatsApp exige permiso: entra con el de la cuenta de Google que
// ejecuta el programa (appsscript.json), sin guardar ninguna clave.
function pedirWhatsapp(rutas) {
  if (!rutas.length) return [];
  return soloLeer(rutas.map(function (ruta) { return BASE_WHATSAPP + ruta; })).map(function (r) {
    var codigo = r.getResponseCode();
    if (codigo === 401 || codigo === 403) throw new Error('Esta cuenta de Google no tiene permiso en la base de WhatsApp (código ' + codigo + ')');
    if (codigo !== 200) throw new Error('No se pudo leer la base de WhatsApp (código ' + codigo + ')');
    return JSON.parse(r.getContentText());
  });
}

// { pagos: { pedidoId: [comprobantes] }, avisos: { pedidoId: aviso de despacho } }
function leerWhatsapp(pedidos) {
  var salida = { pagos: {}, avisos: {} };
  if (!pedidos.length) return salida;
  var pendientes = {};
  pedidos.forEach(function (x) { pendientes[x.id] = true; });

  // Un aviso ya enviado no cambia: se recuerda para no volver a pedirlo.
  var memoria = PropertiesService.getScriptProperties(), guardado = memoria.getProperties();
  var conLink = pedidos.filter(function (x) {
    var link = linkDespacho(x.p);
    if (link && guardado['aviso_' + x.id] === link) salida.avisos[x.id] = { estado: 'enviado', link: link };
    return link && !salida.avisos[x.id];
  });

  var desde = pedidos.reduce(function (n, x) { return Math.min(n, x.p.timestamp || n); }, Date.now()) - 24 * HORA_MS;
  var r = pedirWhatsapp(['/imgsIdx.json?orderBy=%22t%22&startAt=' + desde, '/asigManual.json']
    .concat(conLink.map(function (x) { return '/despachos/' + encodeURIComponent(x.id) + '.json'; })));
  var indice = r[0] || {}, manual = r[1] || {};
  conLink.forEach(function (x, i) {
    var aviso = r[i + 2];
    salida.avisos[x.id] = aviso;
    if (aviso && aviso.estado === 'enviado' && aviso.link === linkDespacho(x.p)) memoria.setProperty('aviso_' + x.id, aviso.link);
  });

  // Asignados a mano a un pendiente, pero anteriores a la fecha pedida.
  var viejos = Object.keys(manual).filter(function (id) { return manual[id] && pendientes[manual[id].pedido] && !indice[id]; });
  pedirWhatsapp(viejos.map(function (id) { return '/imgsIdx/' + encodeURIComponent(id) + '.json'; }))
    .forEach(function (v, i) { if (v) indice[viejos[i]] = v; });

  // waAdjReagrupar() y waPedidoDeComprobante()
  Object.keys(indice).forEach(function (id) {
    var v = indice[id], m = manual[id];
    if (!v || !v.tel || !v.t || v.cat === 'remito' || v.yo) return;
    var pedido = m ? m.pedido : v.pedido;
    if (!pedido || !pendientes[pedido]) return;
    (salida.pagos[pedido] = salida.pagos[pedido] || []).push({
      t: v.t, doc: !!v.doc, monto: Number(v.monto) || 0, conf: m ? 'manual' : (v.conf || ''), comp: v.comp || '', verif: v.verif || null
    });
  });
  Object.keys(salida.pagos).forEach(function (id) { salida.pagos[id].sort(function (a, b) { return a.t - b.t; }); });
  return salida;
}

// Planilla de artículos: A categoría, C código, R stock Munro, S stock Caseros.
function leerStock() {
  var hoja = SpreadsheetApp.openById(PLANILLA_ARTICULOS).getSheetByName('Lista');
  var stock = {}, numero = function (v) { var n = parseInt(String(v).trim(), 10); return isNaN(n) ? null : n; };
  hoja.getRange(2, 1, Math.max(1, hoja.getLastRow() - 1), 19).getDisplayValues().forEach(function (f) {
    var codigo = f[2].trim();
    if (codigo) stock[codigo] = { categoria: f[0].trim(), munro: numero(f[17]), caseros: numero(f[18]) };
  });
  return stock;
}

// Compras anteriores de cada cliente. Se consulta una vez por pedido y se
// guarda solo el resumen, que se borra cuando el pedido sale de la lista.
function leerHistorial(pedidos) {
  var memoria = PropertiesService.getScriptProperties(), guardado = memoria.getProperties();
  var salida = {}, vigentes = {}, faltan = [];
  pedidos.forEach(function (x) {
    vigentes['cliente_' + x.id] = vigentes['aviso_' + x.id] = true;
    var previo = guardado['cliente_' + x.id];
    if (previo) salida[x.id] = JSON.parse(previo);
    else if ((x.p.cliente || {}).email) faltan.push(x);
  });
  Object.keys(guardado).forEach(function (k) {
    if (/^(cliente|aviso)_/.test(k) && !vigentes[k]) memoria.deleteProperty(k);
  });

  var porCorreo = {};
  faltan.forEach(function (x) { (porCorreo[x.p.cliente.email] = porCorreo[x.p.cliente.email] || []).push(x); });
  var correos = Object.keys(porCorreo), fallas = 0;
  if (!correos.length) return salida;
  soloLeer(correos.map(function (correo) {
    return BASE + '/pedidos.json?orderBy=%22cliente%2Femail%22&equalTo=' + encodeURIComponent(JSON.stringify(correo));
  })).forEach(function (r, i) {
    if (r.getResponseCode() !== 200) { fallas++; return; }
    var todos = JSON.parse(r.getContentText()) || {};
    porCorreo[correos[i]].forEach(function (x) {
      var h = { compras: 0, cancelados: 0, ultima: 0, total: 0 };
      Object.keys(todos).forEach(function (id) {
        var p = todos[id];
        if (!p || id === x.id) return;
        if (p.status === 'CANCELADO') h.cancelados++;
        if (p.status !== 'DESPACHADO/ENTREGADO') return;
        h.compras++;
        h.ultima = Math.max(h.ultima, p.timestamp || 0);
        h.total += Math.round(Number((p.pagos || {}).totalFinal) || 0);
      });
      salida[x.id] = h;
      memoria.setProperty('cliente_' + x.id, JSON.stringify(h));
    });
  });
  if (fallas === correos.length && !Object.keys(salida).length) throw new Error('Firebase no permitió leer las compras anteriores');
  return salida;
}

// ---------- Reglas copiadas de pedidosv2.html ----------

function articulos(p) {
  return lista(p.items);
}

function lista(v) {
  return (Array.isArray(v) ? v : Object.keys(v || {}).map(function (k) { return v[k]; })).filter(Boolean);
}

function cantidad(it) {
  return parseInt(it.cantidad, 10) || 1;
}

// El mismo número que pedidosv2 imprime en los rótulos.
function numeroCorto(id) {
  return id.slice(-8).toUpperCase();
}

// normalizarNota()
function plano(v) {
  return (v == null ? '' : String(v)).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// estadoPago(): 'pagado' | 'espera' | 'sin-dato'
function estadoPago(nota) {
  var n = plano(nota);
  if (['pago', 'pagado', 'abonado', 'senado'].indexOf(n) !== -1) return 'pagado';
  return n.indexOf('pag') !== -1 ? 'espera' : 'sin-dato';
}

// faltaPrecioInt()
function faltaPrecioInterior(p) {
  var prov = plano((p.cliente || {}).provincia);
  var amba = ['caba', 'capital federal', 'ciudad autonoma de buenos aires', 'ciudad de buenos aires', 'gran buenos aires', 'gba'];
  return !!prov && amba.indexOf(prov) === -1 && plano(p.cat) !== 'int';
}

// controlClave()
function claveCodigo(v) {
  var s = String(v == null ? '' : v).trim();
  return s ? s.replace(/[.#$\[\]\/%]/g, function (ch) { return '%' + ch.charCodeAt(0).toString(16).toUpperCase(); }) : '_';
}

// sepMapa()
function separados(p) {
  var mapa = {}, registro = p.separados || {};
  articulos(p).forEach(function (it) {
    var clave = claveCodigo(it.codigo), cant = cantidad(it);
    var e = mapa[clave] || (mapa[clave] = { codigo: String(it.codigo || ''), nombre: it.nombre || '', pide: 0, separado: 0 });
    e.pide += cant;
    if (it.listo === 'y') e.separado += cant;
  });
  Object.keys(mapa).forEach(function (clave) {
    var e = mapa[clave];
    if (typeof registro[clave] === 'number') e.separado = Math.max(0, registro[clave]);
    // Un pedido embalado ya tiene todo en la caja.
    e.falta = p.embalado === true ? 0 : Math.max(0, e.pide - e.separado);
  });
  return mapa;
}

// controlEstado()
function estadoControl(p) {
  var ctl = p.control || {}, conteo = ctl.conteo || {}, porCodigo = {}, lineas = [];
  articulos(p).forEach(function (it) {
    if (!it.codigo) return;
    var l = porCodigo[it.codigo];
    if (l) { l.cantidad += cantidad(it); return; }
    l = porCodigo[it.codigo] = { codigo: it.codigo, nombre: it.nombre || it.codigo, cantidad: cantidad(it) };
    l.contado = Math.max(0, parseInt(conteo[claveCodigo(it.codigo)], 10) || 0);
    lineas.push(l);
  });
  var extras = lista(ctl.extras).filter(function (x) { return (parseInt(x.n, 10) || 0) > 0; });
  var firma = lineas.map(function (l) { return l.codigo + ':' + l.cantidad; }).sort().join('|');
  var final = ctl.final || null;
  return {
    lineas: lineas, porCodigo: porCodigo, extras: extras, final: final,
    iniciado: extras.length > 0 || lineas.some(function (l) { return l.contado > 0; }),
    finalValido: !!(final && final.firma === firma)
  };
}

// despLinkVigente(): el link cuenta solo si es de la empresa con la que sale hoy.
function linkDespacho(p) {
  var link = p.despacho && typeof p.despacho.link === 'string' ? p.despacho.link : '';
  return (p.tipoEntrega === 'Correo Argentino') === !!guiaCorreo(link) ? link : '';
}

// despGuiaDeLink()
function guiaCorreo(link) {
  var inicio = 'https://www.correoargentino.com.ar/formularios/e-commerce?id=';
  var guia = link.indexOf(inicio) === 0 ? link.slice(inicio.length) : '';
  return /^[A-Z0-9]+$/.test(guia) ? guia : '';
}

// ppEsHabil(), ppSumarHabiles() y ppHabilesEntre(): lunes a viernes, día
// completo; los feriados no se descuentan. Usan la hora de appsscript.json.
function esHabil(d) { return d.getDay() !== 0 && d.getDay() !== 6; }
function diaSiguiente(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); }
function sumarHabiles(desde, ms) {
  var d = new Date(desde);
  for (;;) {
    var fin = diaSiguiente(d);
    if (esHabil(d)) {
      if (ms <= fin - d) return d.getTime() + ms;
      ms -= fin - d;
    }
    d = fin;
  }
}
function habilesEntre(desde, hasta) {
  var suma = 0;
  for (var d = new Date(desde); d < hasta; d = diaSiguiente(d)) {
    if (esHabil(d)) suma += Math.min(diaSiguiente(d), hasta) - d;
  }
  return suma;
}

// ppPlazoDe(): 48 horas hábiles desde el primer comprobante o la nota de pago.
function plazoDe(p, comprobantes, controlado) {
  if (linkDespacho(p) || (controlado && !MEDIOS[p.tipoEntrega])) return null;
  var pagado = estadoPago(p.nota) === 'pagado';
  var comp = (comprobantes || []).filter(function (a) {
    if (a.verif && a.verif.s === 'rechazado') return false;
    return pagado || a.conf === 'manual' || (a.comp !== 'duda' && nivelVerificador(a) !== 'rojo');
  })[0];
  var desde = comp ? comp.t : pagado ? Number(p.notaFecha) || 0 : 0;
  if (!desde) return null;
  desde = Math.max(desde, p.timestamp || 0);
  var total = PLAZO_HORAS * HORA_MS, vence = sumarHabiles(desde, total), resta = habilesEntre(Date.now(), vence);
  return {
    desde: desde, vence: vence, resta: resta, conComprobante: !!comp,
    nivel: resta <= 0 ? 'vencido' : resta <= Math.min(8 * HORA_MS, total / 9) ? 'urgente'
      : resta <= Math.min(24 * HORA_MS, total / 3) ? 'pronto' : 'bien'
  };
}

// waVerif()
function nivelVerificador(a) {
  var s = a.verif && a.verif.s;
  return s === 'rojo' || s === 'rechazado' ? 'rojo' : s === 'amarillo' ? 'amarillo' : '';
}

// waEstadoPagado(). Acá un comprobante rechazado no suma.
function estadoComprobantes(comprobantes, total) {
  var validos = comprobantes.filter(function (a) { return !(a.verif && a.verif.s === 'rechazado'); });
  var suma = validos.reduce(function (n, a) { return n + a.monto; }, 0);
  var estado = !validos.length ? 'ninguno' : validos.some(function (a) { return !a.monto; }) ? 'sin-importe'
    : typeof total === 'number' && suma >= total - Math.max(1, total * 0.01) ? 'completo' : 'parcial';
  return { suma: suma, estado: estado };
}

// ---------- Ficha de cada pedido ----------

var MEDIOS = { 'Motomensajeria': 'Flete', 'Correo Argentino': 'Correo Argentino', 'Via Cargo': 'Vía Cargo', 'Flecha Carga': 'Flecha Carga' };

// Reúne lo leído y lo calculado de un pedido. Las columnas salen de acá.
function ficha(x, fuentes) {
  var p = x.p, d = { id: x.id, n: numeroCorto(x.id), p: p, c: p.cliente || {}, items: articulos(p), pagos: p.pagos || {} };
  var wa = fuentes.whatsapp.datos, hist = fuentes.historial.datos;
  d.stock = fuentes.stock.datos;
  d.comprobantes = wa ? wa.pagos[x.id] || [] : null;
  d.historial = (hist && hist[x.id]) || null;
  d.subtotal = subtotal(d.items);
  d.total = total(p, d.items);
  d.pago = estadoPago(p.nota);
  d.recibido = d.comprobantes ? estadoComprobantes(d.comprobantes, d.total) : null;
  d.sep = separados(p);
  d.control = estadoControl(p);
  d.controlado = d.control.finalValido;
  d.plazo = plazoDe(p, d.comprobantes, d.controlado);
  d.link = linkDespacho(p);
  var aviso = wa && d.link ? wa.avisos[x.id] : null;
  d.aviso = !d.link ? '' : !wa ? SIN_DATOS : !aviso ? 'Sin aviso cargado' : aviso.link !== d.link ? 'En espera'
    : aviso.estado === 'enviado' ? 'Enviado' : aviso.estado === 'error' ? 'Error: ' + (aviso.error || 'no se envió')
      : aviso.estado === 'vencido' ? 'No se envió: venció' : 'En espera';
  var s = p.sucursalEnvio;
  // La sucursal vale solo si es de la empresa elegida ahora.
  d.sucursal = s && s.nombre && (!s.empresa || s.empresa === p.tipoEntrega) ? s : null;
  d.preparacion = preparacion(p, d.sep);
  d.devolver = lista(p.faltantesAbonados).reduce(function (n, f) { return n + (Number(f.importe) || 0); }, 0);
  d.dias = p.timestamp ? Math.floor((Date.now() - p.timestamp) / 86400000) : 0;
  d.alertas = alertas(d);
  d.paso = proximoPaso(d);
  return d;
}

// Un total guardado sin precios en los artículos no sirve: sería solo el envío.
function total(p, items) {
  var pagos = p.pagos || {};
  if (!items.length || !items.every(function (it) { return Number(it.valorU) > 0; })) return 'Sin cotizar';
  if (p.status === 'CERRADO' && Number(pagos.totalFinal) > 0) return Math.round(Number(pagos.totalFinal));
  // Abierto: se calcula, porque el guardado puede ser anterior al último cambio.
  var conEnvio = p.tipoEntrega === 'Correo Argentino' || p.tipoEntrega === 'Motomensajeria';
  return Math.max(0, Math.round(subtotal(items) - (Number(pagos.descuento) || 0) + (Number(pagos.recargo) || 0) +
    (conEnvio ? Number(pagos.envio) || 0 : 0)));
}

// pvCalcSubtotal()
function subtotal(items) {
  return items.reduce(function (n, it) {
    return n + Math.round((Number(it.cantidad) || 0) * Math.round(Number(it.valorU) || 0));
  }, 0);
}

function preparacion(p, sep) {
  if (p.embalado === true) return 'Embalado';
  var claves = Object.keys(sep);
  if (claves.length && claves.every(function (k) { return sep[k].falta === 0; })) return 'Todo separado';
  if (claves.some(function (k) { return sep[k].separado > 0; })) return 'Separado en parte';
  return p.enPreparacion === 'si' ? 'En preparación' : 'Sin empezar';
}

function proximoPaso(d) {
  if (d.link) return 'Ya tiene link o guía: marcar como entregado';
  if (d.total === 'Sin cotizar') return 'Cotizar';
  if (d.pago !== 'pagado') {
    if (d.recibido && d.recibido.estado !== 'ninguno') return 'Revisar el comprobante recibido y marcar el pago';
    if (d.pago === 'espera') return 'Esperar el pago';
    return d.p.nota ? 'Seguir el contacto con el cliente (' + d.p.nota + ')' : 'Solicitar el pago';
  }
  if (d.preparacion !== 'Embalado' && d.preparacion !== 'Todo separado') return 'Pagado: separar la mercadería';
  if (d.control.final && !d.controlado) return 'Repetir el control: el pedido cambió';
  if (!d.controlado && d.p.embalado !== true) return 'Controlar y embalar';
  return 'Listo: despachar por ' + (MEDIOS[d.p.tipoEntrega] || 'un medio a definir');
}

function alertas(d) {
  var p = d.p, a = [], comps = d.comprobantes || [], final = d.control.final;
  var si = function (condicion, texto) { if (condicion) a.push(texto); };
  si(d.plazo && d.plazo.nivel === 'vencido', 'Plazo de despacho vencido');
  si(d.plazo && d.plazo.nivel === 'urgente', 'Quedan menos de ' + Math.ceil(PLAZO_HORAS / 9) + ' horas hábiles para despachar');
  si(d.recibido && d.recibido.estado === 'parcial' && typeof d.total === 'number', 'Los comprobantes suman menos que el total');
  si(comps.some(function (c) { return c.verif && c.verif.s === 'rechazado'; }), 'Comprobante rechazado en el verificador');
  si(comps.some(function (c) { return c.verif && c.verif.s === 'rojo'; }), 'Comprobante posiblemente alterado');
  si(comps.some(function (c) { return c.comp === 'duda'; }), 'Imagen sin confirmar como comprobante');
  si(comps.some(function (c) { return !c.monto; }), 'Comprobante sin importe leído');
  si(comps.some(function (c) { return c.conf === 'revisar' || c.conf === 'media'; }), 'Comprobante asignado con dudas');
  si(d.pago === 'pagado' && p.tipoPago === 'Transferencia' && d.recibido && d.recibido.estado === 'ninguno', 'Marcado como pago sin comprobante de WhatsApp');
  si(!MEDIOS[p.tipoEntrega], 'Sin medio de envío elegido');
  si(!d.sucursal && !String(d.c.direccion || '').trim(), 'Sin dirección ni sucursal de destino');
  si(!String(d.c.telefono || '').trim(), 'Sin teléfono');
  si(faltaPrecioInterior(p), 'Envío al interior con precios que no son del interior');
  si(final && !d.controlado, 'El pedido cambió después del control');
  si(d.controlado && final.conDiferencias, 'Control cerrado con diferencias');
  si(Object.keys(d.sep).some(function (k) { return d.sep[k].separado > d.sep[k].pide; }), 'Se separaron unidades de más');
  si(d.devolver > 0, 'Hay dinero para devolver por faltantes');
  si(/^(Error|No se envió)/.test(d.aviso), 'El aviso de despacho no le llegó al cliente');
  si(d.dias >= DIAS_VIEJO, 'Pendiente hace ' + d.dias + ' días');
  return a;
}

// ---------- Columnas ----------
// [título, formato, valor]

var FECHA = 'dd/mm/yyyy hh:mm', PESOS = '$ #,##0', NUMERO = '0', TEXTO = '@';

function fecha(ms) { return Number(ms) > 0 ? new Date(Number(ms)) : ''; }
function siNo(v) { return v ? 'Sí' : 'No'; }
function usuario(v) { return String(v || '').split('@')[0]; }
function pesos(v) { return v ? Math.round(Number(v)) || 0 : 0; }

var COL_PEDIDOS = [
  ['Pedido', TEXTO, function (d) { return d.n; }],
  ['Cliente', TEXTO, function (d) { return d.c.nombre || 'Sin nombre'; }],
  ['Próximo paso', TEXTO, function (d) { return d.paso; }],
  ['Alertas', TEXTO, function (d) { return d.alertas.join('; ') || 'Ninguna'; }],
  ['Estado', TEXTO, function (d) { return d.p.status === 'CERRADO' ? 'Cerrado' : 'Abierto'; }],
  ['Nota', TEXTO, function (d) { return d.p.nota || ''; }],
  ['Nota desde', FECHA, function (d) { return fecha(d.p.notaFecha); }],
  ['Ingresó', FECHA, function (d) { return fecha(d.p.timestamp); }],
  ['Días pendiente', NUMERO, function (d) { return d.dias; }],
  ['Última modificación', FECHA, function (d) { return fecha(d.p.lastUpdated); }],

  ['Plazo de despacho', TEXTO, function (d) {
    if (d.plazo) return { bien: 'En plazo', pronto: 'Vence pronto', urgente: 'Urgente', vencido: 'Vencido' }[d.plazo.nivel];
    return d.link ? 'Ya despachado' : 'No corre todavía';
  }],
  ['Vence', FECHA, function (d) { return d.plazo ? fecha(d.plazo.vence) : ''; }],
  ['Horas hábiles restantes', '0.0', function (d) {
    if (!d.plazo) return '';
    var ms = d.plazo.resta > 0 ? d.plazo.resta : -habilesEntre(d.plazo.vence, Date.now());
    return Math.round(ms / HORA_MS * 10) / 10;
  }],
  ['Plazo corre desde', FECHA, function (d) { return d.plazo ? fecha(d.plazo.desde) : ''; }],
  ['Plazo calculado por', TEXTO, function (d) {
    if (!d.plazo) return '';
    return d.plazo.conComprobante ? 'Comprobante' : 'Nota de pago' + (d.comprobantes ? '' : ' (no se pudieron leer los comprobantes)');
  }],

  ['Pago', TEXTO, function (d) { return { pagado: 'Pagado', espera: 'Esperando pago', 'sin-dato': 'Sin pago registrado' }[d.pago]; }],
  ['Forma de pago', TEXTO, function (d) { return d.p.tipoPago || ''; }],
  ['Alias', TEXTO, function (d) { return d.pagos.alias || ''; }],
  ['Total', PESOS, function (d) { return d.total; }],
  ['Subtotal', PESOS, function (d) { return d.total === 'Sin cotizar' ? 'Sin cotizar' : d.subtotal; }],
  ['Descuento', PESOS, function (d) { return pesos(d.pagos.descuento); }],
  ['Recargo', PESOS, function (d) { return pesos(d.pagos.recargo); }],
  ['Costo de envío', PESOS, function (d) { return pesos(d.pagos.envio); }],
  ['Comprobantes', NUMERO, function (d) { return d.comprobantes ? d.comprobantes.length : SIN_DATOS; }],
  ['Importe en comprobantes', PESOS, function (d) { return d.recibido ? d.recibido.suma : SIN_DATOS; }],
  ['Diferencia con el total', PESOS, function (d) {
    if (!d.recibido) return SIN_DATOS;
    return d.recibido.estado !== 'ninguno' && d.recibido.estado !== 'sin-importe' && typeof d.total === 'number' ? d.recibido.suma - d.total : '';
  }],
  ['Situación de comprobantes', TEXTO, function (d) {
    if (!d.recibido) return SIN_DATOS;
    if (typeof d.total !== 'number' && d.recibido.estado === 'parcial') return 'Recibido, falta cotizar';
    return { ninguno: d.comprobantes.length ? 'Rechazado' : 'No envió', 'sin-importe': 'Recibido, importe sin leer', completo: 'Cubre el total', parcial: 'No cubre el total' }[d.recibido.estado];
  }],

  ['Preparación', TEXTO, function (d) { return d.preparacion; }],
  ['Unidades', NUMERO, function (d) { return unidades(d, 'pide'); }],
  ['Unidades por separar', NUMERO, function (d) { return unidades(d, 'falta'); }],
  ['% separado', '0%', function (d) { var n = unidades(d, 'pide'); return n ? 1 - unidades(d, 'falta') / n : 0; }],
  ['Embalado el', FECHA, function (d) { return d.p.embalado === true ? fecha(d.p.embaladoFecha) : ''; }],
  ['Celdas del depósito', TEXTO, function (d) {
    return Object.keys(d.p.celdas || {}).filter(function (k) { return d.p.celdas[k]; }).sort(function (a, b) {
      return a.localeCompare(b, 'es', { numeric: true });
    }).join(', ');
  }],
  ['Controlado', TEXTO, function (d) {
    if (d.controlado) return d.control.final.conDiferencias ? 'Sí, con diferencias' : 'Sí';
    return d.control.final ? 'Hay que repetirlo' : d.control.iniciado ? 'En curso' : 'No';
  }],
  ['Controló', TEXTO, function (d) { var f = d.control.final; return f ? usuario(f.controlador || f.por) : ''; }],
  ['Fecha de control', FECHA, function (d) { return d.control.final ? fecha(d.control.final.ts) : ''; }],
  ['Diferencias de control', TEXTO, function (d) {
    if (!d.control.final) return '';
    return d.control.lineas.filter(function (l) { return l.contado !== l.cantidad; }).map(function (l) {
      var n = l.cantidad - l.contado;
      return (n > 0 ? 'Faltan ' + n : 'Sobran ' + -n) + ' de ' + l.nombre;
    }).concat(d.control.extras.map(function (x) {
      return 'De más: ' + x.n + ' de ' + (x.codigo || x.texto || 'artículo sin identificar');
    })).join('; ');
  }],
  ['Artículos quitados o faltantes', NUMERO, function (d) { return filasFaltantes([d]).length; }],
  ['Dinero a devolver', PESOS, function (d) { return pesos(d.devolver); }],

  ['Medio de envío', TEXTO, function (d) { return MEDIOS[d.p.tipoEntrega] || d.p.tipoEntrega || 'Sin definir'; }],
  ['Dirección de entrega', TEXTO, function (d) {
    var s = d.sucursal;
    if (!s) return d.c.direccion || 'Sin dirección cargada';
    return 'Sucursal ' + s.nombre + (s.direccion ? ', ' + s.direccion : '') + (s.localidad ? ', ' + s.localidad : '') + (s.cp ? ' (CP ' + s.cp + ')' : '');
  }],
  ['Localidad', TEXTO, function (d) { return d.c.localidad || ''; }],
  ['Provincia', TEXTO, function (d) { return d.c.provincia || ''; }],
  ['Domicilio del cliente', TEXTO, function (d) { return d.c.direccion || ''; }],
  ['Horario de la sucursal', TEXTO, function (d) { return d.sucursal ? d.sucursal.horario || '' : ''; }],
  ['Teléfono de la sucursal', TEXTO, function (d) { return d.sucursal ? d.sucursal.telefono || '' : ''; }],
  ['Link o guía de despacho', TEXTO, function (d) { return guiaCorreo(d.link) || d.link; }],
  ['Despacho cargado el', FECHA, function (d) { return d.link ? fecha(d.p.despacho.ts) : ''; }],
  ['Despacho cargado por', TEXTO, function (d) { return d.link ? usuario(d.p.despacho.por) : ''; }],
  ['Aviso de despacho al cliente', TEXTO, function (d) { return d.aviso; }],
  ['Paquete (alto x ancho x profundo, cm)', TEXTO, function (d) { var q = paquete(d.p); return q ? q.slice(0, 3).join(' x ') : ''; }],
  ['Peso (kg)', '0.00', function (d) { var q = paquete(d.p); return q ? q[3] : ''; }],
  ['Rótulo impreso', TEXTO, function (d) { return siNo(d.p.rotuloImpreso); }],
  ['Etiqueta de Id impresa', TEXTO, function (d) { return siNo(d.p.idImpreso); }],
  ['Troquel de correo cargado', TEXTO, function (d) { return siNo(d.p.troquel); }],

  ['Teléfono', TEXTO, function (d) { return d.c.telefono || ''; }],
  ['Tipo de cliente', TEXTO, function (d) { return d.c.tipoCliente || ''; }],
  ['Cliente nuevo', TEXTO, function (d) { return d.historial ? siNo(!d.historial.compras) : SIN_DATOS; }],
  ['Compras anteriores', NUMERO, function (d) { return d.historial ? d.historial.compras : SIN_DATOS; }],
  ['Última compra', FECHA, function (d) { return d.historial ? fecha(d.historial.ultima) : SIN_DATOS; }],
  ['Total comprado antes', PESOS, function (d) { return d.historial ? d.historial.total : SIN_DATOS; }],
  ['Pedidos cancelados antes', NUMERO, function (d) { return d.historial ? d.historial.cancelados : SIN_DATOS; }],
  ['Catálogo', TEXTO, function (d) { return plano(d.p.cat) === 'int' ? 'Interior' : 'Mayorista'; }],
  ['Correo de confirmación enviado', TEXTO, function (d) { return siNo(d.p.correoConfirmacion); }],
  ['Link del pedido', TEXTO, function (d) { return LINK_PEDIDO + d.id; }],
  ['Artículos', TEXTO, function (d) {
    return d.items.map(function (it) {
      return cantidad(it) + ' x ' + (it.nombre || 'Sin nombre') + (it.codigo ? ' [' + it.codigo + ']' : '');
    }).join('\n');
  }]
];

function unidades(d, campo) {
  return Object.keys(d.sep).reduce(function (n, k) { return n + d.sep[k][campo]; }, 0);
}

// paqueteValido()
function paquete(p) {
  var q = ['alto', 'ancho', 'profundo', 'peso'].map(function (c) { return Number((p.paquete || {})[c]); });
  return q.every(function (n) { return n > 0; }) ? q : null;
}

// ---------- Las otras pestañas ----------

function indice(i) { return function (f) { return f[i]; }; }
function columnas(definicion) {
  return definicion.map(function (c, i) { return [c[0], c[1], indice(i)]; });
}

var COL_RESUMEN = columnas([['Dato', TEXTO], ['Valor', TEXTO]]);

function filasResumen(fichas) {
  var filas = [], plata = function (n) { return '$ ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  var contar = function (titulo, columna) {
    var valor = COL_PEDIDOS.filter(function (c) { return c[0] === columna; })[0][2], cuenta = {};
    fichas.forEach(function (d) { var v = valor(d); cuenta[v] = (cuenta[v] || 0) + 1; });
    Object.keys(cuenta).sort().forEach(function (v) { filas.push([titulo + ': ' + v, String(cuenta[v])]); });
  };
  var suma = function (elegir) {
    return plata(fichas.filter(elegir).reduce(function (n, d) { return n + (typeof d.total === 'number' ? d.total : 0); }, 0));
  };
  filas.push(['Pedidos pendientes', String(fichas.length)]);
  filas.push(['Con alertas', String(fichas.filter(function (d) { return d.alertas.length; }).length)]);
  filas.push(['Total de pedidos pagados', suma(function (d) { return d.pago === 'pagado'; })]);
  filas.push(['Total pendiente de cobro (sin contar los que falta cotizar)', suma(function (d) { return d.pago !== 'pagado'; })]);
  filas.push(['Sin cotizar', String(fichas.filter(function (d) { return d.total === 'Sin cotizar'; }).length)]);
  filas.push(['Dinero a devolver por faltantes', plata(fichas.reduce(function (n, d) { return n + d.devolver; }, 0))]);
  contar('Próximo paso', 'Próximo paso');
  contar('Plazo de despacho', 'Plazo de despacho');
  contar('Pago', 'Pago');
  contar('Preparación', 'Preparación');
  contar('Controlado', 'Controlado');
  contar('Medio de envío', 'Medio de envío');
  contar('Estado', 'Estado');
  return filas;
}

var COL_ARTICULOS = columnas([['Pedido', TEXTO], ['Cliente', TEXTO], ['Código', TEXTO], ['Artículo', TEXTO], ['Categoría', TEXTO],
  ['Cantidad', NUMERO], ['Separadas', NUMERO], ['Faltan separar', NUMERO], ['Contadas en el control', NUMERO],
  ['Precio unitario', PESOS], ['Subtotal', PESOS], ['Stock Munro', NUMERO], ['Stock Caseros', NUMERO]]);

function filasArticulos(fichas) {
  var filas = [];
  fichas.forEach(function (d) {
    // Un código repetido en varios renglones va en una sola fila, sumado.
    var importes = {};
    d.items.forEach(function (it) {
      var k = claveCodigo(it.codigo), i = importes[k] || (importes[k] = { u: 0, sub: 0, categoria: it.categoria || '' });
      i.u = Math.round(Number(it.valorU) || 0);
      i.sub += Math.round((Number(it.cantidad) || 0) * i.u);
    });
    Object.keys(d.sep).forEach(function (k) {
      var e = d.sep[k], i = importes[k], linea = d.control.porCodigo[e.codigo], s = stockDe(d.stock, e.codigo);
      filas.push([d.n, d.c.nombre || 'Sin nombre', e.codigo, e.nombre, i.categoria || s.categoria, e.pide, e.pide - e.falta, e.falta,
        linea && (d.control.iniciado || d.control.final) ? linea.contado : '',
        i.u || 'Sin cotizar', i.u ? i.sub : 'Sin cotizar', s.munro, s.caseros]);
    });
  });
  return filas;
}

function stockDe(stock, codigo) {
  if (!stock) return { categoria: '', munro: SIN_DATOS, caseros: SIN_DATOS };
  var s = stock[codigo] || { categoria: '', munro: null, caseros: null };
  return { categoria: s.categoria, munro: s.munro === null ? 'Sin cargar' : s.munro, caseros: s.caseros === null ? 'Sin cargar' : s.caseros };
}

var COL_MERCADERIA = columnas([['Código', TEXTO], ['Artículo', TEXTO], ['Categoría', TEXTO], ['Unidades pedidas', NUMERO], ['Ya separadas', NUMERO],
  ['Faltan separar', NUMERO], ['Faltan separar (solo pagados)', NUMERO], ['Stock Munro', NUMERO], ['Stock Caseros', NUMERO],
  ['¿Alcanza el stock?', TEXTO], ['Pedidos', TEXTO]]);

function filasMercaderia(fichas) {
  var suma = {};
  fichas.forEach(function (d) {
    Object.keys(d.sep).forEach(function (clave) {
      var e = d.sep[clave];
      // Sin código se agrupa por nombre para no mezclar artículos distintos.
      var k = e.codigo || e.nombre;
      var t = suma[k] || (suma[k] = { codigo: e.codigo, nombre: e.nombre, pide: 0, falta: 0, pagados: 0, pedidos: [] });
      t.pide += e.pide;
      t.falta += e.falta;
      if (d.pago === 'pagado') t.pagados += e.falta;
      t.pedidos.push(d.n);
    });
  });
  var stock = fichas.length ? fichas[0].stock : null;
  return Object.keys(suma).map(function (k) { return suma[k]; })
    .sort(function (a, b) { return b.falta - a.falta || a.nombre.localeCompare(b.nombre); })
    .map(function (t) {
      var s = stockDe(stock, t.codigo);
      return [t.codigo, t.nombre, s.categoria, t.pide, t.pide - t.falta, t.falta, t.pagados, s.munro, s.caseros, alcanza(t, s), t.pedidos.join(', ')];
    });
}

// El stock baja recién al despachar: se compara con todo lo pedido, no solo con
// lo que falta separar.
function alcanza(t, s) {
  if (!t.falta) return 'Ya separado';
  if (s.munro === SIN_DATOS) return SIN_DATOS;
  var munro = Math.max(0, Number(s.munro) || 0), caseros = Math.max(0, Number(s.caseros) || 0);
  if (typeof s.munro !== 'number' && typeof s.caseros !== 'number') return 'Stock sin cargar';
  if (munro >= t.pide) return 'Sí';
  if (munro + caseros >= t.pide) return 'Sí, trayendo ' + (t.pide - munro) + ' de Caseros';
  return 'No, faltan ' + (t.pide - munro - caseros);
}

var COL_COMPROBANTES = columnas([['Pedido', TEXTO], ['Cliente', TEXTO], ['Recibido', FECHA], ['Importe', PESOS], ['Tipo', TEXTO],
  ['Asignación al pedido', TEXTO], ['Verificación', TEXTO], ['Total del pedido', PESOS]]);

function filasComprobantes(fichas) {
  var filas = [];
  fichas.forEach(function (d) {
    (d.comprobantes || []).forEach(function (c) {
      var v = c.verif || {}, motivo = v.m ? ': ' + v.m : '';
      filas.push([d.n, d.c.nombre || 'Sin nombre', fecha(c.t), c.monto || 'Sin leer', c.doc ? 'Documento' : 'Foto',
        { manual: 'A mano', alta: 'Automática', media: 'Automática, con dudas', revisar: 'Automática, revisar' }[c.conf] || 'Automática',
        v.s === 'rechazado' ? 'Rechazado' + motivo : v.s === 'rojo' ? 'Posiblemente alterado' + motivo : v.s === 'amarillo' ? 'Conviene revisarlo' + motivo
          : c.comp === 'duda' ? 'Sin confirmar que sea un comprobante' : v.s ? 'Sin observaciones' : 'Sin verificar',
        d.total]);
    });
  });
  return filas;
}

var COL_FALTANTES = columnas([['Pedido', TEXTO], ['Cliente', TEXTO], ['Tipo', TEXTO], ['Código', TEXTO], ['Artículo', TEXTO], ['Cantidad', NUMERO],
  ['Fecha', FECHA], ['Importe a devolver', PESOS]]);

// Un faltante abonado también queda anotado en faltantesLog, y todo faltante en
// confQuitados: se muestra una sola vez, con el dato más completo.
function filasFaltantes(fichas) {
  var filas = [];
  fichas.forEach(function (d) {
    var vistos = {};
    var sumar = function (tipo, f, cant, importe) {
      if (!(cant > 0)) return;
      var k = claveCodigo(f.codigo || f.nombre);
      vistos[k] = (vistos[k] || 0) + cant;
      filas.push([d.n, d.c.nombre || 'Sin nombre', tipo, String(f.codigo || ''), f.nombre || '', cant, fecha(f.fecha), importe]);
    };
    var restar = function (f, cant) {
      var k = claveCodigo(f.codigo || f.nombre), ya = Math.min(vistos[k] || 0, cant);
      vistos[k] = (vistos[k] || 0) - ya;
      return cant - ya;
    };
    lista(d.p.faltantesAbonados).forEach(function (f) { sumar('Faltante ya abonado', f, cantidad(f), pesos(f.importe)); });
    var log = lista(d.p.faltantesLog).map(function (f) { return [f, restar(f, cantidad(f))]; });
    vistos = {};
    log.forEach(function (x) { sumar('Faltante', x[0], x[1], ''); });
    lista(d.p.faltantesAbonados).forEach(function (f) { var k = claveCodigo(f.codigo || f.nombre); vistos[k] = (vistos[k] || 0) + cantidad(f); });
    lista(d.p.confQuitados).map(function (f) { return [f, restar(f, Number(f.cant) || 0)]; })
      .forEach(function (x) { sumar('Quitado del pedido', x[0], x[1], ''); });
  });
  return filas;
}

// ---------- Escritura en la hoja ----------

function pestana(nombre) {
  var libro = SpreadsheetApp.getActiveSpreadsheet();
  return libro.getSheetByName(nombre) || libro.insertSheet(nombre);
}

// Un texto que empieza con = o + se tomaría como fórmula: el espacio lo evita.
function seguro(v) {
  return typeof v === 'string' && /^[=+]/.test(v) ? ' ' + v : v;
}

function escribir(nombre, columnas, datos) {
  var hoja = pestana(nombre), ancho = columnas.length, necesarias = datos.length + 1;
  if (hoja.getMaxRows() < necesarias) hoja.insertRowsAfter(hoja.getMaxRows(), necesarias - hoja.getMaxRows());
  if (hoja.getMaxColumns() < ancho) hoja.insertColumnsAfter(hoja.getMaxColumns(), ancho - hoja.getMaxColumns());

  var formatos = columnas.map(function (c) { return c[1]; });
  var rango = hoja.getRange(1, 1, necesarias, ancho);
  rango.setNumberFormats([columnas.map(function () { return TEXTO; })].concat(datos.map(function () { return formatos; })));
  rango.setValues([columnas.map(function (c) { return c[0]; })].concat(datos.map(function (d) {
    return columnas.map(function (c) { return seguro(c[2](d)); });
  })));
  rango.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setVerticalAlignment('top');
  hoja.getRange(1, 1, 1, ancho).setFontWeight('bold');
  hoja.setFrozenRows(1);

  // Lo que sobra de la corrida anterior: filas de entregados y columnas viejas.
  var filas = hoja.getLastRow(), sobran = hoja.getLastColumn() - ancho;
  if (filas > necesarias) hoja.getRange(necesarias + 1, 1, filas - necesarias, hoja.getMaxColumns()).clearContent();
  if (sobran > 0) hoja.getRange(1, ancho + 1, necesarias, sobran).clearContent();
}

function ahoraTexto() {
  return Utilities.formatDate(new Date(), ZONA, 'dd/MM/yyyy HH:mm');
}

function escribirInformacion(cantidadPedidos, fuentes) {
  var ahora = ahoraTexto(), estado = function (f) { return f.error ? 'FALLÓ: ' + f.error + '. Sus columnas dicen "' + SIN_DATOS + '".' : 'Correcto'; };
  escribir('Información', columnas([['Dato', TEXTO], ['Detalle', TEXTO]]), [
    ['Última actualización correcta', ahora],
    ['Último intento', ahora + ' - Correcto'],
    ['Pedidos pendientes de envío', String(cantidadPedidos)],
    ['Lectura de comprobantes y avisos de WhatsApp', estado(fuentes.whatsapp)],
    ['Lectura de stock', estado(fuentes.stock)],
    ['Lectura de compras anteriores', estado(fuentes.historial)],
    ['Frecuencia', 'Cada ' + MINUTOS + ' minutos, de ' + HORA_DESDE + ' a ' + HORA_HASTA + ' h'],
    ['Alcance', 'Envíos pendientes de Munro. No incluye ventas del local, entregados, cancelados ni pedidos de Caseros.'],
    ['Pestaña Resumen', 'Cantidades y totales de todos los pendientes.'],
    ['Pestaña Pedidos', 'Una fila por envío pendiente, con todos sus datos.'],
    ['Pestaña Artículos', 'Una fila por artículo de cada pedido.'],
    ['Pestaña Mercadería', 'Suma de artículos de todos los pendientes, incluidos los que no están pagados.'],
    ['Pestaña Comprobantes', 'Comprobantes de pago recibidos por WhatsApp y asignados a un pendiente.'],
    ['Pestaña Faltantes', 'Artículos que faltaron o se quitaron del pedido. "Ya abonado": hay que devolver el dinero.'],
    ['Estado', 'Abierto: todavía se puede modificar. Cerrado: confirmado, sin despachar.'],
    ['Plazo de despacho', PLAZO_HORAS + ' horas hábiles (lunes a viernes, día completo, sin descontar feriados) desde el primer comprobante o, si no hay, desde la nota de pago.'],
    ['Horas hábiles restantes', 'Calculadas al momento de la última actualización. En negativo, las horas de atraso. La fecha exacta está en "Vence".'],
    ['Pago', 'Sale de la nota del pedido. Un comprobante recibido no lo marca como pagado: hay que confirmarlo.'],
    ['Importe en comprobantes', 'Leído automáticamente de la imagen; no confirma que el dinero haya entrado. Los rechazados no suman.'],
    ['Faltan separar', 'Lo que falta juntar en el depósito, no lo que falta de stock.'],
    ['Stock', 'Sale de la planilla de artículos y puede no ser exacto. Incluye lo ya separado, porque baja recién al despachar.'],
    ['Compras anteriores', 'Pedidos entregados con el mismo correo del cliente, al momento de entrar este pedido en la hoja.'],
    [SIN_DATOS, 'No se pudo leer ese dato. No significa que no exista.'],
    ['Importante', 'La hoja es solo de consulta: lo que se escriba a mano se borra en la próxima actualización.']
  ]);
}

// Conserva todo lo escrito y cambia solo la fila "Último intento".
function informarFalla(error) {
  pestana('Información').getRange('A3:B3').setNumberFormat(TEXTO).setValues([
    ['Último intento', ahoraTexto() + ' - FALLÓ: ' + error + '. Los datos son de la última actualización correcta.']
  ]);
}
