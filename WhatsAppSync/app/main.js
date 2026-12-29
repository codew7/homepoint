'use strict';
// =====================================================================
// WhatsAppSync - app de bandeja de Windows.
//
// Maneja una o varias LINEAS de WhatsApp (un numero cada una). Todas van en el
// mismo proyecto de Firebase (ajustes.js -> DATABASE_URL), cada una en su nodo
// lineas/<nodo> (envios, munro o caseros; ver NODOS), con una sola clave por
// PC, y cada una con su base de pedidos. Por cada linea lanza el
// sincronizador (../index.js) en un proceso aparte y lo reinicia si se cae:
// si una linea falla, las demas siguen. Vive en la bandeja del sistema (al
// lado del reloj) y arranca siempre escondido ahi. Cerrar o minimizar la
// ventana solo la esconde: para detenerlo hay que elegir "Salir" en el menu
// del icono y confirmar.
//
// Datos en %APPDATA%\WhatsAppSync (la carpeta de instalacion no se puede
// escribir):
//   firebase\clave.json           clave de Firebase (una sola para todas las lineas)
//   lineas\<id>\linea.json        { nodo, nombre, numero, pedidosUrl, modo, principal, avisosDespacho, creada }
//   lineas\<id>\sesion\, logs\ ...   (lo de cada linea)
// (La clave comun NO va en la raiz como clave-firebase.json: eso es la marca
// de una instalacion vieja de una sola linea.)
//   ocr\                          idioma del lector de texto (compartido)
//   app.json                      preferencias de la app
// Las versiones anteriores (una sola linea) guardaban todo en la raiz: al
// primer arranque se pasa a lineas\principal sin volver a escanear el QR.
//
// Tipo de cada linea (se elige al agregarla y se puede cambiar):
//   Envios: cotizaciones, comprobantes, remitos y avisos de despacho.
//   Cobros: solo comprobantes de pago de los clientes; lo unico propio que
//     se guarda es el mensaje con la palabra "alias" (datos para transferir).
// Aparte, una linea de la PC es la PRINCIPAL (se elige en la ventana): va
// primera y es la que usan "Descargar comprobantes" y el Verificador. Puede
// ser de cualquier tipo. (La carpeta "principal" es solo el nombre que tomo
// la instalacion vieja; no define nada.)
// =====================================================================

const { app, BrowserWindow, Tray, Menu, dialog, ipcMain, utilityProcess, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const AJUSTES = require('../ajustes');
const { iniciarActualizador } = require('./actualizador');
const { crearLector } = require('../basePedidos');

// Una sola copia por PC: esa copia maneja todas las lineas de la PC.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

const DATOS = path.join(app.getPath('appData'), 'WhatsAppSync');
const DIR_LINEAS = path.join(DATOS, 'lineas');
const DIR_OCR = path.join(DATOS, 'ocr');
const ARCHIVO_PREFS = path.join(DATOS, 'app.json');
const CLAVE_COMUN = path.join(DATOS, 'firebase', 'clave.json');
const NODOS = AJUSTES.NODOS || {};
// Proyecto de la base unica: https://<proyecto>-default-rtdb.firebaseio.com
const PROYECTO = (String(AJUSTES.DATABASE_URL || '').match(/^https:\/\/([a-z0-9-]+?)(-default-rtdb)?\./i) || [])[1] || '';
const MOTOR = path.join(__dirname, '..', 'index.js');
const MAX_LINEAS = 3;
fs.mkdirSync(DIR_LINEAS, { recursive: true });

app.setAppUserModelId('com.homepoint.whatsappsync');

let ventana = null;
let bandeja = null;
let saliendo = false;
const lineas = new Map();     // id -> linea (ver crearLinea)
let seleccionada = '';
let inicioConWindows = false;
const avisosMigracion = [];   // se muestran en la Actividad de la principal

function hoy() { return new Date().toDateString(); }

function leerPrefs() {
  try { return JSON.parse(fs.readFileSync(ARCHIVO_PREFS, 'utf8')); } catch (_) { return {}; }
}
function guardarPrefs(p) {
  try { fs.writeFileSync(ARCHIVO_PREFS, JSON.stringify(p, null, 2)); } catch (_) { /* no es critico */ }
}

// ---------------------------------------------------------------------
// Numeros y direcciones
// ---------------------------------------------------------------------
// Acepta el numero como venga (11 7646-0030, 011 15 7646 0030, +54 9 11...)
// y lo deja como 549 + 10 digitos, que es como lo informa WhatsApp.
function normalizarNumero(texto) {
  let d = String(texto || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('54') && d.length >= 12) {
    d = d.slice(2);
    if (d.startsWith('9')) d = d.slice(1);
  }
  if (d.startsWith('0')) d = d.slice(1);
  // "15" de celular despues del codigo de area (2, 3 o 4 digitos)
  if (d.length === 12) {
    for (const n of [2, 3, 4]) {
      if (d.slice(n, n + 2) === '15') { d = d.slice(0, n) + d.slice(n + 2); break; }
    }
  }
  return d.length === 10 ? '549' + d : '';
}

function numeroVisible(numero) {
  const d = String(numero || '').replace(/^549/, '');
  if (d.length !== 10) return numero || '';
  const area = d.startsWith('11') ? 2 : d.length - 8 > 2 ? d.length - 8 : 3;
  const resto = d.slice(area);
  return d.slice(0, area) + ' ' + resto.slice(0, resto.length - 4) + '-' + resto.slice(-4);
}

const RE_URL_BASE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(firebaseio\.com|firebasedatabase\.app)$/i;
function limpiarUrl(u) { return String(u || '').trim().replace(/\/+$/, ''); }

// Carpeta de la instalacion vieja (una sola linea, la de envios)
const ID_VIEJA = 'principal';
const NOMBRE_ENVIOS = 'Envíos';
function modoDe(L) { return L && L.cfg && L.cfg.modo === 'cobros' ? 'cobros' : 'envios'; }

// Siempre hay exactamente una principal (si hay lineas)
function ordenarLineas() {
  const lista = listaLineas();
  const elegida = lista.filter(L => L.cfg.principal);
  if (elegida.length !== 1) {
    const una = elegida[0] || lista.find(L => L.id === ID_VIEJA) || lista[0];
    for (const L of lista) {
      const debe = L === una;
      if (!!L.cfg.principal !== debe) { L.cfg.principal = debe; if (!L.respaldo) guardarCfg(L); }
    }
  }
  lista.sort((a, b) => (a.cfg.principal ? -1 : b.cfg.principal ? 1 : (a.cfg.creada || 0) - (b.cfg.creada || 0)));
  lineas.clear();
  for (const L of lista) lineas.set(L.id, L);
}

// ---------------------------------------------------------------------
// Lineas
// ---------------------------------------------------------------------
function crearLinea(id, cfg) {
  return {
    id,
    dir: path.join(DIR_LINEAS, id),
    cfg,
    motor: null,
    reinicio: null,
    estado: {
      conexion: 'iniciando',   // iniciando | qr | conectado | reconectando | reiniciando | falta-clave | duplicado | detenida
      numero: '',
      qr: '',
      dia: hoy(),
      mensajesHoy: 0,
      adjuntosHoy: 0,
      logs: []
    }
  };
}

function archivoLinea(L) { return path.join(L.dir, 'linea.json'); }
// Una sola clave para todas las lineas. La linea de respaldo (instalacion
// vieja que no se pudo migrar) sigue usando la suya, en la raiz.
function archivoClave(L) { return L && L.respaldo ? path.join(DATOS, 'clave-firebase.json') : CLAVE_COMUN; }

function guardarCfg(L) {
  fs.mkdirSync(L.dir, { recursive: true });
  fs.writeFileSync(archivoLinea(L), JSON.stringify(L.cfg, null, 2));
}

function proyectoDeArchivo(archivo) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8')).project_id || ''; } catch (_) { return ''; }
}
function proyectoDeClave(L) { return proyectoDeArchivo(archivoClave(L)); }
function nombreNodo(nodo) { return (NODOS[nodo] && NODOS[nodo].nombre) || nodo || ''; }

