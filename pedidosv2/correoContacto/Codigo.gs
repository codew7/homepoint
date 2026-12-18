/**
 * IMPORTANTE: ESTE CÓDIGO SIRVE PARA DOS FUNCIONES
 *
 *  1. Correo "no pudimos contactarte": lo envía el vendedor desde pedidosv2.
 *  2. Correo de confirmación del pedido: sale solo cuando un cliente confirma
 *     un pedido en los catálogos web (mayorista e interior).
 *
 * Las dos usan el mismo proyecto y la misma dirección /exec. Al cambiar o
 * reemplazar este código hay que conservar ambas.
 *
 * Vive en script.google.com, dentro de la cuenta distribuidorahomepoint@gmail.com,
 * y envía desde ella. Este archivo es la copia de referencia: si se cambia acá
 * hay que volver a pegarlo allá (ver LEEME.md).
 */

var BASE_DATOS = 'https://pedidos-87064-default-rtdb.firebaseio.com/';
var LINK_PEDIDO = 'https://www.home-point.com.ar/pedidos.html?id=';
var LOGO = 'https://home-point.com.ar/logo.png';
var REMITENTE = 'Distribuidora HomePoint';
var WHATSAPP = '5491176460030';
var TELEFONO_VISIBLE = '11 7646-0030';
var FUENTE = 'font-family:Arial,Helvetica,sans-serif;';
var ASUNTO = 'Recibimos tu pedido en HomePoint: necesitamos contactarte';
var SEGUNDOS_SIN_REPETIR = 120;

// Correo de confirmación (catálogos web)
var ASUNTO_CONFIRMACION = 'Recibimos tu pedido en HomePoint';
var SITIO = 'https://www.home-point.com.ar/';
var HORAS_VIGENCIA = 24;            // solo se confirman pedidos recientes
var SEGUNDOS_CACHE = 21600;         // 6 horas, el máximo que permite Google
var MAXIMO_POR_CORREO = 5;          // confirmaciones a una misma dirección en ese lapso
var CUPO_RESERVADO = 10;            // envíos diarios que quedan para "no pudimos contactarte"

// ---------- Entrada ----------

function doGet() {
  return responder({ ok: true, servicio: 'correo de contacto', acciones: ['contacto', 'confirmacion'] });
}

// Contacto: recibe { pedidoId, token }.
// Confirmación: recibe { accion: 'confirmacion', pedidoId }, sin sesión, porque
// la pide el navegador del cliente. Ver confirmarPedido().
// El destinatario NO se acepta desde afuera: se lee
// del pedido, así nadie puede usar esta dirección para escribirle a cualquiera.
function doPost(e) {
  try {
    var datos = JSON.parse(e.postData.contents);
    var pedidoId = String(datos.pedidoId || '');
    var token = String(datos.token || '');
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(pedidoId)) throw aviso('Pedido inválido');

    if (datos.accion === 'confirmacion') {
      confirmarPedido(pedidoId);
      return responder({ ok: true });
    }

    if (!sesionValida(token)) throw aviso('La sesión venció. Volvé a iniciar sesión');

    var cliente = leerCliente(pedidoId);
    var email = String(cliente.email || '').trim();
    if (!emailValido(email)) throw aviso('El pedido no tiene un correo válido');

    enviarUnaVez(pedidoId, email, armarCorreo(pedidoId, cliente));
    return responder({ ok: true, email: email });
  } catch (err) {
    console.error(err);
    return responder({ ok: false, error: err.esAviso ? err.message : 'No se pudo enviar el correo' });
  }
}

// Ejecutar a mano una vez: pide los permisos y manda una muestra a esta cuenta.
function probarCorreo() {
  UrlFetchApp.fetch(BASE_DATOS + 'pedidos/-prueba/cliente.json', { muteHttpExceptions: true });
  var correo = armarCorreo('-prueba', { nombre: 'Cliente de prueba', telefono: '11 1234' });
  enviar(Session.getEffectiveUser().getEmail(), ASUNTO, correo);
}

