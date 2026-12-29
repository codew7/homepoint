'use strict';
// =====================================================================
// Sincronizador de WhatsApp -> Firebase (proyecto aparte, solo lectura
// desde pedidosv2).
//
// Usa Baileys: se conecta directo a WhatsApp como "dispositivo vinculado",
// sin navegador. Sirve para emparejar cotizaciones con comprobantes de pago,
// asi que de los chats individuales SOLO guarda:
//
//   - mis mensajes (los del celular vinculado) que contienen "Subtotal $":
//     las cotizaciones, con fecha y hora (cot: true)
//   - los comprobantes de pago que manda el cliente (foto, captura o PDF
//     pasado a imagen). Para saber si una imagen es un comprobante se lee su
//     texto en esta PC (OCR con tesseract.js) y se buscan palabras de pago.
//     Lo que no parece comprobante (productos, lugares...) no se guarda.
//     Se marcan cat:'pago'.
//   - mis fotos o documentos que son remitos o comprobantes de envio (Via
//     Cargo, Andreani, encomiendas...). Se marcan cat:'remito' y NO cuentan
//     como comprobante de pago.
//
//   chats/{tel}/meta            { nombre, jid, ultimo }
//   chats/{tel}/msgs/{idMsg}    { t, yo, tipo, tx, cot?, img?, cat?, comp?, borrado?, editado? }
//
// {tel} = ultimos 10 digitos del numero (ej. 1176460030). pedidosv2 arma la
// misma clave desde el telefono del cliente, asi que da igual si en el pedido
// se cargo con 0, con +54 o con 549.
//
// Lo unico que envia: en las lineas de Envios, el aviso de despacho de Flecha
// Carga o Correo Argentino (lineas/<nodo>/despachos/, ver "Avisos de despacho"
// mas abajo), con un texto fijo; en las de Cobros, el alias que pide la caja
// (lineas/<nodo>/aliasEnvios/, ver envioAlias.js). Nunca marca como leido ni
// manda otra cosa. El administrador puede reiniciar la conexion o
// vincular de nuevo desde pedidosv2 (lineas/<nodo>/control/, ver "Manejo a
// distancia" mas abajo). Grupos, estados y
// canales se ignoran. Los demas textos, audios, stickers, etc. no se guardan.
// =====================================================================

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const qrTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const pino = require('pino');
const sharp = require('sharp');
const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { cuitDelEmisor } = require('./cuitEmisor');
const { crearLector } = require('./basePedidos');

// Instalado, la app de bandeja (app/main.js) lanza un motor por cada linea de
// WhatsApp, con WAS_DATOS apuntando a la carpeta de esa linea
// (%APPDATA%\WhatsAppSync\lineas\<id>), porque la carpeta de instalacion no
// se puede escribir. Suelto (node index.js), todo queda junto a este archivo.
const DIR = process.env.WAS_DATOS || __dirname;
fs.mkdirSync(DIR, { recursive: true });

// Valores comunes en ajustes.js. Los de la linea (numero, base de WhatsApp,
// base de pedidos) salen de linea.json de su carpeta, si existe; si no, se
// usan los de ajustes.js (la linea principal).
const CFG = Object.assign({ NOMBRE_LINEA: '', AVISOS_DESPACHO: true, MODO: 'envios' }, require('./ajustes'));
CFG.NODO = CFG.NODO_POR_DEFECTO || 'envios';
try {
  const linea = JSON.parse(fs.readFileSync(path.join(DIR, 'linea.json'), 'utf8'));
  if (linea.nombre) CFG.NOMBRE_LINEA = String(linea.nombre);
  if (linea.numero) CFG.NUMERO_ESPERADO = String(linea.numero);
  if (linea.nodo) CFG.NODO = String(linea.nodo);
  if ('pedidosUrl' in linea) CFG.PEDIDOS_DATABASE_URL = String(linea.pedidosUrl || '').replace(/\/+$/, '');
  if ('avisosDespacho' in linea) CFG.AVISOS_DESPACHO = linea.avisosDespacho !== false;
  if (linea.modo === 'cobros') CFG.MODO = 'cobros';
} catch (_) { /* sin linea.json: valores de ajustes.js */ }
// Modo de la linea:
//   'envios' (la principal): cotizaciones ("Subtotal $"), comprobantes de
//            pago del cliente, mis remitos y avisos de despacho.
//   'cobros' (las demas): solo comprobantes de pago del cliente. Lo unico
//            mio que se guarda es el mensaje con la palabra "alias" (el
//            que le pasa los datos para transferir), que cumple el papel
//            de la cotizacion. Ningun
//            archivo mio se guarda y no manda avisos de despacho, pero si
//            el alias que se pide desde el Historial de la caja.
const COBROS = CFG.MODO === 'cobros';
if (COBROS) CFG.AVISOS_DESPACHO = false;
// La clave es una sola para todas las lineas de la PC (la app la pasa en
// WAS_CLAVE). Suelto (node index.js), clave-firebase.json junto a este archivo.
const ARCHIVO_CLAVE = process.env.WAS_CLAVE || path.join(DIR, 'clave-firebase.json');
const DIR_SESION = path.join(DIR, 'sesion');
const ARCHIVO_LIDS = path.join(DIR, 'lids.json');
const ARCHIVO_CLIENTES = path.join(DIR, 'clientes-tel.json');
const ARCHIVO_QR = path.join(DIR, 'qr.html');
const ARCHIVO_DESCARTADOS = path.join(DIR, 'descartados.json');
const ARCHIVO_LIMPIEZA = path.join(DIR, 'limpieza-cotizaciones.json');
// El idioma del lector de texto se baja una sola vez para todas las lineas
const DIR_OCR = process.env.WAS_OCR || path.join(DIR, 'ocr');
let qrAbierto = false;
const DIR_LOGS = path.join(DIR, 'logs');

// Avisos a la ventana de la app de bandeja (si corre dentro de ella)
const padre = process.parentPort || null;
function avisar(evento) {
  if (padre) { try { padre.postMessage(evento); } catch (_) { /* ventana cerrandose */ } }
}

// Dentro de la app de bandeja este motor corre como "utilityProcess" de
// Electron (process.type = 'utility'). pdfjs (lectura de PDF y pdf-to-img) ve
// eso, cree que esta en un navegador y falla ("document is not defined",
// "No GlobalWorkerOptions.workerSrc"), asi que ningun PDF se guardaba. Se le
// oculta process.type para que funcione como en Node.
if (process.type === 'utility') {
  try { Object.defineProperty(process, 'type', { value: undefined, configurable: true, writable: true }); } catch (_) { /* nada */ }
}

// ---------------------------------------------------------------------
// Log a consola y a archivo (uno por dia)
// ---------------------------------------------------------------------
fs.mkdirSync(DIR_LOGS, { recursive: true });
function log(...partes) {
  const ahora = new Date();
  const linea = '[' + ahora.toLocaleString('es-AR', { hour12: false }) + '] ' + partes.join(' ');
  console.log(linea);
  avisar({ tipo: 'log', linea });
  try {
    const dia = ahora.toISOString().slice(0, 10);
    fs.appendFileSync(path.join(DIR_LOGS, dia + '.log'), linea + '\n');
  } catch (_) { /* el log nunca debe tirar abajo el programa */ }
}

// ---------------------------------------------------------------------
// Firebase
// ---------------------------------------------------------------------
if (!fs.existsSync(ARCHIVO_CLAVE)) {
  log('FALTA la clave de Firebase: guardala como', ARCHIVO_CLAVE);
  log('Ver LEEME.md, paso 5.');
  avisar({ tipo: 'falta-clave' });
  setTimeout(() => process.exit(2), 300);
  return;
}
if (!CFG.DATABASE_URL || CFG.DATABASE_URL.includes('PEGAR-ACA')) {
  log('FALTA la URL de la base: completá DATABASE_URL en ajustes.js (LEEME.md, paso 6).');
  process.exit(2);
}
if (!CFG.NODOS || !CFG.NODOS[CFG.NODO]) {
  log('La línea apunta al nodo "' + CFG.NODO + '", que no existe (ver NODOS en ajustes.js). Revisá los datos de la línea.');
  avisar({ tipo: 'clave-mala', motivo: 'nodo "' + CFG.NODO + '" desconocido' });
  setTimeout(() => process.exit(2), 300);
  return;
}
// Todas las lineas van en el mismo proyecto; cada una en lineas/<nodo>/.
// "db" es un envoltorio: db.ref('chats/...') es lineas/<nodo>/chats/...
// y db.ref() es lineas/<nodo>. Asi el resto del programa no cambia.
const RAIZ = 'lineas/' + CFG.NODO;
let base;
let db;
try {
  base = getDatabase(initializeApp({
    credential: cert(JSON.parse(fs.readFileSync(ARCHIVO_CLAVE, 'utf8'))),
    databaseURL: CFG.DATABASE_URL
  }));
  db = { ref: (ruta) => base.ref(ruta ? RAIZ + '/' + ruta : RAIZ) };
} catch (e) {
  const motivo = e && e.message ? e.message : String(e);
  log('La clave de Firebase o la dirección de la base no sirven (' + motivo + '). Revisá los datos de la línea.');
  avisar({ tipo: 'clave-mala', motivo });
  setTimeout(() => process.exit(2), 300);
  return;
}

// RTDB acepta updates con muchas rutas, pero conviene no mandar miles juntas
async function escribir(rutas) {
  const claves = Object.keys(rutas);
  for (let i = 0; i < claves.length; i += 400) {
    const parte = {};
    for (const k of claves.slice(i, i + 400)) parte[k] = rutas[k];
    await db.ref().update(parte);
  }
}

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
function claveTelefono(numero) {
  let d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.slice(1);
  return d.length >= 8 ? d.slice(-10) : '';
}