// Versiones anteriores: cada linea con su clave en su carpeta. La clave del
// proyecto unico pasa a firebase\clave.json y se borran las copias de las
// lineas (las de otros proyectos no sirven mas y tambien se borran).
function migrarClaveComun() {
  const archivos = listaLineas().filter(L => !L.respaldo).map(L => path.join(L.dir, 'clave-firebase.json')).filter(a => fs.existsSync(a));
  if (!archivos.length) return;
  if (!fs.existsSync(CLAVE_COMUN)) {
    const buena = archivos.find(a => proyectoDeArchivo(a) === PROYECTO);
    if (buena) {
      try {
        fs.mkdirSync(path.dirname(CLAVE_COMUN), { recursive: true });
        fs.copyFileSync(buena, CLAVE_COMUN);
        avisosMigracion.push('La clave de Firebase ahora es una sola para todas las líneas de esta PC.');
      } catch (e) {
        avisosMigracion.push('No se pudo pasar la clave de Firebase a la carpeta común (' + e.message + '). Se reintenta en el próximo arranque.');
        return;
      }
    }
  }
  if (!fs.existsSync(CLAVE_COMUN)) return;   // ninguna era del proyecto: se piden de nuevo, no se borra nada
  for (const a of archivos) { try { fs.unlinkSync(a); } catch (_) { /* no es critico */ } }
}

// Versiones anteriores: cada linea con su base. La que usaba la base unica
// pasa a ser la linea Envios; otra base no tiene nodo y hay que elegirlo.
function asignarNodo(L, id) {
  const cfg = L.cfg;
  if (cfg.nodo && NODOS[cfg.nodo]) return false;
  const url = String(cfg.databaseUrl || '').trim().replace(/\/+$/, '');
  const libre = !listaLineas().some(o => o !== L && o.cfg.nodo === AJUSTES.NODO_POR_DEFECTO);
  if ((!url || url === AJUSTES.DATABASE_URL || id === ID_VIEJA) && libre) {
    cfg.nodo = AJUSTES.NODO_POR_DEFECTO;
    cfg.nombre = nombreNodo(cfg.nodo);
  } else {
    cfg.nodo = '';
  }
  delete cfg.databaseUrl;
  return true;
}

