'use strict';
// =====================================================================
// Envio del alias desde la caja (solo lineas de Cobros: Munro, Caseros)
//
// El Historial de la caja (aliasDirecto.js) escribe
//   lineas/<nodo>/aliasEnvios/{pedidoId} = { tel, alias, t, por }
// y este programa le manda al cliente un mensaje con el alias SOLO, sin otro
// texto. Las reglas dejan escribir ahi unicamente a los usuarios anotados en
// cajas/<uid> (habilitar-alias.js). El resultado se anota en el mismo nodo:
//   estado: 'enviando'  se marca ANTES de mandar
//           'enviado'   (+ enviadoEn)
//           'error'     (+ error) no salio
//           'vencido'   (+ error) pasaron 10 minutos: ya no sirve mandarlo
//           'dudoso'    (+ error) se corto justo al mandarlo. No se repite
//                       solo, para que al cliente no le llegue dos veces.
// Si la caja vuelve a enviar, reescribe el nodo sin estado y con otro t.
//
// Va aparte de index.js para poder probarlo con un WhatsApp simulado.
// =====================================================================

const VENCE_MS = 10 * 60000;
const PAUSA_MS = 1500;                // entre un envio y otro
const TOPE = 30;                      // como mucho, cada TOPE_MS
const TOPE_MS = 10 * 60000;
const PLAZO_MS = 30000;               // WhatsApp sin responder
const DIAS_GUARDAR = 30;
const RE_TEL = /^[0-9]{10}$/;
const RE_ALIAS_CBU = /^[A-Z0-9.-]{6,22}$/;   // alias o CBU, igual que en las reglas
const CORTADO = 'se cortó al enviarlo, fijate en el celular si salió';

function conPlazo(promesa, ms) {
  let reloj;
  const corte = new Promise((_, no) => { reloj = setTimeout(() => no(new Error('WhatsApp no respondió')), ms); });
  return Promise.race([promesa, corte]).finally(() => clearTimeout(reloj));
}