// RTDB no acepta . # $ [ ] / en las claves
function claveSegura(s) {
  return String(s).replace(/[.#$[\]/]/g, '_');
}

// "5491112345678:3@s.whatsapp.net" -> "5491112345678"
function usuarioDeJid(jid) {
  return String(jid || '').split('@')[0].split(':')[0];
}

function aNumero(ts) {
  if (ts == null) return 0;
  if (typeof ts === 'object' && typeof ts.toNumber === 'function') return ts.toNumber();
  return Number(ts) || 0;
}

// WhatsApp a veces identifica al contacto con un id interno (@lid) en vez del
// telefono. Las equivalencias que va mandando se guardan en lids.json para
// no perderlas entre reinicios.
let lids = {};
try { lids = JSON.parse(fs.readFileSync(ARCHIVO_LIDS, 'utf8')); } catch (_) { lids = {}; }
let lidsPendientes = false;
function anotarLid(lid, pn) {
  if (!lid || !pn) return;
  const l = usuarioDeJid(lid);
  const p = usuarioDeJid(pn);
  if (!l || !p || lids[l] === p) return;
  lids[l] = p;
  lidsPendientes = true;
}
setInterval(() => {
  if (!lidsPendientes) return;
  lidsPendientes = false;
  try { fs.writeFileSync(ARCHIVO_LIDS, JSON.stringify(lids)); } catch (e) { log('No se pudo guardar lids.json:', e.message); }
}, 15000);

// ---------------------------------------------------------------------
// Cotizaciones y comprobantes
// ---------------------------------------------------------------------
// Mis mensajes con esto en el texto son cotizaciones y se guardan
const ES_COTIZACION = /subtotal\s*\$/i;

// En las lineas de cobros, la "cotizacion" es mi mensaje que trae la palabra
// "alias" (el que le pasa al cliente los datos para transferir). Los alias
// en si rotan todo el tiempo, asi que no se comparan: alcanza con la palabra,
// sin importar mayusculas ni tildes ("Alias:", "ALIAS", "alias ->"...).
function sinTildes(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
const RE_ALIAS = /(?:^|[^a-z0-9])alias(?![a-z0-9])/;

// Si el texto es la marca de esta linea: cotizacion (envios) o alias (cobros)
function esMarca(tx) {
  if (COBROS) return RE_ALIAS.test(sinTildes(tx));
  return ES_COTIZACION.test(String(tx || ''));
}

function esCotizacion(v) {
  return !!(v && (v.cot || (v.yo && esMarca(v.tx))));
}

// "375.320" | "1.275.598,00" | "213000" -> numero (formato argentino)
function numeroAR(s) {
  const x = String(s || '').replace(/\s/g, '');
  if (!x) return 0;
  const partes = x.split(',');
  const n = Number(partes[0].replace(/\./g, '') + (partes[1] ? '.' + partes[1] : ''));
  return Number.isFinite(n) ? n : 0;
}

// De mi cotizacion: el total ("- Total $ 375.320", o el subtotal si no hay
// total) y el codigo de pedido que agrega pedidosv2 ("- Pedido: VTeQd1").
const RE_TOTAL_COT = /(?:^|[^a-z])total\s*\$\s*([\d.]+(?:,\d{1,2})?)/i;
const RE_SUBTOTAL_COT = /subtotal\s*\$\s*([\d.]+(?:,\d{1,2})?)/i;
const RE_PEDIDO_COT = /pedido\s*(?:n[°º.o]?\s*)?:\s*#?\s*([A-Za-z0-9_-]{6})(?![A-Za-z0-9_-])/i;
function datosCotizacion(tx) {
  const d = {};
  if (COBROS) {
    let mayor = 0;
    for (const m of String(tx || '').matchAll(/\$\s*([\d.]+(?:,\d{1,2})?)/g)) mayor = Math.max(mayor, numeroAR(m[1]));
    if (mayor) d.cotTotal = Math.round(mayor);
  }
  const total = RE_TOTAL_COT.exec(tx) || RE_SUBTOTAL_COT.exec(tx);
  if (total && numeroAR(total[1])) d.cotTotal = Math.round(numeroAR(total[1]));   // "Total $" manda
  const pedido = RE_PEDIDO_COT.exec(tx);
  if (pedido) d.cotPedido = pedido[1];
  return d;
}

// Importe de un comprobante leido con OCR: el mayor monto con "$" (o con
// "s", que es como a veces se lee el "$"). 0 si no se encuentra.
function montoDeComprobante(texto) {
  const tx = String(texto || '');
  const leer = (re) => {
    let max = 0;
    for (const m of tx.matchAll(re)) {
      const n = Math.round(numeroAR(m[1]));
      if (n >= 100 && n < 100000000 && n > max) max = n;
    }
    return max;
  };
  return leer(/(?:\$|\bars\b)\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{3,9}(?:,\d{1,2})?)/gi) ||
    leer(/(?:^|\s)s\s?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)/gim);
}

// Palabras que aparecen en los comprobantes de pago o transferencia.
// Se comparan en minusculas y sin tildes. Para sumar un banco o billetera,
// agregarlo a BANCOS.
// Propias de una transferencia: sin al menos una de estas (o un banco), no
// es un comprobante de pago.
const PALABRAS_PAGO = [
  'transferencia', 'transferiste', 'transferido', 'transferir', 'enviaste',
  'pagaste', 'cbu', 'cvu', 'alias', 'operacion', 'transaccion',
  'cuenta destino', 'cuenta origen', 'codigo de identificacion', 'acreditado', 'acreditada',
  'comprobante de pago', 'n° de control', 'id de la operacion'
];
// Aparecen en comprobantes, pero tambien en remitos, facturas, etc.: solo suman
const PALABRAS_APOYO = [
  'comprobante', 'destinatario', 'destino', 'origen', 'titular', 'importe',
  'monto', 'motivo', 'concepto', 'cuit', 'cuil', 'referencia', 'debito'
];
// Remitos de envio, guias, facturas: no son pagos
const PALABRAS_NO_PAGO = [
  'remito', 'guia', 'encomienda', 'remitente', 'flete', 'via cargo', 'viacargo',
  'andreani', 'correo argentino', 'oca', 'credifin', 'cruz del sur', 'factura',
  'flecha carga', 'flechabus', 'despacho', 'comprobante de envio',
  'sub total neto', 'iva insc', 'condiciones de venta', 'presupuesto'
];
const BANCOS = [
  'mercado pago', 'mercadopago', 'galicia', 'santander', 'bbva', 'frances',
  'macro', 'banco nacion', 'bna', 'banco provincia', 'cuenta dni', 'brubank',
  'uala', 'naranja x', 'personal pay', 'lemon', 'hsbc', 'icbc',
  'credicoop', 'supervielle', 'patagonia', 'banco ciudad', 'hipotecario',
  'comafi', 'itau', 'prex', 'openbank', 'reba', 'bancor', 'banco del sol'
];
const ALIAS_PROPIO = /trade\s*\.?\s*king/;   // ALIAS: TRADE.KING.PESOS
const HAY_MONTO = /(\$|ars)\s?\d/;

function normalizar(texto) {
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function contiene(texto, palabra) {
  const p = palabra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + p + '(?![a-z])', 'i').test(texto);
}

// Remitos y comprobantes de envio (los que mando yo): empresas de transporte
// y palabras de un remito.
const EMPRESAS_ENVIO = [
  'via cargo', 'viacargo', 'flecha carga', 'flechacarga', 'flecha bus', 'flechabus',
  'andreani', 'correo argentino', 'oca', 'credifin', 'cruz del sur', 'integral pack',
  'expreso', 'mercado envios', 'e-pick', 'urbano express', 'el practico'
];
const PALABRAS_REMITO = [
  'remito', 'guia', 'encomienda', 'despacho', 'despachado', 'comprobante de envio',
  'numero de envio', 'nro de envio', 'seguimiento', 'remitente', 'destinatario',
  'bultos', 'bulto', 'flete', 'contrareembolso', 'reembolso', 'sucursal destino',
  'sucursal origen', 'domicilio', 'localidad', 'peso', 'kg'
];

// Imagen mia: ¿es un remito o comprobante de envio?
function esRemito(textoCrudo) {
  const tx = normalizar(textoCrudo);
  if (tx.replace(/\s/g, '').length < 8) return false;
  const empresa = EMPRESAS_ENVIO.some(e => contiene(tx, e));
  const palabras = PALABRAS_REMITO.filter(p => contiene(tx, p)).length;
  return (empresa && palabras >= 1) || palabras >= 3;
}

// Si cambian las reglas de abajo, subir este numero: la limpieza vuelve a
// revisar las imagenes guardadas con las reglas nuevas.
const VERSION_REGLAS = 5;   // 4: ademas se guarda el importe (monto) de cada comprobante
                            // 5: OCR en modo automatico (leia mal el importe grande)

// 'si' | 'duda' | 'no'. Ante la duda se guarda: mejor una imagen de mas que
// perder un comprobante.
function clasificarComprobante(textoCrudo) {
  const tx = normalizar(textoCrudo);
  if (tx.replace(/\s/g, '').length < 8) return 'no';
  if (ALIAS_PROPIO.test(tx)) return 'si';
  let pago = PALABRAS_PAGO.filter(p => contiene(tx, p)).length;
  if (BANCOS.some(b => contiene(tx, b))) pago++;
  const apoyo = PALABRAS_APOYO.filter(p => contiene(tx, p)).length;
  const noPago = PALABRAS_NO_PAGO.some(p => contiene(tx, p));
  const monto = HAY_MONTO.test(tx);
  if (pago >= 2 && (!noPago || pago >= 3)) return 'si';
  if (noPago) return 'no';
  // Una sola señal de pago: tiene que haber un monto ($ 123) para tenerla en cuenta
  if (pago >= 1 && monto) return apoyo >= 1 ? 'si' : 'duda';
  return 'no';
}

// Imagenes del cliente que no eran comprobantes: se anotan para no volver a
// bajarlas si WhatsApp reenvia el historial. { id: t }
let descartados = {};
try { descartados = JSON.parse(fs.readFileSync(ARCHIVO_DESCARTADOS, 'utf8')); } catch (_) { descartados = {}; }
let descartadosPendientes = false;
function anotarDescartado(id, t) {
  descartados[id] = t;
  descartadosPendientes = true;
}
setInterval(() => {
  if (!descartadosPendientes) return;
  descartadosPendientes = false;
  const corte = Date.now() - CFG.DIAS_FOTOS * 86400000;
  for (const id of Object.keys(descartados)) if (descartados[id] < corte) delete descartados[id];
  try { fs.writeFileSync(ARCHIVO_DESCARTADOS, JSON.stringify(descartados)); } catch (e) { log('No se pudo guardar descartados.json:', e.message); }
}, 15000);

// Lector de texto de imagenes (OCR). Un solo lector, que se crea la primera
// vez que hace falta. El idioma (español) se baja una vez y queda en DIR/ocr.
let lectorOcr = null;
function obtenerLector() {
  if (!lectorOcr) {
    lectorOcr = (async () => {
      const { createWorker } = require('tesseract.js');
      fs.mkdirSync(DIR_OCR, { recursive: true });
      const lector = await createWorker('spa', 1, { cachePath: DIR_OCR, logger: () => {}, errorHandler: () => {} });
      // Modo automatico (3): busca primero los bloques de texto. El modo que
      // trae tesseract.js (6, un solo bloque parejo) a veces se salteaba la
      // linea del importe, que en los comprobantes va en letra mucho mas grande.
      await lector.setParameters({ tessedit_pageseg_mode: '3' });
      return lector;
    })().catch(e => { lectorOcr = null; throw e; });
  }
  return lectorOcr;
}

// Texto de una imagen, o null si no se pudo leer (en ese caso se guarda
// como dudosa). Se pasa a gris y se agranda para leer mejor; las capturas
// en modo oscuro (letras claras sobre fondo negro) se invierten.
let avisoOcr = false;
async function textoDeImagen(buffer) {
  try {
    let gris = await sharp(buffer).rotate().flatten({ background: '#ffffff' })
      .resize({ width: 1400, height: 2600, fit: 'inside' }).grayscale().normalise().png().toBuffer();
    const { channels } = await sharp(gris).stats();
    if (channels[0] && channels[0].mean < 110) gris = await sharp(gris).negate({ alpha: false }).png().toBuffer();
    const lector = await obtenerLector();
    const { data } = await lector.recognize(gris);
    return String((data && data.text) || '');
  } catch (e) {
    if (!avisoOcr) { avisoOcr = true; log('No se pudo leer el texto de una imagen (se guarda como dudosa):', e && e.message ? e.message : e); }
    return null;
  }
}

// Texto de la primera pagina de un PDF ('' si no tiene, ej. un escaneo)
let pdfjs = null;
async function textoDePdf(buffer) {
  try {
    if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
    try {
      const pagina = await doc.getPage(1);
      const contenido = await pagina.getTextContent();
      return contenido.items.map(i => i.str || '').join(' ');
    } finally { try { await doc.destroy(); } catch (_) { /* nada */ } }
  } catch (_) { return ''; }
}

// ---------------------------------------------------------------------
// Programa principal (Baileys se carga con import porque es un modulo ES)
// ---------------------------------------------------------------------
(async () => {
  // El nodo de la linea es de un solo numero: si ya lo usa otro (por ejemplo,
  // otra PC configurada con la misma linea y otro telefono), no se arranca,
  // para no mezclar datos. WAS_REEMPLAZAR=1 lo toma igual (lo pide la ventana
  // cuando el cambio de numero es a proposito).
  try {
    const info = (await db.ref('info').once('value')).val() || {};
    if (info.numero && info.numero !== CFG.NUMERO_ESPERADO && process.env.WAS_REEMPLAZAR !== '1') {
      log('La línea "' + CFG.NODO + '" ya la usa el número ' + info.numero + (info.pc ? ' (PC ' + info.pc + ')' : '') +
        '. Esta PC tiene cargado el ' + CFG.NUMERO_ESPERADO + '. No se arranca para no mezclar datos.');
      avisar({ tipo: 'nodo-ocupado', numero: info.numero, pc: info.pc || '' });
      setTimeout(() => process.exit(4), 300);
      return;
    }
    // update y no set: info/estado se lee mas abajo para no perder el ultimo
    // mensaje ni la ultima recuperacion
    await db.ref('info').update({
      numero: CFG.NUMERO_ESPERADO, nombre: CFG.NOMBRE_LINEA || CFG.NODO, modo: CFG.MODO,
      pc: require('os').hostname(), t: Date.now()
    });
  } catch (e) {
    log('No se pudo revisar el nodo de la línea (' + (e && e.message ? e.message : e) + '). Se sigue igual.');
  }

  const B = await import('baileys');
  const makeWASocket = B.default;
  const { BufferJSON, initAuthCreds, fetchLatestBaileysVersion, fetchLatestWaWebVersion, Browsers, DisconnectReason,
    normalizeMessageContent, getContentType, isLidUser, isPnUser, proto, downloadMediaMessage } = B;
  const TIPO_REVOCAR = proto.Message.ProtocolMessage.Type.REVOKE;
  const TIPO_EDITAR = proto.Message.ProtocolMessage.Type.MESSAGE_EDIT;
  const TIPO_INDESCIFRABLE = proto.WebMessageInfo.StubType.CIPHERTEXT;

  let sock = null;
  let conectado = false;
  let deteniendo = false;

  // -------------------------------------------------------------------
  // Sesion de WhatsApp en disco (carpeta "sesion"), a prueba de cortes.
  // La de Baileys (useMultiFileAuthState) escribe cada archivo encima del
  // anterior: si el programa se cierra de golpe a mitad de una escritura
  // (actualizacion, reinicio, PC que se apaga) el archivo queda cortado,
  // Baileys lo lee como "no existe" sin avisar y desde ahi no puede
  // descifrar los mensajes: WhatsApp figura conectado pero no entra nada,
  // y la unica salida era desvincular y volver a escanear el QR.
  // Esta version escribe en un archivo aparte y recien al terminar lo pone
  // en su lugar (rename): el archivo queda completo, el viejo o el nuevo.
  // Ademas lleva la cuenta de lo que se esta escribiendo, para cerrar con
  // calma (esperarEscrituras), y avisa en el log si encuentra uno roto.
  // -------------------------------------------------------------------
  const escrituras = new Set();
  const colas = new Map();   // una escritura a la vez por archivo, en orden
  function enCola(archivo, tarea) {
    const previa = colas.get(archivo) || Promise.resolve();
    const esta = previa.then(tarea, tarea);
    const fin = esta.catch(e => log('No se pudo guardar la sesión (' + path.basename(archivo) + '):', e && e.message ? e.message : e))
      .finally(() => { escrituras.delete(fin); if (colas.get(archivo) === fin) colas.delete(archivo); });
    escrituras.add(fin);
    colas.set(archivo, fin);
    return fin;
  }
  function esperarEscrituras(ms) {
    return Promise.race([Promise.all([...escrituras]), new Promise(r => setTimeout(r, ms))]);
  }
  // En Windows el antivirus o una lectura en curso pueden tener tomado el
  // archivo un instante (EPERM, EBUSY, EACCES). Se reintenta: si se perdiera
  // esa escritura, la sesion quedaria con una clave vieja.
  async function conReintentos(tarea) {
    for (let intento = 0; ; intento++) {
      try { return await tarea(); } catch (e) {
        if (intento >= 8 || !['EPERM', 'EBUSY', 'EACCES', 'EMFILE'].includes(e && e.code)) throw e;
        await new Promise(r => setTimeout(r, 25 * 2 ** intento));
      }
    }
  }
  const DIAS_SECRETOS = 3;
  async function sesionSegura(carpeta) {
    await fs.promises.mkdir(carpeta, { recursive: true });
    const nombre = (f) => path.join(carpeta, String(f).replace(/[\\/]/g, '__').replace(/:/g, '-'));
    const guardar = (datos, f) => {
      const archivo = nombre(f);
      return enCola(archivo, async () => {
        const tmp = archivo + '.tmp';
        const texto = JSON.stringify(datos, BufferJSON.replacer);
        await conReintentos(() => fs.promises.writeFile(tmp, texto));
        await conReintentos(() => fs.promises.rename(tmp, archivo));
      });
    };
    const borrar = (f) => {
      const archivo = nombre(f);
      return enCola(archivo, () => conReintentos(() => fs.promises.unlink(archivo)).catch(e => { if (e.code !== 'ENOENT') throw e; }));
    };
    const leer = async (f) => {
      const archivo = nombre(f);
      await (colas.get(archivo) || Promise.resolve());
      let texto;
      try { texto = await conReintentos(() => fs.promises.readFile(archivo, 'utf8')); } catch (e) {
        if (e.code === 'ENOENT') return null;   // no existe
        throw e;                                // existe pero no se pudo leer: no es lo mismo
      }
      try { return JSON.parse(texto, BufferJSON.reviver); } catch (_) {
        log('ATENCIÓN: archivo de sesión dañado (' + f + '). Si WhatsApp deja de recibir mensajes, desvinculá y volvé a escanear el QR.');
        return null;
      }
    };
    // Se descartan los restos de una escritura cortada y los "secretos" viejos
    // de mensajes (Baileys 7.2 guarda un archivo por mensaje, para leer las
    // ediciones, y no los borra nunca).
    try {
      const corte = Date.now() - DIAS_SECRETOS * 86400000;
      for (const f of await fs.promises.readdir(carpeta)) {
        const ruta = path.join(carpeta, f);
        if (colas.has(ruta) || colas.has(ruta.replace(/\.tmp$/, ''))) continue;   // se esta escribiendo ahora
        const viejo = f.startsWith('message-secret-') && (await fs.promises.stat(ruta)).mtimeMs < corte;
        if (viejo || f.endsWith('.tmp')) await fs.promises.unlink(ruta).catch(() => {});
      }
    } catch (_) { /* nada */ }
    const creds = (await leer('creds.json')) || initAuthCreds();
    return {
      state: {
        creds,
        keys: {
          get: async (tipo, ids) => {
            const datos = {};
            await Promise.all(ids.map(async (id) => {
              let v = await leer(tipo + '-' + id + '.json');
              if (tipo === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
              datos[id] = v;
            }));
            return datos;
          },
          set: async (datos) => {
            const tareas = [];
            for (const tipo in datos) {
              for (const id in datos[tipo]) {
                const v = datos[tipo][id];
                const f = tipo + '-' + id + '.json';
                tareas.push(v ? guardar(v, f) : borrar(f));
              }
            }
            await Promise.all(tareas);
          }
        }
      },
      saveCreds: () => guardar(creds, 'creds.json')
    };
  }

  // Errores internos de Baileys (antes se descartaban todos): van al log,
  // como mucho 30 por hora para no llenarlo. Sirven para saber por que
  // WhatsApp dejo de entregar mensajes si vuelve a pasar.
  let erroresHora = 0;
  setInterval(() => { erroresHora = 0; }, 3600000);
  const registroBaileys = pino({ level: 'error' }, {
    write(linea) {
      if (++erroresHora > 30) return;
      let texto = linea;
      try {
        const o = JSON.parse(linea);
        texto = (o.msg || '') + (o.err && o.err.message ? ' · ' + o.err.message : '') + (o.trace ? ' · ' + String(o.trace).split('\n')[0] : '');
      } catch (_) { /* va tal cual */ }
      log('[WhatsApp] ' + String(texto).trim().slice(0, 300));
    }
  });

  // Estado de la conexion para pedidosv2 (aviso "WhatsApp sin conectar"):
  //   info/estado = { con, qr, desde, t, ult }
  // con: WhatsApp conectado; qr: esperando que se escanee el QR; desde: cuando
  // se conecto o se desconecto (los cortos con QR que se repite no lo
  // reinician); t: ultimo latido. Se escribe al cambiar y cada 5 minutos (si
  // t queda viejo, el programa esta cerrado o la PC apagada). ult: ultima vez
  // que WhatsApp entrego algun mensaje (conectado pero con ult viejo = la
  // conexion esta "sorda": figura bien pero no llega nada).
  let estadoWa = { con: false, qr: false, desde: Date.now() };
  // v: version instalada. pend: avisos que WhatsApp tenia guardados en la
  // ultima conexion. rec: ultima recuperacion automatica { t, motivo, accion }.
  // ctl: esta version acepta el manejo a distancia. alias: esta linea manda
  // el alias desde la caja (sin esto el Historial no muestra el boton).
  // Sirven para saber desde
  // afuera como viene la PC del local.
  let ultMensaje = 0;
  let pendientesWa = null;
  let recuperacion = null;
  let versionApp = '';
  try { versionApp = require('./package.json').version || ''; } catch (_) { /* nada */ }
  function anotarEstado(cambio) {
    if (cambio) {
      const nuevo = Object.assign({}, estadoWa, cambio);
      if (nuevo.con === estadoWa.con && nuevo.qr === estadoWa.qr) return;   // sin cambios: espera al latido
      if (nuevo.con !== estadoWa.con) nuevo.desde = Date.now();
      estadoWa = nuevo;
    }
    return db.ref('info/estado').set(Object.assign({}, estadoWa, {
      t: Date.now(), ult: ultMensaje || null, v: versionApp || null, pend: pendientesWa, rec: recuperacion, ctl: true, alias: COBROS || null
    }))
      .catch(e => log('No se pudo anotar el estado de la conexión:', e && e.message ? e.message : e));
  }
  // ult arranca con el ultimo valor guardado, asi un reinicio no lo "rejuvenece"
  try {
    const previo = (await db.ref('info/estado').once('value')).val() || {};
    ultMensaje = Number(previo.ult) || 0;
    recuperacion = previo.rec || null;
  } catch (_) { /* arranca en 0 */ }
  anotarEstado();
  setInterval(() => anotarEstado(), 5 * 60000);

  // -------------------------------------------------------------------
  // Vigilante: WhatsApp puede figurar conectado y no entregar nada ("sordo").
  // Pasaba con Baileys 7.0.0-rc14: no confirmaba los estados de los contactos
  // y pedia solo los primeros 100 avisos pendientes, asi que WhatsApp retenia
  // el resto, incluidos los mensajes nuevos, hasta volver a escanear el QR
  // (issue 2954 de Baileys, corregido en la 7.2.0). Por si vuelve a trabarse
  // por otro motivo, cada minuto se revisa si:
  //   - quedo a medias la entrega de lo pendiente al conectar
  //   - entran mensajes pero el programa no los procesa
  //   - no llega absolutamente nada (ni mensajes ni acuses de recibo)
  //   - hace rato que no se logra conectar
  // Primero se reconecta; si con eso no se arregla, se cierra el motor y la
  // app lo vuelve a abrir limpio a los 15 segundos. La sesion se conserva: no
  // hay que escanear nada, y lo que quedo pendiente entra al reconectar.
  // -------------------------------------------------------------------
  const MIN = 60000;
  const VIG = {
    cadaMs: MIN,
    atascoMs: 3 * MIN,            // pendientes sin terminar de llegar
    sinProcesarMs: 5 * MIN,       // mensajes recibidos que no salen
    silencioMs: 30 * MIN,         // sin nada, en horario de trabajo
    silencioLargoMs: 2 * 60 * MIN,   // sin nada, de noche o domingo
    sinConexionMs: 10 * MIN,
    entreIntentosMs: 15 * MIN     // como mucho una recuperacion cada tanto
  };
  const vig = { abierta: 0, ultQr: 0, ultServidor: 0, pendientesListos: false, sinProcesar: 0, reconexiones: 0 };
  let recuperando = false;
  function enHorario(ahora) {
    const d = new Date(ahora);
    return d.getDay() !== 0 && d.getHours() >= 9 && d.getHours() < 20;
  }
  function motivoDeTraba(ahora) {
    if (estadoWa.qr) return '';   // falta escanear el QR: no es una traba
    if (!conectado) {
      return ahora - Math.max(estadoWa.desde, inicioMotor, vig.ultQr) > VIG.sinConexionMs ? 'no se logra conectar' : '';
    }
    const ultimo = Math.max(vig.ultServidor, vig.abierta);
    if (pendientesWa && !vig.pendientesListos && ahora - ultimo > VIG.atascoMs) return 'WhatsApp no terminó de entregar lo pendiente';
    if (vig.sinProcesar && ahora - vig.sinProcesar > VIG.sinProcesarMs) return 'entran mensajes pero no se procesan';
    if (ahora - ultimo > (enHorario(ahora) ? VIG.silencioMs : VIG.silencioLargoMs)) return 'no llega nada de WhatsApp';
    return '';
  }
  const inicioMotor = Date.now();
  async function vigilar() {
    if (recuperando || deteniendo) return;
    const ahora = Date.now();
    if (recuperacion && Math.abs(ahora - recuperacion.t) < VIG.entreIntentosMs) return;
    const motivo = motivoDeTraba(ahora);
    if (!motivo) return;
    recuperando = true;
    try {
      // Sin conexion ya se esta reintentando: directamente se reinicia
      const reiniciar = !conectado || vig.reconexiones >= 1;
      recuperacion = { t: ahora, motivo, accion: reiniciar ? 'reinicio' : 'reconexion' };
      log('ATENCIÓN: ' + motivo + '. ' + (reiniciar ? 'Se reinicia el programa solo.' : 'Se reconecta solo.'));
      if (reiniciar) {
        anotarEstado();
        await cerrarConCalma(5);
      } else {
        vig.reconexiones++;
        await Promise.race([sock.end(new Error('reconexion del vigilante')), new Promise(r => setTimeout(r, 10000))]);
      }
    } catch (e) {
      log('Vigilante:', e && e.message ? e.message : e);
    } finally { recuperando = false; }
  }
  setInterval(vigilar, VIG.cadaMs);

  // Cierra la conexion, termina de guardar la sesion y sale. Con
  // borrarSesion, ademas olvida la vinculacion: al volver pide el QR.
  async function cerrarConCalma(codigo, borrarSesion) {
    deteniendo = true;
    try { if (sock) sock.ev.removeAllListeners('connection.update'); } catch (_) { /* nada */ }
    try { if (sock) Promise.resolve(sock.end(undefined)).catch(() => {}); } catch (_) { /* nada */ }
    await esperarEscrituras(3000);
    if (borrarSesion) { try { fs.rmSync(DIR_SESION, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { log('No se pudo borrar la sesión:', e.message); } }
    process.exit(codigo);
  }

  // -------------------------------------------------------------------
  // Manejo a distancia desde pedidosv2 (solo el administrador: las reglas de
  // la base exigen que su usuario figure en admins/<uid>).
  //   control/pedido  { tipo, id, t, por }  lo escribe pedidosv2
  //       'reiniciar'    reinicia el programa; la vinculacion se conserva
  //       'desvincular'  olvida la vinculacion y muestra un QR nuevo
  //       'codigo'       pide el codigo de 8 letras, para vincular sin
  //                      camara (cuando pedidosv2 se usa en ese mismo celular)
  //   control/mirando t      la ventana esta abierta (se renueva cada 30 s)
  //   control/qr      { img, t }      lo escribe este programa, solo mientras
  //   control/codigo  { codigo, t }   hacen falta; despues se borran
  //   control/res     { id, tipo, ok, msg, t }  como salio el ultimo pedido
  // -------------------------------------------------------------------
  const CTL_MIRANDO_MS = 75000;
  const CTL_PEDIDO_MS = 2 * 60000;   // un pedido mas viejo ya no se cumple
  const ctl = { mirandoHasta: 0, qrImg: '', qrPublicado: false, ocupado: false, modoCodigo: false, codigoPedido: false, idCodigo: '', apuro: false };
  const refCtl = (ruta) => db.ref('control/' + ruta);
  const fallaCtl = (e) => log('Manejo a distancia:', e && e.message ? e.message : e);
  let desfaseHora = 0;   // la hora de la PC puede estar corrida: se usa la de Firebase
  base.ref('.info/serverTimeOffset').on('value', s => { desfaseHora = Number(s.val()) || 0; });
  const horaServidor = () => Date.now() + desfaseHora;

  function mostrarQr() {
    if (!ctl.qrImg || ctl.modoCodigo || horaServidor() > ctl.mirandoHasta) return;
    ctl.qrPublicado = true;
    refCtl('qr').set({ img: ctl.qrImg, t: horaServidor() }).catch(fallaCtl);
  }
  function quitarQr() {
    if (!ctl.qrPublicado) return;
    ctl.qrPublicado = false;
    refCtl('qr').remove().catch(fallaCtl);
  }
  function responder(id, tipo, ok, msg) {
    return refCtl('res').set({ id: String(id || ''), tipo, ok, msg: msg || null, t: horaServidor() }).catch(fallaCtl);
  }

  // Cada QR nuevo. En modo codigo, con el primero ya se puede pedir el codigo.
  async function ctlQr(img) {
    ctl.qrImg = img;
    if (!ctl.modoCodigo) { mostrarQr(); return; }
    if (ctl.codigoPedido) return;
    ctl.codigoPedido = true;
    try {
      const codigo = await sock.requestPairingCode(CFG.NUMERO_ESPERADO);
      await refCtl('codigo').set({ codigo, t: horaServidor() });
      log('Código para vincular pedido desde pedidosv2: se muestra ahí. Vence en unos 2 minutos.');
      await responder(ctl.idCodigo, 'codigo', true);
    } catch (e) {
      log('WhatsApp no dio el código para vincular:', e && e.message ? e.message : e);
      await responder(ctl.idCodigo, 'codigo', false, 'WhatsApp no dio el código. Esperá unos minutos o usá el QR.');
      ctl.modoCodigo = false;
      ctl.apuro = true;
      sock.end(new Error('se vuelve al QR'));
    }
  }
  // Se cerro o se abrio la conexion: ese QR y ese codigo ya no sirven
  function ctlLimpiar() {
    ctl.qrImg = '';
    quitarQr();
    if (!ctl.codigoPedido) return;
    ctl.codigoPedido = false;
    ctl.modoCodigo = false;
    refCtl('codigo').remove().catch(fallaCtl);
  }

  async function cumplirPedido(p) {
    const por = String(p.por || 'alguien').slice(0, 120);
    if (p.tipo === 'reiniciar') {
      log('Reinicio pedido desde pedidosv2 por', por + '.');
      await responder(p.id, p.tipo, true);
      await cerrarConCalma(5);
    } else if (p.tipo === 'desvincular') {
      log('Desvinculación pedida desde pedidosv2 por', por + '. Al volver pide el QR.');
      await responder(p.id, p.tipo, true);
      deteniendo = true;
      try { if (sock) sock.ev.removeAllListeners('connection.update'); } catch (_) { /* nada */ }
      // Que tambien desaparezca de "Dispositivos vinculados" del celular
      if (conectado) {
        try { await Promise.race([sock.logout(), new Promise(r => setTimeout(r, 5000))]); } catch (_) { /* igual se borra la sesion */ }
      }
      await cerrarConCalma(5, true);
    } else if (p.tipo === 'codigo') {
      if (conectado) { await responder(p.id, p.tipo, false, 'WhatsApp ya está conectado.'); return; }
      if (!estadoWa.qr && !ctl.qrImg) { await responder(p.id, p.tipo, false, 'Todavía no está listo para vincular. Esperá a que aparezca el QR.'); return; }
      log('Código para vincular pedido desde pedidosv2 por', por + '.');
      await refCtl('codigo').remove();
      ctl.idCodigo = p.id;
      ctl.codigoPedido = false;
      ctl.modoCodigo = true;
      quitarQr();
      // Conexion nueva: el codigo exige presentarse como un navegador comun
      ctl.apuro = true;
      sock.end(new Error('se pasa a codigo'));
    }
  }

  for (const r of ['qr', 'codigo']) refCtl(r).remove().catch(fallaCtl);   // restos de antes
  refCtl('mirando').on('value', s => {
    ctl.mirandoHasta = s.val() ? Number(s.val()) + CTL_MIRANDO_MS : 0;
    if (ctl.mirandoHasta) mostrarQr(); else quitarQr();
  }, fallaCtl);
  setInterval(() => { if (horaServidor() > ctl.mirandoHasta) quitarQr(); }, 30000);
  refCtl('pedido').on('value', async (s) => {
    const p = s.val();
    if (!p || ctl.ocupado || deteniendo) return;
    ctl.ocupado = true;
    try {
      // Primero se borra y despues se cumple: si no, al volver de un reinicio
      // lo encontraria de nuevo y se reiniciaria sin parar.
      await refCtl('pedido').remove();
      if (horaServidor() - (Number(p.t) || 0) > CTL_PEDIDO_MS) {
        await responder(p.id, p.tipo, false, 'El pedido llegó tarde y no se hizo. Probá de nuevo.');
      } else await cumplirPedido(p);
    } catch (e) {
      fallaCtl(e);
      await responder(p.id, p.tipo, false, 'No se pudo: ' + (e && e.message ? e.message : e));
    } finally { ctl.ocupado = false; }
  }, fallaCtl);

  // Pedidos de la app de bandeja:
  //   'detener': cerrar con calma (termina de guardar la sesion y sale).
  //   'desvincular': desvincular este WhatsApp (boton "Desvincular" o
  //   "Quitar linea"). Se cierra la sesion tambien del lado del celular,
  //   asi no queda un dispositivo vinculado muerto.
  if (padre) {
    padre.on('message', async (e) => {
      const m = e && e.data;
      if (m && m.tipo === 'detener') {
        if (deteniendo) return;
        await cerrarConCalma(0);
      }
      if (!m || m.tipo !== 'desvincular') return;
      log('Desvinculando este WhatsApp...');
      try {
        if (sock) await Promise.race([sock.logout(), new Promise(r => setTimeout(r, 5000))]);
      } catch (_) { /* igual se borra la sesion */ }
      try { fs.rmSync(DIR_SESION, { recursive: true, force: true }); } catch (_) { /* la borra la app */ }
      process.exit(0);
    });
  }

  function esChatIndividual(jid) {
    return !!(isPnUser(jid) || isLidUser(jid));
  }

  async function telefonoDeChat(key) {
    const jid = key.remoteJid;
    if (isPnUser(jid)) return usuarioDeJid(jid);
    if (!isLidUser(jid)) return '';
    if (key.remoteJidAlt && isPnUser(key.remoteJidAlt)) {
      anotarLid(jid, key.remoteJidAlt);
      return usuarioDeJid(key.remoteJidAlt);
    }
    const guardado = lids[usuarioDeJid(jid)];
    if (guardado) return guardado;
    try {
      const pn = sock && sock.signalRepository && sock.signalRepository.lidMapping
        ? await sock.signalRepository.lidMapping.getPNForLID(jid) : null;
      if (pn) { anotarLid(jid, pn); return usuarioDeJid(pn); }
    } catch (_) { /* sin telefono: se descarta */ }
    return '';
  }

  // Texto legible de un mensaje, o '' si no es parte de la conversacion
  function textoDe(contenido) {
    const tipo = contenido ? getContentType(contenido) : '';
    if (!tipo) return { tipo: '', tx: '' };
    const m = contenido[tipo] || {};
    const pie = (etiqueta, texto) => (texto ? etiqueta + ' · ' + texto : etiqueta);
    switch (tipo) {
      case 'conversation': return { tipo: 'texto', tx: String(contenido.conversation || '') };
      case 'extendedTextMessage': return { tipo: 'texto', tx: String(m.text || '') };
      case 'imageMessage': return { tipo: 'foto', tx: pie('📷 Foto', m.caption) };
      case 'videoMessage': return { tipo: 'video', tx: pie(m.gifPlayback ? '🎞️ GIF' : '🎥 Video', m.caption) };
      case 'ptvMessage': return { tipo: 'video', tx: '🎥 Video' };
      case 'audioMessage': return { tipo: 'audio', tx: '🎤 Audio' };
      case 'documentMessage':
        return { tipo: 'documento', tx: pie('📄 Documento' + (m.fileName ? ' (' + m.fileName + ')' : ''), m.caption) };
      case 'stickerMessage': return { tipo: 'sticker', tx: '💟 Sticker' };
      case 'locationMessage':
      case 'liveLocationMessage': return { tipo: 'ubicacion', tx: pie('📍 Ubicación', m.name || m.address) };
      case 'contactMessage':
      case 'contactsArrayMessage': return { tipo: 'contacto', tx: pie('👤 Contacto', m.displayName) };
      case 'pollCreationMessage':
      case 'pollCreationMessageV2':
      case 'pollCreationMessageV3': return { tipo: 'encuesta', tx: pie('📊 Encuesta', m.name) };
      case 'orderMessage': return { tipo: 'pedido', tx: '🛒 Pedido del catálogo' };
      case 'productMessage': return { tipo: 'producto', tx: pie('🛍️ Producto', m.product && m.product.title) };
      case 'buttonsResponseMessage': return { tipo: 'texto', tx: String(m.selectedDisplayText || '') };
      case 'listResponseMessage': return { tipo: 'texto', tx: String(m.title || '') };
      case 'templateButtonReplyMessage': return { tipo: 'texto', tx: String(m.selectedDisplayText || '') };
      default: return { tipo: '', tx: '' };
    }
  }

  // Convierte un mensaje en las rutas a escribir. Tambien atiende los avisos
  // de edicion y de "eliminado para todos" (el texto original se conserva y
  // se marca como borrado; el visor lo muestra tachado).
  async function rutasDeMensaje(msg, rutas, metas) {
    const key = msg.key || {};
    if (!key.remoteJid || !esChatIndividual(key.remoteJid) || !msg.message) return;
    const contenido = normalizeMessageContent(msg.message);
    if (!contenido) return;

    const tel = claveTelefono(await telefonoDeChat(key));
    if (!tel) return;
    const base = 'chats/' + tel;

    const prot = contenido.protocolMessage;
    if (prot) {
      const id = prot.key && prot.key.id;
      if (!id) return;
      const rutaMsg = base + '/msgs/' + claveSegura(id);
      // Si el mensaje original no esta guardado (es anterior al historial),
      // no se crea un registro suelto sin fecha ni texto.
      const existe = rutas[rutaMsg] || (await db.ref(rutaMsg + '/t').once('value')).exists();
      if (!existe) {
        // Edite un mensaje mio que no estaba guardado y ahora es una cotizacion
        if (key.fromMe && prot.type === TIPO_EDITAR && prot.editedMessage) {
          const nuevo = textoDe(normalizeMessageContent(prot.editedMessage));
          if (nuevo.tx && esMarca(nuevo.tx)) {
            const t = (aNumero(msg.messageTimestamp) || Math.floor(Date.now() / 1000)) * 1000;
            rutas[rutaMsg] = Object.assign({ t, yo: true, tipo: nuevo.tipo || 'texto', tx: nuevo.tx, cot: true, editado: true },
              datosCotizacion(nuevo.tx));
            const meta = metas[tel] || (metas[tel] = { jid: key.remoteJid, ultimo: 0 });
            if (t > meta.ultimo) meta.ultimo = t;
          }
        }
        return;
      }
      if (rutas[rutaMsg]) {
        if (prot.type === TIPO_REVOCAR) rutas[rutaMsg].borrado = true;
        else if (prot.type === TIPO_EDITAR && prot.editedMessage) {
          const nuevo = textoDe(normalizeMessageContent(prot.editedMessage));
          if (nuevo.tx) {
            rutas[rutaMsg].tx = nuevo.tx;
            rutas[rutaMsg].editado = true;
            if (esMarca(nuevo.tx)) Object.assign(rutas[rutaMsg], datosCotizacion(nuevo.tx));
          }
        }
        return;
      }
      if (prot.type === TIPO_REVOCAR) {
        rutas[rutaMsg + '/borrado'] = true;
      } else if (prot.type === TIPO_EDITAR && prot.editedMessage) {
        const nuevo = textoDe(normalizeMessageContent(prot.editedMessage));
        if (nuevo.tx) {
          rutas[rutaMsg + '/tx'] = nuevo.tx;
          rutas[rutaMsg + '/editado'] = true;
          if (esMarca(nuevo.tx)) {
            const d = datosCotizacion(nuevo.tx);
            rutas[rutaMsg + '/cotTotal'] = d.cotTotal || null;
            rutas[rutaMsg + '/cotPedido'] = d.cotPedido || null;
          }
        }
      }
      return;
    }

    const { tipo, tx } = textoDe(contenido);
    if (!tx) return;
    const t = (aNumero(msg.messageTimestamp) || Math.floor(Date.now() / 1000)) * 1000;
    const id = claveSegura(key.id);

    // Mios con "Subtotal $" (o con la palabra "alias", en las lineas de cobros): cotizaciones
    if (key.fromMe && esMarca(tx)) {
      rutas[base + '/msgs/' + id] = Object.assign({ t, yo: true, tipo, tx, cot: true }, datosCotizacion(tx));
      const meta = metas[tel] || (metas[tel] = { jid: key.remoteJid, ultimo: 0 });
      if (t > meta.ultimo) meta.ultimo = t;
      return;
    }

    // Fotos y documentos PDF o de imagen. No se escriben aca: van a la cola,
    // donde se bajan, se lee su texto y se guardan solo si son:
    //   - del cliente: un comprobante de pago (cat:'pago')
    //   - mios: un remito o comprobante de envio (cat:'remito')
    // (img:true = el visor busca la imagen en imgs/)
    if (COBROS && key.fromMe) return;   // lineas de cobros: ningun archivo mio se guarda
    const clase = claseAdjunto(contenido);
    if (!clase || t < Date.now() - CFG.DIAS_FOTOS * 86400000) return;
    const doc = contenido.documentMessage;
    encolarFoto({
      msg, tel, id, t, clase, jid: key.remoteJid, yo: !!key.fromMe,
      nombre: key.fromMe ? '' : (msg.pushName || ''),
      tipo: clase === 'foto' ? 'foto' : 'documento',
      // Sin el texto del pie de foto
      tx: clase === 'foto' ? '📷 Foto' : '📄 Documento' + (doc && doc.fileName ? ' (' + doc.fileName + ')' : '')
    });
  }

  function volcarMetas(rutas, metas) {
    for (const tel of Object.keys(metas)) {
      const m = metas[tel];
      const base = 'chats/' + tel + '/meta/';
      rutas[base + 'jid'] = m.jid;
      if (m.ultimo) rutas[base + 'ultimo'] = m.ultimo;
      if (m.nombre) rutas[base + 'nombre'] = m.nombre;
    }
  }

  async function guardarMensajes(mensajes, desde) {
    const rutas = {};
    const metas = {};
    let cuenta = 0;
    for (const msg of mensajes) {
      if (desde && aNumero(msg.messageTimestamp) * 1000 < desde) continue;
      const antes = Object.keys(rutas).length;
      try { await rutasDeMensaje(msg, rutas, metas); } catch (e) { log('Mensaje salteado:', e.message); }
      if (Object.keys(rutas).length > antes) cuenta++;
    }
    if (!cuenta) return 0;
    volcarMetas(rutas, metas);
    await escribir(rutas);
    avisar({ tipo: 'mensajes', n: cuenta });
    return cuenta;
  }

  // Si falla un intento se prueba de nuevo, cada vez mas espaciado (hasta 1 min)
  let intentos = 0;
  let versionVencida = false;
  function reconectar(ms) {
    setTimeout(() => {
      if (deteniendo) return;
      conectar().catch(e => {
        log('No se pudo iniciar la conexión:', e && e.message ? e.message : e);
        reconectar(esperaReintento());
      });
    }, ms);
  }
  function esperaReintento() { return Math.min(60000, 5000 * 2 ** Math.min(intentos++, 4)); }

  async function conectar() {
    const { state, saveCreds } = await sesionSegura(DIR_SESION);
    // Se pidio un codigo para vincular y nadie lo uso: se olvida, para no
    // intentar entrar con una cuenta que nunca se vinculo.
    if (state.creds.pairingCode && state.creds.me && !state.creds.account) {
      state.creds.me = undefined;
      state.creds.pairingCode = undefined;
      await saveCreds();
    }
    // Version de WhatsApp Web: la que recomienda Baileys; si WhatsApp la
    // rechaza por vieja (codigo 405), la que esta publicada en este momento.
    let version;
    try {
      ({ version } = await Promise.race([
        versionVencida ? fetchLatestWaWebVersion() : fetchLatestBaileysVersion(),
        new Promise((_, no) => setTimeout(() => no(new Error('demora')), 10000))
      ]));
    } catch (_) { /* usa la de la libreria */ }
    if (deteniendo) return;

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      // Es el nombre que se ve en "Dispositivos vinculados". Vinculando con
      // codigo WhatsApp solo acepta un navegador conocido.
      browser: Browsers.windows(ctl.modoCodigo ? 'Chrome' : CFG.NOMBRE_LINEA ? 'WhatsAppSync · ' + CFG.NOMBRE_LINEA : 'WhatsAppSync'),
      logger: registroBaileys,
      markOnlineOnConnect: false,   // no aparecer "en linea" ni cortar las notificaciones del celular
      syncFullHistory: false,
      generateHighQualityLinkPreview: false
    });

    sock.ev.on('creds.update', saveCreds);

    // Señales de vida para el vigilante: todo lo que entrega WhatsApp, aunque
    // despues no se guarde (grupos, estados, acuses de recibo...)
    for (const tipo of ['message', 'receipt', 'notification', 'status', 'call']) {
      sock.ws.on('CB:' + tipo, (nodo) => {
        vig.ultServidor = Date.now();
        // De un chat individual y cifrado: tiene que terminar en messages.upsert
        const de = String((nodo.attrs && nodo.attrs.from) || '');
        if (tipo === 'message' && !vig.sinProcesar && esChatIndividual(de)) vig.sinProcesar = Date.now();
      });
    }
    sock.ws.on('CB:ib,,offline_preview', (nodo) => {
      const hijo = Array.isArray(nodo.content) ? nodo.content.find(x => x.tag === 'offline_preview') : null;
      pendientesWa = Number(hijo && hijo.attrs && hijo.attrs.count) || 0;
      if (pendientesWa) log('WhatsApp tenía', pendientesWa, 'avisos pendientes. Se están recibiendo...');
    });

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr, receivedPendingNotifications }) => {
      if (receivedPendingNotifications) {
        vig.pendientesListos = true;
        if (pendientesWa) log('Pendientes de WhatsApp: recibidos todos.');
      }
      if (connection === 'connecting') { vig.pendientesListos = false; vig.sinProcesar = 0; pendientesWa = 0; }
      if (qr) {
        vig.ultQr = Date.now();   // hay conexion, solo falta escanear
        intentos = 0;
        anotarEstado({ con: false, qr: true });
        const imgQr = await QRCode.toDataURL(qr, { width: 420, margin: 2 });
        avisar({ tipo: 'qr', qr: imgQr });
        ctlQr(imgQr).catch(fallaCtl);
        log('Escaneá el QR desde el celular del', CFG.NUMERO_ESPERADO,
          '> WhatsApp > Dispositivos vinculados > Vincular un dispositivo');
        if (!padre) qrTerminal.generate(qr, { small: true });
        // El QR cambia cada ~20 s: se abre una sola pagina que se refresca sola
        try {
          const img = await QRCode.toDataURL(qr, { width: 420, margin: 2 });
          fs.writeFileSync(ARCHIVO_QR, '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="4">' +
            '<title>Vincular WhatsApp</title><body style="font-family:sans-serif;text-align:center;padding:30px">' +
            '<h2>Escaneá con el celular del ' + CFG.NUMERO_ESPERADO + '</h2>' +
            '<p>WhatsApp → ⋮ → Dispositivos vinculados → Vincular un dispositivo</p>' +
            '<img src="' + img + '"><p style="color:#888">Se actualiza sola. Cerrala cuando el celular diga que se vinculó.</p>');
          if (!qrAbierto && !padre) { exec('start "" "' + ARCHIVO_QR + '"'); qrAbierto = true; }
        } catch (e) { log('No se pudo generar el QR:', e.message); }
      }

      if (connection === 'open') {
        try { fs.unlinkSync(ARCHIVO_QR); } catch (_) { /* no habia QR */ }
        const propio = usuarioDeJid(sock.user && sock.user.id);
        if (propio !== CFG.NUMERO_ESPERADO) {
          log('ATENCIÓN: se vinculó el número', propio, 'y se esperaba', CFG.NUMERO_ESPERADO + '. Se desvincula.');
          try { await sock.logout(); } catch (_) { /* igual se borra la sesion */ }
          fs.rmSync(DIR_SESION, { recursive: true, force: true });
          process.exit(1);
        }
        log('Conectado como', propio + '. Guardando mensajes...');
        avisar({ tipo: 'conectado', numero: propio });
        conectado = true;
        ctlLimpiar();
        vig.abierta = Date.now();
        intentos = 0;
        anotarEstado({ con: true, qr: false });
        revisarEnvios();
      }

      if (connection === 'close') {
        conectado = false;
        ctlLimpiar();
        const apuro = ctl.apuro;
        ctl.apuro = false;
        // Pasando de QR a codigo (o al reves) sigue esperando que se vincule
        if (!apuro) anotarEstado({ con: false, qr: false });
        avisar({ tipo: 'desconectado' });
        const codigo = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
          ? lastDisconnect.error.output.statusCode : 0;
        if (codigo === DisconnectReason.loggedOut) {
          log('Se desvinculó desde el celular. Hay que escanear el QR de nuevo.');
          fs.rmSync(DIR_SESION, { recursive: true, force: true });
          reconectar(2000);
        } else if (codigo === DisconnectReason.connectionReplaced) {
          log('Otra copia de este programa tomó la conexión. Esta se cierra.');
          process.exit(3);
        } else {
          // 515 (reinicio pedido) llega siempre justo despues de escanear el QR
          if (apuro) { reconectar(300); return; }
          if (codigo !== DisconnectReason.restartRequired) log('Conexión cerrada (código', codigo + '). Reconectando...');
          if (codigo === 405) versionVencida = true;
          reconectar(codigo === DisconnectReason.restartRequired ? 500 : esperaReintento());
        }
      }
    });

    // Equivalencias @lid -> telefono que manda WhatsApp
    sock.ev.on('lid-mapping.update', (m) => {
      const lista = Array.isArray(m) ? m : [m];
      for (const x of lista) if (x) anotarLid(x.lid, x.pn);
    });

    // Historial que manda el celular al vincular (y en tandas despues)
    sock.ev.on('messaging-history.set', async ({ messages, lidPnMappings }) => {
      try {
        for (const x of lidPnMappings || []) anotarLid(x.lid, x.pn);
        const desde = Date.now() - CFG.DIAS_HISTORIAL * 86400000;
        const n = await guardarMensajes(messages || [], desde);
        if (n) log('Historial: guardados', n, 'mensajes.');
      } catch (e) { log('Error guardando historial:', e.message); }
    });

    // Mensajes nuevos, enviados desde el celular, y lo que entro con la PC apagada
    sock.ev.on('messages.upsert', async ({ messages }) => {
      if (messages && messages.length) {
        ultMensaje = Date.now();
        vig.sinProcesar = 0;
        vig.reconexiones = 0;
      }
      // Mensaje que llego pero no se pudo descifrar (en el celular dice
      // "Esperando el mensaje"): si se repite es que la sesion se rompio.
      for (const msg of messages || []) {
        if (msg && msg.messageStubType === TIPO_INDESCIFRABLE) {
          const de = msg.key ? (msg.key.remoteJidAlt || msg.key.remoteJid || '') : '';
          log('ATENCIÓN: llegó un mensaje que no se pudo descifrar (' + usuarioDeJid(de) + ').' +
            (msg.messageStubParameters && msg.messageStubParameters[0] ? ' Motivo: ' + msg.messageStubParameters[0] : ''));
        }
      }
      try { await guardarMensajes(messages || [], 0); } catch (e) { log('Error guardando mensajes:', e.message); }
    });
  }

  // -------------------------------------------------------------------
  // Imagenes: cada foto o documento se baja de a uno, se lee su texto y se
  // guarda solo si es un comprobante de pago del cliente o un remito mio:
  //   chats/{tel}/msgs/{id} { t, yo, tipo, tx, img:true, cat, comp? }
  //   imgs/{tel}/{id}       { t, d }   (d = JPEG en base64)
  //   imgsIdx/{id}          { tel, t, doc, cat, comp?, monto?, sinCuitEmisor?, yo?, rv } (indice
  //                         liviano: borrar las viejas y el aviso de
  //                         comprobante en pendientes, que ignora los remitos)
  // cat = 'pago' (del cliente; comp = 'si' | 'duda') | 'remito' (mio).
  // sinCuitEmisor = true si no se detecto el CUIT de quien transfiere (ver
  // cuitEmisor.js). Si se detecto, el campo no existe y el CUIT no se guarda.
  // El que se carga a mano (Historial de la caja o Control de Transferencias) va
  // en cuitManual/{id} = { cuit, t, por }; aca solo se borra junto con la foto.
  // Las imagenes van separadas de los mensajes para que abrir un chat no las
  // descargue: el visor pide cada una cuando la muestra.
  // -------------------------------------------------------------------
  const colaFotos = [];
  let bajandoFotos = false;
  const cuentaFotos = { si: 0, duda: 0, remito: 0, no: 0, error: 0 };

  // 'foto' | 'pdf' | 'docimg' | '' (no se guarda)
  function claseAdjunto(contenido) {
    if (contenido.imageMessage) return 'foto';
    const doc = contenido.documentMessage;
    if (!doc) return '';
    const tipo = String(doc.mimetype || '').toLowerCase();
    const nombre = String(doc.fileName || '').toLowerCase();
    if (tipo === 'application/pdf' || nombre.endsWith('.pdf')) return 'pdf';
    if (tipo.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/.test(nombre)) return 'docimg';
    return '';
  }

  function encolarFoto(adjunto) {
    if (descartados[adjunto.id]) return;
    colaFotos.push(adjunto);
    if (!bajandoFotos) procesarFotos();
  }

  // Fotos: mas compresion. Documentos: mas calidad, para que se lean los numeros.
  async function comprimir(buffer, esDocumento) {
    let ancho = CFG.FOTO_ANCHO_MAX;
    let calidad = esDocumento ? 80 : 70;
    const kbMax = esDocumento ? CFG.DOC_KB_MAX : CFG.FOTO_KB_MAX;
    let salida = null;
    for (let intento = 0; intento < 4; intento++) {
      salida = await sharp(buffer).rotate().flatten({ background: '#ffffff' })
        .resize({ width: ancho, height: esDocumento ? 2400 : ancho, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: calidad, mozjpeg: true }).toBuffer();
      if (salida.length <= kbMax * 1024) break;
      ancho = Math.round(ancho * 0.8);
      calidad = Math.max(55, calidad - 8);
    }
    return salida;
  }

  // PDF -> imagen de la primera pagina, sin los margenes en blanco
  let pdfAImagen = null;
  async function primeraPaginaPdf(buffer) {
    if (!pdfAImagen) pdfAImagen = (await import('pdf-to-img')).pdf;
    const doc = await pdfAImagen(buffer, { scale: 2.5 });
    const png = await doc.getPage(1);
    let img = sharp(png).flatten({ background: '#ffffff' });
    try {
      const recortada = await img.clone().trim({ background: '#ffffff', threshold: 12 }).toBuffer();
      img = sharp(recortada).extend({ top: 24, bottom: 24, left: 24, right: 24, background: '#ffffff' });
    } catch (_) { /* pagina en blanco: se deja como esta */ }
    return { imagen: await img.png().toBuffer(), paginas: doc.length };
  }

  // 'si' | 'duda' | 'no' | 'ya' (ya estaba guardado) | 'error' (no se pudo bajar)
  async function revisarAdjunto(a) {
    if (descartados[a.id]) return 'ya';
    if ((await db.ref('imgsIdx/' + a.id).once('value')).exists()) return 'ya';
    let original;
    try {
      original = await downloadMediaMessage(a.msg, 'buffer', {}, {
        logger: pino({ level: 'silent' }),
        reuploadRequest: sock.updateMediaMessage
      });
    } catch (_) {
      // El celular ya no la tiene: no se puede saber si era un comprobante
      return 'error';
    }

    let fuente = original;
    let paginas = 0;
    let texto;
    if (a.clase === 'pdf') {
      texto = await textoDePdf(original);
      const r = await primeraPaginaPdf(original);
      fuente = r.imagen;
      paginas = r.paginas;
      if (!texto.trim()) texto = await textoDeImagen(fuente);   // PDF escaneado
    } else {
      texto = await textoDeImagen(original);
    }
    // Mias: remito o nada (si no se pudo leer, no se guarda).
    // Del cliente: comprobante de pago 'si' | 'duda', o nada.
    let cat, comp = null;
    if (a.yo) {
      if (texto === null || !esRemito(texto)) {
        if (texto !== null) anotarDescartado(a.id, a.t);
        return 'no';
      }
      cat = 'remito';
    } else {
      comp = texto === null ? 'duda' : clasificarComprobante(texto);
      if (comp === 'no') { anotarDescartado(a.id, a.t); return 'no'; }
      cat = 'pago';
    }

    const chica = await comprimir(fuente, a.clase !== 'foto');
    const base = 'chats/' + a.tel;
    const reg = { t: a.t, yo: a.yo, tipo: a.tipo, tx: a.tx, img: true, cat };
    const indice = { tel: a.tel, t: a.t, doc: a.clase !== 'foto', cat, rv: VERSION_REGLAS };
    if (comp) { reg.comp = comp; indice.comp = comp; }
    if (a.yo) indice.yo = true;
    if (cat === 'pago') {
      const monto = montoDeComprobante(texto);
      if (monto) { reg.monto = monto; indice.monto = monto; }
      // Si no se detecta el CUIT de quien transfiere (no figura o hay dudas) se
      // marca, para que otra aplicacion lo avise. El CUIT en si no se guarda.
      // El texto propio de un PDF viene sin renglones, que hacen falta para
      // saber de quien es cada CUIT: se lee de la imagen.
      const cuit = cuitDelEmisor(a.clase === 'pdf' ? await textoDeImagen(fuente) : texto);
      if (!cuit) indice.sinCuitEmisor = true;
    }
    if (paginas > 1) reg.paginas = paginas;
    const upd = {
      [base + '/msgs/' + a.id]: reg,
      [base + '/meta/jid']: a.jid,
      ['imgs/' + a.tel + '/' + a.id]: { t: a.t, d: chica.toString('base64') },
      ['imgsIdx/' + a.id]: indice
    };
    if (a.nombre) upd[base + '/meta/nombre'] = a.nombre;
    await db.ref().update(upd);
    // "ultimo" solo avanza (puede haber una cotizacion mas nueva)
    await db.ref(base + '/meta/ultimo').transaction(v => ((v || 0) < a.t ? a.t : undefined));
    try { await asignarComprobante(a.id); } catch (e) { log('No se pudo asignar el comprobante a un pedido:', e.message); }
    return cat === 'remito' ? 'remito' : comp;
  }

  async function procesarFotos() {
    bajandoFotos = true;
    let revisadas = 0;
    while (colaFotos.length) {
      const a = colaFotos.shift();
      let r;
      try { r = await revisarAdjunto(a); } catch (e) {
        r = 'error';
        log('No se pudo procesar ' + (a.clase === 'pdf' ? 'un PDF' : 'una imagen') + ' de ' + a.tel + ':', e && e.message ? e.message : e);
      }
      if (r === 'ya') continue;
      cuentaFotos[r]++;
      revisadas++;
      if (r === 'si' || r === 'duda' || r === 'remito') avisar({ tipo: 'adjunto' });
      if (revisadas % 50 === 0 || (!colaFotos.length && revisadas < 50)) {
        log('Imágenes: comprobantes de pago', cuentaFotos.si, '- pagos dudosos', cuentaFotos.duda,
          '- remitos míos', cuentaFotos.remito, '- descartadas', cuentaFotos.no, '- no disponibles', cuentaFotos.error);
      }
    }
    bajandoFotos = false;
  }

  // Una vez por dia se borran las fotos de mas de DIAS_FOTOS dias
  async function borrarFotosViejas() {
    try {
      const corte = Date.now() - CFG.DIAS_FOTOS * 86400000;
      const snap = await db.ref('imgsIdx').orderByChild('t').endAt(corte).limitToFirst(500).once('value');
      const upd = {};
      let n = 0;
      snap.forEach(x => {
        const v = x.val() || {};
        n++;
        upd['imgsIdx/' + x.key] = null;
        upd['cuitManual/' + x.key] = null;   // el CUIT cargado a mano, si tenia
        if (v.tel) upd['imgs/' + v.tel + '/' + x.key] = null;
      });
      if (n) { await db.ref().update(upd); log('Fotos viejas borradas:', n); }
    } catch (e) { log('Error borrando fotos viejas:', e.message); }
  }
  setTimeout(borrarFotosViejas, 60000);
  setInterval(borrarFotosViejas, 24 * 3600000);

  // -------------------------------------------------------------------
  // Curiosos: numeros que nunca tuvieron un pedido. Sus mensajes de TEXTO
  // de mas de DIAS_CURIOSOS dias se borran. Nunca se toca:
  //   - ningun chat de alguien con pedido (vigente o cerrado)
  //   - ningun mensaje con foto o documento guardado (comprobantes), sea de
  //     quien sea: esos siguen su propia regla (DIAS_FOTOS)
  //
  // Quien es cliente sale de la base de pedidosv2 (lectura por REST, ver
  // basePedidos.js): los telefonos de los pedidos y de la lista de clientes,
  // comparados por los ultimos 10 digitos. Leer los ~65.000 pedidos pesa
  // ~75 MB, asi que se hace completo una vez por mes y el resto de los dias
  // solo se piden los pedidos nuevos (por fecha). Queda en clientes-tel.json.
  //
  // Si no se pudo armar la lista, NO se borra nada.
  // -------------------------------------------------------------------
  const lectorPedidos = crearLector(ARCHIVO_CLAVE);
  async function leerJson(url) {
    const r = await lectorPedidos.pedir(url);
    if (r.status === 401 || r.status === 403) throw new Error('la clave no tiene permiso en la base de pedidos');
    if (!r.ok) throw new Error('HTTP ' + r.status + ' leyendo pedidos');
    return r.json();
  }

  function sumarTelefonos(destino, objeto, sacarTel) {
    for (const v of Object.values(objeto || {})) {
      const tel = claveTelefono(sacarTel(v || {}));
      if (tel) destino.add(tel);
    }
  }

  async function telefonosDeClientes() {
    const base = CFG.PEDIDOS_DATABASE_URL;
    let guardado = {};
    try { guardado = JSON.parse(fs.readFileSync(ARCHIVO_CLIENTES, 'utf8')); } catch (_) { guardado = {}; }
    const tels = new Set(guardado.tels || []);
    const ahora = Date.now();
    const completo = !guardado.completoEn || ahora - guardado.completoEn > 30 * 86400000 || tels.size < 100;

    let pedidos;
    if (completo) {
      log('Clientes: leyendo todos los pedidos (una vez por mes, tarda un poco)...');
      pedidos = await leerJson(base + '/pedidos.json');
      tels.clear();
    } else {
      const desde = Math.max(0, (guardado.ultimoTs || 0) - 86400000);   // 1 dia de margen
      pedidos = await leerJson(base + '/pedidos.json?orderBy=%22timestamp%22&startAt=' + desde);
    }
    sumarTelefonos(tels, pedidos, p => (p.cliente || {}).telefono);
    sumarTelefonos(tels, await leerJson(base + '/clientes.json'), c => c.telefono);

    let ultimoTs = guardado.ultimoTs || 0;
    for (const p of Object.values(pedidos || {})) {
      if (p && typeof p.timestamp === 'number' && p.timestamp > ultimoTs) ultimoTs = p.timestamp;
    }
    const nuevo = { completoEn: completo ? ahora : guardado.completoEn, ultimoTs, tels: [...tels] };
    fs.writeFileSync(ARCHIVO_CLIENTES, JSON.stringify(nuevo));
    if (completo) log('Clientes: ' + tels.size + ' teléfonos con pedido.');
    return tels;
  }

  async function borrarCuriosos() {
    if (!CFG.PEDIDOS_DATABASE_URL) return;   // linea sin base de pedidos: no se borra nada
    let clientes;
    try {
      clientes = await telefonosDeClientes();
    } catch (e) {
      log('Curiosos: no se pudo leer la lista de clientes (' + e.message + '). Hoy no se borra nada.');
      return;
    }
    if (!clientes || clientes.size < 100) {
      log('Curiosos: la lista de clientes vino casi vacía. Por seguridad no se borra nada.');
      return;
    }
    try {
      const corte = Date.now() - CFG.DIAS_CURIOSOS * 86400000;
      const corteCot = Date.now() - CFG.DIAS_FOTOS * 86400000;   // cotizaciones: como los comprobantes
      const snap = await db.ref('chats').once('value');
      const upd = {};
      let mensajes = 0;
      let chatsBorrados = 0;
      snap.forEach(chat => {
        if (clientes.has(chat.key)) return;
        let quedan = 0;
        const borrar = [];
        chat.child('msgs').forEach(m => {
          const v = m.val() || {};
          if (v.img || (v.t || 0) >= corte || (esCotizacion(v) && (v.t || 0) >= corteCot)) quedan++;
          else borrar.push(m.key);
        });
        if (!borrar.length) return;
        mensajes += borrar.length;
        if (!quedan) { upd['chats/' + chat.key] = null; chatsBorrados++; }
        else borrar.forEach(k => { upd['chats/' + chat.key + '/msgs/' + k] = null; });
      });
      if (mensajes) {
        await escribir(upd);
        log('Curiosos: borrados ' + mensajes + ' mensajes viejos de números sin pedido (' + chatsBorrados + ' chats completos).');
      }
    } catch (e) { log('Error borrando curiosos:', e.message); }
  }
  setTimeout(borrarCuriosos, 120000);
  setInterval(borrarCuriosos, 24 * 3600000);

  // -------------------------------------------------------------------
  // Asignacion de comprobantes de pago a su pedido
  //
  // Para cada comprobante del cliente se elige el pedido en este orden:
  //   1. Candidatos: pedidos del mismo telefono, creados ANTES del comprobante
  //      y no mas de DIAS_ASIGNAR dias antes, que no esten cancelados.
  //   2. Mi ultima cotizacion en ese chat antes del comprobante:
  //      - si trae el codigo de pedido ("- Pedido: xxxxxx") -> ese pedido
  //      - si no, el candidato cuyo total es igual al "Total $" cotizado
  //   3. Si hay un solo candidato -> ese.
  //   4. Si el importe del comprobante coincide con el total de un solo
  //      candidato -> ese (un pago puede venir en varias partes, por eso el
  //      importe es solo una ayuda y no una condicion).
  //   5. Si no, el pedido mas reciente, marcado para revisar.
  // Los remitos que mando yo van al pedido mas reciente del cliente creado
  // antes del remito (ver elegirPedidoRemito).
  // Resultado en imgsIdx/{id}: pedido, conf ('alta'|'media'|'revisar'|
  // 'sin-pedido'|'manual'), metodo, asigEn. Una correccion hecha a mano en
  // pedidosv2 (asigManual/{id} = { pedido, t, por }) siempre manda.
  //
  // Los pedidos se leen de la base de pedidosv2 (lectura publica): los de
  // los ultimos DIAS_FOTOS + DIAS_ASIGNAR dias, completos cada 12 h y los
  // nuevos cada pocos minutos. Antes de decidir se vuelven a leer los
  // candidatos uno por uno (estado y total al dia).
  // -------------------------------------------------------------------
  const DIA = 86400000;
  const pedidosPorTel = new Map();   // tel -> Map(id -> { id, tel, ts, total, status })
  let pedidosHasta = 0;
  let pedidosCompletoEn = 0;
  let pedidosListos = false;
  let pedidosActualizando = null;

  function resumenPedido(id, p) {
    return {
      id,
      tel: claveTelefono((p.cliente || {}).telefono),
      ts: p.timestamp || 0,
      total: Math.round(Number(p.pagos && p.pagos.totalFinal) || 0),
      status: p.status || ''
    };
  }

  function anotarPedidos(objeto) {
    for (const [id, p] of Object.entries(objeto || {})) {
      if (!p || typeof p.timestamp !== 'number') continue;
      if (p.timestamp > pedidosHasta) pedidosHasta = p.timestamp;
      const r = resumenPedido(id, p);
      if (!r.tel) continue;
      if (!pedidosPorTel.has(r.tel)) pedidosPorTel.set(r.tel, new Map());
      pedidosPorTel.get(r.tel).set(id, r);
    }
  }

  async function actualizarPedidos() {
    const base = CFG.PEDIDOS_DATABASE_URL + '/pedidos.json?orderBy=%22timestamp%22&startAt=';
    if (!pedidosCompletoEn || Date.now() - pedidosCompletoEn > 12 * 3600000) {
      const desde = Date.now() - (CFG.DIAS_FOTOS + CFG.DIAS_ASIGNAR) * DIA;
      const datos = await leerJson(base + desde);
      pedidosPorTel.clear();
      pedidosHasta = 0;
      anotarPedidos(datos);
      pedidosCompletoEn = Date.now();
    } else {
      anotarPedidos(await leerJson(base + Math.max(0, pedidosHasta - 600000)));
    }
    pedidosListos = true;
  }

  // Una sola lectura a la vez; si falla, se sigue con lo que habia
  function pedidosAlDia() {
    if (!CFG.PEDIDOS_DATABASE_URL) return Promise.resolve();   // linea sin base de pedidos
    if (!pedidosActualizando) {
      pedidosActualizando = actualizarPedidos()
        .catch(e => log('Asignación: no se pudieron leer los pedidos (' + e.message + ').'))
        .finally(() => { pedidosActualizando = null; });
    }
    return pedidosActualizando;
  }

  async function refrescarPedido(c) {
    try {
      const p = await leerJson(CFG.PEDIDOS_DATABASE_URL + '/pedidos/' + encodeURIComponent(c.id) + '.json');
      if (!p) return null;   // borrado
      const r = resumenPedido(c.id, p);
      const mapa = pedidosPorTel.get(c.tel);
      if (mapa) {
        if (r.tel === c.tel) mapa.set(c.id, r);
        else mapa.delete(c.id);   // le cambiaron el telefono
      }
      return r;
    } catch (_) {
      return c;   // sin conexion con la base de pedidos: se usa lo que habia
    }
  }

  async function elegirPedido(tel, t, monto) {
    const mapa = pedidosPorTel.get(tel);
    let cand = mapa ? [...mapa.values()].filter(p => p.ts <= t && p.ts >= t - CFG.DIAS_ASIGNAR * DIA) : [];
    cand = (await Promise.all(cand.map(refrescarPedido)))
      .filter(p => p && p.tel === tel && p.ts <= t && p.status !== 'CANCELADO');
    if (!cand.length) return { pedido: null, conf: 'sin-pedido', metodo: 'ninguno' };
    cand.sort((a, b) => b.ts - a.ts);

    // Mi ultima cotizacion antes del comprobante
    const snap = await db.ref('chats/' + tel + '/msgs').orderByChild('t').endAt(t).limitToLast(80).once('value');
    let cot = null;
    snap.forEach(m => {
      const x = m.val() || {};
      if (esCotizacion(x) && (x.t || 0) >= t - CFG.DIAS_ASIGNAR * DIA && (!cot || x.t > cot.t)) cot = x;
    });
    const d = cot ? ((cot.cotTotal || cot.cotPedido) ? cot : datosCotizacion(cot.tx)) : {};
    if (d.cotPedido) {
      // pedidosv2 manda el codigo en mayusculas; el id de Firebase las mezcla.
      const cod = String(d.cotPedido).toUpperCase();
      const p = cand.find(c => c.id.toUpperCase().endsWith(cod));
      if (p) return { pedido: p.id, conf: 'alta', metodo: 'codigo' };
    }
    // Importe igual al total de un solo pedido: es ese, aunque la ultima
    // cotizacion sea de otro (paso con clientes que pagan un pedido anterior)
    if (monto) {
      const exactos = cand.filter(c => c.total && Math.abs(c.total - monto) <= 1);
      if (exactos.length === 1) return { pedido: exactos[0].id, conf: 'alta', metodo: 'monto' };
    }
    // Pago mayor al total del pedido: se asigna, pero como probable
    const confSegun = (p) => (monto && p.total && monto > p.total * 1.01 ? 'media' : 'alta');
    if (d.cotTotal) {
      const iguales = cand.filter(c => Math.abs(c.total - d.cotTotal) <= 1);
      if (iguales.length) return { pedido: iguales[0].id, conf: iguales.length === 1 ? confSegun(iguales[0]) : 'media', metodo: 'cotizacion' };
    }
    if (cand.length === 1) return { pedido: cand[0].id, conf: confSegun(cand[0]), metodo: 'unico' };
    if (monto) {
      const iguales = cand.filter(c => c.total && Math.abs(c.total - monto) <= Math.max(1, c.total * 0.01));
      if (iguales.length === 1) return { pedido: iguales[0].id, conf: 'media', metodo: 'monto' };
    }
    return { pedido: cand[0].id, conf: 'revisar', metodo: 'reciente' };
  }

  // Remitos mios: al pedido mas reciente del cliente creado antes de mandar
  // el remito (varios remitos juntos van al mismo pedido).
  async function elegirPedidoRemito(tel, t) {
    const mapa = pedidosPorTel.get(tel);
    let cand = mapa ? [...mapa.values()].filter(p => p.ts <= t && p.ts >= t - CFG.DIAS_ASIGNAR * DIA) : [];
    cand = (await Promise.all(cand.map(refrescarPedido)))
      .filter(p => p && p.tel === tel && p.ts <= t && p.status !== 'CANCELADO');
    if (!cand.length) return { pedido: null, conf: 'sin-pedido', metodo: 'ninguno' };
    cand.sort((a, b) => b.ts - a.ts);
    return { pedido: cand[0].id, conf: cand.length === 1 ? 'alta' : 'media', metodo: cand.length === 1 ? 'unico' : 'reciente' };
  }

  // Comprobantes de pago del cliente y remitos mios
  async function asignarComprobante(id) {
    const v = (await db.ref('imgsIdx/' + id).once('value')).val();
    if (!v || !v.tel || !v.t) return;
    const esRemitoMio = v.cat === 'remito';
    if (v.yo && !esRemitoMio) return;
    const manual = (await db.ref('asigManual/' + id).once('value')).val();
    let r;
    if (manual) {
      r = { pedido: manual.pedido || null, conf: 'manual', metodo: 'manual' };
    } else {
      await pedidosAlDia();
      if (!pedidosListos) return;   // sin la lista de pedidos no se decide nada
      r = esRemitoMio ? await elegirPedidoRemito(v.tel, v.t) : await elegirPedido(v.tel, v.t, v.monto || 0);
    }
    if (v.asigEn && v.pedido === (r.pedido || undefined) && v.conf === r.conf) return;   // sin cambios
    await db.ref('imgsIdx/' + id).update({ pedido: r.pedido, conf: r.conf, metodo: r.metodo, asigEn: Date.now() });
  }

  // Comprobantes todavia sin asignar (los de antes de esta funcion, o los que
  // llegaron sin pedido en los ultimos 2 dias, por si el pedido aparece tarde)
  let asignandoPendientes = false;
  async function asignarPendientes() {
    if (asignandoPendientes || !CFG.PEDIDOS_DATABASE_URL) return;
    asignandoPendientes = true;
    try {
      const snap = await db.ref('imgsIdx').once('value');
      const ids = [];
      snap.forEach(x => {
        const v = x.val() || {};
        if (v.yo && v.cat !== 'remito') return;
        if (!v.asigEn || (v.conf === 'sin-pedido' && (v.t || 0) > Date.now() - 2 * DIA)) ids.push(x.key);
      });
      if (!ids.length) return;
      const antes = { alta: 0, media: 0, revisar: 0, 'sin-pedido': 0, manual: 0 };
      for (const id of ids) {
        try {
          await asignarComprobante(id);
          const c = (await db.ref('imgsIdx/' + id + '/conf').once('value')).val();
          if (c in antes) antes[c]++;
        } catch (e) { log('Asignación: comprobante salteado:', e.message); }
      }
      log('Asignación de comprobantes a pedidos: ' + ids.length + ' revisados. Seguros ' + antes.alta +
        ', probables ' + antes.media + ', a revisar ' + antes.revisar + ', sin pedido ' + antes['sin-pedido'] +
        ', corregidos a mano ' + antes.manual + '.');
    } catch (e) {
      log('Asignación: error revisando pendientes:', e.message);
    } finally {
      asignandoPendientes = false;
    }
  }
  setTimeout(asignarPendientes, 5 * 60000);
  setInterval(asignarPendientes, 15 * 60000);
  setInterval(pedidosAlDia, 5 * 60000);

  // Correcciones a mano desde pedidosv2: se aplican apenas llegan
  for (const evento of ['child_added', 'child_changed', 'child_removed']) {
    db.ref('asigManual').on(evento, s => {
      asignarComprobante(s.key).catch(e => log('Asignación manual no aplicada:', e.message));
    });
  }

  // -------------------------------------------------------------------
  // Limpieza unica de lo que se guardaba antes (todos los textos y todas
  // las fotos). Corre una sola vez; el avance queda en
  // limpieza-cotizaciones.json para seguir donde quedo si se corta.
  //   1. Textos: se borra todo lo que no sea una cotizacion mia o una imagen
  //      guardada del cliente. A las imagenes se les saca el pie de foto.
  //   2. Imagenes ya guardadas: se lee su texto y se borran las que no son
  //      comprobantes (imagen, indice y mensaje).
  // -------------------------------------------------------------------
  function leerLimpieza() {
    try { return JSON.parse(fs.readFileSync(ARCHIVO_LIMPIEZA, 'utf8')); } catch (_) { return {}; }
  }
  function guardarLimpieza(estado) {
    try { fs.writeFileSync(ARCHIVO_LIMPIEZA, JSON.stringify(estado)); } catch (e) { log('No se pudo guardar el avance de la limpieza:', e.message); }
  }

  async function limpiarTextos(estado) {
    const snapChats = await db.ref('chats').once('value');
    // El indice se lee despues de los chats: lo que llego mientras tanto ya figura
    const idx = (await db.ref('imgsIdx').once('value')).val() || {};
    const upd = {};
    let borrados = 0;
    let chatsBorrados = 0;
    snapChats.forEach(chat => {
      let quedan = 0;
      const borrar = [];
      chat.child('msgs').forEach(m => {
        const v = m.val() || {};
        if (esCotizacion(v)) {
          quedan++;
          if (!v.cot) upd['chats/' + chat.key + '/msgs/' + m.key + '/cot'] = true;
        } else if (v.img && idx[m.key]) {
          quedan++;
          const tx = String(v.tx || '');
          const corte = tx.indexOf(' · ');
          if (corte > 0) upd['chats/' + chat.key + '/msgs/' + m.key + '/tx'] = tx.slice(0, corte);
        } else {
          borrar.push(m.key);
        }
      });
      borrados += borrar.length;
      // De a un mensaje (no el chat entero), para no pisar uno que llegue justo ahora
      borrar.forEach(k => { upd['chats/' + chat.key + '/msgs/' + k] = null; });
      if (!quedan) { upd['chats/' + chat.key + '/meta'] = null; chatsBorrados++; }
    });
    if (Object.keys(upd).length) await escribir(upd);
    log('Limpieza: borrados ' + borrados + ' mensajes que no eran cotizaciones ni comprobantes (' + chatsBorrados + ' chats quedaron vacíos y se borraron).');
    estado.textos = true;
    guardarLimpieza(estado);
  }

  async function borrarImagenGuardada(id, tel) {
    await db.ref().update({
      ['imgsIdx/' + id]: null,
      ['imgs/' + tel + '/' + id]: null,
      ['chats/' + tel + '/msgs/' + id]: null
    });
    const queda = await db.ref('chats/' + tel + '/msgs').limitToFirst(1).once('value');
    if (!queda.exists()) await db.ref('chats/' + tel).remove();
  }

  async function revisarImagenesGuardadas(estado) {
    const cuenta = { si: 0, duda: 0, remito: 0, no: 0 };
    log('Limpieza: revisando las imágenes ya guardadas para quedarse solo con comprobantes de pago y remitos (puede tardar)...');
    for (;;) {
      let q = db.ref('imgsIdx').orderByKey();
      if (estado.ultimaImg) q = q.startAfter(estado.ultimaImg);
      const snap = await q.limitToFirst(50).once('value');
      const lote = [];
      snap.forEach(x => { lote.push([x.key, x.val() || {}]); });
      if (!lote.length) break;
      for (const [id, v] of lote) {
        // Se revisan las que nunca se revisaron o se revisaron con reglas viejas
        if (v.rv !== VERSION_REGLAS && v.tel) {
          const img = (await db.ref('imgs/' + v.tel + '/' + id + '/d').once('value')).val();
          if (!img) {
            await borrarImagenGuardada(id, v.tel);
          } else {
            const texto = await textoDeImagen(Buffer.from(img, 'base64'));
            let comp, cat;
            if (v.yo) {
              // Remito mio: si no se pudo leer, se deja como estaba.
              // En las lineas de cobros no se guarda ningun archivo mio.
              comp = COBROS ? 'no' : texto === null || esRemito(texto) ? 'remito' : 'no';
              cat = 'remito';
            } else {
              comp = texto === null ? 'duda' : clasificarComprobante(texto);
              cat = 'pago';
            }
            cuenta[comp]++;
            if (comp === 'no') await borrarImagenGuardada(id, v.tel);
            else {
              const upd = { ['imgsIdx/' + id + '/cat']: cat, ['imgsIdx/' + id + '/rv']: VERSION_REGLAS };
              const monto = cat === 'pago' ? montoDeComprobante(texto) : 0;
              if (cat === 'pago') upd['imgsIdx/' + id + '/comp'] = comp;
              if (monto) upd['imgsIdx/' + id + '/monto'] = monto;
              const hayMsg = (await db.ref('chats/' + v.tel + '/msgs/' + id + '/t').once('value')).exists();
              if (hayMsg) {
                upd['chats/' + v.tel + '/msgs/' + id + '/cat'] = cat;
                if (cat === 'pago') upd['chats/' + v.tel + '/msgs/' + id + '/comp'] = comp;
                if (monto) upd['chats/' + v.tel + '/msgs/' + id + '/monto'] = monto;
              }
              await db.ref().update(upd);
            }
          }
        }
        estado.ultimaImg = id;
        guardarLimpieza(estado);
      }
    }
    log('Limpieza: imágenes revisadas. Comprobantes de pago ' + cuenta.si + ', pagos dudosos ' + cuenta.duda +
      ', remitos ' + cuenta.remito + ', borradas ' + cuenta.no + '.');
    estado.imagenes = true;
    guardarLimpieza(estado);
  }

  async function limpiezaUnica() {
    const estado = leerLimpieza();
    // Reglas nuevas: se vuelven a revisar las imagenes desde el principio
    if (estado.reglas !== VERSION_REGLAS) {
      estado.reglas = VERSION_REGLAS;
      estado.imagenes = false;
      delete estado.ultimaImg;
      guardarLimpieza(estado);
    }
    if (estado.textos && estado.imagenes) return;
    try {
      if (!estado.textos) await limpiarTextos(estado);
      if (!estado.imagenes) await revisarImagenesGuardadas(estado);
      log('Limpieza única terminada.');
    } catch (e) {
      log('Limpieza: se cortó (' + e.message + '). Sigue en el próximo arranque.');
    }
  }
  setTimeout(limpiezaUnica, 90000);

  // -------------------------------------------------------------------
  // Avisos de despacho: lo UNICO que envian las lineas de Envios.
  // pedidosv2 escribe lineas/<nodo>/despachos/{pedidoId} { tel, nombre, link, t, por } cuando
  // se pega el link de despacho de un pedido de Flecha Carga o el numero de
  // guia de uno de Correo Argentino (llega como link oficial con el numero
  // cargado). Aca se arma siempre el mismo texto, uno por empresa (desde
  // pedidosv2 no se puede mandar otra cosa),
  // se envia y se anota en el mismo nodo:
  //   estado: 'enviado' (+ enviadoEn) | 'error' (+ error) | 'vencido'
  // Si pedidosv2 vuelve a guardar, reescribe el nodo sin estado y sale de
  // nuevo. Con la PC apagada quedan esperando; pasados AVISO_DIAS_MAX dias
  // ya no se mandan (llegaria tarde y fuera de contexto).
  // -------------------------------------------------------------------
  const AVISO_DIAS_MAX = 3;
  const AVISO_PAUSA_MS = 4000;      // entre un envio y otro, para no parecer masivo
  const AVISO_DIAS_GUARDAR = 90;
  const envios = {};                // copia local de despachos/
  const colaEnvios = [];
  const encolados = new Set();      // id + t ya en cola o enviados en esta corrida
  let enviandoAvisos = false;

  function primerNombre(nombre) {
    const n = String(nombre || '').trim().split(/\s+/)[0] || '';
    return n ? n.charAt(0).toLocaleUpperCase('es') + n.slice(1).toLocaleLowerCase('es') : '';
  }

  // Link del Correo Argentino -> su numero de guia, o '' si es de otra
  // empresa. Igual que despGuiaDeLink en pedidosv2.
  const CORREO_URL = 'https://www.correoargentino.com.ar/formularios/e-commerce?id=';
  function guiaDeLink(link) {
    const l = String(link || '');
    const guia = l.startsWith(CORREO_URL) ? l.slice(CORREO_URL.length) : '';
    return /^[A-Z0-9]+$/.test(guia) ? guia : '';
  }

  // Mismo texto que muestra pedidosv2 en la vista previa (despTexto).
  function textoDespacho(v) {
    const n = primerNombre(v.nombre);
    const guia = guiaDeLink(v.link);
    if (guia) {
      return (n ? n + ', t' : 'T') + 'u pedido ya fue despachado por Correo Argentino.\n\n' +
        'Número de seguimiento: ' + guia + '\n\n' +
        'Para ver el estado del envío, tocá este link (el número ya está cargado) y después el botón «Consultar»:\n' +
        v.link + '\n\nPuede demorar unas horas en actualizarse. ¡Muchas gracias nuevamente! 😊';
    }
    return (n ? n + ', t' : 'T') + 'u pedido ya fue despachado. Te adjunto el link con el que podrás verificar toda la información:\n\n' +
      v.link + '\n\n¡Muchas gracias nuevamente! 😊';
  }

  function revisarEnvios() {
    if (!CFG.AVISOS_DESPACHO) return;
    for (const [id, v] of Object.entries(envios)) {
      if (!v || v.estado || !v.tel || !v.link) continue;
      const clave = id + ':' + v.t;
      if (encolados.has(clave)) continue;
      encolados.add(clave);
      colaEnvios.push(id);
    }
    if (!enviandoAvisos) mandarAvisos();
  }

  async function mandarAvisos() {
    enviandoAvisos = true;
    try {
      while (colaEnvios.length && conectado && sock) {
        const id = colaEnvios.shift();
        const v = envios[id];
        if (!v || v.estado) continue;
        const ref = db.ref('despachos/' + id);
        if (Date.now() - (Number(v.t) || 0) > AVISO_DIAS_MAX * 86400000) {
          await ref.update({ estado: 'vencido', error: 'pasaron más de ' + AVISO_DIAS_MAX + ' días con la PC apagada' });
          log('Aviso de despacho vencido, no se envía:', id);
          continue;
        }
        try {
          const [r] = await sock.onWhatsApp('549' + v.tel + '@s.whatsapp.net');
          if (!r || !r.exists) {
            await ref.update({ estado: 'error', error: 'el número ' + v.tel + ' no tiene WhatsApp' });
            log('Aviso de despacho: el número', v.tel, 'no tiene WhatsApp. Pedido', id);
            continue;
          }
          // Si mientras tanto se guardo otro link, sale el ultimo (ya esta en cola).
          const actual = envios[id];
          if (!actual || actual.estado || actual.t !== v.t) continue;
          await sock.sendMessage(r.jid, { text: textoDespacho(actual) });
          await ref.update({ estado: 'enviado', enviadoEn: Date.now(), error: null });
          log('Aviso de despacho enviado a', v.tel + '. Pedido', id);
        } catch (e) {
          if (!conectado) { encolados.delete(id + ':' + v.t); break; }   // se corto: sale al reconectar
          await ref.update({ estado: 'error', error: 'falló el envío (' + (e && e.message ? e.message : e) + ')' }).catch(() => {});
          log('Aviso de despacho: error enviando a', v.tel + ':', e && e.message ? e.message : e);
        }
        await new Promise(r => setTimeout(r, AVISO_PAUSA_MS));
      }
    } finally {
      enviandoAvisos = false;
    }
    if (colaEnvios.length && conectado) mandarAvisos();
  }

  // Los avisos salen solo desde la linea que los tiene prendidos (la
  // principal); las demas ni siquiera escuchan despachos/.
  if (CFG.AVISOS_DESPACHO) {
    for (const evento of ['child_added', 'child_changed']) {
      db.ref('despachos').on(evento, s => {
        envios[s.key] = s.val();
        if (conectado) revisarEnvios();
      }, e => log('No se pueden leer los avisos de despacho:', e.message));
    }
    db.ref('despachos').on('child_removed', s => { delete envios[s.key]; });
    setTimeout(borrarEnviosViejos, 120000);
    setInterval(borrarEnviosViejos, 86400000);
  }

  async function borrarEnviosViejos() {
    try {
      const corte = Date.now() - AVISO_DIAS_GUARDAR * 86400000;
      const upd = {};
      for (const [id, v] of Object.entries(envios)) if (v && (Number(v.t) || 0) < corte) upd['despachos/' + id] = null;
      if (Object.keys(upd).length) await db.ref().update(upd);
    } catch (e) { log('No se pudieron borrar avisos viejos:', e.message); }
  }

  // Alias que se piden desde la caja: solo en las lineas de Cobros
  if (COBROS) {
    require('./envioAlias').crearEnvioAlias({
      ref: (ruta) => db.ref(ruta), hora: horaServidor, log,
      sock: () => (conectado && sock) || null
    }).escuchar();
  }
  if (!CFG.PEDIDOS_DATABASE_URL) log('Esta línea no tiene base de pedidos: no se asignan comprobantes a pedidos ni se borran chats de curiosos.');
  if (COBROS) {
    log('Línea de cobros: solo se guardan los comprobantes de pago de los clientes y nuestros mensajes con la palabra «alias».');
  }
  log('Iniciando WhatsApp' + (CFG.NOMBRE_LINEA ? ' (línea ' + CFG.NOMBRE_LINEA + ', ' + CFG.NUMERO_ESPERADO + ')' : '') + '...');
  reconectar(0);
})().catch(e => {
  log('Error al iniciar:', e && e.message ? e.message : e);
  process.exit(1);
});

process.on('unhandledRejection', (e) => log('Error no controlado:', e && e.message ? e.message : e));
