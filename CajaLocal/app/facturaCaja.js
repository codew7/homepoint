// === FACTURA B/C AL INGRESAR UN PEDIDO (BETA) ===
// Sólo en la caja de escritorio (CajaLocal) y sólo si se activó en esta PC
// desde "Selecciona Usuario". En la web no hace nada: no existe
// window.cajaApp.facturacion.
//
// Quién hace qué:
//   facturaCaja.js (acá)              qué se factura, interruptor, avisos,
//                                     impresión y lo que queda en el pedido
//   CajaLocal/electron/facturacion.js clave, vínculo con el Facturador y diario
//                                     en disco de cada factura
//   programa Facturador               ARCA, CAE, numeración y armado del ticket
//
// Se factura: Débito, Crédito, Transferencia con alias HOMEPOINT (ningún otro),
// o Parcial si alguna de sus partes es una de esas (por el total de la venta).
// Siempre a consumidor final. Los cambios y devoluciones no se facturan acá.
//
// Firebase:
//   pedidos/{id}/factura = { estado, equipo, pc, ts, letra?, nro?, cae?, prueba?, mensaje? }
//     estado: emitiendo | facturada | anulada | incierta | error
//     "emitiendo" va en el mismo guardado que el pedido y funciona de reserva:
//     otra PC no puede facturarlo. Sólo "error" (seguro que no se emitió) lo libera.
//   facturasCaja/{día}/{id} = { m: [importes electrónicos], n: 'Factura B 0001-…', ts }
//     Para que el Facturador de las otras PCs no vuelva a facturar esos cobros
//     cuando aparecen en Mercado Pago. No se anotan las de prueba.
//
// Va después de usuarioActivo.js y antes de ingresoPedidoV2.js.
(function() {
  'use strict';

  const app = window.cajaApp && window.cajaApp.facturacion ? window.cajaApp : null;
  const puente = app ? app.facturacion : null;
  const EQUIPO = (app && app.equipo && app.equipo.id) || '';
  const PC = String((app && app.equipo && (app.equipo.nombre || app.equipo.host)) || 'otra PC').slice(0, 40);
  const PV = window.PuntoVenta ? String(PuntoVenta.actual() || '') : '';
  const ALIAS = 'HOMEPOINT';
  const MEDIOS = { Efectivo: 'Efectivo', Transferencia: 'Transferencia', Debito: 'Débito', Credito: 'Crédito' };
  // Una reserva propia más vieja que esto quedó a mitad de camino: se puede retomar.
  const RESERVA_VIEJA_MS = 6 * 60 * 1000;
  const DIAS_EXTERNAS = 7;

  const ICONO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9.5 8h5M9.5 12h5"/></svg>';

  let estado = (puente && puente.inicial) || { activa: false, info: null };

  // ------------------------------------------------------------- helpers --
  function reg(texto) { if (window.Registro) Registro.anotar('FACTURA', texto); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function num(v) {
    if (typeof v === 'number') return Math.round(v) || 0;
    const t = String(v == null ? '' : v);
    const n = parseInt(t.replace(/\D/g, ''), 10) || 0;
    return /^\D*-/.test(t) ? -n : n;
  }
  const pesos = n => '$ ' + num(n).toLocaleString('es-AR');
  const corto = id => String(id || '').slice(-8).toUpperCase();
  const activa = () => !!(puente && estado.activa);
  const letra = () => (estado.info && estado.info.letra) || '';
  const enPrueba = () => !!(estado.info && estado.info.prueba);
  const textoError = e => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  const db = () => firebase.database();

  function dia(ts) {
    const f = new Date(ts), dos = n => String(n).padStart(2, '0');
    return `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;
  }

  // -------------------------------------------------------- qué se factura --
  // { ok, motivo, medios: [{ medio, monto, electronico }], total }
  function evaluar(pagos, items) {
    pagos = pagos || {};
    const total = num(pagos.totalFinal);
    const no = motivo => ({ ok: false, motivo, medios: [], total });
    const lista = Object.values(items || {});
    if (lista.some(it => it && it.tipoLinea && it.tipoLinea !== 'VENTA')) return no('Los cambios y devoluciones no se facturan desde la caja');
    if (total <= 0) return no('Sin importe para facturar');
    const conAlias = String(pagos.alias || '').trim().toUpperCase() === ALIAS;
    const electronico = medio => medio === 'Debito' || medio === 'Credito' || (medio === 'Transferencia' && conAlias);
    let partes = [{ medio: pagos.medioPago, monto: total }];
    if (pagos.medioPago === 'Parcial') {
      partes = Object.values(pagos.desglose || {}).filter(Boolean);
      if (!partes.length) return no('Falta completar los medios del pago Parcial');
    }
    const medios = partes.map(p => ({ medio: MEDIOS[p.medio] || String(p.medio || ''), monto: num(p.monto), electronico: electronico(p.medio) }));
    if (!medios.some(m => m.electronico)) {
      return no(partes.some(p => p.medio === 'Transferencia')
        ? `Transferencia: sólo se factura con alias ${ALIAS}`
        : 'Sólo se factura con Débito, Crédito o Transferencia a ' + ALIAS);
    }
    return { ok: true, motivo: '', medios, total };
  }

  // En la factura no va el nombre del artículo sino "Art. <Categoría>", y los
  // artículos de una misma categoría se unen en un solo renglón. Si todos
  // tienen el mismo precio se suman las cantidades; si no, va 1 × el total.
  function itemsPorCategoria(items) {
    const grupos = new Map();
    for (const it of Object.values(items || {})) {
      if (!it) continue;
      const cat = String(it.categoria || '').trim().replace(/\s+/g, ' ');
      const nombre = cat ? cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase() : 'Varios';
      const cantidad = num(it.cantidad), precio = num(it.valorU);
      const g = grupos.get(nombre.toLowerCase()) || { nombre, cantidad: 0, total: 0, precios: new Set() };
      g.cantidad += cantidad;
      g.total += cantidad * precio;
      g.precios.add(precio);
      grupos.set(nombre.toLowerCase(), g);
    }
    return [...grupos.values()].map(g => {
      const descripcion = ('Art. ' + g.nombre).slice(0, 200);
      return g.precios.size === 1
        ? { descripcion, cantidad: g.cantidad, precio: [...g.precios][0] }
        : { descripcion, cantidad: 1, precio: Math.round(g.total * 100) / 100 };
    });
  }

  function datosParaFacturador(id, pedido) {
    const p = pedido.pagos || {};
    const ev = evaluar(p, pedido.items);
    return {
      ref: id,
      pv: PV,
      items: itemsPorCategoria(pedido.items),
      recargo: num(p.recargo), descuento: num(p.descuento), envio: num(p.envio), total: ev.total,
      medios: ev.medios,
      vendedor: String(pedido.vendedor || '').slice(0, 40)
    };
  }

  // -------------------------------------------------------------- reserva --
  function nodoReserva() {
    return { estado: 'emitiendo', equipo: EQUIPO, pc: PC, ts: Date.now(), ...(enPrueba() ? { prueba: true } : {}) };
  }

  // Si esta PC puede facturar un pedido con ese nodo `factura`.
  function disponiblePara(f) {
    if (!f || f.estado === 'error') return true;
    if (f.prueba && !enPrueba()) return true;             // la de prueba no cuenta
    if (f.estado !== 'emitiendo' && f.estado !== 'incierta') return false;
    return f.equipo === EQUIPO;
  }

  // Venta nueva: deja la reserva en el pedido, que se guarda con ella.
  function reservar(pedidoObj) {
    if (!activa()) return false;
    const ev = evaluar(pedidoObj.pagos, pedidoObj.items);
    if (!ev.ok) return false;
    if (!quiereFactura()) { reg('Venta sin factura: el interruptor estaba apagado'); return false; }
    pedidoObj.factura = nodoReserva();
    return true;
  }

  async function emitir(id, pedido) {
    vendedores.set(id, pedido.vendedor);
    toast(id, { tipo: 'espera', titulo: 'Emitiendo factura…', detalle: `Pedido ${corto(id)} · ${pesos((pedido.pagos || {}).totalFinal)}` });
    try {
      await puente.emitir(datosParaFacturador(id, pedido));
    } catch (e) {
      const mensaje = textoError(e);
      reg(`No se pudo pedir la factura del pedido ${corto(id)}: ${mensaje}`);
      toast(id, { tipo: 'error', titulo: 'La factura no se emitió', detalle: mensaje });
      await guardarEnPedido({ ref: id, pv: PV, estado: 'error', mensaje, prueba: enPrueba() }).catch(() => {});
    }
  }

  // Desde el Historial: reserva con una transacción, por si otra PC está en eso.
  async function facturarExistente(id, pedido) {
    const r = await db().ref(`pedidos/${id}/factura`).transaction(f => (disponiblePara(f) ? nodoReserva() : undefined), undefined, false);
    if (!r.committed) {
      const f = (r.snapshot && r.snapshot.val()) || {};
      throw new Error(f.estado === 'facturada' ? `Ya tiene la factura ${f.letra} ${f.nro}.` : `La está facturando ${f.pc || 'otra PC'}.`);
    }
    await emitir(id, pedido);
  }

  // --------------------------------------------------- resultado al pedido --
  async function guardarEnPedido(r) {
    if (r.pv !== PV || r.estado === 'pendiente') return false;   // de otro punto de venta: no es esta base
    await sesionLista;
    const c = r.comprobante;
    const nodo = {
      estado: r.estado, equipo: EQUIPO, pc: PC, ts: Date.now(),
      ...(c ? { letra: c.letra, nro: c.nro, cae: c.cae } : {}),
      ...(r.prueba ? { prueba: true } : {}),
      ...(r.mensaje && r.estado !== 'facturada' ? { mensaje: r.mensaje.slice(0, 160) } : {})
    };
    // Nunca pisa lo que anotó otra PC.
    const tx = await db().ref(`pedidos/${r.ref}/factura`).transaction(
      f => (!f || f.equipo === EQUIPO || (f.prueba && !r.prueba) ? nodo : undefined), undefined, false);
    if (!tx.committed && r.estado === 'facturada') {
      reg(`⚠ El pedido ${corto(r.ref)} ya figuraba facturado por otra PC; acá salió ${c.letra} ${c.nro}`);
    }
    if (r.estado === 'facturada' && !r.prueba && Array.isArray(r.electronicos) && r.electronicos.length) {
      // Aparte: si faltan publicar las reglas de este nodo, el pedido igual queda bien.
      const ts = r.pedido || Date.now();
      await db().ref(`facturasCaja/${dia(ts)}/${r.ref}`).set({ m: r.electronicos, n: `Factura ${c.letra} ${c.nro}`, ts })
        .catch(e => console.warn('facturasCaja:', e.message));
    }
    return true;
  }

  const vistos = new Map();   // ref → último estado avisado

  async function atenderRegistro(r, alAbrir) {
    if (!r || r.pv !== PV || r.estado === 'pendiente') return;
    const firma = r.estado + '|' + (r.mensaje || '') + '|' + r.pedido;
    if (vistos.get(r.ref) !== firma) {
      vistos.set(r.ref, firma);
      if (!alAbrir || Date.now() - r.actualizado < 3 * 60 * 1000) avisarResultado(r);
      if (r.estado === 'facturada' && !r.impresa) imprimirSola(r);
    }
    if (!r.sincronizada) {
      try {
        if (await guardarEnPedido(r)) await puente.sincronizada(r.ref, r.actualizado);
      } catch (e) {
        console.warn('Factura: no se pudo anotar en el pedido, se reintenta al volver a abrir la pantalla:', e);
      }
    }
  }

  function avisarResultado(r) {
    const c = r.comprobante;
    const prueba = r.prueba ? ' · PRUEBA, sin validez fiscal' : '';
    if (r.estado === 'facturada') {
      toast(r.ref, { tipo: 'ok', titulo: `Factura ${c.letra} ${c.nro}`, detalle: `Pedido ${corto(r.ref)} · ${pesos(c.importe / 100)}${prueba}` });
    } else if (r.estado === 'incierta') {
      toast(r.ref, { tipo: 'aviso', titulo: 'ARCA todavía no confirmó la factura', detalle: 'La venta está guardada. Se vuelve a consultar sola: no la hagas de nuevo a mano.' });
    } else if (r.estado === 'anulada') {
      toast(r.ref, { tipo: 'aviso', titulo: 'La factura de este pedido está anulada', detalle: r.mensaje });
    } else {
      toast(r.ref, { tipo: 'error', titulo: 'La factura no se emitió', detalle: [String(r.mensaje || '').replace(/[.\s]+$/, ''), 'La venta está guardada: podés reintentar desde el Historial.'].filter(Boolean).join('. ') });
    }
  }

  // ------------------------------------------------------------- impresión --
  const vendedores = new Map();   // ref → vendedor de lo facturado en esta pantalla

  // Si no está a mano se lee del pedido, sin demorar la impresión.
  async function vendedorDe(id) {
    const p = pedidoDe(id);
    if (p) return p.vendedor;
    if (vendedores.has(id)) return vendedores.get(id);
    const leer = sesionLista.then(() => db().ref(`pedidos/${id}/vendedor`).once('value')).then(s => s.val());
    return Promise.race([leer, new Promise(res => setTimeout(res, 2500))]).catch(() => '');
  }

  // Al pie va el mismo código que en el ticket del pedido: "SA - HVO45923"
  // (codigoTicket en ingresoPedidoV2.js e historialRecientes.js).
  async function conCodigoPedido(ticket, id) {
    const ini = String((await vendedorDe(id)) || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
    return [...ticket, { texto: '' }, { texto: (ini ? ini + ' - ' : '') + corto(id), centrado: true }];
  }

  async function imprimirSola(r) {
    let ticket = null;
    try { ticket = await puente.tomarImpresion(r.ref); } catch (_) {}
    if (!ticket) return;   // la imprime otra ventana, o pasó demasiado tiempo
    const c = r.comprobante;
    try {
      await window.imprimirTicketPOS(await conCodigoPedido(ticket, r.ref));
      puente.impresa(r.ref, true);
      toast(r.ref, { tipo: 'ok', titulo: `Factura ${c.letra} ${c.nro}`, detalle: 'Ticket impreso' + (r.prueba ? ' · PRUEBA, sin validez fiscal' : '') });
    } catch (e) {
      puente.impresa(r.ref, false);
      toast(r.ref, {
        tipo: 'error', titulo: `Factura ${c.letra} ${c.nro} emitida, pero no se imprimió`, detalle: textoError(e),
        boton: 'Imprimir de nuevo', alTocar: () => reimprimir(r.ref)
      });
    }
  }

  async function reimprimir(id) {
    reg(`Reimprimir la factura del pedido ${corto(id)}`);
    toast(id, { tipo: 'espera', titulo: 'Imprimiendo factura…', detalle: `Pedido ${corto(id)}` });
    try {
      const r = await puente.ticket(id);
      if (!r.ok) throw new Error(r.motivo);
      await window.imprimirTicketPOS(await conCodigoPedido(r.ticket, id));
      toast(id, { tipo: 'ok', titulo: `Factura ${r.comprobante.letra} ${r.comprobante.nro}`, detalle: 'Ticket impreso' });
    } catch (e) {
      toast(id, { tipo: 'error', titulo: 'No se pudo imprimir la factura', detalle: textoError(e), boton: 'Reintentar', alTocar: () => reimprimir(id) });
    }
  }

  // --------------------------------------------------------------- avisos --
  const toasts = new Map();

  function toast(clave, o) {
    let pila = document.getElementById('facAvisos');
    if (!pila) {
      pila = document.createElement('div');
      pila.id = 'facAvisos';
      pila.setAttribute('role', 'status');
      pila.setAttribute('aria-live', 'polite');
      document.body.appendChild(pila);
    }
    let t = toasts.get(clave);
    if (!t || !t.el.isConnected) {
      t = { el: document.createElement('div'), timer: 0 };
      toasts.set(clave, t);
      pila.appendChild(t.el);
    }
    clearTimeout(t.timer);
    t.el.className = 'fac-aviso fac-aviso--' + o.tipo;
    t.el.innerHTML = `<span class="fac-aviso-icono">${ICONO}</span>
      <div class="fac-aviso-cuerpo"><strong>${esc(o.titulo)}</strong><span>${esc(o.detalle || '')}</span>
      ${o.boton ? `<button type="button" class="fac-aviso-btn">${esc(o.boton)}</button>` : ''}</div>
      <button type="button" class="fac-aviso-cerrar" aria-label="Cerrar">×</button>`;
    const cerrar = () => { clearTimeout(t.timer); t.el.remove(); toasts.delete(clave); };
    t.el.querySelector('.fac-aviso-cerrar').onclick = cerrar;
    if (o.boton) t.el.querySelector('.fac-aviso-btn').onclick = o.alTocar;
    // Un error queda hasta que lo cierren.
    const ms = { ok: 6000, aviso: 15000 }[o.tipo];
    if (ms) t.timer = setTimeout(cerrar, ms);
  }

  // ------------------------------------------------ interruptor en la caja --
  let fila = null, boton = null, leerVenta = null;
  let eleccion = null;      // null: lo que corresponde por defecto

  // Cliente tipo Administrador (consumo interno): arranca apagado.
  function quiereFactura() {
    if (eleccion !== null) return eleccion;
    return !(leerVenta && leerVenta().admin);
  }

  // despuesDe: elemento tras el cual va el interruptor.
  // leer() → { pagos, items, admin, editando } de lo que hay en pantalla.
  function montarInterruptor(despuesDe, form, leer) {
    if (!puente || !despuesDe) return;
    leerVenta = leer;
    fila = document.createElement('div');
    fila.className = 'fac-fila';
    fila.hidden = true;
    fila.innerHTML = `<button type="button" class="fac-switch" role="switch" aria-checked="true">
        <span class="fac-switch-riel" aria-hidden="true"></span>
        <span class="fac-switch-texto"><strong></strong><span></span></span></button>`;
    despuesDe.insertAdjacentElement('afterend', fila);
    boton = fila.querySelector('button');
    boton.addEventListener('click', () => { eleccion = !quiereFactura(); actualizar(); });
    const luego = () => setTimeout(actualizar, 0);
    form.addEventListener('input', luego);
    form.addEventListener('change', luego);
    form.addEventListener('reset', reiniciar);
    actualizar();
  }

  function reiniciar() { eleccion = null; setTimeout(actualizar, 0); }

  function actualizar() {
    if (!fila) return;
    const v = activa() ? leerVenta() : null;
    const mostrar = !!v && !v.editando && evaluar(v.pagos, v.items).ok;
    const aparece = mostrar && fila.hidden;
    fila.hidden = !mostrar;
    if (!mostrar) return;
    // En pantallas bajas el panel de cobro tiene su propio scroll.
    if (aparece) fila.scrollIntoView({ block: 'nearest' });
    const si = quiereFactura();
    boton.setAttribute('aria-checked', si ? 'true' : 'false');
    boton.querySelector('strong').textContent = si ? `Emitir Factura ${letra()}` : 'Sin factura';
    boton.querySelector('.fac-switch-texto > span').textContent =
      (si ? 'Consumidor final' : 'Tocá para emitirla') + (enPrueba() ? ' · modo PRUEBA' : '');
  }

  // Al abrir para editar un pedido ya facturado.
  function avisarEdicion(id, f) {
    if (!puente || !f || f.estado !== 'facturada') return;
    toast('edicion-' + id, {
      tipo: 'aviso', titulo: `Este pedido ya tiene la Factura ${f.letra} ${f.nro}`,
      detalle: 'Si lo modificás, la factura no cambia. Para corregirla hay que hacer una nota de crédito en el Facturador.'
    });
  }

  // ----------------------------------------------------------- historial --
  // Botón de la columna Acciones. '' si la beta no está activa y no hay factura.
  function botonHistorial(id, p) {
    if (!puente) return '';
    const f = p.factura;
    if (!activa() && !f) return '';
    const cancelado = String(p.status || '').toUpperCase() === 'CANCELADO';
    const b = (clase, titulo, accion) =>
      `<button class="icon-btn fac-btn ${clase}" title="${esc(titulo)}" aria-label="Factura"${accion ? ` onclick="FacturaCaja.${accion}('${esc(id)}')"` : ' disabled'}>${ICONO}</button>`;
    // Factura de prueba con el Facturador ya en producción: no cuenta.
    const vieja = f && f.prueba && activa() && !enPrueba();
    if (f && !vieja) {
      const propia = f.equipo === EQUIPO;
      if (f.estado === 'facturada') {
        const t = `Factura ${f.letra} ${f.nro}${f.prueba ? ' (PRUEBA)' : ''}`;
        return propia
          ? b('fac-btn--ok', t + ' · tocá para reimprimir', 'reimprimirDesdeHistorial')
          : b('fac-btn--ok', `${t} · se reimprime desde ${f.pc || 'la PC que la emitió'}`);
      }
      if (f.estado === 'anulada') return b('', 'Factura anulada con nota de crédito');
      if (f.estado !== 'error' && !propia) return b('fac-btn--curso', `Factura en curso en ${f.pc || 'otra PC'}`);
      if (f.estado === 'emitiendo' && Date.now() - f.ts < RESERVA_VIEJA_MS) return b('fac-btn--curso', 'Emitiendo factura…');
      if (f.estado === 'incierta') {
        return b('fac-btn--duda', 'ARCA no confirmó la factura · tocá para consultar de nuevo', activa() && 'facturarDesdeHistorial');
      }
    }
    if (cancelado) return b('', 'El pedido está cancelado');
    const ev = evaluar(p.pagos, p.items);
    if (!ev.ok) return b('', ev.motivo);
    if (!activa()) return b('', 'La facturación está apagada en esta PC');
    return f && !vieja && f.estado === 'error'
      ? b('fac-btn--error', `La factura no se emitió${f.mensaje ? ': ' + f.mensaje : ''} · tocá para reintentar`, 'facturarDesdeHistorial')
      : b('fac-btn--pend', `Emitir Factura ${letra()}`, 'facturarDesdeHistorial');
  }

  let pedidoDe = () => null;
  const enCurso = new Set();

  async function facturarDesdeHistorial(id) {
    const p = pedidoDe(id);
    if (!p || !activa() || enCurso.has(id)) return;
    enCurso.add(id);
    try {
      if (!(p.factura && p.factura.estado === 'incierta')) {
        const ok = await dialogo({
          titulo: `¿Emitir Factura ${letra()}?`,
          html: filasHtml([
            ['Cliente', (p.cliente && p.cliente.nombre) || '—'], ['Total', pesos((p.pagos || {}).totalFinal)],
            ['A nombre de', 'Consumidor final'], ['Modo', enPrueba() ? 'PRUEBA (sin validez fiscal)' : 'Producción']
          ]),
          aceptar: 'Emitir', cancelar: 'Cancelar'
        });
        if (!ok) return;
      }
      await facturarExistente(id, pedidoDe(id) || p);
    } catch (e) {
      toast(id, { tipo: 'error', titulo: 'No se puede facturar', detalle: textoError(e) });
    } finally {
      enCurso.delete(id);
    }
  }

  // -------------------------------------------------------------- diálogo --
  function filasHtml(filas) {
    return '<dl class="fac-datos">' + filas.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('') + '</dl>';
  }
  let dialogoEl = null, cerrarDialogo = null;

  // Resuelve true (aceptar) o false. Usa la tarjeta del selector (usuarioActivo.css).
  // Con o.validar pide una contraseña, y sólo se acepta cuando validar(texto)
  // devuelve true; si no, devuelve el mensaje a mostrar.
  function dialogo(o) {
    if (cerrarDialogo) cerrarDialogo(false);
    if (!dialogoEl) {
      dialogoEl = document.createElement('div');
      dialogoEl.className = 'usr-clave fac-dialogo';
      dialogoEl.setAttribute('role', 'dialog');
      dialogoEl.setAttribute('aria-modal', 'true');
      dialogoEl.setAttribute('aria-labelledby', 'facDialogoTitulo');
      dialogoEl.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); if (cerrarDialogo) cerrarDialogo(false); }
        else if (e.key === 'Tab') {
          const focos = Array.from(dialogoEl.querySelectorAll('input, button:not(:disabled)'));
          const i = focos.indexOf(document.activeElement);
          e.preventDefault();
          if (focos.length) focos[(i + (e.shiftKey ? focos.length - 1 : 1)) % focos.length].focus();
        }
      });
      document.body.appendChild(dialogoEl);
    }
    dialogoEl.innerHTML = `<div class="usr-clave-card" tabindex="-1">
        <span class="usr-avatar usr-clave-avatar" style="--tono:#4b2e83" aria-hidden="true">${ICONO}</span>
        <h2 id="facDialogoTitulo" class="usr-clave-titulo">${esc(o.titulo)}</h2>
        <div class="usr-clave-sub">${o.html || ''}</div>
        ${o.validar ? `<input type="password" class="usr-clave-input" autocomplete="off" aria-label="Contraseña" aria-describedby="facDialogoError">
        <div id="facDialogoError" class="usr-clave-error" role="alert"></div>` : ''}
        <div class="usr-clave-acciones">
          <button type="button" class="usr-clave-btn usr-clave-cancelar">${esc(o.cancelar || 'Cerrar')}</button>
          ${o.aceptar ? `<button type="button" class="usr-clave-btn usr-clave-ok">${esc(o.aceptar)}</button>` : ''}
        </div></div>`;
    dialogoEl.hidden = false;
    return new Promise(res => {
      cerrarDialogo = r => { cerrarDialogo = null; dialogoEl.hidden = true; res(r); };
      dialogoEl.querySelector('.usr-clave-cancelar').onclick = () => cerrarDialogo(false);
      const ok = dialogoEl.querySelector('.usr-clave-ok');
      if (ok) ok.onclick = () => cerrarDialogo(true);
      if (o.validar) {
        const card = dialogoEl.querySelector('.usr-clave-card');
        const input = card.querySelector('.usr-clave-input');
        const error = card.querySelector('.usr-clave-error');
        ok.onclick = async () => {
          if (!input.value || ok.disabled) { input.focus(); return; }
          ok.disabled = true;
          let r;
          try { r = await o.validar(input.value); } catch (e) { r = textoError(e); }
          if (!card.isConnected || dialogoEl.hidden) return;   // se canceló mientras validaba
          if (r === true) { cerrarDialogo(true); return; }
          ok.disabled = false;
          error.textContent = r;
          input.value = '';
          input.focus();
          card.classList.remove('usr-clave-mal');
          void card.offsetWidth;
          card.classList.add('usr-clave-mal');
        };
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
        input.focus();
        return;
      }
      // El foco no arranca en "Aceptar": un Enter apurado no emite ni activa nada.
      dialogoEl.querySelector('.usr-clave-cancelar').focus();
    });
  }

  function datosEmisor(info) {
    return filasHtml([
      ['Emisor', info.razon_social || '—'], ['CUIT', info.cuit || '—'], ['Comprobante', 'Factura ' + info.letra],
      ['Punto de venta', info.pto_vta], ['Modo', info.prueba ? 'PRUEBA (sin validez fiscal)' : 'PRODUCCIÓN']
    ]);
  }

  // Botón "Activar facturación" del selector.
  async function configurar() {
    if (!puente) return;
    if (estado.activa) {
      const apagar = await dialogo({
        titulo: 'Facturación activa',
        html: (estado.info ? datosEmisor(estado.info) : '') + '<p>Las ventas con Débito, Crédito o Transferencia a HOMEPOINT salen con factura.</p>',
        aceptar: 'Desactivar', cancelar: 'Cerrar'
      });
      if (apagar) await puente.desactivar();
      return;
    }
    const autorizada = await dialogo({
      titulo: 'Activar facturación',
      html: '<p>Ingresá la contraseña para activarla en esta PC.</p>',
      aceptar: 'Continuar', cancelar: 'Cancelar',
      validar: async clave => {
        const x = await puente.clave(clave);
        return x.ok ? true
          : x.espera ? `Demasiados intentos. Probá de nuevo en ${Math.ceil(x.espera / 1000)} s`
          : 'Contraseña incorrecta';
      }
    });
    if (!autorizada) return;
    for (;;) {
      let cancelada = false, buscando = true;
      dialogo({ titulo: 'Buscando el Facturador…', html: '<p>Puede tardar unos segundos la primera vez.</p>', cancelar: 'Cancelar' })
        .then(() => { if (buscando) cancelada = true; });
      let f;
      try { f = await puente.diagnostico(); } catch (e) { f = { ok: false, motivo: textoError(e) }; }
      if (cancelada) return;
      buscando = false;
      if (f.ok) {
        const si = await dialogo({
          titulo: '¿Activar la facturación en esta PC?',
          html: datosEmisor(f.info) + '<p>Cada PC tiene que tener su propio punto de venta: no repitas este número en otra.</p>',
          aceptar: 'Activar', cancelar: 'Cancelar'
        });
        if (!si) return;
        f = await puente.activar();
        if (f.ok) return;
      }
      const otra = await dialogo({
        titulo: 'Todavía no se puede activar',
        html: `<p>${esc(f.motivo)}</p>` + ((f.falta || []).length ? '<ul class="fac-falta">' + f.falta.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : ''),
        aceptar: 'Volver a probar', cancelar: 'Cerrar'
      });
      if (!otra) return;
    }
  }

  // ------------------------------------------------- facturas de otras PCs --
  let externasDe = '';
  async function escucharExternas() {
    const hoy = dia(Date.now());
    if (!activa() || enPrueba() || externasDe === hoy) return;
    externasDe = hoy;
    const nodo = db().ref('facturasCaja');
    // Los días anteriores se bajan una sola vez por ventana y por día.
    const marca = 'hpFacExternas_' + PV;
    try {
      let previas = null;
      try { previas = sessionStorage.getItem(marca); } catch (_) {}
      if (previas !== hoy) {
        const desde = dia(Date.now() - DIAS_EXTERNAS * 86400000);
        const snap = await nodo.orderByKey().startAt(desde).endAt(dia(Date.now() - 86400000)).once('value');
        const juntas = Object.assign({}, ...Object.values(snap.val() || {}));
        if (Object.keys(juntas).length) await puente.externas(juntas);
        try { sessionStorage.setItem(marca, hoy); } catch (_) {}
      }
    } catch (e) { console.warn('facturasCaja:', e.message); }
    nodo.child(hoy).on('child_added', s => { puente.externas({ [s.key]: s.val() }).catch(() => {}); },
      e => console.warn('facturasCaja:', e.message));
  }

  // ------------------------------------------------------------- arranque --
  let sesionLista = Promise.resolve();
  if (puente) {
    // En la caja, Firebase se inicia más abajo en la página.
    sesionLista = new Promise(res => {
      const esperar = () => firebase.auth().onAuthStateChanged(u => { if (u) res(); });
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', esperar); else esperar();
    });
    puente.alCambiar(e => {
      estado = e;
      actualizar();
      document.dispatchEvent(new CustomEvent('facturacion-cambio'));
      sesionLista.then(escucharExternas);
    });
    puente.alRegistro(r => atenderRegistro(r, false));
    sesionLista.then(async () => {
      escucharExternas();
      for (const r of await puente.registros()) atenderRegistro(r, true);
    }).catch(e => console.warn('Facturación:', e));
  }

  window.FacturaCaja = {
    disponible: () => !!puente,
    activa,
    evaluar,
    reservar,
    emitir,
    montarInterruptor,
    actualizar,
    reiniciar,
    avisarEdicion,
    configurar,
    icono: ICONO,
    botonHistorial,
    facturarDesdeHistorial,
    reimprimirDesdeHistorial: reimprimir,
    // historialRecientes.html: de dónde salen los pedidos que muestra.
    usarPedidos(fn) { pedidoDe = fn; }
  };
})();
