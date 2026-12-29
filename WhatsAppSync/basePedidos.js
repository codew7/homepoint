'use strict';
// =====================================================================
// Lectura de la base de pedidos (pedidos-87064 u homepoint2-pedidos).
//
// La lista de pedidos y de clientes no es publica: se lee con la misma clave
// de Firebase de WhatsAppSync, que tiene que tener permiso de LECTURA en ese
// proyecto (ver "Permiso para leer los pedidos" en LEEME.md). Aca solo se
// lee: el metodo es siempre GET.
//
// Si la base todavia no le dio permiso a la clave, se prueba sin clave: asi
// funciona igual antes y despues de publicar las reglas nuevas.
// =====================================================================
const fs = require('fs');

function crearLector(archivoClave) {
  let credencial = null;
  let ficha = null;   // { token, vence }

  function correo() {
    try { return JSON.parse(fs.readFileSync(archivoClave, 'utf8')).client_email || ''; } catch (_) { return ''; }
  }

  async function token() {
    if (ficha && ficha.vence > Date.now()) return ficha.token;
    if (!credencial) {
      const { cert } = require('firebase-admin/app');
      credencial = cert(JSON.parse(fs.readFileSync(archivoClave, 'utf8')));
    }
    const t = await credencial.getAccessToken();
    ficha = { token: t.access_token, vence: Date.now() + Math.max(60, (t.expires_in || 3600) - 300) * 1000 };
    return ficha.token;
  }

  // Devuelve la respuesta de fetch. La direccion no lleva nunca la clave.
  async function pedir(url, espera = 180000) {
    let conClave = null;
    try {
      conClave = await fetch(url, { headers: { Authorization: 'Bearer ' + await token() }, signal: AbortSignal.timeout(espera) });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw e;
      ficha = null;   // sin clave o sin poder renovarla: se prueba sin ella
    }
    if (conClave && conClave.status !== 401 && conClave.status !== 403) return conClave;
    return fetch(url, { signal: AbortSignal.timeout(espera) });
  }

  return { pedir, correo };
}

module.exports = { crearLector };