// Igual que la anterior, con el correo de confirmación.
function probarConfirmacion() {
  UrlFetchApp.fetch(BASE_DATOS + 'pedidos/-prueba/cliente.json', { muteHttpExceptions: true });
  var correo = armarConfirmacion('-prueba', { cliente: { nombre: 'Cliente de prueba' } });
  enviar(Session.getEffectiveUser().getEmail(), ASUNTO_CONFIRMACION, correo);
}

// ---------- Validación y envío ----------

// "ajustes" solo se puede leer con una sesión iniciada: si la base contesta 200,
// el token es auténtico. No usar "pedidos": es público y contesta 200 siempre.
function sesionValida(token) {
  if (!token) return false;
  var r = UrlFetchApp.fetch(
    BASE_DATOS + 'ajustes/cotizacionValidez24h.json?auth=' + encodeURIComponent(token),
    { muteHttpExceptions: true });
  return r.getResponseCode() === 200;
}

function leerCliente(pedidoId) {
  var r = UrlFetchApp.fetch(BASE_DATOS + 'pedidos/' + pedidoId + '/cliente.json', { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw aviso('No se pudo leer el pedido');
  var cliente = JSON.parse(r.getContentText());
  if (!cliente) throw aviso('No se encontró el pedido');
  return cliente;
}

// Un doble toque, o dos equipos a la vez, no mandan el correo repetido.
function enviarUnaVez(pedidoId, email, correo) {
  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(10000)) throw aviso('Hay otro envío en curso. Probá de nuevo');
  try {
    var cache = CacheService.getScriptCache();
    var clave = 'env:' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pedidoId + '|' + email.toLowerCase()));
    if (cache.get(clave)) throw aviso('Ese correo se envió hace un momento');
    if (MailApp.getRemainingDailyQuota() < 1) throw aviso('Se alcanzó el límite de correos de hoy');
    enviar(email, ASUNTO, correo);
    cache.put(clave, '1', SEGUNDOS_SIN_REPETIR);
  } finally {
    cerrojo.releaseLock();
  }
}

function enviar(email, asunto, correo) {
  MailApp.sendEmail({
    to: email,
    subject: asunto,
    body: correo.texto,
    htmlBody: correo.html,
    name: REMITENTE
  });
}

// ---------- Confirmación de pedidos web ----------

// No hay sesión que validar, así que el pedido tiene que ser web, reciente y no
// haberse confirmado antes. El destinatario sale siempre del pedido.
function confirmarPedido(pedidoId) {
  var pedido = leerPedido(pedidoId);
  var email = String((pedido.cliente || {}).email || '').trim();
  if (pedido.createdby !== 'web' || pedido.status === 'CANCELADO') throw aviso('El pedido no admite confirmación');
  if (!(Math.abs(Date.now() - Number(pedido.timestamp)) < HORAS_VIGENCIA * 3600000)) throw aviso('El pedido no es reciente');
  if (!emailValido(email)) throw aviso('El pedido no tiene un correo válido');
  if (pedido.correoConfirmacion) return;

  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(20000)) throw aviso('Hay otro envío en curso');
  try {
    var cache = CacheService.getScriptCache();
    var clavePedido = 'conf:' + pedidoId;
    var claveCorreo = 'confmail:' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email.toLowerCase()));
    if (cache.get(clavePedido)) return;
    var enviados = Number(cache.get(claveCorreo)) || 0;
    if (enviados >= MAXIMO_POR_CORREO) throw aviso('Demasiadas confirmaciones a ese correo');
    if (MailApp.getRemainingDailyQuota() <= CUPO_RESERVADO) throw aviso('Se alcanzó el límite de correos de hoy');

    enviar(email, ASUNTO_CONFIRMACION, armarConfirmacion(pedidoId, pedido));
    cache.put(clavePedido, '1', SEGUNDOS_CACHE);
    cache.put(claveCorreo, String(enviados + 1), SEGUNDOS_CACHE);
  } finally {
    cerrojo.releaseLock();
  }
  registrarConfirmacion(pedidoId, email);
}