function leerLineas() {
  let carpetas = [];
  try { carpetas = fs.readdirSync(DIR_LINEAS, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (_) { /* vacia */ }
  const lista = [];
  for (const id of carpetas) {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(DIR_LINEAS, id, 'linea.json'), 'utf8'));
      const L = crearLinea(id, cfg);
      let cambio = false;
      // Versiones anteriores: el tipo salia de la carpeta
      if (cfg.modo !== 'envios' && cfg.modo !== 'cobros') { cfg.modo = id === ID_VIEJA ? 'envios' : 'cobros'; cambio = true; }
      if ((cfg.avisosDespacho !== false) !== (cfg.modo === 'envios')) { cfg.avisosDespacho = cfg.modo === 'envios'; cambio = true; }
      // Versiones anteriores: alias cargados a mano (ya no se usan)
      if ('alias' in cfg) { delete cfg.alias; cambio = true; }
      if (id === ID_VIEJA && cfg.nombre === 'Principal') { cfg.nombre = NOMBRE_ENVIOS; cambio = true; }
      if ('databaseUrl' in cfg || !cfg.nodo) cambio = true;
      lista.push(L);
      L.cambio = cambio;
    } catch (_) { /* carpeta sin linea.json: se ignora */ }
  }
  for (const L of lista) lineas.set(L.id, L);
  // Primero las que ya tenian la base unica (asi "envios" queda para ellas)
  const pendientes = lista.filter(L => L.cambio).sort((a, b) => (a.id === ID_VIEJA ? -1 : b.id === ID_VIEJA ? 1 : 0));
  for (const L of pendientes) {
    if (asignarNodo(L, L.id) && !L.cfg.nodo) {
      avisosMigracion.push('La línea "' + (L.cfg.nombre || L.id) + '" usaba otra base de Firebase: en «Datos de la línea» → Editar, elegí qué línea es.');
    }
    guardarCfg(L);
    delete L.cambio;
  }
  ordenarLineas();
}

function listaLineas() { return [...lineas.values()]; }

// Version anterior: todo en la raiz de la carpeta de datos. Se mueve a
// lineas\principal (mismo disco: es un renombre, no se copia nada). Si algo
// falla, se devuelve todo a su lugar y sigue funcionando como antes.
const ARCHIVOS_DE_LINEA = ['clave-firebase.json', 'sesion', 'lids.json', 'clientes-tel.json',
  'descartados.json', 'limpieza-cotizaciones.json', 'logs', 'qr.html'];

function migrarInstalacionVieja() {
  const destino = path.join(DIR_LINEAS, 'principal');
  if (!fs.existsSync(path.join(DATOS, 'clave-firebase.json')) || fs.existsSync(destino)) return;
  const movidos = [];
  try {
    fs.mkdirSync(destino, { recursive: true });
    for (const nombre of ARCHIVOS_DE_LINEA) {
      const de = path.join(DATOS, nombre);
      if (!fs.existsSync(de)) continue;
      fs.renameSync(de, path.join(destino, nombre));
      movidos.push(nombre);
    }
    const cfg = {
      nodo: AJUSTES.NODO_POR_DEFECTO,
      nombre: NOMBRE_ENVIOS,
      modo: 'envios',
      principal: true,
      numero: AJUSTES.NUMERO_ESPERADO,
      pedidosUrl: AJUSTES.PEDIDOS_DATABASE_URL || '',
      avisosDespacho: true,
      creada: Date.now()
    };
    fs.writeFileSync(path.join(destino, 'linea.json'), JSON.stringify(cfg, null, 2));
    avisosMigracion.push('Se pasó la instalación anterior a la línea "' + NOMBRE_ENVIOS + '" (no hace falta volver a escanear el QR).');
  } catch (e) {
    for (const nombre of movidos) {
      try { fs.renameSync(path.join(destino, nombre), path.join(DATOS, nombre)); } catch (_) { /* se intenta el resto */ }
    }
    try { fs.rmSync(destino, { recursive: true, force: true }); } catch (_) { /* nada */ }
    avisosMigracion.push('No se pudo pasar la instalación anterior a "lineas" (' + e.message + '). Se reintenta en el próximo arranque.');
  }
}

// Si la migracion fallo, la instalacion vieja sigue andando desde la raiz.
function lineaDeRespaldo() {
  if (lineas.size || !fs.existsSync(path.join(DATOS, 'clave-firebase.json'))) return;
  const L = crearLinea(ID_VIEJA, {
    nodo: AJUSTES.NODO_POR_DEFECTO, nombre: NOMBRE_ENVIOS, modo: 'envios', principal: true, numero: AJUSTES.NUMERO_ESPERADO,
    pedidosUrl: AJUSTES.PEDIDOS_DATABASE_URL || '', avisosDespacho: true
  });
  L.dir = DATOS;
  L.respaldo = true;
  lineas.set(L.id, L);
}

// ---------------------------------------------------------------------
// Sincronizador (uno por linea)
// ---------------------------------------------------------------------
function anotar(L, linea) {
  L.estado.logs.push(linea);
  if (L.estado.logs.length > 150) L.estado.logs.splice(0, L.estado.logs.length - 150);
}

function iniciarMotor(L) {
  clearTimeout(L.reinicio);
  if (L.motor || saliendo || !lineas.has(L.id)) return;
  if (!L.respaldo && !NODOS[L.cfg.nodo]) {
    L.estado.conexion = 'sin-nodo';
    actualizar();
    pedirAtencion(L, 'Falta elegir qué línea es');
    return;
  }
  if (!fs.existsSync(archivoClave(L))) {
    L.estado.conexion = 'falta-clave';
    actualizar();
    pedirAtencion(L, 'Falta la clave de Firebase');
    return;
  }
  L.estado.conexion = 'iniciando';
  actualizar();
  const env = { ...process.env, WAS_DATOS: L.dir, WAS_OCR: DIR_OCR, WAS_CLAVE: archivoClave(L) };
  if (L.reemplazar) { env.WAS_REEMPLAZAR = '1'; L.reemplazar = false; }
  const m = utilityProcess.fork(MOTOR, [], {
    env,
    stdio: 'ignore',
    serviceName: 'WhatsAppSync ' + (L.cfg.nombre || L.id)
  });
  L.motor = m;
  m.on('message', (e) => recibir(L, e));
  m.on('exit', (codigo) => {
    if (L.motor === m) L.motor = null;
    if (saliendo || m.detenido || !lineas.has(L.id)) return;   // se detuvo a proposito
    if (codigo === 2 && L.estado.conexion === 'clave-mala') {   // clave invalida: no tiene sentido reintentar
      actualizar();
      pedirAtencion(L, 'La clave de Firebase no sirve');
      return;
    }
    if (codigo === 2) {               // falta configurar algo
      L.estado.conexion = fs.existsSync(archivoClave(L)) ? 'reiniciando' : 'falta-clave';
      actualizar();
      if (L.estado.conexion === 'falta-clave') { pedirAtencion(L, 'Falta la clave de Firebase'); return; }
    } else if (codigo === 3) {        // otra copia tomo la conexion
      L.estado.conexion = 'duplicado';
      actualizar();
      pedirAtencion(L, 'Hay otra copia conectada');
      return;
    } else if (codigo === 4) {        // el nodo de la linea ya es de otro numero
      L.estado.conexion = 'nodo-ocupado';
      actualizar();
      pedirAtencion(L, 'Esa línea ya la usa otro número');
      return;
    }
    L.estado.conexion = 'reiniciando';
    actualizar();
    L.reinicio = setTimeout(() => iniciarMotor(L), 15000);
  });
}

