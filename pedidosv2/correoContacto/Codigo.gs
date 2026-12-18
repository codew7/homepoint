/**
 * Correo "no pudimos contactarte" de pedidosv2.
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
var ASUNTO = 'Recibimos tu pedido en HomePoint: necesitamos contactarte';
var SEGUNDOS_SIN_REPETIR = 120;

// ---------- Entrada ----------

function doGet() {
  return responder({ ok: true, servicio: 'correo de contacto' });
}

// Recibe { pedidoId, token }. El destinatario NO se acepta desde afuera: se lee
// del pedido, así nadie puede usar esta dirección para escribirle a cualquiera.
function doPost(e) {
  try {
    var datos = JSON.parse(e.postData.contents);
    var pedidoId = String(datos.pedidoId || '');
    var token = String(datos.token || '');
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(pedidoId)) throw aviso('Pedido inválido');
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
  enviar(Session.getEffectiveUser().getEmail(), correo);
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
    enviar(email, correo);
    cache.put(clave, '1', SEGUNDOS_SIN_REPETIR);
  } finally {
    cerrojo.releaseLock();
  }
}

function enviar(email, correo) {
  MailApp.sendEmail({
    to: email,
    subject: ASUNTO,
    body: correo.texto,
    htmlBody: correo.html,
    name: REMITENTE
  });
}

// ---------- Contenido del correo ----------

function armarCorreo(pedidoId, cliente) {
  var nombre = String(cliente.nombre || '').replace(/\s+/g, ' ').trim();
  var telefono = String(cliente.telefono || '').replace(/\s+/g, ' ').trim();
  var link = LINK_PEDIDO + pedidoId;
  var saludo = nombre ? 'Hola, ' + nombre + ':' : 'Hola:';
  var motivo = telefono
    ? 'Intentamos comunicarnos con vos por teléfono y WhatsApp, pero no pudimos hacerlo con el número registrado.'
    : 'Queremos comunicarnos con vos, pero en el pedido no quedó registrado un número de teléfono.';
  var invitacion = 'Para continuar con tu pedido, escribinos por WhatsApp o llamanos al ' + TELEFONO_VISIBLE + '.';
  var whatsapp = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(
    'Hola' + (nombre ? ', soy ' + nombre : '') + '. Les escribo por mi pedido: ' + link);

  var texto = [
    saludo, '',
    '¡Recibimos tu pedido!', '',
    motivo
  ].concat(telefono ? ['Número que tenemos registrado: ' + telefono] : [], [
    '', invitacion, '',
    'WhatsApp: ' + whatsapp,
    'Ver mi pedido: ' + link, '',
    REMITENTE
  ]).join('\n');

  var fuente = 'font-family:Arial,Helvetica,sans-serif;';
  var parrafo = '<p style="margin:0 0 16px;' + fuente + 'font-size:16px;line-height:24px;color:#333333;">';
  var boton = function (url, rotulo, fondo, color, borde) {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;"><tr>' +
      '<td align="center" bgcolor="' + fondo + '" style="border-radius:8px;border:1px solid ' + borde + ';">' +
      '<a href="' + escapar(url) + '" target="_blank" style="display:block;padding:14px 16px;' + fuente +
      'font-size:16px;font-weight:bold;color:' + color + ';text-decoration:none;">' + rotulo + '</a></td></tr></table>';
  };

  var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:#f3f4f6;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f4f6"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;border-radius:12px;">' +
    '<tr><td align="center" style="padding:28px 24px 20px;border-bottom:1px solid #e5e7eb;">' +
    '<img src="' + LOGO + '" alt="HomePoint" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0;"></td></tr>' +
    '<tr><td style="padding:28px 24px 16px;">' +
    '<h1 style="margin:0 0 20px;' + fuente + 'font-size:22px;line-height:28px;color:#111111;">¡Recibimos tu pedido!</h1>' +
    parrafo + escapar(saludo) + '</p>' +
    parrafo + motivo + '</p>' +
    (telefono ? parrafo + 'Número que tenemos registrado: <strong>' + escapar(telefono) + '</strong></p>' : '') +
    parrafo + 'Para continuar con tu pedido, escribinos por WhatsApp o llamanos al ' +
    '<a href="tel:+' + WHATSAPP + '" style="color:#111111;font-weight:bold;white-space:nowrap;">' + TELEFONO_VISIBLE + '</a>.</p>' +
    '<div style="height:8px;line-height:8px;">&nbsp;</div>' +
    boton(whatsapp, 'Escribinos por WhatsApp', '#157347', '#ffffff', '#157347') +
    boton(link, 'Ver mi pedido', '#ffffff', '#111111', '#9ca3af') +
    '</td></tr>' +
    '<tr><td align="center" style="padding:16px 24px 24px;' + fuente + 'font-size:13px;line-height:18px;color:#6b7280;">' +
    REMITENTE + '</td></tr></table></td></tr></table></body></html>';

  return { texto: texto, html: html };
}

// ---------- Auxiliares ----------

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
