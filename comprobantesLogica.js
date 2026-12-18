// === COMPROBANTES DE WHATSAPP: A QUÉ PEDIDO DE LA CAJA CORRESPONDEN ===
// Lógica sin pantalla que comparten el Historial de la caja (comprobantesCaja.js)
// y controlTransferencias.html, para que las dos muestren lo mismo.
//
// Es para las líneas de Cobros (Munro, Caseros). En la caja el teléfono se carga
// al mandar el alias, después de crear el pedido, y WhatsAppSync puede haber
// leído el pedido antes, sin teléfono: por eso se empareja también acá. La línea
// Envíos no lo necesita: sus cotizaciones llevan el código del pedido.
(function (global) {
  'use strict';

  const MARGEN_RELOJ_MS = 2 * 60000;      // diferencia de hora entre la PC y WhatsApp
  const DIAS_ATRAS = 30;                  // igual que DIAS_ASIGNAR de WhatsAppSync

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

  // Con qué se comparan los teléfonos. WhatsApp siempre da el número con código de
  // área (11…), pero en la caja se escribe también con 15: son el mismo. Si no se
  // reconoce, los últimos 10 dígitos, igual que claveTelefono en WhatsAppSync/index.js
  function claveTelefono(numero) {
    const tel = telefonoDe(numero);
    if (tel) return tel;
    let d = String(numero || '').replace(/\D/g, '');
    if (d.startsWith('0')) d = d.slice(1);
    return d.length >= 8 ? d.slice(-10) : '';
  }

  function esComprobantePago(v) {
    return !!(v && v.tel && v.t && v.cat !== 'remito' && !v.yo);
  }

  function esCancelado(p) {
    return String((p && p.status) || '').toUpperCase() === 'CANCELADO';
  }

  function llevaTransferencia(p) {
    const m = String(((p && p.pagos) || {}).medioPago || '').trim().toLowerCase();
    return m === 'transferencia' || m === 'parcial';
  }

  function importesIguales(a, b) {
    return a > 0 && b > 0 && Math.abs(a - b) <= 1;
  }

  // Pedidos de la caja con transferencia, por teléfono: Map(tel -> [[id, pedido]])
  function agruparPorTelefono(pedidos) {
    const mapa = new Map();
    Object.entries(pedidos).forEach(([id, p]) => {
      if (!p || p.createdby !== 'admin' || !llevaTransferencia(p)) return;
      const tel = claveTelefono((p.cliente || {}).telefono);
      if (!tel) return;
      if (!mapa.has(tel)) mapa.set(tel, []);
      mapa.get(tel).push([id, p]);
    });
    return mapa;
  }

  // Pedido de la caja para un comprobante, por teléfono. null si no hay.
  // `esperado(p)` = lo que el cliente tiene que transferir.
  function buscarPorTelefono(v, porTelefono, esperado) {
    const limite = v.t + MARGEN_RELOJ_MS;
    const dia = new Date(v.t).toDateString();
    // Al editar un pedido cambia su timestamp: la hora del alias lo salva.
    const horas = p => [p.timestamp || 0, (p.pagos || {}).aliasEnviado || 0]
      .filter(h => h && h <= limite && h >= v.t - DIAS_ATRAS * 86400000);
    const todos = (porTelefono.get(v.tel) || []).filter(([, p]) => horas(p).length);
    if (!todos.length) return null;
    // Primero los del mismo día, que son los únicos que ve el Historial: así
    // las dos pantallas eligen igual. Los anteriores, sólo si ese día no hay.
    const delDia = todos.filter(([, p]) => horas(p).some(h => new Date(h).toDateString() === dia));
    const del = delDia.length ? delDia : todos;
    // Un pedido cancelado sólo cuenta si no hay otro (hay que devolver el pago).
    const vigentes = del.filter(([, p]) => !esCancelado(p));
    const cand = vigentes.length ? vigentes : del;
    const iguales = cand.filter(([, p]) => importesIguales(esperado(p), Number(v.monto) || 0));
    // Un único pedido, pero de otro día y con otro importe: no es seguro.
    if (cand.length === 1) return { pedido: cand[0][0], conf: delDia.length || iguales.length ? 'alta' : 'revisar', exacto: iguales.length === 1 };
    if (iguales.length === 1) return { pedido: iguales[0][0], conf: 'alta', exacto: true };
    const hora = ([, p]) => {
      const a = (p.pagos || {}).aliasEnviado || 0;
      return a && a <= limite ? a : (p.timestamp || 0);
    };
    const elegido = (iguales.length ? iguales : cand).slice().sort((a, b) => hora(b) - hora(a))[0];
    return { pedido: elegido[0], conf: 'revisar', exacto: iguales.length > 0 };
  }

  // El cliente pagó desde otro teléfono: si ese día un único pedido sin
  // comprobante espera justo ese importe, es ése (se muestra para confirmar).
  // Ante cualquier duda no se asigna. Map(pedidoId -> [comprobante])
  function buscarPorImporte(sueltos, porPedido, pedidos, esperado) {
    const libres = Object.entries(pedidos).filter(([id, p]) =>
      p && p.createdby === 'admin' && llevaTransferencia(p) && !esCancelado(p) && !porPedido.has(id));
    const elegidos = new Map();
    for (const c of sueltos) {
      if (c.conf === 'manual' || c.comp !== 'si' || !c.monto) continue;
      const dia = new Date(c.t).toDateString();
      const cand = libres.filter(([, p]) => p.timestamp && p.timestamp <= c.t + MARGEN_RELOJ_MS &&
        new Date(p.timestamp).toDateString() === dia && importesIguales(esperado(p), c.monto));
      if (cand.length !== 1) continue;
      const id = cand[0][0];
      if (!elegidos.has(id)) elegidos.set(id, []);
      elegidos.get(id).push(c);
    }
    // Dos teléfonos para el mismo pedido: no se sabe cuál es
    elegidos.forEach((l, id) => { if (l.some(c => c.tel !== l[0].tel)) elegidos.delete(id); });
    return elegidos;
  }

  // Reparte los comprobantes entre los pedidos recibidos (id -> pedido):
  //   porPedido: Map(pedidoId -> [comprobante]) · sueltos: sin ningún pedido
  // Se omiten sólo los que con seguridad son de un pedido que no está en la lista
  // (otro día). Los dudosos van a sueltos: ninguno recibido queda sin mostrarse.
  function emparejar(indice, manual, pedidos, esperado) {
    const porTelefono = agruparPorTelefono(pedidos);
    const porPedido = new Map();
    let sueltos = [];
    for (const [id, v] of Object.entries(indice || {})) {
      if (!esComprobantePago(v)) continue;
      const c = {
        id, tel: String(v.tel), t: Number(v.t) || 0, monto: Number(v.monto) || 0,
        comp: v.comp || '', verif: v.verif || null, conf: '', sinCuit: !!v.sinCuitEmisor
      };
      const m = (manual || {})[id];
      let pedido = null;
      let firme = !!m;
      if (m) {
        if (m.descartado) continue;
        pedido = m.pedido || null;
        c.conf = 'manual';
      } else {
        const seguro = v.pedido && v.conf === 'alta' && (v.metodo === 'codigo' || v.metodo === 'monto');
        const propio = buscarPorTelefono(c, porTelefono, esperado);
        if (seguro && (pedidos[v.pedido] || !(propio && propio.exacto))) {
          pedido = v.pedido;
          c.conf = 'alta';
          firme = true;
        } else if (propio) {
          pedido = propio.pedido;
          c.conf = propio.conf;
        } else {
          pedido = v.pedido || null;
          c.conf = v.conf || '';
        }
      }
      if (!pedido || (!pedidos[pedido] && !firme)) {
        c.conf = m ? 'manual' : '';
        sueltos.push(c);
        continue;
      }
      if (!pedidos[pedido]) continue;
      if (!porPedido.has(pedido)) porPedido.set(pedido, []);
      porPedido.get(pedido).push(c);
    }
    const porMonto = buscarPorImporte(sueltos, porPedido, pedidos, esperado);
    porMonto.forEach((lista, id) => {
      lista.forEach(c => { c.conf = 'importe'; });
      porPedido.set(id, lista);
    });
    const ubicados = new Set([...porMonto.values()].flat());
    sueltos = sueltos.filter(c => !ubicados.has(c));
    porPedido.forEach(l => l.sort((a, b) => a.t - b.t));
    sueltos.sort((a, b) => b.t - a.t);
    return { porPedido, sueltos };
  }

  // Resultado del Verificador de comprobantes: 'rojo' | 'amarillo' | ''
  function verificacion(c) {
    const s = c && c.verif && c.verif.s;
    return s === 'rojo' || s === 'rechazado' ? 'rojo' : s === 'amarillo' ? 'amarillo' : '';
  }

  // Aviso de un comprobante suelto, en palabras simples
  function avisoDe(c) {
    const v = verificacion(c);
    const motivo = c.verif && c.verif.m ? ': ' + c.verif.m : '';
    if (v === 'rojo') return { nivel: 'rojo', texto: c.verif.s === 'rechazado' ? 'Rechazado en el verificador' : 'Puede estar alterado' + motivo };
    if (c.comp === 'duda') return { nivel: 'rojo', texto: 'Puede no ser un comprobante' };
    if (v === 'amarillo') return { nivel: 'amarillo', texto: 'El verificador sugiere revisarlo' + motivo };
    if (!c.monto) return { nivel: 'amarillo', texto: 'No se pudo leer el importe: miralo en la imagen' };
    if (c.conf === 'importe') return { nivel: 'amarillo', texto: 'Llegó desde otro teléfono: confirmá que sea de éste' };
    if (c.conf === 'revisar' || c.conf === 'media') return { nivel: 'amarillo', texto: 'Puede ser de otro pedido del cliente: confirmá que sea de éste' };
    return { nivel: '', texto: '' };
  }

  // Lo recibido frente a lo que se tiene que transferir
  function resumir(lista, aTransferir) {
    let suma = 0, sinMonto = 0, rojo = false, amarillo = false;
    lista.forEach(c => {
      suma += c.monto;
      if (!c.monto) sinMonto++;
      const n = avisoDe(c).nivel;
      if (n === 'rojo') rojo = true; else if (n === 'amarillo') amarillo = true;
    });
    const diferencia = suma - aTransferir;
    const falta = !sinMonto && aTransferir > 0 && diferencia < -Math.max(1, aTransferir * 0.01);
    return { suma, sinMonto, diferencia, falta, nivel: rojo || falta ? 'rojo' : amarillo ? 'amarillo' : '' };
  }

  function haceCuanto(ms) {
    const min = Math.max(0, Math.floor(ms / 60000));
    if (min < 1) return 'recién';
    if (min < 60) return min + ' min';
    return Math.floor(min / 60) + ' h';   // la hora exacta está en el título
  }

  // ------------------------------------------------ CUIT del emisor --
  // WhatsAppSync marca sinCuitEmisor cuando el comprobante no muestra el CUIT de
  // quien transfiere; se carga a mano y va a cuitManual/{id} = { cuit, t, por }.

  // 11 números y dígito verificador correcto (igual que WhatsAppSync/cuitEmisor.js)
  function cuitValido(cuit) {
    if (!/^(2[03-7]|3[034])\d{9}$/.test(cuit)) return false;
    const resto = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((s, p, i) => s + p * Number(cuit[i]), 0) % 11;
    return resto !== 1 && Number(cuit[10]) === (resto === 0 ? 0 : 11 - resto);
  }

  function soloDigitos(s) { return String(s || '').replace(/\D/g, ''); }

  // "27241492368" -> "27-24149236-8". Sirve también a medio escribir.
  function formatearCuit(s) {
    const d = soloDigitos(s).slice(0, 11);
    if (d.length <= 2) return d;
    return d.slice(0, 2) + '-' + d.slice(2, 10) + (d.length > 10 ? '-' + d.slice(10) : '');
  }

  // Pone los guiones mientras se escribe, sin mover el cursor de lugar
  function mascaraCuit(input) {
    const antes = soloDigitos(input.value.slice(0, input.selectionStart)).length;
    const nuevo = formatearCuit(input.value);
    if (nuevo === input.value) return;
    input.value = nuevo;
    let pos = 0;
    for (let n = 0; pos < nuevo.length && n < antes; pos++) if (nuevo[pos] !== '-') n++;
    input.setSelectionRange(pos, pos);
  }

  // Por qué no se puede guardar lo escrito ('' si está bien)
  function errorCuit(s) {
    const d = soloDigitos(s);
    if (d.length !== 11) return d ? 'El CUIT tiene 11 números: hay ' + d.length + '.' : 'Escribí el CUIT.';
    return cuitValido(d) ? '' : 'Ese CUIT no es válido: revisá los números.';
  }

  const api = {
    cuitValido, soloDigitos, formatearCuit, mascaraCuit, errorCuit,
    telefonoDe, claveTelefono, esComprobantePago, esCancelado, llevaTransferencia, importesIguales,
    emparejar, resumir, avisoDe, haceCuanto
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ComprobantesLogica = api;
})(typeof window !== 'undefined' ? window : globalThis);
