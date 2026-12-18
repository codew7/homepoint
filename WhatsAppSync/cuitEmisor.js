'use strict';
// =====================================================================
// CUIT/CUIL de quien HACE la transferencia, a partir del texto leido del
// comprobante. Devuelve los 11 digitos ("27241492368") o '' si no esta.
//
// El CUIT no se guarda en Firebase: index.js solo marca el comprobante con
// sinCuitEmisor cuando esto devuelve ''.
//
// Regla general: ante la duda, ''. Es preferible avisar que falta a confundirlo
// con el CUIT del receptor. Por eso un CUIT que no dice de quien es nunca se
// toma, y solo vale en estos casos:
//   1. La etiqueta lo dice: "CUIT/CUIL emisor 27-..." (Uala). Sirve tambien
//      si el lector junto primero todas las etiquetas y despues los valores.
//   2. Esta debajo de un titulo del que envia ("De:", "Desde", "Origen",
//      "Cuenta origen", "Envia", "Emisor"...) y el comprobante muestra aparte
//      al que recibe (Galicia, Macro, Brubank, Naranja X, Personal Pay...).
//      Si es el unico CUIT, el que recibe tiene que tener su propio titulo mas
//      abajo ("Para", "Destinatario"...): un dato suelto como "Banco destino"
//      no alcanza, porque el CUIT podria ser el del receptor.
//      Tambien "De Ana Perez" ... "Para Juan", con el nombre en el renglon.
//   3. "Origen y destino" (Mercado Pago): hay exactamente dos, el primero es
//      el de origen.
//   4. BNA+: el CUIT va sin titulo, seguido de "Cuenta Origen", y el del
//      receptor esta despues de "Para:".
// Ademas tiene que dar bien el digito verificador, que descarta casi todos
// los numeros mal leidos.
// Para sumar un banco con otras palabras: RE_EMISOR / RE_RECEPTOR (titulos) y
// RE_DE_EMISOR / RE_DE_RECEPTOR (etiquetas "CUIT ...").
// =====================================================================

const RE_NUMERO = /(?<!\d)(?<!\d[-.])(2[03-7]|3[034])\s?[-–.]?\s?(\d{8})\s?[-–.]?\s?(\d)(?!\d)(?!-\w)/g;
const RE_ETIQUETA = /\bcu[il1][tl1iu]/;   // cuit, cuil y sus lecturas con error
const RE_ORIGEN_Y_DESTINO = /\borigen y destino\b/;

// Los titulos del que envia son estrictos: la linea entera, o con ":"
const RE_EMISOR = new RegExp('^(?:' + [
  '(?:de|desde|origen|envia|cuenta (?:de )?origen|cuenta (?:de )?debito|cuenta a debitar|cuenta debitada|cuenta emisora|quien (?:envia|transfiere|paga)|(?:enviado|transferido|debitado) (?:desde|de)|pagador)(?:\\s*:.*)?$',
  '(?:emisor|ordenante|originante|remitente|enviado por|titular (?:de (?:la )?)?(?:cuenta )?(?:de )?origen)\\b',
  'datos (?:del? )?(?:la )?(?:cuenta )?(?:de )?(?:tomador|ordenante|originante|emisor|origen)\\b'
].join('|') + ')');
// Los del que recibe son amplios: de mas, solo hacen que no se guarde nada
const RE_RECEPTOR = /\b(?:destino|destinatari[oa]|beneficiari[oa]|receptora?|recibe|cobrador|hacia)\b|^a\s*:|^para\b|\bpara\s*:|\b(?:enviaste|transferiste|enviad[oa]|transferid[oa]|envio de dinero) a\b|\bcuenta (?:a acreditar|acreditada|(?:de )?credito)\b|^acreditad[oa] (?:en|a)\b|^datos (?:del? )?ben/;
// Titulo propio del que recibe, no un dato suelto ("Banco destino", "CBU destino")
const RE_TITULO_RECEPTOR = /^(?:(?:a|hacia|destino|quien recibe|cuenta receptora|cobrador|(?:persona )?destinatari[oa]|beneficiari[oa]|receptora?)(?:\s*:.*)?$|para\b|datos (?:del? )?(?:ben|dest|receptor))/;
// En la etiqueta del CUIT: "CUIT emisor", "CUIT de quien envia", "CUIT debito"
const RE_DE_EMISOR = /\b(?:emisora?|origen|ordenante|originante|remitente|tomador|envia|transfiere|paga|pagador|debito)\b/;
const RE_DE_RECEPTOR = /\bcredito\b/;   // ademas de RE_RECEPTOR