function leerPedido(pedidoId) {
  var r = UrlFetchApp.fetch(BASE_DATOS + 'pedidos/' + pedidoId + '.json', { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw aviso('No se pudo leer el pedido');
  var pedido = JSON.parse(r.getContentText());
  if (!pedido) throw aviso('No se encontró el pedido');
  return pedido;
}

// Marca en el pedido para no confirmarlo dos veces. No se muestra en pedidosv2.
// Si falla, el correo ya salió: solo se anota.
function registrarConfirmacion(pedidoId, email) {
  try {
    var r = UrlFetchApp.fetch(BASE_DATOS + 'pedidos/' + pedidoId + '/correoConfirmacion.json', {
      method: 'put',
      contentType: 'application/json',
      payload: JSON.stringify({ ts: Date.now(), email: email }),
      muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) console.error('Marca no registrada: ' + r.getResponseCode());
  } catch (err) {
    console.error(err);
  }
}

// ---------- Contenido: confirmación ----------

function armarConfirmacion(pedidoId, pedido) {
  var nombre = nombreParaSaludo((pedido.cliente || {}).nombre);
  // Los pedidos del catálogo del interior llevan "o=int" en el link y firman
  // con la página del interior.
  var esInterior = pedido.cat === 'int';
  var link = LINK_PEDIDO + pedidoId + (esInterior ? '&o=int' : '');
  var sitio = SITIO + (esInterior ? 'interior' : '');
  var sitioVisible = 'home-point.com.ar' + (esInterior ? '/interior' : '');
  var saludo = nombre ? 'Hola, ' + nombre + ':' : 'Hola:';
  var vistaPrevia = 'Gracias por tu compra. Ya estamos verificando tu pedido.';
  var mensaje = 'Recibimos tu pedido correctamente y ya se encuentra en verificación. ' +
    'Nuestro equipo está revisando cada detalle y pronto nos pondremos en contacto con vos para continuar.';
  var consulta = 'Si tenés alguna consulta, escribinos por WhatsApp. Estamos para ayudarte.';
  var whatsapp = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(
    'Hola' + (nombre ? ', soy ' + nombre : '') + '. Les escribo por mi pedido: ' + link);
  var pasos = [
    ['Pedido recibido', 'Ya lo tenemos registrado.'],
    ['Verificación en curso', 'Revisamos los artículos y su disponibilidad.'],
    ['Contacto', 'Nos comunicamos con vos para confirmar los detalles.'],
    ['Envío', 'Coordinamos el despacho de tu pedido.']
  ];

  var texto = [
    saludo, '',
    '¡Gracias por tu compra!', '',
    mensaje, '',
    'Ver mi pedido: ' + link, '',
    'PRÓXIMOS PASOS'
  ].concat(pasos.map(function (p, i) { return (i + 1) + '. ' + p[0] + ': ' + p[1]; }), [
    '',
    'ENVÍOS Y CONSULTAS: ' + TELEFONO_VISIBLE,
    consulta,
    'WhatsApp: ' + whatsapp, '',
    REMITENTE,
    sitio
  ]).join('\n');

  var letra = function (tamano, alto, color, extra) {
    return FUENTE + 'font-size:' + tamano + 'px;line-height:' + alto + 'px;color:' + color + ';' + (extra || '');
  };
  var rotulo = function (t) {
    return '<p style="margin:0 0 16px;' + letra(12, 16, '#6b7280', 'font-weight:bold;letter-spacing:1px;') + '">' + t + '</p>';
  };
  // Paso 1 hecho (verde pleno), paso 2 en curso (borde verde), el resto pendiente
  var filaPaso = function (p, i) {
    var fondo = i === 0 ? '#157347' : '#ffffff';
    var color = i === 0 ? '#ffffff' : i === 1 ? '#157347' : '#6b7280';
    var borde = i < 2 ? '#157347' : '#d1d5db';
    return '<tr><td width="44" valign="top" style="width:44px;padding:0 0 18px;">' +
      '<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="28" height="28" align="center" valign="middle" bgcolor="' + fondo +
      '" style="width:28px;height:28px;border:1px solid ' + borde + ';border-radius:15px;' +
      letra(13, 28, color, 'font-weight:bold;') + '">' + (i === 0 ? '&#10003;' : i + 1) + '</td></tr></table></td>' +
      '<td valign="top" style="padding:3px 0 18px;">' +
      '<div style="' + letra(15, 22, i < 2 ? '#111111' : '#4b5563', 'font-weight:bold;') + '">' + p[0] + '</div>' +
      '<div style="' + letra(14, 20, '#6b7280') + '">' + p[1] + '</div></td></tr>';
  };

  var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">' +
    '<title>' + ASUNTO_CONFIRMACION + '</title></head>' +
    '<body style="margin:0;padding:0;background:#f3f4f6;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + vistaPrevia + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f4f6"><tr><td align="center" style="padding:32px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;border:1px solid #e5e7eb;border-radius:12px;">' +
    // Logo
    '<tr><td align="center" style="padding:32px 28px 26px;border-bottom:1px solid #e5e7eb;">' +
    '<a href="' + sitio + '" target="_blank"><img src="' + LOGO + '" alt="HomePoint" width="180" style="display:block;width:180px;max-width:100%;height:auto;border:0;"></a></td></tr>' +
    // Mensaje y acceso al pedido
    '<tr><td style="padding:34px 28px 22px;">' +
    '<h1 style="margin:0 0 20px;' + letra(26, 32, '#111111', 'font-weight:bold;') + '">¡Gracias por tu compra!</h1>' +
    '<p style="margin:0 0 12px;' + letra(16, 25, '#374151') + '">' + escapar(saludo) + '</p>' +
    '<p style="margin:0 0 26px;' + letra(16, 25, '#374151') + '">' + mensaje + '</p>' +
    boton(link, 'Ver mi pedido', '#157347', '#ffffff', '#157347') + '</td></tr>' +
    // Próximos pasos
    '<tr><td style="padding:26px 28px 10px;border-top:1px solid #e5e7eb;">' + rotulo('PRÓXIMOS PASOS') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + pasos.map(filaPaso).join('') + '</table></td></tr>' +
    // Teléfono de envíos
    '<tr><td style="padding:0 28px 32px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f8f9fa" style="border-radius:10px;"><tr><td style="padding:22px;">' +
    '<p style="margin:0 0 6px;' + letra(12, 16, '#6b7280', 'font-weight:bold;letter-spacing:1px;') + '">ENVÍOS Y CONSULTAS</p>' +
    '<p style="margin:0 0 6px;"><a href="' + escapar(whatsapp) + '" target="_blank" style="' +
    letra(24, 32, '#111111', 'font-weight:bold;text-decoration:none;white-space:nowrap;') + '">' + TELEFONO_VISIBLE + '</a></p>' +
    '<p style="margin:0 0 10px;' + letra(14, 21, '#4b5563') + '">' + consulta + '</p>' +
    '<a href="' + escapar(whatsapp) + '" target="_blank" style="' + letra(14, 21, '#157347', 'font-weight:bold;text-decoration:underline;') + '">Escribinos por WhatsApp</a>' +
    '</td></tr></table></td></tr></table>' +
    // Pie
    '<p style="margin:20px 0 0;' + letra(13, 20, '#6b7280') + '">' + REMITENTE + '<br>' +
    '<a href="' + sitio + '" target="_blank" style="color:#6b7280;text-decoration:underline;">' + sitioVisible + '</a></p>' +
    '</td></tr></table></body></html>';

  return { texto: texto, html: html };
}

// El nombre lo escribe cualquiera en el catálogo: no se deja pasar un enlace.
function nombreParaSaludo(valor) {
  var nombre = String(valor || '').replace(/\s+/g, ' ').trim();
  if (/:\/\/|www\.|@|[^\s.]\.[a-z]{2,}/i.test(nombre)) return '';
  return nombre.slice(0, 60).trim();
}

// ---------- Contenido: "no pudimos contactarte" ----------

function armarCorreo(pedidoId, cliente) {
  var nombre = String(cliente.nombre || '').replace(/\s+/g, ' ').trim();
  var telefono = String(cliente.telefono || '').replace(/\s+/g, ' ').trim();
  var link = LINK_PEDIDO + pedidoId;
  var saludo = nombre ? 'Hola, ' + nombre + ':' : 'Hola:';
  var motivo = telefono
    ? 'Intentamos comunicarnos al teléfono indicado, pero no pudimos hacerlo con el número registrado.'
    : 'Intentamos comunicarnos, pero en el pedido no quedó registrado un número de teléfono.';
  var invitacion = 'Para continuar con tu pedido, escríbenos por WhatsApp ' + TELEFONO_VISIBLE + '.';
  var whatsapp = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(
    'Hola' + (nombre ? ', soy ' + nombre : '') + '. Les escribo por mi pedido: ' + link);

  var texto = [
    saludo, '',
    '¡Recibimos tu pedido!', '',
    motivo, '',
    invitacion, '',
    'WhatsApp: ' + whatsapp,
    'Ver mi pedido: ' + link, '',
    REMITENTE
  ].join('\n');

  var parrafo = '<p style="margin:0 0 16px;' + FUENTE + 'font-size:16px;line-height:24px;color:#333333;">';

  var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:#f3f4f6;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f4f6"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;border-radius:12px;">' +
    '<tr><td align="center" style="padding:28px 24px 20px;border-bottom:1px solid #e5e7eb;">' +
    '<img src="' + LOGO + '" alt="HomePoint" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0;"></td></tr>' +
    '<tr><td style="padding:28px 24px 16px;">' +
    '<h1 style="margin:0 0 20px;' + FUENTE + 'font-size:22px;line-height:28px;color:#111111;">¡Recibimos tu pedido!</h1>' +
    parrafo + escapar(saludo) + '</p>' +
    parrafo + motivo + '</p>' +
    parrafo + 'Para continuar con tu pedido, escríbenos por WhatsApp ' +
    '<a href="' + escapar(whatsapp) + '" target="_blank" style="color:#111111;font-weight:bold;white-space:nowrap;">' + TELEFONO_VISIBLE + '</a>.</p>' +
    '<div style="height:8px;line-height:8px;">&nbsp;</div>' +
    boton(whatsapp, 'Escríbenos por WhatsApp', '#157347', '#ffffff', '#157347') +
    boton(link, 'Ver mi pedido', '#ffffff', '#111111', '#9ca3af') +
    '</td></tr>' +
    '<tr><td align="center" style="padding:16px 24px 24px;' + FUENTE + 'font-size:13px;line-height:18px;color:#6b7280;">' +
    REMITENTE + '</td></tr></table></td></tr></table></body></html>';

  return { texto: texto, html: html };
}

// ---------- Auxiliares ----------

function boton(url, rotulo, fondo, color, borde) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;"><tr>' +
    '<td align="center" bgcolor="' + fondo + '" style="border-radius:8px;border:1px solid ' + borde + ';">' +
    '<a href="' + escapar(url) + '" target="_blank" style="display:block;padding:14px 16px;' + FUENTE +
    'font-size:16px;font-weight:bold;color:' + color + ';text-decoration:none;">' + rotulo + '</a></td></tr></table>';
}

function emailValido(email) {
  return email.length <= 254 && /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()"]+$/.test(email);
}

function escapar(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Error cuyo texto se le puede mostrar al vendedor tal cual.
function aviso(mensaje) {
  var err = new Error(mensaje);
  err.esAviso = true;
  return err;
}

function responder(datos) {
  return ContentService.createTextOutput(JSON.stringify(datos)).setMimeType(ContentService.MimeType.JSON);
}
