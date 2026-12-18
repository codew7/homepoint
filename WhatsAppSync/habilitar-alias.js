'use strict';
// ---------------------------------------------------------------------
// Elige que usuarios de la caja pueden mandar el alias por WhatsApp y reiniciar
// la conexion de comprobantes desde el Historial (doble clic en habilitar-alias.bat):
//   1. Publica las reglas de database.rules.json, si cambiaron (antes guarda
//      una copia de las que habia en reglas-anteriores.json).
//   2. Muestra los usuarios del proyecto de WhatsApp y anota los elegidos en
//      cajas/<uid>. Sirve tambien para sacar el permiso.
//
// Se anota el usuario (uid) y no el email: en ese proyecto cualquiera puede
// crearse una cuenta. Sin este permiso, un extraño podria mandar SU alias a
// los clientes desde el numero del negocio.
// ---------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const AJUSTES = require('./ajustes');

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
const fecha = f => f ? new Date(f).toLocaleDateString('es-AR') : 'nunca';

function preguntar(texto) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(listo => rl.question(texto, r => { rl.close(); listo(r.trim()); }));
}

(async () => {
  const archivoClave = CLAVES.find(c => fs.existsSync(c));
  if (!archivoClave) throw new Error('no encontré la clave de Firebase. Se buscó en:\n  ' + CLAVES.join('\n  '));
  const app = initializeApp({ credential: cert(JSON.parse(fs.readFileSync(archivoClave, 'utf8'))), databaseURL: AJUSTES.DATABASE_URL });
  const db = getDatabase(app);

  const nuevas = JSON.parse(fs.readFileSync(path.join(__dirname, 'database.rules.json'), 'utf8'));
  const actuales = await db.getRulesJSON();
  if (iguales(actuales, nuevas)) console.log('Las reglas ya estaban al día.');
  else {
    fs.writeFileSync(path.join(__dirname, 'reglas-anteriores.json'), JSON.stringify(actuales, null, 2) + '\n');
    await db.setRules(nuevas);
    if (!iguales(await db.getRulesJSON(), nuevas)) throw new Error('las reglas no quedaron como se esperaba. Las anteriores están en reglas-anteriores.json.');
    console.log('Reglas publicadas. Las anteriores quedaron en reglas-anteriores.json.');
  }

  const usuarios = [];
  let pagina;
  do {
    const r = await getAuth(app).listUsers(1000, pagina);
    usuarios.push(...r.users.filter(u => u.email && !u.disabled));
    pagina = r.pageToken;
  } while (pagina);
  if (!usuarios.length) throw new Error('todavía no hay usuarios. Entrá al Historial en la caja, tocá «Conectar comprobantes» y volvé a correr esto.');
  usuarios.sort((a, b) => a.email.localeCompare(b.email));
  const permisos = (await db.ref('cajas').once('value')).val() || {};

  console.log('\nUsuarios que entraron al WhatsApp del local ([x] = puede mandar el alias y reiniciar los comprobantes):\n');
  usuarios.forEach((u, i) => console.log(
    String(i + 1).padStart(3) + '. [' + (permisos[u.uid] ? 'x' : ' ') + '] ' + u.email +
    '   (creado ' + fecha(u.metadata.creationTime) + ', última vez ' + fecha(u.metadata.lastSignInTime) + ')'));
  console.log('\nElegí solo usuarios que reconozcas. Si falta el de una caja, entrá en esa PC al Historial,');
  console.log('tocá «Conectar comprobantes» y volvé a correr esto.');
  const r = await preguntar('\nNúmeros para dar o sacar el permiso, separados por coma (Enter = no cambiar nada): ');
  const elegidos = [...new Set(r.split(/[\s,]+/).filter(Boolean))];
  if (!elegidos.length) { console.log('Sin cambios.'); return; }
  const malos = elegidos.filter(n => !/^[1-9]\d*$/.test(n) || !usuarios[n - 1]);
  if (malos.length) throw new Error('no existe: ' + malos.join(', ') + '. No se cambió ningún permiso.');
  const cambios = {};
  elegidos.forEach(n => { const u = usuarios[n - 1]; cambios['cajas/' + u.uid] = permisos[u.uid] ? null : u.email; });
  await db.ref().update(cambios);
  console.log('');
  elegidos.forEach(n => { const u = usuarios[n - 1]; console.log((permisos[u.uid] ? 'Permiso quitado a ' : 'Habilitado: ') + u.email); });
})().then(() => { console.log('\nListo.'); process.exit(0); }, e => {
  console.log('\nNo se pudo: ' + (e && e.message ? e.message : e));
  process.exit(1);
});
