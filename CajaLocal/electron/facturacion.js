// =============================================================================
//  facturacion.js - Factura B/C al ingresar un pedido (BETA)
// =============================================================================
//  Vincula la caja con el programa Facturador instalado en esta misma PC. La
//  caja no sabe nada de ARCA: le pasa el pedido por http://127.0.0.1 y recibe
//  la factura con el ticket listo para imprimir (facturaCaja.js, en la página).
//
//  Este archivo:
//   1. Guarda si la beta está activa en esta PC (facturacion.json) y comprueba
//      la clave para activarla. Arranca siempre apagada.
//   2. Encuentra el Facturador y lo enciende en segundo plano, sin ventana.
//   3. Lleva un diario por pedido en %APPDATA%\Caja HomePoint\facturas. El
//      resultado no depende de la pantalla: si se cambia de página, se recarga
//      o se corta la luz, al volver se retoma.
//   4. Deja en la carpeta del Facturador las facturas de las otras PCs, para
//      que no vuelva a facturar esos cobros desde Mercado Pago.
//
//  Estados del diario:
//    pendiente  en curso
//    facturada / anulada
//    error      es SEGURO que no se emitió: otra PC puede facturar el pedido
//    incierta   puede estar emitida: sólo esta PC la resuelve, y sigue probando
//  Pedir dos veces el mismo pedido es inofensivo: el Facturador devuelve la
//  factura que ya existe.
// =============================================================================

const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

// Sólo el resumen: la clave no figura en el programa. Es de la beta; para
// quitarla alcanza con que "facturacion:clave" autorice siempre.
const HASH_CLAVE = 'bfd81aeb0cd2647bfbce45282debdea716fe4783ebfb04b3e656904ce3994260';
const MAX_INTENTOS_CLAVE = 5;
const ESPERA_CLAVE_MS = 30 * 1000;
const AUTORIZACION_MS = 5 * 60 * 1000;

const VERSION_MINIMA = '1.2.0';
const ESPERAS_REINTENTO_MS = [0, 5000, 20000];
const TOPE_ARRANQUE_MS = 30 * 1000;
const TOPE_EMISION_MS = 5 * 60 * 1000;
const REVISION_INCIERTAS_MS = 5 * 60 * 1000;
// Pasado este tiempo el cliente ya no está: no se imprime sola, sólo se avisa.
const TOPE_IMPRESION_MS = 3 * 60 * 1000;
const PRESTAMO_IMPRESION_MS = 60 * 1000;
const DIAS_DIARIO = 30;

const REF_VALIDA = /^[A-Za-z0-9_-]{20}$/;

let log = console;
let anotar = () => {};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ disco ---
const rutaConfig = () => path.join(app.getPath('userData'), 'facturacion.json');
const carpetaDiario = () => path.join(app.getPath('userData'), 'facturas');
const carpetaFacturador = () => process.env.FACTURADOR_DATA || path.join(app.getPath('appData'), 'Facturador');

function leerJson(archivo, defecto) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { return defecto; }
}

function escribirJson(archivo, datos) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const fd = fs.openSync(archivo + '.tmp', 'w');
  try {
    fs.writeSync(fd, JSON.stringify(datos));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(archivo + '.tmp', archivo);
}

// { activa, info: { letra, prueba, cuit, razon_social, pto_vta } }
let config = { activa: false, info: null };

function guardarConfig() {
  try { escribirJson(rutaConfig(), config); } catch (error) { log.warn('Facturación: no se pudo guardar la configuración:', error.message); }
}

const archivoDe = (ref) => path.join(carpetaDiario(), ref + '.json');
const leerRegistro = (ref) => (REF_VALIDA.test(ref || '') ? leerJson(archivoDe(ref), null) : null);

function guardarRegistro(registro) {
  registro.actualizado = Date.now();
  escribirJson(archivoDe(registro.ref), registro);
  avisar('facturacion:registro', publico(registro));
}

function listarRegistros() {
  let nombres = [];
  try { nombres = fs.readdirSync(carpetaDiario()); } catch { return []; }
  return nombres.filter((n) => n.endsWith('.json')).map((n) => leerRegistro(n.slice(0, -5))).filter(Boolean);
}

function limpiarDiario() {
  const limite = Date.now() - DIAS_DIARIO * 24 * 60 * 60 * 1000;
  for (const r of listarRegistros()) {
    if ((r.actualizado || 0) < limite && r.estado !== 'incierta' && r.estado !== 'pendiente') {
      try { fs.unlinkSync(archivoDe(r.ref)); } catch {}
    }
  }
}