function detenerMotor(L) {
  clearTimeout(L.reinicio);
  if (!L.motor) return Promise.resolve();
  const m = L.motor;
  m.detenido = true;
  return new Promise(resolver => {
    let hecho = false;
    const listo = () => {
      if (hecho) return;
      hecho = true;
      if (L.motor === m) L.motor = null;
      resolver();
    };
    m.once('exit', listo);
    // Se le pide que cierre con calma (termina de guardar la sesion de
    // WhatsApp); cortarlo de golpe a mitad de una escritura la rompia y
    // WhatsApp quedaba conectado pero sin recibir mensajes. Si en 6 s no
    // salio, se corta igual.
    try { m.postMessage({ tipo: 'detener' }); } catch (_) { try { m.kill(); } catch (__) { /* ya termino */ } }
    setTimeout(() => { if (!hecho) { try { m.kill(); } catch (_) { /* ya termino */ } } }, 6000);
    setTimeout(listo, 8000);
  });
}

async function reiniciarMotor(L) {
  await detenerMotor(L);
  iniciarMotor(L);
}

// Desvincula de verdad (tambien del lado del celular): se lo pide al motor,
// que cierra la sesion de WhatsApp. Si no responde, se borra la sesion local.
function desvincularMotor(L) {
  clearTimeout(L.reinicio);
  return new Promise(resolver => {
    const m = L.motor;
    let espera = null;
    let hecho = false;
    const fin = () => {
      if (hecho) return;
      hecho = true;
      clearTimeout(espera);
      if (L.motor === m) L.motor = null;
      try { fs.rmSync(path.join(L.dir, 'sesion'), { recursive: true, force: true }); } catch (_) { /* nada */ }
      resolver();
    };
    if (!m) return fin();
    m.detenido = true;
    espera = setTimeout(() => { try { m.kill(); } catch (_) { /* ya termino */ } fin(); }, 9000);
    m.once('exit', fin);
    try { m.postMessage({ tipo: 'desvincular' }); } catch (_) { m.kill(); }
  });
}

function recibir(L, e) {
  if (!e || !e.tipo) return;
  const s = L.estado;
  if (s.dia !== hoy()) { s.dia = hoy(); s.mensajesHoy = 0; s.adjuntosHoy = 0; }
  switch (e.tipo) {
    case 'log':
      anotar(L, e.linea);
      break;
    case 'qr': {
      const primera = s.conexion !== 'qr';
      s.conexion = 'qr';
      s.qr = e.qr;
      if (primera) pedirAtencion(L, 'Hay que escanear el QR');
      break;
    }
    case 'conectado':
      s.conexion = 'conectado';
      s.numero = e.numero || '';
      s.qr = '';
      break;
    case 'desconectado':
      if (s.conexion !== 'qr') s.conexion = 'reconectando';
      break;
    case 'mensajes':
      s.mensajesHoy += e.n || 0;
      break;
    case 'adjunto':
      s.adjuntosHoy++;
      break;
    case 'falta-clave':
      s.conexion = 'falta-clave';
      break;
    case 'clave-mala':
      s.conexion = 'clave-mala';
      s.motivo = e.motivo || '';
      break;
    case 'nodo-ocupado':
      s.conexion = 'nodo-ocupado';
      s.ocupadoPor = { numero: e.numero || '', numeroVisible: numeroVisible(e.numero), pc: e.pc || '' };
      break;
  }
  actualizar();
}

// ---------------------------------------------------------------------
// Ventana y bandeja
// ---------------------------------------------------------------------
const ICONOS = {
  ok: nativeImage.createFromPath(path.join(__dirname, 'bandeja-ok.png')),
  espera: nativeImage.createFromPath(path.join(__dirname, 'bandeja-espera.png')),
  error: nativeImage.createFromPath(path.join(__dirname, 'bandeja-error.png'))
};

const TEXTOS = {
  iniciando: 'Iniciando...',
  qr: 'Esperando el QR',
  conectado: 'Conectado',
  reconectando: 'Reconectando...',
  reiniciando: 'Reiniciando...',
  'falta-clave': 'Falta la clave',
  'clave-mala': 'La clave no sirve',
  duplicado: 'Otra copia conectada',
  'nodo-ocupado': 'Línea usada por otro número',
  'sin-nodo': 'Falta elegir la línea',
  detenida: 'Detenida'
};
const ERRORES = ['falta-clave', 'clave-mala', 'duplicado', 'nodo-ocupado', 'sin-nodo'];

