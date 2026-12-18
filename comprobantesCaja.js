// === COMPROBANTES DE PAGO EN EL HISTORIAL DE LA CAJA ===
// WhatsAppSync (PC del local) guarda cada comprobante que manda un cliente en
// un proyecto de Firebase aparte, dentro del nodo de su línea:
//   imgsIdx/{id}      = { tel, t, monto, comp, cat, yo, pedido, conf, metodo, verif }
//                       índice liviano, sin la imagen
//   imgs/{tel}/{id}/d = la imagen (JPG en base64); se baja apenas llega
//   asigManual/{id}   = { pedido?, t, por, descartado? } corrección a mano
//   cuitManual/{id}   = { cuit, t, por } CUIT de quien transfiere, cargado a mano
//                       cuando el índice trae sinCuitEmisor (no se pudo leer)
//   info/estado       = { con, qr, desde, t, ult, ctl } latido de WhatsAppSync
//   control/pedido    = { tipo: 'reiniciar', id, t, por } reinicia esa línea
//   control/res       = { id, ok, msg } lo que contesta WhatsAppSync
//
// Este módulo muestra en cada pedido si llegó el comprobante, deja verlo y
// junta los que no son de ningún pedido en la bandeja "Sin pedido". Lo carga
// sólo historialRecientes.html; historialRecientes.js lo usa si está. La
// tablet y el colector comparten ese archivo pero no cargan éste.
// Va después de comprobantesLogica.js (a qué pedido es cada comprobante).
(function (global) {
  'use strict';

  // Línea de WhatsApp de cada punto de venta (puntoVenta.js). Si la línea aún
  // no está conectada no se muestra nada; cuando se conecte, aparece sola.
  const LINEAS = { '1': 'lineas/munro/', '2': 'lineas/caseros/' };

  const LATIDO_VIEJO_MS = 15 * 60000;     // WhatsAppSync anota un latido cada 5 min
  const SIN_CONEXION_MS = 3 * 60000;
  const SUGERENCIAS = 3;

  // A qué pedido corresponde cada comprobante: comprobantesLogica.js
  const { esCancelado, llevaTransferencia, importesIguales, emparejar, resumir, avisoDe, haceCuanto,
    soloDigitos, formatearCuit, mascaraCuit, errorCuit } = global.ComprobantesLogica;

  // ------------------------------------------------------------- estado --
  const raiz = LINEAS[global.PuntoVenta ? PuntoVenta.actual() : ''] || '';
  let app = null;
  // off (sin configurar) | cargando | login | error | sinlinea | listo
  let estado = 'off';
  let refs = [];                   // [referencia, función que escucha]
  const alConectar = [];
  let indice = null;
  let manual = null;
  let cuits;                       // undefined = todavía no llegó · null = no se puede leer
  let info;                        // undefined = todavía no llegó
  let reparto = { porPedido: new Map(), sueltos: [] };
  let filtroSin = false;
  let recienConectado = false;     // acaba de poner la contraseña: se le confirma
  let vistos = null;               // comprobantes ya mostrados (para animar sólo los nuevos)
  const nuevos = new Map();        // id -> hora en que apareció
  const fotos = new Map();         // id -> url
  const fotosPend = new Map();

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plata = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
  const horaDe = t => new Date(t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const esperadoDe = p => montoATransferir((p || {}).pagos);
  const nombreDe = p => ((p || {}).cliente || {}).nombre || 'Sin nombre';
  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);

  const IC_RECIBO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.8h12v18.4l-2.4-1.6-2.4 1.6-1.2-.8-1.2.8-2.4-1.6L6 21.2z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/></svg>';
  const IC_RELOJ = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';

  // ------------------------------------------------------------- sesión --
  // La base de WhatsApp tiene sus propios usuarios: mismo email y contraseña.
  // Si el usuario no existe ahí se crea, después de confirmar la contraseña
  // contra la caja (igual que waIniciarSesion en pedidosv2).
  async function iniciarSesion(clave) {
    const principal = firebase.auth().currentUser;
    if (!principal || !principal.email) throw { code: 'sin-usuario' };
    const email = principal.email;
    try {
      await app.auth().signInWithEmailAndPassword(email, clave);
    } catch (err) {
      const code = err && err.code;
      if (code !== 'auth/user-not-found' && code !== 'auth/invalid-credential' && code !== 'auth/invalid-login-credentials') throw err;
      await principal.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(email, clave));
      try {
        await app.auth().createUserWithEmailAndPassword(email, clave);
      } catch (e2) {
        if (e2 && e2.code === 'auth/email-already-in-use') throw { code: 'otra-clave' };
        throw e2;
      }
    }
  }

  function textoErrorSesion(err) {
    switch (err && err.code) {
      case 'sin-usuario': return 'Primero iniciá sesión en la caja.';
      case 'otra-clave': return 'Este usuario tiene otra contraseña en WhatsApp. Pedile al administrador que la iguale.';
      case 'auth/user-not-found':
      case 'auth/invalid-credential':
      case 'auth/invalid-login-credentials':
      case 'auth/wrong-password': return 'Contraseña incorrecta.';
      case 'auth/too-many-requests': return 'Demasiados intentos. Esperá un momento.';
      case 'auth/operation-not-allowed':
      case 'auth/admin-restricted-operation': return 'Este usuario no está dado de alta en WhatsApp. Pedíselo al administrador.';
      case 'auth/network-request-failed': return 'Sin conexión. Probá de nuevo.';
      default: return 'No se pudo conectar. Probá de nuevo.';
    }
  }

  // -------------------------------------------------------------- datos --
  const ref = ruta => app.database().ref(raiz + ruta);

  function soltar() {
    refs.forEach(([r, f]) => r.off('value', f));
    refs = [];
  }

  function suscribir() {
    soltar();
    indice = null; manual = null; cuits = undefined; info = undefined;
    firma = '';
    estado = 'cargando';
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const fallo = err => {
      console.warn('Comprobantes: no se pudieron leer', err && err.code);
      soltar();
      estado = 'error';
      repintar();
    };
    const escuchar = (r, poner) => {
      // Se suelta sólo esta función: aliasDirecto.js también escucha info/estado
      refs.push([r, r.on('value', s => { poner(s.val()); actualizarEstado(); }, fallo)]);
    };
    escuchar(ref('imgsIdx').orderByChild('t').startAt(hoy.getTime()), v => { indice = v || {}; });
    escuchar(ref('asigManual'), v => { manual = v || {}; });
    escuchar(ref('info/estado'), v => { info = v; revisarReinicio(); });
    // Si sólo falla ésta (reglas sin publicar), los comprobantes se ven igual
    const rCuit = ref('cuitManual');
    refs.push([rCuit, rCuit.on('value', s => { cuits = s.val() || {}; actualizarEstado(); }, err => {
      console.warn('Comprobantes: no se pueden cargar los CUIT (¿faltan publicar las reglas?)', err && err.code);
      cuits = null;
      actualizarEstado();
    })]);
  }

  let firma = '';
  function actualizarEstado() {
    if (indice === null || manual === null || cuits === undefined || info === undefined) return;
    estado = info || Object.keys(indice).length ? 'listo' : 'sinlinea';
    if (recienConectado) {
      recienConectado = false;
      avisar(estado === 'listo' ? 'Comprobantes conectados'
        : 'Conectado. Esta sucursal todavía no tiene su WhatsApp vinculado.');
    }
    // El latido llega cada 5 minutos: no hace falta redibujar la tabla por eso.
    const nueva = estado + JSON.stringify([indice, manual, cuits]);
    if (nueva === firma) { pintarAviso(); return; }
    firma = nueva;
    repintar();
  }

  function repintar() {
    pintarAviso();
    if (Object.keys(pedidosCache).length) renderPedidos(); else pintarBarra(0);
    if (visor.abierto) visorActualizar();
  }

  // --------------------------------------------------------- imágenes --
  // Se bajan solas apenas llega el comprobante, para que abran al instante, y
  // quedan guardadas en esta PC (IndexedDB) unos días: al volver de Nuevo pedido
  // no se bajan otra vez. Si IndexedDB falla, se bajan de Firebase y listo.
  const GUARDADAS_MS = 2 * 86400000;
  let almacen = null;
  function abrirAlmacen() {
    if (!almacen) almacen = new Promise(listo => {
      try {
        const r = indexedDB.open('hpComprobantes', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('fotos', { keyPath: 'id' });
        r.onerror = () => listo(null);
        r.onsuccess = () => { listo(r.result); limpiarAlmacen(r.result); };
      } catch (_) { listo(null); }
    });
    return almacen;
  }
  function limpiarAlmacen(bd) {
    try {
      const r = bd.transaction('fotos', 'readwrite').objectStore('fotos').openCursor();
      r.onsuccess = () => {
        const cur = r.result;
        if (!cur) return;
        if (Date.now() - cur.value.t > GUARDADAS_MS) cur.delete();
        cur.continue();
      };
    } catch (_) { /* se limpia la próxima vez */ }
  }
  function leerGuardada(id) {
    const leer = abrirAlmacen().then(bd => bd && new Promise(listo => {
      const r = bd.transaction('fotos').objectStore('fotos').get(id);
      r.onsuccess = () => listo(r.result ? r.result.blob : null);
      r.onerror = () => listo(null);
    })).catch(() => null);
    // Si el disco no contesta, no se espera: se baja
    return Promise.race([leer, new Promise(listo => setTimeout(listo, 1500, null))]);
  }
  function guardarFoto(id, blob) {
    abrirAlmacen().then(bd => {
      if (bd) bd.transaction('fotos', 'readwrite').objectStore('fotos').put({ id, t: Date.now(), blob });
    }).catch(() => {});
  }

  async function bajarFoto(c) {
    const b64 = (await ref('imgs/' + c.tel + '/' + c.id + '/d').once('value')).val();
    if (typeof b64 !== 'string' || !b64) return null;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    guardarFoto(c.id, blob);
    return blob;
  }

  // Dirección de la imagen, o null si ya no está (no se recuerda: al volver a
  // abrirla se busca de nuevo)
  function cargarFoto(c) {
    if (fotos.has(c.id)) return Promise.resolve(fotos.get(c.id));
    if (fotosPend.has(c.id)) return fotosPend.get(c.id);
    const p = leerGuardada(c.id).then(b => b || bajarFoto(c)).then(blob => {
      if (!blob) return null;
      fotos.set(c.id, URL.createObjectURL(blob));
      return fotos.get(c.id);
    }).finally(() => fotosPend.delete(c.id));
    fotosPend.set(c.id, p);
    return p;
  }

  // Descarga por adelantado, de a pocas. La que se abre con un clic no espera
  // esta fila: cargarFoto la pide en el momento.
  const A_LA_VEZ = 3;
  const INTENTOS = 3;
  const intentos = new Map();      // id -> cuántas veces se buscó por adelantado
  let filaFotos = [];
  let bajando = 0;
  function adelantarFotos() {
    filaFotos = [...[...reparto.porPedido.values()].flat(), ...reparto.sueltos]
      .filter(c => !fotos.has(c.id) && !fotosPend.has(c.id) && (intentos.get(c.id) || 0) < INTENTOS)
      .sort((a, b) => b.t - a.t);
    seguirFila();
  }
  function seguirFila() {
    while (bajando < A_LA_VEZ && filaFotos.length) {
      const c = filaFotos.shift();
      if (fotos.has(c.id) || fotosPend.has(c.id)) continue;
      intentos.set(c.id, (intentos.get(c.id) || 0) + 1);
      bajando++;
      cargarFoto(c)
        .catch(err => console.warn('Comprobantes: no se pudo adelantar una imagen', err && err.code))
        .finally(() => { bajando--; seguirFila(); });
    }
  }

  // Guarda una corrección y ofrece deshacerla
  async function corregir(id, dato, mensaje) {
    const anterior = (manual || {})[id] || null;
    const por = (global.UsuarioActivo && UsuarioActivo.actual()) || (app.auth().currentUser || {}).email || '';
    try {
      await ref('asigManual/' + id).set(Object.assign({ t: Date.now(), por }, dato));
      if (typeof regHistorial === 'function') regHistorial('Comprobante: ' + mensaje);
      avisar(mensaje, () => ref('asigManual/' + id).set(anterior).catch(() => avisar('No se pudo deshacer')));
      return true;
    } catch (err) {
      console.error('Comprobantes: no se pudo guardar', err);
      avisar('No se pudo guardar. Probá de nuevo.');
      return false;
    }
  }

  // El comprobante no muestra el CUIT de quien transfiere y nadie lo cargó
  const faltaCuit = c => !!(c.sinCuit && cuits && !cuits[c.id]);

  // cuit = 11 números, o null para quitarlo
  async function guardarCuit(c, cuit) {
    const anterior = (cuits || {})[c.id] || null;
    const por = (global.UsuarioActivo && UsuarioActivo.actual()) || (app.auth().currentUser || {}).email || '';
    const mensaje = cuit ? 'CUIT guardado' : 'CUIT quitado';
    try {
      await ref('cuitManual/' + c.id).set(cuit ? { cuit, t: Date.now(), por } : null);
      if (typeof regHistorial === 'function') regHistorial('Comprobante: ' + mensaje);
      avisar(mensaje, () => ref('cuitManual/' + c.id).set(anterior).catch(() => avisar('No se pudo deshacer')));
      return true;
    } catch (err) {
      console.error('Comprobantes: no se pudo guardar el CUIT', err);
      return false;
    }
  }

  // ------------------------------------------- enganches del historial --
  function sinComprobante(p, id) {
    return llevaTransferencia(p) && !esCancelado(p) && !reparto.porPedido.has(id);
  }

  // Lo llama renderPedidos() con los pedidos del día, antes de paginar
  function filtrar(keys) {
    reparto = estado === 'listo'
      ? emparejar(indice, manual, pedidosCache, esperadoDe)
      : { porPedido: new Map(), sueltos: [] };
    if (estado === 'listo') {
      const ids = [...reparto.porPedido.values()].flat().map(c => c.id);
      if (vistos) ids.forEach(id => { if (!vistos.has(id)) nuevos.set(id, Date.now()); });
      vistos = new Set([...(vistos || []), ...ids]);
      adelantarFotos();
    }
    const sin = estado === 'listo' ? keys.filter(id => sinComprobante(pedidosCache[id], id)) : [];
    pintarBarra(sin.length);
    return filtroSin && estado === 'listo' ? sin : keys;
  }

  function tituloEspera(t) {
    const base = 'Alias enviado a las ' + horaDe(t);
    return estado === 'listo' ? base + ' · esperando el comprobante' : base;
  }

  function indicadorHtml(id, p) {
    const lista = reparto.porPedido.get(id);
    if (lista) {
      const aTransferir = esperadoDe(p);
      const r = resumir(lista, aTransferir);
      const ultimo = lista[lista.length - 1];
      const partes = [plural(lista.length, 'comprobante', 'comprobantes') + ' · ' + horaDe(ultimo.t)];
      partes.push(r.sinMonto === lista.length ? 'Importe sin leer' : 'Leído ' + plata(r.suma));
      partes.push('A transferir ' + plata(aTransferir));
      if (r.falta) partes.push('Faltan ' + plata(-r.diferencia));
      lista.forEach(c => { const a = avisoDe(c).texto; if (a && !partes.includes(a)) partes.push(a); });
      const sinCuit = lista.some(faltaCuit);
      if (sinCuit) partes.push('Falta el CUIT de quien transfiere');
      const nuevo = lista.some(c => Date.now() - (nuevos.get(c.id) || 0) < 1500);
      return `<button type="button" class="comp-ind comp-ind--ok${r.nivel ? ' comp-ind--' + r.nivel : ''}${nuevo ? ' comp-ind--nuevo' : ''}${sinCuit ? ' comp-ind--sincuit' : ''}" data-comp-ver="${esc(id)}" title="${esc(partes.join('\n'))}" aria-label="Ver comprobante de ${esc(nombreDe(p))}. ${esc(partes.join('. '))}">${IC_RECIBO}${lista.length > 1 ? '<b>' + lista.length + '</b>' : ''}${sinCuit ? '<i class="comp-ind-cuit">CUIT</i>' : ''}</button>`;
    }
    // Sólo si el alias salió con el envío directo: del envío a mano no se sabe
    // si se mandó ni cuándo.
    const enviado = global.AliasDirecto ? AliasDirecto.enviadoEn(id) : 0;
    if (!enviado || !llevaTransferencia(p) || esCancelado(p)) return '';
    return `<span class="comp-ind comp-ind--espera${estado === 'listo' ? '' : ' comp-ind--neutro'}" data-comp-desde="${enviado}" title="${esc(tituloEspera(enviado))}">${IC_RELOJ}<span>${haceCuanto(Date.now() - enviado)}</span></span>`;
  }

  function limpiarFiltro() { filtroSin = false; }

  // El reloj avanza sin redibujar la tabla
  setInterval(() => {
    document.querySelectorAll('[data-comp-desde]').forEach(el => {
      el.lastElementChild.textContent = haceCuanto(Date.now() - Number(el.dataset.compDesde));
    });
    pintarAviso();
  }, 30000);

  // --------------------------------------------------- barra y conexión --
  function pintarBarra(nSin) {
    const btnSin = $('compSinBtn');
    if (!btnSin) return;
    const listo = estado === 'listo';
    btnSin.hidden = !listo;
    btnSin.setAttribute('aria-pressed', String(filtroSin));
    $('compSinNum').textContent = nSin;
    $('compSueltosBtn').hidden = !listo || !reparto.sueltos.length;
    $('compSueltosNum').textContent = reparto.sueltos.length;
    const con = $('compConectarBtn');
    con.hidden = estado !== 'login' && estado !== 'error';
    con.lastElementChild.textContent = estado === 'error' ? 'Reintentar comprobantes' : 'Conectar comprobantes';
    $('compReiniciarBtn').hidden = !listo;
  }

  // "No llegó" no es lo mismo que "no está funcionando"
  function pintarAviso() {
    const el = $('compAviso');
    if (!el) return;
    let texto = '';
    if (estado === 'listo' && info && info.t) {
      const ahora = Date.now();
      if (ahora - info.t > LATIDO_VIEJO_MS) {
        texto = 'No están entrando comprobantes desde las ' + horaDe(info.t) + '. Revisá que la PC con WhatsAppSync esté prendida.';
      } else if (!info.con && ahora - (info.desde || info.t) > SIN_CONEXION_MS) {
        texto = info.qr
          ? 'No están entrando comprobantes: hay que volver a vincular el WhatsApp. Avisale al administrador.'
          : 'WhatsApp sin conexión: los comprobantes nuevos pueden demorar. Se reconecta solo.';
      }
    }
    el.textContent = texto;
    el.hidden = !texto;
  }

  // ---------------------------------------------------- piezas de modal --
  // Usan .modal-overlay (historialRecientes.css), como los demás del historial.
  let focoPrevio = null;
  function crearModal(id, etiqueta, html) {
    const el = document.createElement('div');
    el.id = id;
    el.className = 'modal-overlay';
    el.innerHTML = `<div class="modal-card comp-modal" role="dialog" aria-modal="true" aria-label="${etiqueta}">${html}</div>`;
    document.body.appendChild(el);
    el.addEventListener('mousedown', e => { if (e.target === el) cerrarModal(el); });
    el.addEventListener('click', e => { if (e.target.closest('[data-comp-cerrar]')) cerrarModal(el); });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const focos = [...el.querySelectorAll('button, input, select')].filter(x => !x.disabled && x.offsetParent);
      if (!focos.length) return;
      const i = focos.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); focos[focos.length - 1].focus(); }
      else if (!e.shiftKey && i === focos.length - 1) { e.preventDefault(); focos[0].focus(); }
    });
    return el;
  }
  function abrirModal(el, foco) {
    if (!focoPrevio) focoPrevio = document.activeElement;
    el.style.display = 'flex';
    if (foco) foco.focus();
  }
  function cerrarModal(el) {
    el.style.display = 'none';
    if (el === visor.el) { visor.abierto = false; cerrarZoom(); }
    if (focoPrevio && focoPrevio.isConnected) focoPrevio.focus();
    focoPrevio = null;
  }
  const abierto = el => el && el.style.display === 'flex';
  const CABECERA = titulo => `<div class="modal-head"><h3 class="modal-titulo">${titulo}</h3><button type="button" class="modal-cerrar" data-comp-cerrar title="Cerrar" aria-label="Cerrar">&times;</button></div>`;

  // Cartel breve abajo, con Deshacer (mismo estilo que el de los alias)
  let avisoEl = null, avisoTimer = null;
  function avisar(texto, deshacer) {
    if (!avisoEl) {
      avisoEl = document.createElement('div');
      avisoEl.className = 'alias-aviso';
      avisoEl.setAttribute('role', 'status');
      document.body.appendChild(avisoEl);
    }
    avisoEl.innerHTML = '<span></span>';
    avisoEl.firstChild.textContent = texto;
    if (deshacer) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Deshacer';
      b.onclick = () => { avisoEl.classList.remove('visible'); deshacer(); };
      avisoEl.appendChild(b);
    }
    avisoEl.classList.add('visible');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => avisoEl.classList.remove('visible'), 6000);
  }

  // --------------------------------------------- reiniciar la conexión --
  // Lo mismo que "Reiniciar conexión" de pedidosv2 (controlWhatsapp.js), pero
  // sólo para la línea de esta sucursal. Renueva la conexión de esta pantalla
  // y le pide a WhatsAppSync que se reinicie; la vinculación del celular no se
  // toca. Las reglas lo permiten a los de cajas/<uid> (habilitar-alias.bat).
  const REINICIO_MAX_MS = 90000;
  let reiniciarEl = null;
  let reinicio = null;             // en curso: { id, desdeAntes, vence, res, refRes, reloj }
  let finReinicio = null;          // cómo terminó el último: { nivel, texto }

  // Por qué no se puede pedir ahora ('' = se puede)
  function trabaReinicio() {
    if (!info || !info.t) return 'La PC con WhatsAppSync todavía no informó su estado.';
    if (Date.now() - info.t > LATIDO_VIEJO_MS) {
      return 'La PC con WhatsAppSync no responde desde las ' + horaDe(info.t) + '. Revisá que esté prendida, con internet y con el programa abierto: eso no se arregla desde acá.';
    }
    return info.ctl ? '' : 'WhatsAppSync está desactualizado y no acepta el reinicio. Avisale al administrador.';
  }

  function pintarReinicio() {
    $('compReiniciarBtn').classList.toggle('is-curso', !!reinicio);
    if (!reiniciarEl) return;
    const traba = reinicio || finReinicio ? '' : trabaReinicio();
    const cartel = reinicio ? { nivel: 'amarillo', texto: 'Reiniciando… Tarda unos 30 segundos. Podés cerrar esta ventana y seguir trabajando.' }
      : finReinicio || (traba ? { nivel: 'rojo', texto: traba } : null);
    const el = $('compReiniciarCartel');
    el.hidden = !cartel;
    el.className = 'comp-cartel comp-cartel--' + (cartel ? cartel.nivel : 'amarillo');
    el.textContent = cartel ? cartel.texto : '';
    const pregunta = !reinicio && !finReinicio && !traba;
    const ok = $('compReiniciarOk');
    ok.parentElement.hidden = !pregunta;
    const btn = reiniciarEl.querySelector('.primary');
    btn.hidden = !pregunta;
    btn.disabled = !ok.checked;
    reiniciarEl.querySelector('.btn-guardar').textContent = pregunta ? 'Cancelar' : 'Cerrar';
  }

  function pedirReinicio() {
    if (!reiniciarEl) {
      reiniciarEl = crearModal('compReiniciarModal', 'Reiniciar comprobantes', CABECERA('Reiniciar comprobantes') +
        `<p class="comp-texto">Usá esta función <b>sólo si los comprobantes no se muestran o no se cargan solos</b> cuando los clientes los envían. Durante unos 30 segundos no van a entrar comprobantes nuevos en ninguna caja de esta sucursal. No se borra nada.</p>
        <p id="compReiniciarCartel" class="comp-cartel" role="status" hidden></p>
        <label class="comp-confirmo"><input type="checkbox" id="compReiniciarOk"><span>Confirmo que los comprobantes no se están mostrando o cargando.</span></label>
        <div class="modal-acciones">
          <button type="button" class="primary">Reiniciar conexión</button>
          <button type="button" class="btn-guardar" data-comp-cerrar>Cancelar</button>
        </div>`);
      $('compReiniciarOk').addEventListener('change', pintarReinicio);
      reiniciarEl.querySelector('.primary').addEventListener('click', reiniciar);
    }
    $('compReiniciarOk').checked = false;
    finReinicio = null;
    pintarReinicio();
    abrirModal(reiniciarEl, reiniciarEl.querySelector('.btn-guardar'));
  }

  function terminarReinicio(nivel, texto) {
    const r = reinicio;
    if (!r) return;
    reinicio = null;
    clearInterval(r.reloj);
    if (r.refRes) r.refRes.off();
    finReinicio = { nivel, texto };
    pintarReinicio();
    if (!abierto(reiniciarEl)) avisar(texto);
  }

  // ¿Ya volvió? Se mira con cada dato que llega y con el reloj
  function revisarReinicio() {
    const r = reinicio;
    if (!r) return;
    if (r.res && !r.res.ok) { terminarReinicio('rojo', r.res.msg || 'No se pudo reiniciar. Probá de nuevo.'); return; }
    if (r.res && info && info.desde !== r.desdeAntes && (info.con || info.qr)) {
      if (info.con) terminarReinicio('verde', 'Listo: los comprobantes están conectados de nuevo.');
      else terminarReinicio('rojo', 'Se reinició, pero hay que volver a vincular el WhatsApp. Avisale al administrador.');
      return;
    }
    if (Date.now() > r.vence) {
      terminarReinicio('rojo', r.res ? 'La PC recibió el pedido, pero todavía no volvió a conectarse. Esperá un minuto más.'
        : 'La PC con WhatsAppSync no contestó. Revisá que esté prendida, con internet y con el programa abierto.');
    }
  }

  // Corta y vuelve a abrir la conexión con la base de WhatsApp (la de la caja
  // no se toca). Espera a estar en línea: un pedido sin conexión quedaría en
  // cola y reiniciaría más tarde, cuando ya nadie lo espera.
  function reconectarBase() {
    const base = app.database();
    base.goOffline();
    base.goOnline();
    return new Promise((bien, mal) => {
      const r = base.ref('.info/connected');
      const fin = f => { clearTimeout(tope); r.off('value', oir); f(); };
      const oir = s => { if (s.val()) fin(bien); };
      const tope = setTimeout(() => fin(() => mal({ code: 'sin-conexion' })), 12000);
      r.on('value', oir);
    });
  }

  async function reiniciar() {
    if (reinicio || trabaReinicio() || !$('compReiniciarOk').checked) { pintarReinicio(); return; }
    const r = reinicio = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      desdeAntes: info.desde, vence: Date.now() + REINICIO_MAX_MS, res: null, refRes: null,
      reloj: setInterval(revisarReinicio, 2000)
    };
    pintarReinicio();
    reiniciarEl.querySelector('.btn-guardar').focus();
    try {
      await reconectarBase();
      if (reinicio !== r) return;
      const por = (global.UsuarioActivo && UsuarioActivo.actual()) || (app.auth().currentUser || {}).email || '';
      await ref('control/pedido').set({
        tipo: 'reiniciar', id: r.id, t: firebase.database.ServerValue.TIMESTAMP, por: ('Caja · ' + por).slice(0, 120)
      });
      if (typeof regHistorial === 'function') regHistorial('Reinició la conexión de comprobantes');
      if (reinicio !== r) return;
      r.refRes = ref('control/res');
      r.refRes.on('value', s => {
        const v = s.val();
        if (v && v.id === r.id) { r.res = v; revisarReinicio(); }
      }, err => console.warn('Comprobantes: no se pudo leer la respuesta', err && err.code));
    } catch (err) {
      if (reinicio !== r) return;
      console.error('Comprobantes: no se pudo reiniciar', err);
      const code = err && err.code;
      terminarReinicio('rojo', code === 'PERMISSION_DENIED' ? 'Este usuario todavía no está habilitado para reiniciar. Pedíselo al administrador.'
        : code === 'sin-conexion' ? 'Esta PC no tiene conexión con WhatsApp. Revisá internet y probá de nuevo.'
        : 'No se pudo reiniciar. Probá de nuevo.');
    }
  }

  // ------------------------------------------------- ventana: contraseña --
  let claveEl = null;
  function pedirClave() {
    if (!claveEl) {
      claveEl = crearModal('compClaveModal', 'Conectar comprobantes', CABECERA('Conectar comprobantes') +
        `<form>
          <p class="comp-texto">Para ver los comprobantes que mandan los clientes y enviarles el alias, confirmá la contraseña con la que se abre la caja. Se pide una sola vez en esta PC.</p>
          <div class="modal-campo">
            <label for="compClave" class="modal-label"></label>
            <input type="password" id="compClave" class="modal-input" autocomplete="current-password" aria-describedby="compClaveError">
          </div>
          <p id="compClaveError" class="comp-error" role="alert"></p>
          <div class="modal-acciones"><button type="submit" class="btn-guardar">Conectar</button></div>
        </form>`);
      claveEl.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        const input = $('compClave');
        const btn = claveEl.querySelector('[type=submit]');
        const error = $('compClaveError');
        if (!input.value) { input.focus(); return; }
        btn.disabled = true;
        btn.textContent = 'Conectando…';
        error.textContent = '';
        try {
          recienConectado = true;
          await iniciarSesion(input.value);   // onAuthStateChanged suscribe
          cerrarModal(claveEl);
        } catch (err) {
          recienConectado = false;
          error.textContent = textoErrorSesion(err);
          input.select();
        } finally {
          btn.disabled = false;
          btn.textContent = 'Conectar';
        }
      });
    }
    claveEl.querySelector('label').textContent = 'Contraseña de ' + ((firebase.auth().currentUser || {}).email || 'la caja');
    $('compClave').value = '';
    $('compClaveError').textContent = '';
    abrirModal(claveEl, $('compClave'));
  }

  // ------------------------------------------------------ ventana: visor --
  // modo 'pedido': los comprobantes de un pedido · 'sueltos': la bandeja
  // cuit: lo que se está escribiendo, para no perderlo si la base se actualiza
  const visor = { el: null, abierto: false, modo: 'pedido', pedido: '', lista: [], i: 0, cuit: {} };

  function visorCrear() {
    visor.el = crearModal('compVisorModal', 'Comprobante de pago', CABECERA('<span data-v="titulo"></span>') +
      `<div class="comp-visor">
        <div class="comp-visor-foto" data-v="foto"></div>
        <div class="comp-visor-lado">
          <div class="comp-visor-nav" data-v="nav">
            <button type="button" class="secondary" data-v-mover="-1" aria-label="Comprobante anterior">‹</button>
            <span data-v="cuenta"></span>
            <button type="button" class="secondary" data-v-mover="1" aria-label="Comprobante siguiente">›</button>
          </div>
          <div data-v="datos"></div>
        </div>
      </div>`);
    visor.el.firstChild.classList.add('comp-modal--visor');
    visor.el.addEventListener('click', e => {
      const mover = e.target.closest('[data-v-mover]');
      if (mover) return visorMover(Number(mover.dataset.vMover));
      if (e.target.closest('[data-v-zoom]')) return abrirZoom();
      if (e.target.closest('[data-v-reintentar]')) return visorFoto(visor.lista[visor.i]);
      const acc = e.target.closest('[data-v-acc]');
      if (acc) visorAccion(acc);
    });
    visor.el.addEventListener('change', e => {
      if (e.target.matches('[data-v-otro]') && e.target.value) asignar(visor.lista[visor.i], e.target.value);
    });
    visor.el.addEventListener('input', e => {
      if (e.target.id !== 'compCuit') return;
      mascaraCuit(e.target);
      visor.cuit.texto = e.target.value;
      if (visor.cuit.error) { visor.cuit.error = ''; $('compCuitError').textContent = ''; e.target.removeAttribute('aria-invalid'); }
    });
    visor.el.addEventListener('submit', e => {
      e.preventDefault();
      if (e.target.matches('[data-v-cuit]')) cuitEnviar(soloDigitos($('compCuit').value));
    });
  }

  function visorAbrir(modo, pedido) {
    if (!visor.el) visorCrear();
    Object.assign(visor, { abierto: true, modo, pedido: pedido || '', i: 0, cuit: {} });
    visor.lista = visorLista();
    if (!visor.lista.length) { visor.abierto = false; return; }
    // Con varios comprobantes del pedido, arranca en el último que llegó
    if (modo === 'pedido') visor.i = visor.lista.length - 1;
    abrirModal(visor.el, visor.el.querySelector('.modal-cerrar'));
    visorPintar();
    // Si lo único pendiente es el CUIT, ya queda listo para escribirlo
    if (visor.lista.length === 1 && faltaCuit(visor.lista[0])) $('compCuit').focus();
  }

  function visorLista() {
    return visor.modo === 'sueltos' ? reparto.sueltos : (reparto.porPedido.get(visor.pedido) || []);
  }

  // Cambió algo en la base con el visor abierto: sigue en el mismo comprobante
  function visorActualizar() {
    const actual = visor.lista[visor.i];
    visor.lista = visorLista();
    if (!visor.lista.length) { cerrarModal(visor.el); return; }
    const sigue = actual ? visor.lista.findIndex(c => c.id === actual.id) : -1;
    visor.i = sigue >= 0 ? sigue : Math.min(visor.i, visor.lista.length - 1);
    const teniaFoco = visor.el.contains(document.activeElement);
    visorPintar();
    // El botón que se tocó ya no existe: el foco no se va de la ventana
    if (teniaFoco && !visor.el.contains(document.activeElement)) visor.el.querySelector('.modal-cerrar').focus();
  }

  function visorMover(paso) {
    const n = visor.lista.length;
    if (n < 2) return;
    visor.i = (visor.i + paso + n) % n;
    visorPintar();
  }

  const fila = (nombre, valor, clase) => `<div class="comp-dato${clase ? ' ' + clase : ''}"><span>${nombre}</span><b>${valor}</b></div>`;

  function visorPintar() {
    const v = n => visor.el.querySelector(`[data-v="${n}"]`);
    const c = visor.lista[visor.i];
    const p = pedidosCache[visor.pedido];
    const sueltos = visor.modo === 'sueltos';
    v('titulo').textContent = sueltos ? 'Comprobantes sin pedido' : nombreDe(p);
    v('nav').hidden = visor.lista.length < 2;
    v('cuenta').textContent = (visor.i + 1) + ' de ' + visor.lista.length;
    const aviso = avisoDe(c);
    const cartel = aviso.texto ? `<p class="comp-cartel comp-cartel--${aviso.nivel}">${esc(aviso.texto)}</p>` : '';
    const campo = document.activeElement && document.activeElement.id === 'compCuit' ? document.activeElement : null;
    const cursor = campo && campo.selectionStart;
    const mismo = visor.cuit.id === c.id;
    v('datos').innerHTML = cartel + datosCuit(c) + (sueltos ? datosSuelto(c) : datosPedido(c, p));
    if (campo && mismo && $('compCuit')) { $('compCuit').focus(); $('compCuit').setSelectionRange(cursor, cursor); }
    visorFoto(c);
  }

  // CUIT de quien transfiere: sólo en los comprobantes donde no se pudo leer
  function datosCuit(c) {
    if (!cuits || !c.sinCuit) return '';
    if (visor.cuit.id !== c.id) visor.cuit = { id: c.id, texto: '', error: '', editando: false, guardando: false };
    const e = visor.cuit;
    const cargado = (cuits[c.id] || {}).cuit || '';
    if (cargado && !e.editando && !e.guardando) {
      return `<div class="comp-cuit is-ok"><div><span class="modal-label">CUIT de quien transfiere</span><b>${esc(formatearCuit(cargado))}</b></div>
        <button type="button" class="secondary" data-v-acc="cuit-cambiar">Cambiar</button></div>`;
    }
    return `<form class="comp-cuit" data-v-cuit novalidate>
        <label for="compCuit" class="modal-label">CUIT de quien transfiere</label>
        <div class="comp-cuit-fila">
          <input type="text" id="compCuit" class="modal-input" inputmode="numeric" autocomplete="off" placeholder="00-00000000-0" value="${esc(e.texto)}" aria-describedby="compCuitError"${e.error ? ' aria-invalid="true"' : ''}>
          <button type="submit" class="primary"${e.guardando ? ' disabled' : ''}>${e.guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
        <p id="compCuitError" class="comp-error" role="alert">${esc(e.error)}</p>
        ${e.editando ? '<div class="comp-cuit-pie"><button type="button" data-v-acc="cuit-cancelar">Cancelar</button><button type="button" data-v-acc="cuit-quitar">Quitar el CUIT</button></div>'
          : '<p class="comp-cuit-nota">El comprobante no lo muestra. Si lo tenés, cargalo acá.</p>'}
      </form>`;
  }

  async function cuitEnviar(cuit) {
    const c = visor.lista[visor.i];
    const e = visor.cuit;
    if (e.guardando) return;
    e.error = cuit === null ? '' : errorCuit(cuit);
    if (!e.error) {
      e.guardando = true;
      visorPintar();
      const ok = await guardarCuit(c, cuit);
      e.guardando = false;
      if (ok) { e.editando = false; e.texto = ''; } else e.error = 'No se pudo guardar. Probá de nuevo.';
    }
    if (!visor.abierto || visor.cuit !== e) return;
    visorPintar();
    const foco = e.error ? $('compCuit') : visor.el.querySelector('[data-v-acc="cuit-cambiar"]') || $('compCuit');
    if (foco) foco.focus();
  }

  function datosPedido(c, p) {
    const aTransferir = esperadoDe(p);
    const r = resumir(visor.lista, aTransferir);
    let html = fila('A transferir', plata(aTransferir));
    html += fila(visor.lista.length > 1 ? 'Este comprobante' : 'Importe leído', c.monto ? plata(c.monto) : 'Sin leer');
    if (visor.lista.length > 1) html += fila('Entre todos', plata(r.suma));
    if (!r.sinMonto && aTransferir > 0) {
      if (r.falta) html += fila('Falta', plata(-r.diferencia), 'is-falta');
      else if (r.diferencia > Math.max(1, aTransferir * 0.01)) html += fila('Pagó de más', plata(r.diferencia), 'is-mas');
      else html += fila('Diferencia', 'Coincide', 'is-ok');
    }
    html += fila('Recibido', horaDe(c.t));
    if (esCancelado(p)) html += '<p class="comp-cartel comp-cartel--rojo">El pedido está cancelado</p>';
    return html + '<p class="comp-nota">El importe se lee de la imagen. Confirmá que el dinero haya ingresado.</p>' +
      '<button type="button" class="secondary comp-ancho" data-v-acc="quitar">No es de este pedido</button>';
  }

  // Primero los de igual importe; después, los más parecidos
  function candidatos(c) {
    return Object.entries(pedidosCache)
      .filter(([, p]) => llevaTransferencia(p) && !esCancelado(p))
      .map(([id, p]) => ({ id, p, total: esperadoDe(p), tiene: reparto.porPedido.has(id) }))
      .map(x => Object.assign(x, { igual: importesIguales(x.total, c.monto) }))
      .sort((a, b) => (b.igual - a.igual) || (a.tiene - b.tiene) ||
        (c.monto ? Math.abs(a.total - c.monto) - Math.abs(b.total - c.monto) : 0) ||
        (b.p.timestamp || 0) - (a.p.timestamp || 0));
  }

  function datosSuelto(c) {
    const todos = candidatos(c);
    // Sin importe leído no hay con qué sugerir: se elige de la lista
    const sugeridos = c.monto ? todos.filter(x => !x.tiene).slice(0, SUGERENCIAS) : [];
    const resto = todos.filter(x => !sugeridos.includes(x)).sort((a, b) => (b.p.timestamp || 0) - (a.p.timestamp || 0));
    let html = fila('Importe leído', c.monto ? plata(c.monto) : 'Sin leer') + fila('Teléfono', esc(c.tel)) + fila('Recibido', horaDe(c.t));
    if (sugeridos.length) {
      html += '<div class="modal-label comp-sep">¿De qué pedido es?</div>' + sugeridos.map(x =>
        `<button type="button" class="comp-sugerido${x.igual ? ' is-igual' : ''}" data-v-acc="asignar" data-pedido="${esc(x.id)}">
          <span><b>${esc(nombreDe(x.p))}</b><small>${x.p.timestamp ? horaDe(x.p.timestamp) : ''}${x.igual ? ' · mismo importe' : ''}</small></span><em>${plata(x.total)}</em>
        </button>`).join('');
    }
    if (resto.length) {
      html += `<select class="modal-input comp-otro" data-v-otro aria-label="Asignar a otro pedido"><option value="">${sugeridos.length ? 'Otro pedido…' : 'Elegí el pedido…'}</option>` +
        resto.map(x => `<option value="${esc(x.id)}">${x.p.timestamp ? horaDe(x.p.timestamp) + ' · ' : ''}${esc(nombreDe(x.p))} · ${plata(x.total)}${x.tiene ? ' (ya tiene)' : ''}</option>`).join('') + '</select>';
    }
    return html + '<button type="button" class="secondary comp-ancho" data-v-acc="descartar" title="Es de un pedido de otro día o no es un pago">No corresponde a hoy</button>';
  }

  function asignar(c, pedido) {
    return corregir(c.id, { pedido }, 'Asignado a ' + nombreDe(pedidosCache[pedido]));
  }

  async function visorAccion(btn) {
    const c = visor.lista[visor.i];
    const acc = btn.dataset.vAcc;
    if (acc === 'cuit-quitar') return cuitEnviar(null);
    if (acc === 'cuit-cambiar' || acc === 'cuit-cancelar') {
      const editando = acc === 'cuit-cambiar';
      Object.assign(visor.cuit, { editando, error: '', texto: editando ? formatearCuit(cuits[c.id].cuit) : '' });
      visorPintar();
      if (editando) $('compCuit').select();
      else visor.el.querySelector('[data-v-acc="cuit-cambiar"]').focus();
      return;
    }
    btn.disabled = true;
    if (acc === 'asignar') await asignar(c, btn.dataset.pedido);
    else if (acc === 'quitar') await corregir(c.id, {}, 'Pasó a «Sin pedido»');
    else await corregir(c.id, { descartado: true }, 'Quitado de la bandeja');
    btn.disabled = false;
  }

  function visorFoto(c) {
    const caja = visor.el.querySelector('[data-v="foto"]');
    const poner = url => {
      caja.dataset.id = c.id;
      caja.innerHTML = url
        ? `<button type="button" class="comp-foto" data-v-zoom title="Ampliar" aria-label="Ampliar la imagen"><img src="${url}" alt="Comprobante de pago"></button>`
        : '<span class="comp-visor-ph">La imagen ya no está disponible.</span>';
    };
    if (fotos.has(c.id)) { if (caja.dataset.id !== c.id) poner(fotos.get(c.id)); return; }
    caja.dataset.id = '';
    caja.innerHTML = '<span class="comp-visor-ph">Cargando imagen…</span>';
    const vigente = () => visor.abierto && visor.lista[visor.i] && visor.lista[visor.i].id === c.id;
    cargarFoto(c).then(url => { if (vigente()) poner(url); }).catch(() => {
      if (vigente()) caja.innerHTML = '<span class="comp-visor-ph">No se pudo cargar la imagen.<button type="button" class="secondary" data-v-reintentar>Reintentar</button></span>';
    });
  }

  // Imagen a pantalla completa: clic o Escape para volver
  let zoomEl = null;
  function abrirZoom() {
    const url = fotos.get(visor.lista[visor.i].id);
    if (!url) return;
    if (!zoomEl) {
      zoomEl = document.createElement('div');
      zoomEl.className = 'comp-zoom';
      zoomEl.innerHTML = '<img alt="Comprobante de pago ampliado">';
      zoomEl.addEventListener('click', cerrarZoom);
      document.body.appendChild(zoomEl);
    }
    zoomEl.firstChild.src = url;
    zoomEl.hidden = false;
  }
  function cerrarZoom() { if (zoomEl) zoomEl.hidden = true; }

  // En captura, para que Escape no llegue a otros atajos de la página
  document.addEventListener('keydown', e => {
    const ventana = abierto(visor.el) ? visor.el : abierto(claveEl) ? claveEl : abierto(reiniciarEl) ? reiniciarEl : null;
    if (!ventana) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (zoomEl && !zoomEl.hidden) cerrarZoom(); else cerrarModal(ventana);
    } else if (ventana === visor.el && !e.target.matches('select, input') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      visorMover(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }, true);

  // ------------------------------------------------------------- inicio --
  document.addEventListener('DOMContentLoaded', () => {
    $('pedidosBody').addEventListener('click', e => {
      const b = e.target.closest('[data-comp-ver]');
      if (b) visorAbrir('pedido', b.dataset.compVer);
    });
    $('compSinBtn').addEventListener('click', () => { filtroSin = !filtroSin; aplicarFiltros(); });
    $('compSueltosBtn').addEventListener('click', () => visorAbrir('sueltos'));
    $('compReiniciarBtn').addEventListener('click', pedirReinicio);
    $('compConectarBtn').addEventListener('click', () => {
      if (estado === 'error' && app.auth().currentUser) { suscribir(); repintar(); } else pedirClave();
    });

    const cfg = typeof whatsappFirebaseConfig !== 'undefined' ? whatsappFirebaseConfig : null;
    if (!raiz || !cfg || !cfg.apiKey) return;
    try {
      // Mismo nombre que en pedidosv2 y controlTransferencias: comparten la sesión
      app = firebase.apps.find(a => a.name === 'whatsapp') || firebase.initializeApp(cfg, 'whatsapp');
    } catch (err) {
      console.warn('Comprobantes: no se pudo iniciar', err);
      return;
    }
    app.auth().onAuthStateChanged(user => {
      const conexion = user ? { ref, base: app.database(), uid: user.uid } : null;
      alConectar.forEach(f => f(conexion));
      if (user) { suscribir(); return; }
      soltar();
      firma = '';
      estado = 'login';
      repintar();
    });
  });

  // alConectar y ui los usa aliasDirecto.js (misma sesión y mismas ventanas)
  global.ComprobantesCaja = {
    filtrar, indicadorHtml, limpiarFiltro,
    alConectar: f => { alConectar.push(f); },
    ui: { crearModal, abrirModal, cerrarModal, abierto, cabecera: CABECERA, avisar, esc, plata, horaDe }
  };
})(window);