// Lo que ve la página (sin el pedido entero).
function publico(r) {
  const { datos, ticket, prestadaHasta, ...resto } = r;
  resto.electronicos = ((datos && datos.medios) || []).filter((m) => m.electronico).map((m) => m.monto);
  return resto;
}

function avisar(canal, dato) {
  for (const v of BrowserWindow.getAllWindows()) {
    if (!v.isDestroyed() && !v.webContents.isDestroyed()) v.webContents.send(canal, dato);
  }
}

// ------------------------------------------------------------- Facturador ---
function programa() {
  const candidatos = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles]
    .filter(Boolean).map((b) => path.join(b, 'Facturador', 'Facturador.exe'));
  const exe = candidatos.find((c) => fs.existsSync(c));
  if (exe) return { exe, args: [], cwd: path.dirname(exe) };
  if (!app.isPackaged) {   // npm start: el proyecto que está al lado
    const raiz = path.resolve(__dirname, '..', '..', '..', 'Facturador');
    const py = path.join(raiz, '.venv', 'Scripts', 'pythonw.exe');
    if (fs.existsSync(py)) return { exe: py, args: ['launcher.py'], cwd: raiz };
  }
  return null;
}

function puerto() {
  const p = leerJson(path.join(carpetaFacturador(), 'servidor.json'), {}).port;
  return Number.isInteger(p) ? p : null;
}

// Rechaza con error.enviado = false si es seguro que el pedido no llegó.
function pedir(metodo, ruta, cuerpo, tope) {
  return new Promise((resolve, reject) => {
    const p = puerto();
    if (!p) return reject(Object.assign(new Error('El Facturador está cerrado'), { enviado: false }));
    const texto = cuerpo ? JSON.stringify(cuerpo) : null;
    const pedido = http.request({
      host: '127.0.0.1', port: p, path: ruta, method: metodo, agent: false,
      headers: { 'X-Facturador': '1', ...(texto ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(texto) } : {}) }
    }, (respuesta) => {
      const partes = [];
      respuesta.on('data', (d) => partes.push(d));
      respuesta.on('error', reject);
      respuesta.on('end', () => {
        let datos = null;
        try { datos = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch {}
        resolve({ codigo: respuesta.statusCode, datos });
      });
    });
    const corte = setTimeout(() => pedido.destroy(new Error('El Facturador no respondió a tiempo')), tope);
    pedido.on('close', () => clearTimeout(corte));
    pedido.on('error', (error) => {
      if (error.code === 'ECONNREFUSED') error.enviado = false;
      reject(error);
    });
    pedido.end(texto || undefined);
  });
}