function datosLinea(L) {
  return {
    id: L.id,
    nodo: L.cfg.nodo || '',
    nombre: L.cfg.nombre || nombreNodo(L.cfg.nodo) || L.id,
    numero: L.cfg.numero || '',
    numeroVisible: numeroVisible(L.cfg.numero),
    pedidosUrl: L.cfg.pedidosUrl || '',
    avisosDespacho: L.cfg.avisosDespacho !== false,
    modo: modoDe(L),
    principal: !!L.cfg.principal,
    proyecto: proyectoDeClave(L),
    respaldo: !!L.respaldo,
    ...L.estado
  };
}

function estadoVentana() {
  return {
    lineas: listaLineas().map(datosLinea),
    seleccionada,
    // Lineas posibles y si ya estan en esta PC (para el formulario)
    nodos: Object.entries(NODOS).map(([id, n]) => ({
      id, nombre: n.nombre, pedidos: n.pedidos || '',
      usadaPor: (listaLineas().find(L => L.cfg.nodo === id) || {}).id || ''
    })),
    clave: { hay: fs.existsSync(CLAVE_COMUN), proyecto: proyectoDeArchivo(CLAVE_COMUN) },
    maxLineas: MAX_LINEAS,
    inicioConWindows,
    version: app.getVersion(),
    actualizacion: estadoActualizacion
  };
}

// ---------------------------------------------------------------------
// Actualizacion automatica (ver actualizador.js)
// ---------------------------------------------------------------------
let estadoActualizacion = '';

// Lo de la actualizacion va a la Actividad de todas las lineas y a
// actualizaciones.log en la carpeta de datos.
function logGeneral(texto) {
  const linea = '[' + new Date().toLocaleString('es-AR', { hour12: false }) + '] ' + texto;
  for (const L of lineas.values()) anotar(L, linea);
  try { fs.appendFileSync(path.join(DATOS, 'actualizaciones.log'), linea + '\r\n'); } catch (_) { /* no es critico */ }
  actualizar();
}

let pendienteVentana = null;
function actualizar() {
  if (bandeja) {
    const ls = listaLineas();
    const estados = ls.map(L => L.estado.conexion);
    const icono = !ls.length || estados.some(c => ERRORES.includes(c)) ? ICONOS.error
      : estados.every(c => c === 'conectado') ? ICONOS.ok : ICONOS.espera;
    bandeja.setImage(icono);
    const filas = ls.length
      ? ls.map(L => L.cfg.nombre + ': ' + TEXTOS[L.estado.conexion] +
          (L.estado.conexion === 'conectado' ? ' (' + L.estado.mensajesHoy + ' msj hoy)' : ''))
      : ['Sin líneas configuradas'];
    // Windows corta el tooltip en 127 caracteres
    bandeja.setToolTip(['WhatsAppSync', ...filas].join('\n').slice(0, 127));
  }
  // Los logs llegan seguido: a la ventana se le manda como mucho cada 150 ms
  if (!pendienteVentana) {
    pendienteVentana = setTimeout(() => {
      pendienteVentana = null;
      if (ventana && !ventana.isDestroyed()) ventana.webContents.send('estado', estadoVentana());
    }, 150);
  }
}

// Una linea necesita algo (QR, clave...): se abre la ventana en esa linea y,
// si hay varias, un globo dice cual.
function pedirAtencion(L, motivo) {
  // No le saca la pantalla a otra linea que tambien esta esperando algo
  const actual = lineas.get(seleccionada);
  const visible = ventana && !ventana.isDestroyed() && ventana.isVisible();
  const ocupada = actual && actual !== L && visible && (actual.estado.conexion === 'qr' || ERRORES.includes(actual.estado.conexion));
  if (!ocupada) seleccionada = L.id;
  mostrarVentana();
  if (lineas.size > 1 && bandeja && bandeja.displayBalloon) {
    bandeja.displayBalloon({ iconType: 'warning', title: 'WhatsAppSync · ' + L.cfg.nombre, content: motivo + '.' });
  }
  actualizar();
}

