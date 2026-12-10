// ==========================================
// MANEJO DE WHATSAPP A DISTANCIA (pedidosv2)
// ==========================================
// Ventana del administrador para manejar el WhatsAppSync de la PC del local
// sin ir hasta ahi: ver como esta, reiniciarlo, y vincular de nuevo el celular
// con el QR o con un codigo.
//
// Se carga recien cuando se pide, desde el menu de Pedidos pendientes
// (#ppBtnWhatsapp) o desde el aviso "WhatsApp sin conexion", y reutiliza las
// funciones globales de la app: waDb, waApp, waEsperarAuth, waIniciarSesion,
// waMensajeErrorSesion, confirmarAccion, escapeHtml y ppWaHora.
//
// Como habla con la PC (lineas/<linea>/ del proyecto de WhatsApp):
//   info/estado      lo que informa la PC { con, qr, desde, t, ult, v, rec, ctl }
//   control/mirando  la ventana esta abierta: mientras dure, la PC publica el QR
//   control/pedido   { tipo, id, t, por } lo que se le pide; ella lo borra y lo cumple
//   control/qr, control/codigo, control/res   lo que contesta
// Las reglas de la base solo dejan usar control/ a los de admins/<uid>. Se
// habilita con WhatsAppSync/habilitar-control.bat.
(function () {
  'use strict';

  const LATIDO_VIEJO_MS = 15 * 60000;
  const MIRANDO_CADA_MS = 30000;
  const ESPERA_MS = { reiniciar: 90000, desvincular: 90000, codigo: 45000 };
  const TEXTO_ESPERA = {
    reiniciar: ['Reiniciando...', 'Tarda unos 30 segundos. No cierres esta ventana.'],
    desvincular: ['Desvinculando...', 'En unos 30 segundos aparece el QR nuevo.'],
    codigo: ['Pidiendo el código...', 'Tarda unos segundos.']
  };

  const CSS = `
    #waCtlModal { z-index: 225; }
    .wc-box { max-width: 420px; padding: 22px 22px 18px; }
    .wc-head { display: flex; align-items: center; gap: 13px; margin-bottom: 16px; }
    .wc-ic {
      flex: none; width: 42px; height: 42px; display: flex; align-items: center; justify-content: center;
      border-radius: var(--r2); background: var(--ok-soft); color: var(--ok);
    }
    .wc-ic svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    .wc-head-tx { min-width: 0; flex: 1; }
    .modal-box .wc-titulo { font-size: 16px; font-weight: 800; letter-spacing: -.3px; line-height: 1.2; }
    .wc-sub { margin-top: 3px; font-size: 12px; font-weight: 500; color: var(--ink-3); }
    .wc-estado { padding: 12px 14px; border-radius: var(--r2); background: var(--surface-2); color: var(--ink-2); }
    .wc-estado b { display: block; font-size: 14px; font-weight: 800; letter-spacing: -.2px; }
    .wc-estado span { display: block; margin-top: 2px; font-size: 12.5px; font-weight: 500; line-height: 1.45; }
    .wc-estado span:empty { display: none; }
    .wc-estado.is-ok { background: var(--ok-soft); color: var(--ok); }
    .wc-estado.is-warn { background: var(--warn-soft); color: var(--warn); }
    .wc-estado.is-bad { background: var(--bad-soft); color: var(--bad); }
    .wc-error { margin-top: 10px; font-size: 12.5px; font-weight: 600; line-height: 1.45; color: var(--bad); }
    .wc-error:empty { display: none; }
    .wc-vincular { margin-top: 16px; text-align: center; }
    .wc-vincular[hidden], .wc-login[hidden], .wc-acciones[hidden], .wc-link[hidden] { display: none; }
    /* El QR va siempre sobre blanco: en modo oscuro la camara no lo lee */
    .wc-qr {
      width: 236px; height: 236px; margin: 0 auto; padding: 8px; box-sizing: border-box;
      display: flex; align-items: center; justify-content: center;
      border: 1px solid var(--line); border-radius: var(--r2); background: #fff;
      color: #75777d; font-size: 12.5px; font-weight: 600; line-height: 1.45;
    }
    .wc-qr img { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
    .wc-codigo {
      padding: 20px 8px; border: 1px solid var(--line); border-radius: var(--r2); background: var(--surface-2);
      font-family: var(--font-mono); font-size: 30px; font-weight: 700; letter-spacing: 3px;
      color: var(--ink); user-select: all; -webkit-user-select: all;
    }
    .wc-pasos { margin: 14px 0 0; padding-left: 20px; text-align: left; font-size: 12.5px; font-weight: 500; line-height: 1.6; color: var(--ink-2); }
    .wc-pasos b { font-weight: 700; color: var(--ink); }
    .wc-link {
      display: block; width: 100%; margin-top: 12px; padding: 8px; border: 0; background: none; cursor: pointer;
      font: inherit; font-size: 12.5px; font-weight: 700; color: var(--accent);
    }
    .wc-link--peligro { color: var(--bad); }
    .wc-link:disabled { opacity: .45; cursor: default; }
    .wc-login { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
    .wc-login input {
      height: 42px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--r1);
      background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14px;
    }
    .wc-box .modal-btns { margin-top: 16px; }
    .wc-box .modal-btns button:disabled { opacity: .5; cursor: default; }
    @media (max-width: 380px) { .wc-codigo { font-size: 25px; letter-spacing: 2px; } }
  `;

  let modal = null;
  let el = {};
  let vivo = false;          // la ventana esta abierta
  let refs = [];
  let estado = null;         // info/estado
  let control = {};          // control/
  let leido = false;
  let sinPermiso = false;
  let espera = null;         // pedido en curso { tipo, id, desdeAntes, vence }
  let error = '';
  let latido = null, reloj = null;

  function armar() {
    if (modal) return;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.id = 'waCtlModal';
    modal.innerHTML =
      '<div class="modal-box modal-box--form wc-box" role="dialog" aria-modal="true" aria-labelledby="wcTitulo">' +
        '<div class="wc-head">' +
          '<span class="wc-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.6A8.5 8.5 0 1 1 21 11.5z"></path></svg></span>' +
          '<div class="wc-head-tx"><p class="wc-titulo" id="wcTitulo">WhatsApp del local</p><div class="wc-sub" data-wc="sub"></div></div>' +
        '</div>' +
        '<div class="wc-estado" data-wc="estado" role="status" aria-live="polite"><b></b><span></span></div>' +
        '<form class="wc-login" data-wc="login" hidden>' +
          '<input type="password" data-wc="pass" autocomplete="current-password" aria-label="Contraseña" placeholder="Contraseña">' +
          '<button type="submit" class="btn-primary" data-wc="entrar">Entrar</button>' +
        '</form>' +
        '<div class="wc-vincular" data-wc="vincular" hidden>' +
          '<div data-wc="muestra"></div>' +
          '<ol class="wc-pasos" data-wc="pasos"></ol>' +
          '<button type="button" class="wc-link" data-wc="codigo">Estoy en ese mismo celular: usar un código</button>' +
        '</div>' +
        '<div class="wc-error" data-wc="error" role="alert"></div>' +
        '<div class="modal-btns">' +
          '<button type="button" class="btn-cancel" data-wc="reiniciar">Reiniciar conexión</button>' +
          '<button type="button" class="btn-primary" data-wc="cerrar">Cerrar</button>' +
        '</div>' +
        '<button type="button" class="wc-link wc-link--peligro" data-wc="desvincular">Desvincular y empezar de nuevo</button>' +
      '</div>';
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-wc]').forEach(n => { el[n.dataset.wc] = n; });

    el.cerrar.addEventListener('click', cerrar);
    modal.addEventListener('click', e => { if (e.target === modal) cerrar(); });
    document.addEventListener('keydown', e => {
      // Con una confirmacion encima, Escape cierra esa primero
      if (e.key === 'Escape' && vivo && !document.querySelector('#confirmModal.active')) cerrar();
    });
    el.codigo.addEventListener('click', () => pedir('codigo'));
    el.reiniciar.addEventListener('click', () => pedir('reiniciar'));
    el.desvincular.addEventListener('click', async () => {
      const si = await confirmarAccion({
        tono: 'peligro',
        titulo: '¿Desvincular WhatsApp?',
        texto: 'Vas a tener que vincular de nuevo el celular de la línea, así que tenelo a mano. Mientras tanto no entran comprobantes. Si solo dejó de andar, probá primero con Reiniciar.',
        confirmar: 'Desvincular'
      });
      if (si && vivo) pedir('desvincular');
    });
    el.login.addEventListener('submit', async e => {
      e.preventDefault();
      const user = firebase.auth().currentUser;
      if (!el.pass.value || !user) return;
      el.entrar.disabled = true;
      error = '';
      try {
        await waIniciarSesion(user.email, el.pass.value);
        el.pass.value = '';
        if (vivo) conectar();
      } catch (err) { error = waMensajeErrorSesion(err); }
      el.entrar.disabled = false;
      pintar();
    });
    // Al volver de WhatsApp (poniendo el codigo en este mismo celular)
    document.addEventListener('visibilitychange', () => { if (vivo && !document.hidden) avisarMirando(); });
  }

  // ---------- Datos ----------
  function escuchar(ruta, alLlegar) {
    const ref = waDb.ref(ruta);
    ref.on('value', s => { alLlegar(s.val()); pintar(); }, err => {
      if (err && err.code === 'PERMISSION_DENIED') sinPermiso = true;
      else console.warn('WhatsApp a distancia:', ruta, err && err.code);
      pintar();
    });
    refs.push(ref);
  }

  function avisarMirando() {
    if (!vivo || sinPermiso || !waApp.auth().currentUser) return;
    const ref = waDb.ref('control/mirando');
    ref.onDisconnect().remove().catch(() => {});
    ref.set(firebase.database.ServerValue.TIMESTAMP).catch(() => {});
  }

  function conectar() {
    soltar();
    sinPermiso = false;
    leido = false;
    escuchar('info/estado', v => { estado = v; leido = true; revisarEspera(); });
    escuchar('control', v => { control = v || {}; revisarEspera(); });
    waDb.ref('info/numero').once('value').then(s => { numeroLinea = String(s.val() || ''); pintar(); }).catch(() => {});
    avisarMirando();
    latido = setInterval(avisarMirando, MIRANDO_CADA_MS);
    reloj = setInterval(() => { revisarEspera(); pintar(); }, 5000);
  }

  function soltar() {
    refs.forEach(r => r.off());
    refs = [];
    clearInterval(latido);
    clearInterval(reloj);
  }

  // ---------- Pedidos a la PC ----------
  async function pedir(tipo) {
    if (espera) return;
    const user = waApp.auth().currentUser;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    error = '';
    espera = { tipo, id, desdeAntes: (estado && estado.desde) || 0, vence: Date.now() + ESPERA_MS[tipo] };
    pintar();
    try {
      await waDb.ref('control/pedido').set({
        tipo, id, t: firebase.database.ServerValue.TIMESTAMP, por: String((user && user.email) || '').slice(0, 120)
      });
    } catch (err) {
      espera = null;
      if (err && err.code === 'PERMISSION_DENIED') sinPermiso = true;
      else error = 'No se pudo enviar el pedido. Revisá la conexión.';
    }
    pintar();
  }

  // ¿Ya se cumplio lo que se pidio?
  function revisarEspera() {
    if (!espera) return;
    const res = control.res && control.res.id === espera.id ? control.res : null;
    if (res && !res.ok) { error = res.msg || 'No se pudo.'; espera = null; return; }
    const e = estado || {};
    const listo = espera.tipo === 'codigo' ? !!(res && control.codigo)
      : espera.tipo === 'desvincular' ? !!(res && e.qr && e.desde !== espera.desdeAntes)
      : !!(res && (e.con || e.qr) && e.desde !== espera.desdeAntes);
    if (listo) { espera = null; return; }
    if (Date.now() > espera.vence) {
      error = res ? 'La PC recibió el pedido, pero todavía no volvió. Esperá un minuto más y mirá el estado.'
        : 'La PC del local no contestó. Puede estar apagada, sin internet o con WhatsAppSync cerrado.';
      espera = null;
    }
  }

  // ---------- Pantalla ----------
  function situacion() {
    if (!waApp.auth().currentUser) return { clase: 'is-warn', t: 'Confirmá tu contraseña', d: 'Se pide una sola vez en este dispositivo.', login: true };
    if (sinPermiso) return { clase: 'is-bad', t: 'Falta habilitar tu usuario', d: 'En tu PC, abrí la carpeta WhatsAppSync y hacé doble clic en habilitar-control.bat.' };
    if (espera) return { clase: 'is-warn', t: TEXTO_ESPERA[espera.tipo][0], d: TEXTO_ESPERA[espera.tipo][1] };
    if (!leido) return { clase: '', t: 'Consultando...', d: '' };
    const e = estado;
    if (!e || !e.t) return { clase: 'is-bad', t: 'Sin datos de la PC del local', d: 'WhatsAppSync todavía no informó su estado.' };
    if (Date.now() - e.t > LATIDO_VIEJO_MS) {
      return { clase: 'is-bad', t: 'La PC del local no responde', d: 'Sin noticias desde ' + ppWaHora(e.t) + '. Tiene que estar prendida, con internet y con WhatsAppSync abierto: eso no se puede arreglar desde acá.' };
    }
    if (!e.ctl) return { clase: 'is-warn', t: 'WhatsAppSync está desactualizado', d: 'La versión de la PC del local todavía no acepta el manejo a distancia. Publicá la actualización.' };
    if (e.con) {
      return { clase: 'is-ok', t: 'Conectado', ok: true,
        d: (e.ult ? 'Último mensaje: ' + ppWaHora(e.ult).replace(/^el /, '') + '.' : '') +
           (e.rec && e.rec.t && Date.now() - e.rec.t < 86400000 ? ' Se recuperó solo: ' + ppWaHora(e.rec.t).replace(/^el /, '') + '.' : '') };
    }
    if (control.codigo) return { clase: 'is-warn', t: 'Falta poner el código en el celular', d: 'Vence en unos 2 minutos.', ok: true, vincular: 'codigo' };
    if (e.qr) return { clase: 'is-warn', t: 'Falta vincular el celular', d: 'Usá el celular de la línea ' + numero() + '.', ok: true, vincular: 'qr' };
    return { clase: 'is-bad', t: 'Sin conexión con WhatsApp', d: 'Desde ' + ppWaHora(e.desde || e.t) + '. Está reintentando solo; si sigue así, reiniciá la conexión.', ok: true };
  }

  let numeroLinea = '';
  function numero() { return numeroLinea ? numeroLinea.replace(/^549?(\d{2})(\d{4})(\d{4})$/, '$1 $2-$3') : 'del local'; }

  function pintar() {
    if (!modal || !vivo) return;
    const s = situacion();
    el.estado.className = 'wc-estado ' + s.clase;
    el.estado.firstChild.textContent = s.t;
    el.estado.lastChild.textContent = s.d || '';
    el.sub.textContent = 'Línea ' + numero() + (estado && estado.v ? ' · versión ' + estado.v : '');
    el.login.hidden = !s.login;
    el.error.textContent = error;
    el.reiniciar.disabled = el.desvincular.disabled = !s.ok;
    el.reiniciar.hidden = !!s.login;
    // Sin vincular no hay nada que desvincular
    el.desvincular.hidden = !!s.login || !!s.vincular;
    el.vincular.hidden = !s.vincular;
    if (!s.vincular) { el.muestra.innerHTML = ''; el.muestra.dataset.que = ''; return; }
    const esCodigo = s.vincular === 'codigo';
    const img = !esCodigo && control.qr && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(control.qr.img || '') ? control.qr.img : '';
    const codigo = esCodigo ? String(control.codigo.codigo || '').replace(/^(.{4})(.{4})$/, '$1-$2') : '';
    // Solo se redibuja si cambio, para no hacer parpadear el QR
    const que = esCodigo ? codigo : img || 'espera';
    if (el.muestra.dataset.que !== que) {
      el.muestra.dataset.que = que;
      el.muestra.innerHTML = esCodigo ? '<div class="wc-codigo">' + escapeHtml(codigo) + '</div>'
        : '<div class="wc-qr">' + (img ? '<img alt="Código QR para vincular WhatsApp" src="' + img + '">' : 'Esperando el QR...') + '</div>';
    }
    el.pasos.innerHTML = '<li>En ese celular abrí <b>WhatsApp → Dispositivos vinculados</b>.</li>' +
      '<li>Tocá <b>Vincular un dispositivo</b>.</li>' +
      (esCodigo ? '<li>Abajo, tocá <b>Vincular con el número de teléfono</b> y escribí este código.</li>'
        : '<li>Escaneá este QR. Cambia solo cada 20 segundos.</li>');
    el.codigo.hidden = esCodigo;
  }

  // ---------- Abrir y cerrar ----------
  async function abrir() {
    armar();
    if (vivo) return;
    vivo = true;
    error = '';
    espera = null;
    estado = null;
    control = {};
    leido = false;
    modal.classList.add('active');
    pintar();
    el.cerrar.focus({ preventScroll: true });
    const user = waApp.auth().currentUser || await waEsperarAuth();
    if (!vivo) return;
    pintar();
    if (!user) { el.pass.focus(); return; }
    conectar();
  }

  function cerrar() {
    if (!vivo) return;
    vivo = false;
    soltar();
    if (waApp.auth().currentUser && !sinPermiso) {
      const ref = waDb.ref('control/mirando');
      ref.onDisconnect().cancel().catch(() => {});
      ref.remove().catch(() => {});
    }
    modal.classList.remove('active');
    el.muestra.innerHTML = '';   // el QR y el codigo no quedan en la pagina
    el.muestra.dataset.que = '';
  }

  window.ControlWhatsapp = { abrir, cerrar };
})();
