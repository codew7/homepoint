// === ENVIAR EL ALIAS POR WHATSAPP SIN ABRIR WHATSAPP ===
// Botón aparte del de WhatsApp (que sigue igual): se escribe el teléfono que
// da el cliente y el alias sale solo, desde la línea de la sucursal.
//
// Se escribe en la base de WhatsApp, dentro de lineas/<línea>/:
//   aliasEnvios/{pedidoId} = { tel, alias, t, por }
// y WhatsAppSync (PC del local, envioAlias.js) lo manda y anota el resultado:
//   estado: 'enviando' | 'enviado' (+ enviadoEn) | 'error' | 'vencido' | 'dudoso' (+ error)
//
// Usa la conexión y las ventanas de comprobantesCaja.js, que va antes. Lo
// carga sólo historialRecientes.html (la tablet y el colector, no). El botón
// aparece cuando la línea avisa que sabe enviar (info/estado.alias).
(function (global) {
  'use strict';

  const RE_ALIAS_CBU = /^[A-Z0-9.-]{6,22}$/;   // igual que en las reglas y en envioAlias.js
  const SIN_RESPUESTA_MS = 30000;
  const LATIDO_VIEJO_MS = 15 * 60000;

  // "011 15-2189-1006", "+54 9 11 2189 1006", "2189-1006" -> "1121891006".
  // '' si no es un número argentino.
  function telefonoDe(texto) {
    let d = String(texto || '').replace(/\D/g, '').replace(/^00/, '');
    if (d.length > 10 && d.startsWith('54')) d = d.slice(2);
    if (d.length > 10 && d.startsWith('9')) d = d.slice(1);
    d = d.replace(/^0/, '');
    if (d.length === 12) {            // con el 15 después del código de área
      const n = d.startsWith('1115') ? 2 : [3, 4].find(k => d.slice(k, k + 2) === '15');
      if (n) d = d.slice(0, n) + d.slice(n + 2);
    }
    if (d.length === 10 && d.startsWith('15')) d = '11' + d.slice(2);
    if (d.length === 8) d = '11' + d;
    return /^(11\d{8}|[23]\d{9})$/.test(d) ? d : '';
  }

  function telefonoVisible(d) {
    return d.startsWith('11') ? '11 ' + d.slice(2, 6) + '-' + d.slice(6) : d.slice(0, 3) + ' ' + d.slice(3, 6) + '-' + d.slice(6);
  }

  // Cómo está un envío: '' | curso | ok | falla, con su explicación
  function situacion(e, ahora) {
    if (!e) return { tipo: '', texto: '' };
    if (e.estado === 'enviado') return { tipo: 'ok', texto: '' };
    if (!e.estado || e.estado === 'enviando') {
      return ahora - e.t < SIN_RESPUESTA_MS
        ? { tipo: 'curso', texto: 'Enviando…' }
        : { tipo: 'falla', texto: 'la PC de WhatsApp no respondió', espera: true };
    }
    return { tipo: 'falla', texto: e.error || 'error desconocido', dudoso: e.estado === 'dudoso' };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { telefonoDe, telefonoVisible, situacion }; return; }

  const { crearModal, abrirModal, cerrarModal, abierto, cabecera, avisar, esc, plata, horaDe } = ComprobantesCaja.ui;
  const IC_ENVIAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 10.5 13.5"/><path d="m21 3-6.8 18-3.7-7.5L3 9.8z"/></svg>';
  const IC_TILDE = '<span class="icon-btn-insignia" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>';

  let con = null;                  // { ref, base, uid } de comprobantesCaja.js
  let refs = [];
  let envios = {};
  let info = null;
  let habilitado = null;           // null = todavía no se sabe
  let enLinea = false;
  let desfase = 0;
  const propios = new Set();       // enviados desde esta pantalla: se avisa cómo salieron
  const anotados = new Set();
  const ahora = () => Date.now() + desfase;
  const puede = () => !!(con && info && info.alias);

  let ventana = null;
  let pedidoId = '';
  let enviando = false;
  let repetir = '';                // envío repetido ya confirmado (tel + alias)
  const $ = id => document.getElementById(id);

  function repintar() {
    if (Object.keys(pedidosCache).length) renderPedidos();
    if (abierto(ventana)) pintarSituacion();
  }

  // ------------------------------------------------------------ conexión --
  ComprobantesCaja.alConectar(conexion => {
    refs.forEach(([r, f]) => r.off('value', f));
    refs = [];
    const antes = puede();
    con = conexion; envios = {}; info = null; habilitado = null; enLinea = false;
    if (!con) { if (antes) repintar(); return; }
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    // Se suelta cada función por separado: comprobantesCaja.js escucha
    // también info/estado.
    const escuchar = (r, poner, fallo) => {
      const f = r.on('value', s => poner(s.val()), fallo || (err => console.warn('Alias directo:', err && err.code)));
      refs.push([r, f]);
    };
    escuchar(con.base.ref('.info/connected'), v => { enLinea = !!v; });
    escuchar(con.base.ref('.info/serverTimeOffset'), v => { desfase = Number(v) || 0; });
    escuchar(con.base.ref('cajas/' + con.uid), v => { habilitado = !!v; if (abierto(ventana)) pintarSituacion(); },
      () => { habilitado = false; if (abierto(ventana)) pintarSituacion(); });
    escuchar(con.ref('info/estado'), v => {
      const podia = puede();
      info = v;
      if (podia !== puede()) repintar();
      else if (abierto(ventana)) pintarSituacion();
    });
    escuchar(con.ref('aliasEnvios').orderByChild('t').startAt(hoy.getTime()), v => {
      envios = v || {};
      avisarResultados();
      anotarEnviados();
      repintar();
    });
  });

  function avisarResultados() {
    propios.forEach(k => {
      const corte = k.lastIndexOf(':');
      const e = envios[k.slice(0, corte)];
      if (!e || String(e.t) !== k.slice(corte + 1)) return;
      if (!e.estado || e.estado === 'enviando') return;
      propios.delete(k);
      const s = situacion(e, ahora());
      avisar(s.tipo === 'ok' ? 'Alias enviado al ' + telefonoVisible(e.tel)
        : (s.dudoso ? 'No se sabe si salió el alias: ' : 'No salió el alias: ') + s.texto);
    });
  }

  // El reloj "esperando comprobante" arranca cuando WhatsAppSync confirma. Lo
  // anota cualquier Historial abierto, por si el que lo envió ya se cerró.
  function anotarEnviados() {
    Object.entries(envios).forEach(([id, e]) => {
      const p = pedidosCache[id];
      if (!p || e.estado !== 'enviado' || !e.enviadoEn) return;
      const pagos = p.pagos || {};
      const k = id + ':' + e.enviadoEn;
      if (anotados.has(k) || (pagos.aliasEnviado || 0) >= e.enviadoEn) return;
      if (String(pagos.alias || '').trim().toUpperCase() !== e.alias) return;
      anotados.add(k);
      db.ref('pedidos/' + id + '/pagos/aliasEnviado').set(e.enviadoEn)
        .catch(err => console.warn('Alias directo: no se anotó el envío', err && err.code));
    });
  }

  // Los que pasan a "no respondió" cambian sin que llegue ningún dato
  let firmaEspera = '';
  setInterval(() => {
    anotarEnviados();
    const f = Object.keys(envios).filter(id => situacion(envios[id], ahora()).espera).join();
    if (f !== firmaEspera) { firmaEspera = f; repintar(); }
  }, 5000);

  // --------------------------------------------------------------- botón --
  // `habilitar`: la misma condición que el botón de WhatsApp
  function botonHtml(id, habilitar, motivo) {
    if (!puede()) return '';
    const e = envios[id];
    const s = situacion(e, ahora());
    const titulo = !habilitar ? motivo
      : s.tipo === 'ok' ? `Alias enviado a las ${horaDe(e.enviadoEn)} al ${telefonoVisible(e.tel)}`
      : s.tipo === 'curso' ? 'Enviando el alias…'
      : s.tipo === 'falla' ? (s.dudoso ? 'No se sabe si salió: ' : 'No salió: ') + s.texto
      : 'Enviar alias directo, sin abrir WhatsApp';
    return `<button type="button" class="icon-btn ad-btn${s.tipo ? ' ad-btn--' + s.tipo : ''}" data-alias-directo="${esc(id)}" title="${esc(titulo)}" aria-label="${esc(habilitar && !s.tipo ? 'Enviar alias directo' : titulo)}"${habilitar ? '' : ' disabled'}>${IC_ENVIAR}${s.tipo === 'ok' ? IC_TILDE : ''}</button>`;
  }

  // ------------------------------------------------------------- ventana --
  function crear() {
    ventana = crearModal('aliasDirectoModal', 'Enviar alias', cabecera('Enviar alias') +
      `<form novalidate>
        <div class="comp-dato ad-cliente"><span id="adCliente"></span><b id="adImporte"></b></div>
        <p id="adSituacion" class="comp-cartel" role="status" hidden></p>
        <div class="modal-campo">
          <label for="adTelefono" class="modal-label">Teléfono del cliente</label>
          <input type="tel" id="adTelefono" class="modal-input ad-telefono" placeholder="11 2189-1006" autocomplete="off" aria-describedby="adDestino">
          <p id="adDestino" class="ad-ayuda"></p>
        </div>
        <div class="modal-campo">
          <label for="adAlias" class="modal-label">Alias</label>
          <input type="text" id="adAlias" class="modal-input modal-input--alias" list="adAliasLista" autocomplete="off" spellcheck="false" aria-describedby="adAliasDelDia">
          <datalist id="adAliasLista"></datalist>
          <p id="adAliasDelDia" class="ad-ayuda"></p>
        </div>
        <p id="adError" class="comp-error" role="alert"></p>
        <div class="modal-acciones"><button type="submit" class="btn-guardar ad-enviar">Enviar</button></div>
      </form>`);
    ventana.querySelector('form').addEventListener('submit', e => { e.preventDefault(); enviar(); });
    ['adTelefono', 'adAlias'].forEach(id => $(id).addEventListener('input', () => {
      $('adError').textContent = '';
      repetir = '';
      pintarBoton();
      pintarAyudas();
    }));
    // En captura, para que Escape no llegue a otros atajos de la página
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !abierto(ventana)) return;
      e.preventDefault();
      e.stopPropagation();
      cerrarModal(ventana);
    }, true);
  }

  const aliasEscrito = () => $('adAlias').value.trim().toUpperCase();

  function pintarBoton() {
    const b = ventana.querySelector('.ad-enviar');
    b.disabled = enviando || habilitado === false;
    b.textContent = enviando ? 'Enviando…' : repetir ? 'Enviar de nuevo' : 'Enviar';
  }

  function pintarAyudas() {
    const tel = telefonoDe($('adTelefono').value);
    $('adDestino').textContent = tel ? 'Se envía al ' + telefonoVisible(tel) : '';
    const s = aliasDelDiaDelPedido(pedidoId);
    const aviso = s && !AliasDelDia.confirmadoHoy() ? ' · sin confirmar hoy' : '';
    $('adAliasDelDia').textContent = !s ? ''
      : aliasEscrito() === s.alias ? 'Alias del día · ' + s.etiqueta + aviso
      : 'Alias del día para ' + s.etiqueta + ': ' + s.alias + aviso;
  }

  function pintarSituacion() {
    const el = $('adSituacion');
    const e = envios[pedidoId];
    const s = situacion(e, ahora());
    let texto = '', nivel = 'amarillo';
    if (habilitado === false) {
      texto = 'Este usuario todavía no está habilitado para enviar el alias. Pedíselo al administrador. Mientras tanto, usá el botón de WhatsApp.';
    } else if (s.tipo === 'falla') {
      nivel = 'rojo';
      texto = (s.dudoso ? 'No se sabe si salió: ' : 'No salió: ') + s.texto + '. Podés reintentar o usar el botón de WhatsApp.';
    } else if (s.tipo === 'curso') {
      texto = 'Enviando el alias al ' + telefonoVisible(e.tel) + '…';
    } else if (info && (!info.con || ahora() - info.t > LATIDO_VIEJO_MS)) {
      texto = 'El WhatsApp del local está desconectado. Si no vuelve en 10 minutos, el alias no sale.';
    } else if (s.tipo === 'ok') {
      nivel = 'verde';
      texto = 'Enviado a las ' + horaDe(e.enviadoEn) + ' al ' + telefonoVisible(e.tel) + ': ' + e.alias;
    }
    el.className = 'comp-cartel comp-cartel--' + nivel;
    el.textContent = texto;
    el.hidden = !texto;
    pintarBoton();
  }

  function abrir(id) {
    const p = pedidosCache[id];
    if (!p || enviando) return;
    if (!ventana) crear();
    pedidoId = id;
    repetir = '';
    const aliasActual = String((p.pagos || {}).alias || '').trim().toUpperCase();
    const sugerido = aliasActual ? null : aliasDelDiaDelPedido(id);
    $('adCliente').textContent = (p.cliente || {}).nombre || 'Sin nombre';
    $('adImporte').textContent = plata(montoATransferir(p.pagos));
    $('adTelefono').value = (p.cliente || {}).telefono || '';
    $('adAlias').value = aliasActual || (sugerido ? sugerido.alias : '');
    $('adAliasLista').innerHTML = obtenerListaAlias().map(a => `<option value="${esc(a)}"></option>`).join('');
    $('adError').textContent = '';
    pintarAyudas();
    pintarSituacion();
    abrirModal(ventana, $('adTelefono'));
    $('adTelefono').select();
  }

  function fallo(texto, campo) {
    $('adError').textContent = texto;
    if (campo) campo.focus();
  }

  async function enviar() {
    if (enviando || habilitado === false) return;
    const id = pedidoId;
    const tel = telefonoDe($('adTelefono').value);
    const alias = aliasEscrito();
    if (!tel) { fallo('Revisá el teléfono: código de área y número, por ejemplo 11 2189-1006.', $('adTelefono')); return; }
    if (!alias) { fallo('Escribí el alias.', $('adAlias')); return; }
    if (!RE_ALIAS_CBU.test(alias)) { fallo('Revisá el alias: lleva entre 6 y 22 letras, números, puntos o guiones.', $('adAlias')); return; }
    if (!enLinea) { fallo('No hay conexión con WhatsApp. Esperá un momento y probá de nuevo.'); return; }

    const previo = envios[id];
    const s = situacion(previo, ahora());
    if (s.tipo === 'curso') { fallo('Ya se está enviando. Esperá unos segundos.'); return; }
    const clave = tel + alias;
    if ((s.tipo === 'ok' || s.dudoso) && previo.tel + previo.alias === clave && repetir !== clave) {
      repetir = clave;
      pintarBoton();
      fallo(s.dudoso ? 'Puede que ese alias ya le haya llegado. ¿Lo enviás otra vez?' : 'Ese alias ya se le envió. ¿Lo enviás otra vez?');
      return;
    }

    enviando = true;
    pintarBoton();
    let k = '';
    try {
      if (!await persistirDatosModal({ id, alias, telefono: $('adTelefono').value.trim() })) { fallo('No se pudo guardar el pedido. Probá de nuevo.'); return; }
      if (!enLinea) { fallo('Se cortó la conexión. Probá de nuevo.'); return; }
      const t = Math.round(ahora());
      k = id + ':' + t;
      propios.add(k);
      avisar('Enviando el alias al ' + telefonoVisible(tel) + '…');
      // Si se corta justo acá, las reglas rechazan un envío que llegue más de
      // un minuto tarde: el alias no sale fuera de contexto.
      await con.ref('aliasEnvios/' + id).set({ tel, alias, t, por: String((global.UsuarioActivo && UsuarioActivo.actual()) || '').slice(0, 80) });
      regHistorial(`Pedido ${idCortoPedido(id)}: mandó a enviar el alias ${alias} a ${tel} (directo)`);
      if (abierto(ventana) && pedidoId === id) cerrarModal(ventana);
    } catch (err) {
      propios.delete(k);
      console.error('Alias directo: no se pudo enviar', err);
      const texto = err && err.code === 'PERMISSION_DENIED'
        ? 'WhatsApp no aceptó el envío. Probá de nuevo; si sigue, usá el botón de WhatsApp.'
        : 'No se pudo enviar. Probá de nuevo.';
      fallo(texto);
      avisar(texto);
    } finally {
      enviando = false;
      pintarBoton();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('pedidosBody').addEventListener('click', e => {
      const b = e.target.closest('[data-alias-directo]');
      if (b) abrir(b.dataset.aliasDirecto);
    });
  });

  global.AliasDirecto = { botonHtml };
})(typeof window !== 'undefined' ? window : globalThis);