// ref(ruta): dentro de lineas/<nodo>/ · hora(): hora del servidor
// sock(): el WhatsApp conectado, o null
function crearEnvioAlias({ ref, hora, sock, log, pausaMs = PAUSA_MS, plazoMs = PLAZO_MS }) {
  const envios = {};                  // copia local de aliasEnvios/
  const enCurso = new Set();          // id + t que esta mandando esta corrida
  const mandados = [];                // hora de los ultimos envios (tope)
  let ocupado = false;

  const clave = (id, v) => id + ':' + v.t;
  const vigente = (id, v) => !!envios[id] && envios[id].t === v.t;

  // Anota solo si el envio sigue siendo el mismo. Devuelve si pudo.
  async function anotar(id, v, cambio, desde) {
    const r = await ref('aliasEnvios/' + id).transaction(a => {
      if (!a) return a;               // sin copia local todavia: se vuelve a llamar
      if (a.t !== v.t || (a.estado || '') !== desde) return undefined;
      return Object.assign({}, a, cambio);
    });
    return r.committed && r.snapshot.exists();
  }

  const proximo = () => Object.entries(envios)
    .filter(([, v]) => v && !v.estado)
    .sort((a, b) => (a[1].t || 0) - (b[1].t || 0))[0];

  async function mandar(id, v) {
    if (!RE_TEL.test(String(v.tel || '')) || !RE_ALIAS_CBU.test(String(v.alias || ''))) {
      await anotar(id, v, { estado: 'error', error: 'el teléfono o el alias no son válidos' }, '');
      return;
    }
    while (mandados.length && hora() - mandados[0] > TOPE_MS) mandados.shift();
    if (mandados.length >= TOPE) {
      await anotar(id, v, { estado: 'error', error: 'se mandaron demasiados seguidos, esperá unos minutos' }, '');
      log('Alias: tope de ' + TOPE + ' envíos en 10 minutos. Pedido', id);
      return;
    }
    const wa = sock();
    if (!wa) return;                  // queda esperando a que se reconecte
    let destino = '';
    try {
      const [r] = (await conPlazo(wa.onWhatsApp('549' + v.tel + '@s.whatsapp.net'), plazoMs)) || [];
      if (r && r.exists) destino = r.jid;
    } catch (e) {
      if (!sock()) return;            // se corto antes de mandar: sale al reconectar
      await anotar(id, v, { estado: 'error', error: 'no se pudo revisar el número' }, '');
      log('Alias: no se pudo revisar el número', v.tel + ':', e && e.message ? e.message : e);
      return;
    }
    if (!destino) {
      await anotar(id, v, { estado: 'error', error: 'ese número no tiene WhatsApp' }, '');
      log('Alias: el número', v.tel, 'no tiene WhatsApp. Pedido', id);
      return;
    }
    if (hora() - v.t > VENCE_MS || !vigente(id, v) || !sock()) return;

    enCurso.add(clave(id, v));
    try {
      // Si la caja lo cambio justo ahora, no se toma: sale el nuevo
      if (!await anotar(id, v, { estado: 'enviando' }, '')) return;
      mandados.push(hora());
      try {
        const actual = sock();
        if (!actual) throw new Error('se cortó la conexión');
        await conPlazo(actual.sendMessage(destino, { text: v.alias }), plazoMs);
      } catch (e) {
        await anotar(id, v, { estado: 'dudoso', error: CORTADO }, 'enviando');
        log('Alias: falló el envío a', v.tel + ':', e && e.message ? e.message : e);
        return;
      }
      await anotar(id, v, { estado: 'enviado', enviadoEn: hora() }, 'enviando');
      log('Alias enviado a', v.tel + '. Pedido', id);
    } finally { enCurso.delete(clave(id, v)); }
  }

  async function ordenar() {
    for (const [id, v] of Object.entries(envios)) {
      if (!v) continue;
      if (!v.estado && hora() - (Number(v.t) || 0) > VENCE_MS) {
        await anotar(id, v, { estado: 'vencido', error: 'pasaron más de 10 minutos sin poder enviarlo' }, '');
        log('Alias vencido, no se envía. Pedido', id);
      } else if (v.estado === 'enviando' && !enCurso.has(clave(id, v))) {
        // Quedo de una corrida anterior: no se sabe si llego a salir
        await anotar(id, v, { estado: 'dudoso', error: CORTADO }, 'enviando');
      }
    }
  }

  async function revisar() {
    if (ocupado) return;
    ocupado = true;
    try {
      await ordenar();
      let sig;
      while (sock() && (sig = proximo())) {
        const [id, v] = sig;
        await mandar(id, v);
        // Sin resultado (se corto, o no se pudo anotar): queda para la
        // proxima revision, en vez de insistir sin parar.
        if (vigente(id, v) && !envios[id].estado) break;
        await new Promise(r => setTimeout(r, pausaMs));
        await ordenar();
      }
    } catch (e) {
      log('Alias: error en los envíos:', e && e.message ? e.message : e);
    } finally { ocupado = false; }
  }

  async function borrarViejos() {
    const corte = hora() - DIAS_GUARDAR * 86400000;
    for (const [id, v] of Object.entries(envios)) {
      if (v && (Number(v.t) || 0) < corte) await ref('aliasEnvios/' + id).remove().catch(() => {});
    }
  }

  function escuchar() {
    const nodo = ref('aliasEnvios');
    const fallo = e => log('No se pueden leer los alias para enviar:', e.message);
    for (const evento of ['child_added', 'child_changed']) {
      nodo.on(evento, s => {
        envios[s.key] = s.val();
        if (!envios[s.key].estado) revisar();
      }, fallo);
    }
    nodo.on('child_removed', s => { delete envios[s.key]; });
    // Vencidos, los que esperan reconexion y los que quedaron a medias
    setInterval(revisar, 15000);
    setTimeout(borrarViejos, 150000);
    setInterval(borrarViejos, 86400000);
  }

  return { escuchar, revisar };
}

module.exports = { crearEnvioAlias, VENCE_MS, TOPE };