function normalizar(linea) {
  return String(linea).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function cuitValido(cuit) {
  if (!/^\d{11}$/.test(cuit)) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const resto = pesos.reduce((s, p, i) => s + p * Number(cuit[i]), 0) % 11;
  return resto !== 1 && Number(cuit[10]) === (resto === 0 ? 0 : 11 - resto);
}

// "De Ana Perez" en un solo renglon. "de" empieza muchas frases: solo vale si
// despues viene "Para ..." y entre los dos hay un unico CUIT.
function esDeConNombre(lineas, i) {
  if (!/^de [a-z]{2,}/.test(lineas[i])) return false;
  const para = lineas.findIndex((l, n) => n > i && /^para\b/.test(l));
  if (para < 0 || para - i > 8) return false;
  return lineas.slice(i, para).reduce((s, l) => s + [...l.matchAll(RE_NUMERO)].length, 0) === 1;
}

function cuitDelEmisor(texto) {
  const lineas = String(texto || '').split(/\r?\n/).map(normalizar).filter(Boolean);
  const hallados = [];        // { cuit, de: 'emisor' | 'receptor' | 'par' | '', i, rotulado }
  const etiquetas = [];       // "CUIT emisor" / "CUIT destino" que esperan su valor
  const receptorEn = [];      // lineas que nombran al que recibe
  let seccion = '';
  let ultimaEtiqueta = -9;

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    const esEtiqueta = RE_ETIQUETA.test(l);
    const numeros = [...l.matchAll(RE_NUMERO)];
    const receptor = RE_RECEPTOR.test(l);
    if (esEtiqueta) {
      ultimaEtiqueta = i;
      const emisor = RE_DE_EMISOR.test(l);
      const recibe = receptor || RE_DE_RECEPTOR.test(l);
      if (emisor !== recibe) etiquetas.push(emisor ? 'emisor' : 'receptor');
    } else if (RE_ORIGEN_Y_DESTINO.test(l)) {
      seccion = 'par';
    } else {
      const emisor = RE_EMISOR.test(l) || esDeConNombre(lineas, i);
      if (receptor) receptorEn.push(i);
      if (emisor || receptor) seccion = emisor && receptor ? '' : emisor ? 'emisor' : 'receptor';
    }
    // Dos en el mismo renglon (columnas lado a lado): no se sabe cual es cual
    if (numeros.length > 1) return '';
    if (!numeros.length) continue;
    const conGuion = /\d\s?[-–]\s?\d{8}\s?[-–]\s?\d/.test(numeros[0][0]);
    if (!conGuion && !etiquetas.length && i - ultimaEtiqueta > 2) continue;   // otro numero de 11 cifras
    const rotulo = etiquetas.shift();
    hallados.push({ cuit: numeros[0][1] + numeros[0][2] + numeros[0][3], de: rotulo || seccion, i, rotulado: !!rotulo });
  }
  if (etiquetas.length) return '';   // quedo una etiqueta sin valor: pueden estar corridos

  const pares = hallados.filter(h => h.de === 'par');
  if (pares.length) {
    if (pares.length !== 2 || hallados.length !== 2) return '';
    pares[0].de = 'emisor';
    pares[1].de = 'receptor';
  }
  const receptores = hallados.filter(h => h.de === 'receptor');
  // BNA+: sin titulo, pero enseguida viene "Cuenta Origen"
  for (const h of hallados) {
    if (!h.de && receptores.some(r => r.i > h.i) &&
      lineas.slice(h.i + 1, h.i + 3).some(l => /^cuenta (?:de )?origen\b/.test(l))) h.de = 'emisor';
  }

  const emisores = hallados.filter(h => h.de === 'emisor');
  if (!emisores.length || emisores.some(h => h.cuit !== emisores[0].cuit)) return '';
  const { cuit, i, rotulado } = emisores[0];
  if (!cuitValido(cuit) || receptores.some(r => r.cuit === cuit)) return '';
  // El que recibe tiene que figurar aparte: con su CUIT, o nombrado despues (con
  // titulo propio, salvo que la etiqueta ya diga que el CUIT es del emisor)
  if (!receptores.length && !receptorEn.some(n => n > i && (rotulado || RE_TITULO_RECEPTOR.test(lineas[n])))) return '';
  return cuit;
}

module.exports = { cuitDelEmisor, cuitValido };