function masVieja(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

// Estado del Facturador si está encendido; null si no responde.
async function consultarEstado() {
  let r;
  try { r = await pedir('GET', '/api/caja/estado', null, 5000); } catch { return null; }
  // Una versión anterior contesta su página web: no conoce esta dirección.
  if (!r.datos || !r.datos.version || masVieja(r.datos.version, VERSION_MINIMA)) return { vieja: true };
  return r.datos;
}

let encendiendo = null;

async function encender() {
  const ya = await consultarEstado();
  if (ya) return ya;
  const prog = programa();
  if (!prog) return { falta_instalar: true };
  log.info('Facturación: se enciende el Facturador en segundo plano');
  const hijo = spawn(prog.exe, [...prog.args, '--segundo-plano', '--padre', String(process.pid)],
    { cwd: prog.cwd, detached: true, stdio: 'ignore', windowsHide: true });
  hijo.on('error', (error) => log.warn('Facturación: no se pudo abrir el Facturador:', error.message));
  hijo.unref();
  const limite = Date.now() + TOPE_ARRANQUE_MS;
  while (Date.now() < limite) {
    await esperar(400);
    const estado = await consultarEstado();
    if (estado) return estado;
  }
  return { no_responde: true };
}

// Enciende el Facturador si hace falta. Devuelve { ok, motivo, info }.
async function asegurarFacturador() {
  if (!encendiendo) encendiendo = encender().finally(() => { encendiendo = null; });
  let e;
  try { e = await encendiendo; } catch (error) { log.warn('Facturación:', error.message); e = { no_responde: true }; }
  if (e.falta_instalar) return { ok: false, motivo: 'El programa Facturador no está instalado en esta PC.' };
  if (e.vieja) return { ok: false, motivo: `Hay que actualizar el Facturador a la versión ${VERSION_MINIMA} o superior.` };
  if (e.no_responde) return { ok: false, motivo: 'El Facturador no responde. Abrilo una vez desde el menú Inicio y probá de nuevo.' };
  const info = { letra: e.letra, prueba: !!e.prueba, cuit: e.cuit, razon_social: e.razon_social, pto_vta: e.pto_vta };
  if (JSON.stringify(info) !== JSON.stringify(config.info)) {
    config.info = info;
    guardarConfig();
    avisar('facturacion:estado', estadoPublico());
  }
  if (!e.listo) return { ok: false, motivo: 'Falta configurar el Facturador.', falta: e.falta || [], info };
  return { ok: true, info };
}

// ---------------------------------------------------------------- emisión ---
// De a un pedido por vez, en orden.
let cola = Promise.resolve();
const enCola = new Set();

function encolar(ref) {
  if (enCola.has(ref)) return;
  enCola.add(ref);
  cola = cola.then(() => procesar(ref))
    .catch((error) => log.error(`Facturación: ${ref}:`, error.message))
    .finally(() => enCola.delete(ref));
}

function mensajeDe(datos, defecto) {
  return datos && typeof datos.detail === 'string' ? datos.detail : defecto;
}

async function procesar(ref) {
  let registro = leerRegistro(ref);
  if (!registro || (registro.estado !== 'pendiente' && registro.estado !== 'incierta')) return;
  // Una vez que pudo haber llegado a ARCA, deja de ser "seguro que no se emitió".
  let dudosa = registro.estado === 'incierta' || !!registro.enviado;
  let resultado = null;

  for (const espera of ESPERAS_REINTENTO_MS) {
    if (espera) await esperar(espera);
    const f = await asegurarFacturador();
    if (!f.ok) {
      resultado = { estado: 'error', mensaje: [f.motivo, ...(f.falta || [])].join(' · '), reintentable: !f.falta };
    } else if (f.info.prueba !== registro.prueba) {
      // El Facturador pasó de PRUEBA a PRODUCCIÓN (o al revés): no se emite sola
      // en el modo nuevo una factura que se pidió en el otro.
      resultado = { estado: 'error', mensaje: 'El Facturador cambió de modo (prueba / producción). Facturalo de nuevo.', reintentable: false };
      if (registro.prueba) dudosa = false;
    } else {
      if (!registro.enviado) {
        registro = { ...registro, enviado: true };
        escribirJson(archivoDe(ref), registro);
      }
      try {
        const r = await pedir('POST', '/api/caja/facturar', registro.datos, TOPE_EMISION_MS);
        if (r.codigo === 200 && r.datos && r.datos.estado) {
          resultado = r.datos;
          dudosa = resultado.estado === 'incierta';
        } else if (r.codigo >= 400 && r.codigo < 500) {
          resultado = { estado: 'error', mensaje: mensajeDe(r.datos, 'El Facturador no aceptó el pedido.'), reintentable: false };
          dudosa = false;
        } else {
          resultado = { estado: 'incierta', mensaje: mensajeDe(r.datos, `El Facturador respondió ${r.codigo}.`), reintentable: true };
          dudosa = true;
        }
      } catch (error) {
        if (error.enviado !== false) dudosa = true;
        resultado = { estado: 'error', mensaje: error.message, reintentable: true };
      }
    }
    if (dudosa && resultado.estado === 'error') resultado.estado = 'incierta';
    if (!resultado.reintentable) break;
    log.warn(`Facturación: ${ref}: ${resultado.mensaje} (se reintenta)`);
  }

  const c = resultado.comprobante;
  // Se vuelve a leer: la página pudo haber tocado el registro mientras tanto.
  const antes = leerRegistro(ref) || registro;
  const mensaje = String(resultado.mensaje || '').slice(0, 300);
  const igual = antes.estado === resultado.estado && antes.mensaje === mensaje;
  registro = {
    ...antes,
    estado: resultado.estado,
    mensaje,
    comprobante: c || null,
    ticket: resultado.ticket || null,
    enviado: resultado.estado === 'incierta',
    sincronizada: igual && antes.sincronizada
  };
  guardarRegistro(registro);
  if (igual) return;   // una revisión de rutina que no cambió nada
  anotar(resultado.estado === 'facturada'
    ? `Factura ${c.letra} ${c.nro}${registro.prueba ? ' (PRUEBA)' : ''} emitida · pedido ${ref} · CAE ${c.cae}`
    : `Factura del pedido ${ref}: ${resultado.estado} · ${registro.mensaje || 'sin detalle'}`);
}

async function emitir(datos) {
  if (!config.activa) throw new Error('La facturación no está activa en esta PC');
  if (!datos || typeof datos !== 'object' || !REF_VALIDA.test(datos.ref || '')) throw new Error('Pedido inválido');
  const previo = leerRegistro(datos.ref);
  const sinResolver = previo && previo.prueba === !!(config.info && config.info.prueba) &&
    (previo.estado === 'pendiente' || previo.estado === 'incierta');
  if (previo && !sinResolver && !previo.prueba && previo.estado === 'incierta') {
    throw new Error('Hay una factura real sin confirmar de este pedido: volvé el Facturador a producción');
  }
  const { pv, ...pedido } = datos;
  // Si quedó sin resolver se conservan los datos que ya se mandaron.
  guardarRegistro(sinResolver
    ? { ...previo, pedido: Date.now(), impresa: false, prestadaHasta: 0 }
    : { ref: datos.ref, pv: String(pv || ''), datos: pedido, prueba: !!(config.info && config.info.prueba),
        estado: 'pendiente', mensaje: '', pedido: Date.now(),
        impresa: false, sincronizada: false, enviado: false, comprobante: null, ticket: null });
  encolar(datos.ref);
  return { ok: true };
}

// --------------------------------------------------------------- impresión ---
// Con varias ventanas abiertas, imprime una sola.
function tomarImpresion(ref) {
  const r = leerRegistro(ref);
  if (!r || r.estado !== 'facturada' || r.impresa || !r.ticket) return null;
  if (Date.now() - (r.pedido || 0) > TOPE_IMPRESION_MS || (r.prestadaHasta || 0) > Date.now()) return null;
  r.prestadaHasta = Date.now() + PRESTAMO_IMPRESION_MS;
  escribirJson(archivoDe(ref), r);
  return r.ticket;
}

// Salió o falló: en los dos casos no vuelve a imprimirse sola.
function marcarImpresa(ref, ok) {
  const r = leerRegistro(ref);
  if (!r) return;
  r.impresa = true;
  escribirJson(archivoDe(ref), r);
  anotar(`Ticket de la factura ${r.comprobante ? r.comprobante.nro : ''} ${ok ? 'impreso' : 'NO se pudo imprimir'} · pedido ${ref}`);
}

async function ticketDe(ref) {
  if (!REF_VALIDA.test(ref || '')) return { ok: false, motivo: 'Pedido inválido' };
  const f = await asegurarFacturador();
  if (!f.ok && !f.falta) return { ok: false, motivo: f.motivo };
  try {
    const r = await pedir('GET', '/api/caja/factura/' + ref, null, 20000);
    if (r.datos && r.datos.ticket) return { ok: true, ticket: r.datos.ticket, comprobante: r.datos.comprobante, prueba: r.datos.prueba };
    if (r.datos && r.datos.estado === 'anulada') return { ok: false, motivo: r.datos.mensaje };
    return { ok: false, motivo: 'El Facturador de esta PC no tiene esa factura' + (r.datos && r.datos.prueba ? ' en modo prueba.' : '.') };
  } catch (error) {
    return { ok: false, motivo: error.message };
  }
}

// ------------------------------------------------- facturas de otras PCs ---
// facturas: { <pedido>: { ts, m: [importes electrónicos en pesos], n: 'Factura B 0005-...' } }
function guardarExternas(facturas) {
  if (!facturas || typeof facturas !== 'object') return;
  const archivo = path.join(carpetaFacturador(), 'caja-externas.json');
  const limite = Date.now() - DIAS_DIARIO * 24 * 60 * 60 * 1000;
  const antes = leerJson(archivo, {}).facturas || {};
  const todas = {};
  for (const [ref, f] of Object.entries({ ...antes, ...facturas })) {
    if (REF_VALIDA.test(ref) && f && Array.isArray(f.m) && Number(f.ts) > limite) {
      todas[ref] = { ts: Number(f.ts), m: f.m.map(Number), n: String(f.n || '').slice(0, 60) };
    }
  }
  if (JSON.stringify(todas) !== JSON.stringify(antes)) escribirJson(archivo, { facturas: todas });
}

// ----------------------------------------------------------------- clave ---
let fallos = 0;
let bloqueadaHasta = 0;
let autorizadaHasta = 0;

function comprobarClave(pin) {
  if (bloqueadaHasta > Date.now()) return { ok: false, espera: bloqueadaHasta - Date.now() };
  const resumen = crypto.createHash('sha256').update('hp-facturacion:' + String(pin)).digest('hex');
  if (resumen === HASH_CLAVE) {
    fallos = 0;
    autorizadaHasta = Date.now() + AUTORIZACION_MS;
    return { ok: true };
  }
  anotar('Facturación (beta): clave incorrecta');
  if (++fallos < MAX_INTENTOS_CLAVE) return { ok: false };
  fallos = 0;
  bloqueadaHasta = Date.now() + ESPERA_CLAVE_MS;
  return { ok: false, espera: ESPERA_CLAVE_MS };
}

async function activar() {
  if (autorizadaHasta < Date.now()) return { ok: false, motivo: 'Volvé a ingresar la clave.' };
  const f = await asegurarFacturador();
  if (!f.ok) return f;
  autorizadaHasta = 0;
  config.activa = true;
  guardarConfig();
  anotar(`Facturación (beta) ACTIVADA · Factura ${f.info.letra} · punto de venta ${f.info.pto_vta} · ${f.info.prueba ? 'modo PRUEBA' : 'PRODUCCIÓN'}`);
  avisar('facturacion:estado', estadoPublico());
  return f;
}

function desactivar() {
  config.activa = false;
  guardarConfig();
  anotar('Facturación (beta) desactivada');
  avisar('facturacion:estado', estadoPublico());
  return { ok: true };
}

function estadoPublico() {
  return { activa: !!config.activa, info: config.info || null };
}

// ---------------------------------------------------------------- arranque ---
function esPantallaDeCaja(evento) {
  try {
    const u = new URL(evento.senderFrame ? evento.senderFrame.url : evento.sender.getURL());
    return u.protocol === 'http:' && u.hostname === 'localhost';
  } catch {
    return false;
  }
}

function atender(canal, fn) {
  ipcMain.handle(canal, (evento, ...args) => {
    if (!esPantallaDeCaja(evento)) throw new Error('Solo disponible en la caja');
    return fn(...args);
  });
}

function retomarPendientes() {
  for (const r of listarRegistros()) {
    if (r.estado === 'pendiente' || r.estado === 'incierta') encolar(r.ref);
  }
}

function iniciarFacturacion(opciones) {
  log = opciones.log || console;
  anotar = opciones.anotar || anotar;
  const guardada = leerJson(rutaConfig(), null);
  if (guardada) config = { activa: guardada.activa === true, info: guardada.info || null };

  ipcMain.on('facturacion:inicial', (evento) => { evento.returnValue = estadoPublico(); });
  atender('facturacion:clave', comprobarClave);
  atender('facturacion:diagnostico', asegurarFacturador);
  atender('facturacion:activar', activar);
  atender('facturacion:desactivar', desactivar);
  atender('facturacion:emitir', emitir);
  // Lo que la página todavía tiene que guardar en el pedido, imprimir o mostrar.
  atender('facturacion:registros', () => listarRegistros()
    .filter((r) => !r.sincronizada || (r.estado === 'facturada' && !r.impresa && Date.now() - r.pedido < TOPE_IMPRESION_MS))
    .map(publico));
  atender('facturacion:sincronizada', (ref, actualizado) => {
    const r = leerRegistro(ref);
    if (!r || r.actualizado !== actualizado) return;   // cambió mientras se guardaba
    r.sincronizada = true;
    escribirJson(archivoDe(ref), r);
  });
  atender('facturacion:tomar-impresion', tomarImpresion);
  atender('facturacion:impresa', marcarImpresa);
  atender('facturacion:ticket', ticketDe);
  atender('facturacion:externas', guardarExternas);

  try { limpiarDiario(); } catch (error) { log.warn('Facturación: no se pudo limpiar el diario:', error.message); }
  // Apagada y sin nada pendiente, el Facturador ni se enciende.
  if (config.activa) asegurarFacturador().catch(() => {});
  retomarPendientes();
  setInterval(retomarPendientes, REVISION_INCIERTAS_MS).unref();
}

module.exports = { iniciarFacturacion };
