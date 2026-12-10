'use strict';
// ---------------------------------------------------------------------
// Habilita el manejo de WhatsApp a distancia desde pedidosv2. Se corre una
// sola vez (doble clic en habilitar-control.bat):
//   1. Anota al administrador en admins/<uid> de la base de WhatsApp.
//   2. Publica las reglas de database.rules.json (antes guarda una copia de
//      las que habia en reglas-anteriores.json).
//
//   node habilitar-control.js                  -> el administrador de pedidosv2
//   node habilitar-control.js otro@email.com   -> otra cuenta
//   node habilitar-control.js --quitar x@y.com -> le saca el permiso
//
// Se anota el usuario (uid) y no el email: en ese proyecto cualquiera puede
// crearse una cuenta, asi que el email solo no prueba quien es.
// ---------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const AJUSTES = require('./ajustes');

const ADMINISTRADOR = 'alejandro@homepoint.com';   // el mismo de EMAIL_ACCIONES_CRITICAS en pedidosv2
const args = process.argv.slice(2);
const QUITAR = args.includes('--quitar');
const email = (args.find(a => a.includes('@')) || ADMINISTRADOR).trim().toLowerCase();

const CLAVES = [
  path.join(process.env.APPDATA || '', 'WhatsAppSync', 'firebase', 'clave.json'),
  path.join(__dirname, 'clave-firebase.json')
];

// Las claves de las reglas pueden venir en otro orden: se comparan ordenadas
function ordenado(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  return Object.fromEntries(Object.keys(v).sort().map(k => [k, ordenado(v[k])]));
}
const iguales = (a, b) => JSON.stringify(ordenado(a)) === JSON.stringify(ordenado(b));

(async () => {
  const archivoClave = CLAVES.find(c => fs.existsSync(c));
  if (!archivoClave) throw new Error('no encontré la clave de Firebase. Se buscó en:\n  ' + CLAVES.join('\n  '));
  const app = initializeApp({ credential: cert(JSON.parse(fs.readFileSync(archivoClave, 'utf8'))), databaseURL: AJUSTES.DATABASE_URL });
  const db = getDatabase(app);

  let usuario;
  try { usuario = await getAuth(app).getUserByEmail(email); } catch (e) {
    if (e.code !== 'auth/user-not-found') throw e;
    throw new Error(email + ' todavía no tiene usuario en el proyecto de WhatsApp. Entrá una vez a Pedidos pendientes en pedidosv2 con esa cuenta, confirmá la contraseña y volvé a correr esto.');
  }
  await db.ref('admins/' + usuario.uid).set(QUITAR ? null : 'root');
  console.log(QUITAR ? 'Permiso quitado a ' + email + '.' : 'Administrador habilitado: ' + email + '.');
  if (QUITAR) return;

  const nuevas = JSON.parse(fs.readFileSync(path.join(__dirname, 'database.rules.json'), 'utf8'));
  const actuales = await db.getRulesJSON();
  if (iguales(actuales, nuevas)) { console.log('Las reglas ya estaban al día.'); return; }
  fs.writeFileSync(path.join(__dirname, 'reglas-anteriores.json'), JSON.stringify(actuales, null, 2) + '\n');
  await db.setRules(nuevas);
  if (!iguales(await db.getRulesJSON(), nuevas)) throw new Error('las reglas no quedaron como se esperaba. Las anteriores están en reglas-anteriores.json.');
  console.log('Reglas publicadas. Las anteriores quedaron en reglas-anteriores.json.');
})().then(() => { console.log('\nListo.'); process.exit(0); }, e => {
  console.log('\nNo se pudo: ' + (e && e.message ? e.message : e));
  process.exit(1);
});
