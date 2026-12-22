// camaraColector.js — escanear códigos de barras con la cámara (Caja Colector).
//
// Es OPCIONAL y viene APAGADO: se prende en el menú ☰ → "Escanear con la
// cámara" y queda guardado sólo en ese equipo. Prendido, aparece un botón de
// cámara en el pie. El gatillo del colector sigue funcionando igual.
//
// Lee con ZXing compilado a WebAssembly (carpeta zxing/), el mismo motor en
// todos los equipos: Safari (iPhone/iPad) no trae lector de códigos propio.
// El motor (1 MB) se baja recién al abrir la cámara por primera vez.
//
// El código leído entra por window.__escaneoNativo (ingresoTablet.js), el mismo
// camino que usa el escáner del colector: acá no se decide nada del pedido.
(function () {
  'use strict';

  const tactil = window.CajaTactil;
  const $id = (id) => document.getElementById(id);
  const opcion = $id('tbCamaraOpcion');
  const boton = $id('tbCamaraBtn');
  const visor = $id('tbCamara');
  if (!tactil || !opcion || !boton || !visor) return;

  const video = $id('tbCamaraVideo');
  const guia = $id('tbCamaraGuia');
  const aviso = $id('tbCamaraAviso');
  const linterna = $id('tbCamaraLinterna');
  const reintentar = $id('tbCamaraReintentar');
  const scanPanel = $id('searchArticulosContainer');

  const CLAVE = 'hpCamaraColector';
  const MOTOR = 'zxing/zxing-reader-3.1.9';
  const FORMATOS = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF'];
  const TEXTO_GUIA = 'Poné el código adentro del recuadro';
  // El mismo código no vuelve a sumar mientras siga a la vista: hay que sacarlo
  // del recuadro este tiempo. Si no, dejar la cámara quieta cargaría unidades.
  const REARME_MS = 1500;
  const PAUSA_MS = 70; // respiro entre lecturas, para no calentar el equipo
  const ANCHO_MAX = 1280;

  // ------------------------------------------------------- opción del menú --
  function activada() {
    try { return localStorage.getItem(CLAVE) === '1'; } catch (e) { return false; }
  }
  let prendida = activada();
  function pintarOpcion() {
    opcion.setAttribute('aria-checked', prendida ? 'true' : 'false');
    $id('tbCamaraEstado').textContent = prendida ? 'Activado' : 'Desactivado';
    boton.hidden = !prendida;
  }
  opcion.addEventListener('click', () => {
    prendida = !prendida;
    try { localStorage.setItem(CLAVE, prendida ? '1' : '0'); } catch (e) {}
    pintarOpcion();
  });
  pintarOpcion();

  // ---------------------------------------------------------------- motor --
  let motor = null;
  function cargarMotor() {
    if (motor) return motor;
    motor = Promise.all([
      new Promise((ok, mal) => {
        if (window.ZXingWASM) return ok();
        const s = document.createElement('script');
        s.src = MOTOR + '.js';
        s.onload = ok;
        s.onerror = () => { s.remove(); mal(new Error('motor')); };
        document.head.appendChild(s);
      }),
      // Se baja a mano: así no depende de que el servidor mande el tipo de
      // archivo correcto para .wasm ni de un sitio externo.
      fetch(MOTOR + '.wasm').then(r => {
        if (!r.ok) throw new Error('motor');
        return r.arrayBuffer();
      })
    ]).then(([, wasmBinary]) =>
      window.ZXingWASM.prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true }));
    motor.catch(() => { motor = null; }); // sin internet: se reintenta al reabrir
    return motor;
  }

  // --------------------------------------------------------------- cámara --
  let sesion = 0;      // cambia al abrir y al cerrar: lo que quedó en curso se descarta
  let flujo = null;
  let arrancando = false;
  let avisoTimer = null;

  function mostrarAviso(texto, tipo, ms) {
    clearTimeout(avisoTimer);
    aviso.textContent = texto;
    aviso.dataset.tipo = tipo || '';
    if (ms) avisoTimer = setTimeout(() => mostrarAviso(TEXTO_GUIA), ms);
  }

  function apagar() {
    sesion++;
    arrancando = false;
    clearTimeout(avisoTimer);
    if (flujo) flujo.getTracks().forEach(t => t.stop());
    flujo = null;
    video.srcObject = null;
    linterna.hidden = true;
    linterna.setAttribute('aria-pressed', 'false');
  }

  function textoError(e) {
    const app = window.AppCaja;
    if (app && typeof app.admiteCamara !== 'function') {
      return 'Esta versión de la app no puede usar la cámara. Instalá la actualización.';
    }
    switch (e && e.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return app
          ? 'Falta el permiso de cámara. Dalo en Ajustes > Apps > Caja Colector > Permisos.'
          : 'Falta el permiso de cámara. Permitila en los ajustes del navegador para este sitio.';
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No se encontró una cámara en este equipo.';
      case 'NotReadableError':
      case 'AbortError':
        return 'Otra app está usando la cámara. Cerrala y reintentá.';
      case 'SinCamara':
        return 'Este navegador no permite usar la cámara.';
      default:
        return 'No se pudo cargar el lector. Revisá la conexión y reintentá.';
    }
  }

  async function encender() {
    apagar();
    const mia = sesion;
    arrancando = true;
    reintentar.hidden = true;
    mostrarAviso('Abriendo la cámara…');
    let nuevo = null;
    try {
      const listo = cargarMotor();
      listo.catch(() => {}); // si falla primero la cámara, se avisa eso
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const e = new Error('sin cámara'); e.name = 'SinCamara'; throw e;
      }
      nuevo = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      if (mia !== sesion) { nuevo.getTracks().forEach(t => t.stop()); return; }
      flujo = nuevo;
      video.srcObject = nuevo;
      await video.play();
      prepararPista(nuevo.getVideoTracks()[0], mia);
      await listo;
      if (mia !== sesion) return;
      arrancando = false;
      mostrarAviso(TEXTO_GUIA);
      leerSiguiente(mia);
    } catch (e) {
      if (mia !== sesion) return; // se cerró mientras abría
      console.error('Cámara:', e);
      apagar();
      mostrarAviso(textoError(e), 'mal');
      reintentar.hidden = false;
    }
  }

  // Foco continuo y linterna, sólo si el equipo los ofrece.
  function prepararPista(pista, mia) {
    let cap = {};
    try { cap = pista.getCapabilities ? pista.getCapabilities() : {}; } catch (e) {}
    if (cap.focusMode && cap.focusMode.includes('continuous')) {
      pista.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    }
    linterna.hidden = !cap.torch;
    // El sistema cortó la cámara (llamada entrante, permiso retirado).
    pista.addEventListener('ended', () => {
      if (mia !== sesion) return;
      apagar();
      mostrarAviso('Se cortó la cámara.', 'mal');
      reintentar.hidden = false;
    });
  }

  linterna.addEventListener('click', () => {
    const pista = flujo && flujo.getVideoTracks()[0];
    if (!pista) return;
    const prender = linterna.getAttribute('aria-pressed') !== 'true';
    pista.applyConstraints({ advanced: [{ torch: prender }] })
      .then(() => linterna.setAttribute('aria-pressed', prender ? 'true' : 'false'))
      .catch(() => { linterna.hidden = true; });
  });

  // -------------------------------------------------------------- lectura --
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });

  // Sólo se lee lo que está adentro del recuadro, para no cargar el código del
  // producto de al lado. El video se ve recortado (object-fit: cover).
  function recorte() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const v = video.getBoundingClientRect(), g = guia.getBoundingClientRect();
    if (!vw || !vh || !v.width || !g.width) return null;
    const escala = Math.max(v.width / vw, v.height / vh);
    const x = Math.max(0, (g.left - v.left - (v.width - vw * escala) / 2) / escala);
    const y = Math.max(0, (g.top - v.top - (v.height - vh * escala) / 2) / escala);
    const w = Math.min(vw - x, g.width / escala);
    const h = Math.min(vh - y, g.height / escala);
    const f = Math.min(1, ANCHO_MAX / w);
    lienzo.width = Math.round(w * f);
    lienzo.height = Math.round(h * f);
    ctx.drawImage(video, x, y, w, h, 0, 0, lienzo.width, lienzo.height);
    return ctx.getImageData(0, 0, lienzo.width, lienzo.height);
  }

  let candidato = '';  // se exigen dos lecturas iguales seguidas
  let ultimo = '';     // último código entregado
  let ultimoVisto = 0;

  async function leerSiguiente(mia) {
    if (mia !== sesion) return;
    try {
      const imagen = video.readyState >= 2 ? recorte() : null;
      if (imagen) {
        const r = await window.ZXingWASM.readBarcodes(imagen, {
          formats: FORMATOS, tryHarder: true, maxNumberOfSymbols: 1
        });
        if (mia !== sesion) return;
        procesar(r[0] && r[0].isValid ? normalizar(r[0]) : '');
      }
    } catch (e) { console.error('Lectura:', e); }
    if (mia === sesion) setTimeout(() => leerSiguiente(mia), PAUSA_MS);
  }

  // UPC-A y EAN-13 con cero adelante son el mismo código: se entrega con 12
  // dígitos, como lo mandan los escáneres.
  function normalizar(r) {
    const t = String(r.text || '').trim();
    if (/^(EAN|UPC)/.test(r.format) && /^0\d{12}$/.test(t)) return t.slice(1);
    return t.length >= 4 ? t : '';
  }

  function procesar(codigo) {
    const ahora = Date.now();
    if (ultimo && ahora - ultimoVisto > REARME_MS) ultimo = '';
    if (!codigo) return;
    if (codigo === ultimo) { ultimoVisto = ahora; return; }
    if (codigo !== candidato) { candidato = codigo; return; }
    candidato = '';
    ultimo = codigo;
    ultimoVisto = ahora;
    entregar(codigo);
  }

  function entregar(codigo) {
    const enCambios = $id('cambiosPanel') && !$id('cambiosPanel').hidden;
    window.__escaneoNativo(codigo);
    // Buscando un pedido de Cambios, o si hay que elegir entre varios
    // artículos, la cámara se cierra: lo que sigue se toca en la pantalla.
    const estado = scanPanel.getAttribute('data-estado');
    if (enCambios || estado === 'elegir') { cerrar(); return; }
    if (estado === 'ok') {
      // El colector pita solo al usar el gatillo, pero no con la cámara.
      tactil.vibrar(35);
      tactil.bip(1800, 70);
      mostrarAviso($id('scanStatusText').textContent, 'ok', 1800);
    } else {
      mostrarAviso('Código no encontrado: ' + codigo, 'mal', 2500);
    }
  }

  // ------------------------------------------------------- abrir y cerrar --
  function abrir() {
    if (!visor.hidden) return;
    tactil.despertarAudio(); // el iPhone sólo habilita el sonido con un toque
    candidato = ultimo = '';
    visor.hidden = false;
    tactil.abrirCapa('camara', () => { visor.hidden = true; apagar(); });
    encender();
  }
  function cerrar() {
    apagar(); // la luz de la cámara se apaga ya, sin esperar al historial
    tactil.cerrarCapa('camara');
  }

  boton.addEventListener('click', abrir);
  $id('tbCamaraCerrar').addEventListener('click', cerrar);
  reintentar.addEventListener('click', encender);
  // Al salir de la app se suelta la cámara. Mientras arranca no: la ventana del
  // permiso de Android también "tapa" la página.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !visor.hidden && !arrancando) cerrar();
  });
})();