function crearVentana() {
  ventana = new BrowserWindow({
    width: 480,
    height: 800,
    minWidth: 400,
    minHeight: 520,
    show: false,
    title: 'WhatsAppSync',
    icon: path.join(__dirname, 'icono.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f5f5f2',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  ventana.removeMenu();
  ventana.loadFile(path.join(__dirname, 'ventana.html'));
  ventana.webContents.on('did-finish-load', actualizar);

  // Cerrar o minimizar = esconder en la bandeja. No se detiene nada.
  ventana.on('close', (e) => {
    if (saliendo) return;
    e.preventDefault();
    ventana.hide();
    avisoPrimeraVez();
  });
  ventana.on('minimize', (e) => {
    e.preventDefault();
    ventana.hide();
    avisoPrimeraVez();
  });
}

function avisoPrimeraVez() {
  const p = leerPrefs();
  if (p.avisoBandeja) return;
  p.avisoBandeja = true;
  guardarPrefs(p);
  if (bandeja && bandeja.displayBalloon) {
    bandeja.displayBalloon({
      iconType: 'info',
      title: 'WhatsAppSync sigue funcionando',
      content: 'Quedó en la bandeja, al lado del reloj. Para abrirlo, hacé clic en su ícono.'
    });
  }
}

function mostrarVentana() {
  if (!ventana || ventana.isDestroyed()) crearVentana();
  if (ventana.isMinimized()) ventana.restore();
  ventana.show();
  ventana.focus();
}

function abrirAgregar() {
  mostrarVentana();
  const enviar = () => ventana.webContents.send('abrir-agregar');
  if (ventana.webContents.isLoading()) ventana.webContents.once('did-finish-load', enviar); else enviar();
}

function menuBandeja() {
  const ls = listaLineas();
  const reiniciar = ls.length > 1
    ? { label: 'Reiniciar conexión', submenu: ls.map(L => ({ label: L.cfg.nombre, click: () => reiniciarMotor(L) })) }
    : { label: 'Reiniciar conexión', enabled: ls.length === 1, click: () => ls[0] && reiniciarMotor(ls[0]) };
  return Menu.buildFromTemplate([
    { label: 'Abrir WhatsAppSync', click: mostrarVentana },
    { label: 'Agregar línea...', enabled: ls.length < MAX_LINEAS, click: abrirAgregar },
    { type: 'separator' },
    reiniciar,
    { label: 'Abrir carpeta de datos', click: () => shell.openPath(DATOS) },
    {
      label: 'Iniciar con Windows',
      type: 'checkbox',
      checked: inicioConWindows,
      click: (item) => configurarInicio(item.checked)
    },
    { type: 'separator' },
    { label: 'Salir...', click: confirmarSalida }
  ]);
}
function refrescarMenu() { if (bandeja) bandeja.setContextMenu(menuBandeja()); }

async function confirmarSalida() {
  const r = await dialog.showMessageBox(ventana && ventana.isVisible() ? ventana : null, {
    type: 'warning',
    buttons: ['Seguir funcionando', 'Salir igual'],
    defaultId: 0,
    cancelId: 0,
    title: 'WhatsAppSync',
    message: '¿Salir de WhatsAppSync?',
    detail: 'Mientras esté cerrado no se guardan los mensajes ni los comprobantes de ninguna línea. ' +
      'Al volver a abrirlo recupera lo que haya entrado.'
  });
  if (r.response !== 1) return;
  saliendo = true;
  await Promise.all(listaLineas().map(detenerMotor));
  app.quit();
}

function configurarInicio(si) {
  app.setLoginItemSettings({ openAtLogin: !!si, args: ['--oculto'] });
  inicioConWindows = !!si;
  refrescarMenu();
  actualizar();
}

// ---------------------------------------------------------------------
// Alta y cambios de lineas
// ---------------------------------------------------------------------
// La clave es una sola por PC: se elige una vez y sirve para todas las lineas.
async function elegirArchivoClave() {
  const r = await dialog.showOpenDialog(ventana, {
    title: 'Elegí el archivo de clave de Firebase (.json)',
    filters: [{ name: 'Clave de Firebase', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths[0]) return null;
  let clave;
  try { clave = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch (e) {
    return { error: 'No se pudo leer el archivo: ' + e.message };
  }
  if (clave.type !== 'service_account' || !clave.private_key || !clave.project_id) {
    return { error: 'Ese archivo no es una clave de cuenta de servicio de Firebase.' };
  }
  if (PROYECTO && clave.project_id !== PROYECTO) {
    return { error: 'Esa clave es del proyecto "' + clave.project_id + '". Tiene que ser del proyecto "' + PROYECTO + '".' };
  }
  return { clave };
}

// Guarda la clave comun y arranca las lineas que la estaban esperando
async function guardarClaveComun() {
  const r = await elegirArchivoClave();
  if (!r) return { ok: false };
  if (r.error) return { ok: false, error: r.error };
  fs.mkdirSync(path.dirname(CLAVE_COMUN), { recursive: true });
  fs.writeFileSync(CLAVE_COMUN, JSON.stringify(r.clave, null, 2));
  for (const L of listaLineas()) {
    if (!L.respaldo && (L.estado.conexion === 'falta-clave' || L.estado.conexion === 'clave-mala')) reiniciarMotor(L);
  }
  actualizar();
  return { ok: true, proyecto: r.clave.project_id };
}

// La base de pedidos se lee con la clave de esta PC (ver ../basePedidos.js):
// tiene que darle permiso de lectura y tener indice en "timestamp".
async function probarBasePedidos(url, clave) {
  try {
    const lector = crearLector(clave);
    const r = await lector.pedir(url + '/pedidos.json?orderBy=%22timestamp%22&limitToLast=1', 20000);
    if (r.ok) return '';
    if (r.status === 401 || r.status === 403) return 'La clave de esta PC no tiene permiso para leer esa base de pedidos. Hay que dárselo en Google Cloud a: ' + lector.correo();
    if (r.status === 400) return 'La base de pedidos no tiene índice en "timestamp" para "pedidos" (reglas de esa base: ".indexOn": ["timestamp"]).';
    if (r.status === 404) return 'No existe esa base de pedidos. Revisá la dirección.';
    return 'La base de pedidos respondió con error ' + r.status + '.';
  } catch (e) {
    return 'No se pudo conectar con la base de pedidos (' + (e && e.message ? e.message : e) + ').';
  }
}

async function guardarLinea(datos) {
  const editando = datos.id ? lineas.get(datos.id) : null;
  if (datos.id && !editando) return { ok: false, error: 'Esa línea ya no existe.' };
  if (!editando && lineas.size >= MAX_LINEAS) return { ok: false, error: 'Ya hay ' + MAX_LINEAS + ' líneas en esta PC.' };

  // Que linea es (nodo en Firebase). La de respaldo es siempre Envios.
  const nodo = editando && editando.respaldo ? AJUSTES.NODO_POR_DEFECTO : String(datos.nodo || '');
  if (!NODOS[nodo]) return { ok: false, campo: 'nodo', error: 'Elegí qué línea es.' };
  const otras = listaLineas().filter(L => L !== editando);
  if (otras.some(L => L.cfg.nodo === nodo)) {
    return { ok: false, campo: 'nodo', error: 'La línea ' + nombreNodo(nodo) + ' ya está en esta PC.' };
  }
  const nombre = nombreNodo(nodo);

  // Tipo: libre, al agregar o al editar
  const modo = datos.modo === 'cobros' ? 'cobros' : 'envios';
  const numero = normalizarNumero(datos.numero);
  if (!numero) return { ok: false, campo: 'numero', error: 'El número tiene que tener código de área y número: 10 dígitos, como 11 7646-0030.' };
  if (otras.some(L => L.cfg.numero === numero)) {
    return { ok: false, campo: 'numero', error: 'Ese número ya está en otra línea de esta PC.' };
  }
  if (!fs.existsSync(archivoClave(editando))) {
    return { ok: false, campo: 'clave', error: 'Elegí el archivo de clave de Firebase (una sola vez para todas las líneas de esta PC).' };
  }

  const pedidosUrl = limpiarUrl(datos.pedidosUrl);
  if (pedidosUrl) {
    if (!RE_URL_BASE.test(pedidosUrl)) return { ok: false, campo: 'pedidosUrl', error: 'La dirección de la base de pedidos no es válida.' };
    if (pedidosUrl === limpiarUrl(AJUSTES.DATABASE_URL)) return { ok: false, campo: 'pedidosUrl', error: 'La base de pedidos no puede ser la misma que la de WhatsApp.' };
    if (!editando || pedidosUrl !== limpiarUrl(editando.cfg.pedidosUrl)) {
      const problema = await probarBasePedidos(pedidosUrl, archivoClave(editando));
      if (problema) return { ok: false, campo: 'pedidosUrl', error: problema };
    }
  }

  let L = editando;
  if (!L) {
    let id = nodo;
    for (let i = 2; id === ID_VIEJA || lineas.has(id) || fs.existsSync(path.join(DIR_LINEAS, id)); i++) id = nodo + '-' + i;
    // La primera linea de la PC queda como principal
    L = crearLinea(id, { creada: Date.now(), principal: lineas.size === 0 });
  }
  const antes = { ...L.cfg };
  L.cfg = { ...L.cfg, nodo, nombre, numero, pedidosUrl, modo, avisosDespacho: modo === 'envios' };
  delete L.cfg.alias;
  delete L.cfg.databaseUrl;
  if (L.respaldo) {
    // Instalacion vieja que no se pudo migrar: sigue en la raiz
  } else {
    guardarCfg(L);
  }
  if (!editando) {
    lineas.set(L.id, L);
    ordenarLineas();
    seleccionada = L.id;
    refrescarMenu();
    iniciarMotor(L);
  } else if (antes.numero !== numero || antes.nodo !== nodo || antes.pedidosUrl !== pedidosUrl ||
             antes.modo !== modo || ERRORES.includes(L.estado.conexion)) {
    // Si cambio el numero, el motor ve que la sesion es de otro telefono,
    // la desvincula y muestra un QR nuevo.
    reiniciarMotor(L);
  }
  refrescarMenu();
  actualizar();
  return { ok: true, id: L.id };
}

async function quitarLinea(id) {
  const L = lineas.get(id);
  if (!L) return false;
  const r = await dialog.showMessageBox(ventana, {
    type: 'warning',
    buttons: ['Cancelar', 'Quitar línea'],
    defaultId: 0,
    cancelId: 0,
    title: 'WhatsAppSync',
    message: '¿Quitar la línea "' + L.cfg.nombre + '" de esta PC?',
    detail: 'Se desvincula el WhatsApp ' + numeroVisible(L.cfg.numero) + ' de esta PC y se borra su sesión acá. ' +
      'Lo guardado en Firebase no se toca. Se puede volver a agregar cuando quieras (en esta PC o en otra).'
  });
  if (r.response !== 1) return false;
  await desvincularMotor(L);
  lineas.delete(id);
  if (L.respaldo) {
    for (const nombre of ARCHIVOS_DE_LINEA) {
      try { fs.rmSync(path.join(DATOS, nombre), { recursive: true, force: true }); } catch (_) { /* nada */ }
    }
  } else {
    try { fs.rmSync(L.dir, { recursive: true, force: true }); } catch (_) { /* nada */ }
  }
  ordenarLineas();   // si era la principal, la siguiente pasa a serlo
  if (seleccionada === id) seleccionada = (listaLineas()[0] || {}).id || '';
  refrescarMenu();
  actualizar();
  return true;
}

// Elegir otra linea como principal
function hacerPrincipal(id) {
  const elegida = lineas.get(id);
  if (!elegida || elegida.cfg.principal) return false;
  for (const L of lineas.values()) {
    const debe = L === elegida;
    if (!!L.cfg.principal !== debe) { L.cfg.principal = debe; if (!L.respaldo) guardarCfg(L); }
  }
  ordenarLineas();
  refrescarMenu();
  actualizar();
  return true;
}

// La linea ya la usaba otro numero (en Firebase): tomarla igual, a proposito
async function reemplazarNodo(id) {
  const L = lineas.get(id);
  if (!L) return false;
  const otro = (L.estado.ocupadoPor && L.estado.ocupadoPor.numeroVisible) || 'otro número';
  const r = await dialog.showMessageBox(ventana, {
    type: 'warning',
    buttons: ['Cancelar', 'Usar este número'],
    defaultId: 0,
    cancelId: 0,
    title: 'WhatsAppSync',
    message: '¿Pasar la línea ' + L.cfg.nombre + ' al ' + numeroVisible(L.cfg.numero) + '?',
    detail: 'Hasta ahora la usaba el ' + otro + '. Si ese número sigue funcionando en otra PC, quitalo allá primero: ' +
      'dos números en la misma línea mezclan los datos. Lo ya guardado no se borra.'
  });
  if (r.response !== 1) return false;
  L.reemplazar = true;
  await reiniciarMotor(L);
  return true;
}

// ---------------------------------------------------------------------
// Acciones desde la ventana
// ---------------------------------------------------------------------
function linea(id) { return lineas.get(id) || null; }

ipcMain.handle('estado', () => estadoVentana());
ipcMain.handle('seleccionar', (_e, id) => { if (lineas.has(id)) { seleccionada = id; actualizar(); } });

// Clave de Firebase de la PC (desde el formulario o desde el aviso de la linea)
ipcMain.handle('elegir-clave', () => guardarClaveComun());
ipcMain.handle('reemplazar-nodo', (_e, id) => reemplazarNodo(id));

ipcMain.handle('guardar-linea', (_e, datos) => guardarLinea(datos || {}));
ipcMain.handle('quitar-linea', (_e, id) => quitarLinea(id));
ipcMain.handle('hacer-principal', (_e, id) => hacerPrincipal(id));
ipcMain.handle('reiniciar', (_e, id) => { const L = linea(id); return L ? reiniciarMotor(L) : null; });
ipcMain.handle('abrir-carpeta', (_e, id) => { const L = linea(id); return shell.openPath(L ? L.dir : DATOS); });
ipcMain.handle('inicio-windows', (_e, si) => configurarInicio(si));

ipcMain.handle('desvincular', async (_e, id) => {
  const L = linea(id);
  if (!L) return false;
  const r = await dialog.showMessageBox(ventana, {
    type: 'warning',
    buttons: ['Cancelar', 'Desvincular'],
    defaultId: 0,
    cancelId: 0,
    title: 'WhatsAppSync',
    message: '¿Desvincular el WhatsApp de "' + L.cfg.nombre + '"?',
    detail: 'Se cierra la sesión de ' + numeroVisible(L.cfg.numero) + ' en esta PC y aparece un QR nuevo para vincular. ' +
      'Los mensajes ya guardados en Firebase no se tocan.'
  });
  if (r.response !== 1) return false;
  await desvincularMotor(L);
  L.estado.numero = '';
  iniciarMotor(L);
  return true;
});

// ---------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------
// Abrirlo de nuevo (ya estando abierto) no muestra la ventana: solo avisa
// que ya esta funcionando en la bandeja.
app.on('second-instance', () => {
  if (bandeja && bandeja.displayBalloon) {
    bandeja.displayBalloon({
      iconType: 'info',
      title: 'WhatsAppSync ya está funcionando',
      content: 'Está en la bandeja, al lado del reloj. Para ver la ventana, hacé clic en su ícono.'
    });
  }
});

// Sin ventanas visibles la app sigue viva en la bandeja
app.on('window-all-closed', (e) => { if (!saliendo) e.preventDefault(); });

app.whenReady().then(() => {
  // La primera vez queda configurado para arrancar solo con Windows
  const prefs = leerPrefs();
  if (!prefs.inicioConfigurado) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--oculto'] });
    prefs.inicioConfigurado = true;
    guardarPrefs(prefs);
  }
  inicioConWindows = app.getLoginItemSettings({ args: ['--oculto'] }).openAtLogin;

  migrarInstalacionVieja();
  leerLineas();
  migrarClaveComun();
  lineaDeRespaldo();
  const ls = listaLineas();
  seleccionada = ls.length ? ls[0].id : '';
  if (ls.length) for (const a of avisosMigracion) anotar(ls[0], '[WhatsAppSync] ' + a);

  bandeja = new Tray(ICONOS.espera);
  bandeja.setToolTip('WhatsAppSync');
  refrescarMenu();
  bandeja.on('click', mostrarVentana);

  crearVentana();
  // Siempre arranca escondido en la bandeja (con Windows o abierto a mano):
  // la ventana se abre solo con clic en el icono, o sola si hace falta algo
  // (escanear el QR, cargar la clave, otra copia conectada, ninguna linea).
  avisoPrimeraVez();

  if (!ls.length) abrirAgregar();
  for (const L of ls) iniciarMotor(L);
  actualizar();

  iniciarActualizador({
    app,
    urlBase: AJUSTES.DATABASE_URL,   // base de Envios: ahi se publica el aviso de version nueva
    log: logGeneral,
    alCambiar: (texto) => { estadoActualizacion = texto; actualizar(); },
    // Antes de instalar se detienen las lineas con calma (la sesion de
    // WhatsApp queda bien guardada) y se marca la salida para que cerrar la
    // ventana no lo impida.
    antesDeInstalar: async () => {
      saliendo = true;
      await Promise.all(listaLineas().map(detenerMotor));
      if (bandeja) { bandeja.destroy(); bandeja = null; }
    }
  });
});

// Al salir se cierran los motores con calma (ver detenerMotor) y recien
// despues se termina de salir.
let motoresDetenidos = false;
app.on('before-quit', (ev) => {
  saliendo = true;
  if (motoresDetenidos) return;
  const activos = [...lineas.values()].filter(L => L.motor);
  if (!activos.length) { motoresDetenidos = true; return; }
  ev.preventDefault();
  Promise.all(activos.map(detenerMotor)).finally(() => { motoresDetenidos = true; app.quit(); });
});
