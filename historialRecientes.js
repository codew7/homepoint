// historialRecientes.js — lógica del Historial de la caja.
// La cargan historialRecientes.html (PC) e historialTablet.html (tablet).
// Antes vivía dentro del <head> de historialRecientes.html: se mudó tal cual.

    let pedidosCache = {};
    // Factura (facturaCaja.js): el ícono de cada fila.
    if (window.FacturaCaja) {
      FacturaCaja.usarPedidos(id => pedidosCache[id]);
      document.addEventListener('facturacion-cambio', () => renderPedidos());
    }
    // === ALIAS: Registro/lectura desde el nodo "alias" de Firebase RTDB (+ cache en localStorage) ===
    let aliasHistorial = [];      // cache offline en localStorage
    let aliasDesdeFirebase = [];  // alias registrados en el nodo "alias" de RTDB

    // Convertir un alias a una clave válida para Firebase RTDB.
    // Las claves no admiten . # $ / [ ] ; el alias original se guarda como valor.
    // Registro diario de la caja de escritorio (registroCaja.js).
    function regHistorial(texto) {
      if (window.Registro) window.Registro.anotar('HISTORIAL', texto);
    }

    function aliasAClave(alias) {
      return alias.replace(/[.#$/\[\]]/g, c => '~' + c.charCodeAt(0) + '~');
    }

    function cargarHistorialAliasDesdeLocalStorage() {
      try {
        const aliasGuardados = localStorage.getItem('historialAlias');
        aliasHistorial = aliasGuardados ? JSON.parse(aliasGuardados) : [];
      } catch (error) {
        aliasHistorial = [];
      }
    }

    // Suscribirse al nodo "alias" de Firebase RTDB
    function cargarAliasDesdeFirebase() {
      try {
        db.ref('alias').on('value', snap => {
          const val = snap.val() || {};
          aliasDesdeFirebase = Object.values(val)
            .map(v => (v || '').toString().trim().toUpperCase())
            .filter(v => v !== '');
          // Firebase manda: se purga del caché local lo que ya no está en el nodo,
          // así un alias borrado desde otra PC no reaparece desde esta.
          const enFirebase = new Set(aliasDesdeFirebase);
          const purgado = aliasHistorial.filter(a => enFirebase.has(a));
          if (purgado.length !== aliasHistorial.length) {
            aliasHistorial = purgado;
            try { localStorage.setItem('historialAlias', JSON.stringify(aliasHistorial)); } catch (e) {}
          }
          renderListaAlias();
        });
      } catch (error) {
        console.error('Error cargando alias desde Firebase:', error);
      }
    }

    // Registrar un alias en el nodo "alias" de Firebase (una sola vez, sin duplicados).
    // La clave saneada garantiza unicidad: si ya existe, set lo sobrescribe sin duplicar.
    // Alias de menos de 5 caracteres no se registran en la lista compartida
    const ALIAS_MIN_CARACTERES = 5;

    function registrarAliasEnFirebase(nuevoAlias) {
      try {
        if (!nuevoAlias || nuevoAlias.trim().length < ALIAS_MIN_CARACTERES) return;
        const aliasLimpio = nuevoAlias.trim().toUpperCase();
        db.ref('alias/' + aliasAClave(aliasLimpio)).set(aliasLimpio);
      } catch (error) {
        console.error('Error registrando alias en Firebase:', error);
      }
    }

    function guardarAliasEnLocalStorage(nuevoAlias) {
      try {
        if (!nuevoAlias || nuevoAlias.trim().length < ALIAS_MIN_CARACTERES) return;
        const aliasLimpio = nuevoAlias.trim().toUpperCase();
        // Registrar en el nodo "alias" de Firebase (fuente compartida)
        registrarAliasEnFirebase(aliasLimpio);
        let historial = [];
        const aliasGuardados = localStorage.getItem('historialAlias');
        if (aliasGuardados) historial = JSON.parse(aliasGuardados);
        historial = historial.filter(a => a !== aliasLimpio);
        historial.unshift(aliasLimpio);
        historial = historial.slice(0, 15);
        localStorage.setItem('historialAlias', JSON.stringify(historial));
        aliasHistorial = historial;
      } catch (error) {
        console.error('Error guardando alias en localStorage:', error);
      }
    }

    // Lista combinada (Firebase + cache local) sin duplicados y ordenada alfabéticamente
    function obtenerListaAlias() {
      const vistos = new Set();
      const lista = [];
      [...aliasDesdeFirebase, ...aliasHistorial].forEach(alias => {
        const a = (alias || '').trim().toUpperCase();
        if (a !== '' && !vistos.has(a)) { vistos.add(a); lista.push(a); }
      });
      lista.sort((a, b) => a.localeCompare(b, 'es'));
      return lista;
    }

    // Eliminar un alias del nodo compartido y del caché local.
    // No toca los pedidos que ya lo tienen asignado.
    function eliminarAlias(alias) {
      try {
        db.ref('alias/' + aliasAClave(alias)).remove();
      } catch (error) {
        console.error('Error eliminando alias en Firebase:', error);
      }
      aliasDesdeFirebase = aliasDesdeFirebase.filter(a => a !== alias);
      aliasHistorial = aliasHistorial.filter(a => a !== alias);
      try { localStorage.setItem('historialAlias', JSON.stringify(aliasHistorial)); } catch (e) {}
      renderListaAlias();
      mostrarAvisoDeshacer(alias);
    }

    // Aviso "Alias eliminado · Deshacer" (5 s)
    let avisoTimer = null;
    function mostrarAvisoDeshacer(alias) {
      const aviso = document.getElementById('aliasAviso');
      document.getElementById('aliasAvisoTexto').textContent = 'Alias eliminado: ' + alias;
      aviso.dataset.alias = alias;
      aviso.classList.add('visible');
      clearTimeout(avisoTimer);
      avisoTimer = setTimeout(() => aviso.classList.remove('visible'), 5000);
    }

    function deshacerEliminarAlias() {
      const aviso = document.getElementById('aliasAviso');
      const alias = aviso.dataset.alias;
      aviso.classList.remove('visible');
      clearTimeout(avisoTimer);
      if (alias) guardarAliasEnLocalStorage(alias);
      if (alias && !aliasDesdeFirebase.includes(alias)) aliasDesdeFirebase.push(alias);
      renderListaAlias();
    }

    // === LISTA DESPLEGABLE DE ALIAS (reemplaza al datalist para poder borrar) ===
    let aliasListaAbierta = false;
    let aliasMarcado = -1;   // índice resaltado con flechas o mouse
    let aliasFiltrados = [];
    let aliasSinFiltro = false; // al abrir con clic se muestra la lista completa

    function abrirListaAlias(sinFiltro) {
      aliasListaAbierta = true;
      aliasSinFiltro = !!sinFiltro;
      aliasMarcado = -1;
      renderListaAlias();
    }

    function cerrarListaAlias() {
      aliasListaAbierta = false;
      aliasMarcado = -1;
      const ul = document.getElementById('waAliasLista');
      if (ul) ul.classList.remove('abierta');
    }

    function renderListaAlias() {
      const ul = document.getElementById('waAliasLista');
      if (!ul || !aliasListaAbierta) return;
      const texto = aliasSinFiltro ? '' : document.getElementById('waAliasInput').value.trim().toUpperCase();
      aliasFiltrados = obtenerListaAlias().filter(a => a.includes(texto));
      if (aliasMarcado >= aliasFiltrados.length) aliasMarcado = aliasFiltrados.length - 1;

      ul.innerHTML = '';
      if (aliasFiltrados.length === 0) { ul.classList.remove('abierta'); return; }
      aliasFiltrados.forEach((a, i) => {
        const li = document.createElement('li');
        li.className = 'alias-item' + (i === aliasMarcado ? ' marcado' : '');
        const span = document.createElement('span');
        span.className = 'alias-item-texto';
        span.textContent = a;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'alias-item-borrar';
        btn.title = 'Eliminar alias de la lista';
        btn.setAttribute('aria-label', 'Eliminar ' + a);
        btn.innerHTML = '&times;';
        btn.addEventListener('click', e => { e.stopPropagation(); eliminarAlias(a); });
        li.addEventListener('click', () => elegirAlias(a));
        li.addEventListener('mouseenter', () => { aliasMarcado = i; marcarItemAlias(); });
        li.append(span, btn);
        ul.appendChild(li);
      });
      ul.classList.add('abierta');
    }

    function marcarItemAlias() {
      const items = document.querySelectorAll('#waAliasLista .alias-item');
      items.forEach((li, i) => li.classList.toggle('marcado', i === aliasMarcado));
      if (items[aliasMarcado]) items[aliasMarcado].scrollIntoView({ block: 'nearest' });
    }

    function elegirAlias(alias) {
      document.getElementById('waAliasInput').value = alias;
      document.getElementById('waAliasInput').dataset.precargar = '0';
      cerrarListaAlias();
      actualizarEtiquetaAliasDelDia();
    }

    // Cargar alias al inicio
    cargarHistorialAliasDesdeLocalStorage();
    cargarAliasDesdeFirebase();

    // === ALIAS DEL DÍA (alias.html + aliasDelDia.js) ===
    // Se lee con sesión iniciada (las reglas lo piden). Sólo precarga el campo
    // cuando el pedido todavía no tiene alias; el cajero lo puede cambiar.
    firebase.auth().onAuthStateChanged(user => {
      if (user && window.AliasDelDia) AliasDelDia.escuchar(db, actualizarEtiquetaAliasDelDia);
    });

    // Lo que el cliente transfiere: en un Parcial, sólo la parte en
    // Transferencia del desglose; si no hay desglose, el total.
    function montoATransferir(pagos) {
      const d = desgloseGuardado(pagos);
      if (esPagoParcial(pagos) && d) {
        const t = d.find(p => p.medio === 'Transferencia');
        if (t) return Number(t.monto) || 0;
      }
      return montoPedido(pagos);
    }

    function aliasDelDiaDelPedido(id) {
      const pedido = pedidosCache[id];
      if (!pedido || !window.AliasDelDia) return null;
      return AliasDelDia.paraMonto(montoATransferir(pedido.pagos));
    }

    function actualizarEtiquetaAliasDelDia() {
      const el = document.getElementById('waAliasDelDia');
      if (!el) return;
      const sugerido = whatsappPedidoId ? aliasDelDiaDelPedido(whatsappPedidoId) : null;
      if (!sugerido) { el.hidden = true; return; }
      const input = document.getElementById('waAliasInput');
      // Si el modal se abrió antes de que llegara el alias del día, se completa
      if (!input.value.trim() && input.dataset.precargar === '1') input.value = sugerido.alias;
      const actual = input.value.trim().toUpperCase();
      const confirmado = AliasDelDia.confirmadoHoy();
      el.classList.toggle('sin-confirmar', !confirmado);
      el.classList.toggle('distinto', confirmado && actual !== sugerido.alias);
      el.textContent = actual === sugerido.alias
        ? `Alias del día · ${sugerido.etiqueta}${confirmado ? '' : ' · sin confirmar hoy'}`
        : `Alias del día para ${sugerido.etiqueta}: ${sugerido.alias}${confirmado ? '' : ' (sin confirmar hoy)'}`;
      el.hidden = false;
    }

    // === MODAL WHATSAPP ===
    let whatsappPedidoId = null;

    function abrirModalWhatsapp(id) {
      whatsappPedidoId = id;
      const pedido = pedidosCache[id];
      if (!pedido) { alert('Pedido no encontrado'); return; }

      const aliasActual = (pedido.pagos && pedido.pagos.alias) ? pedido.pagos.alias.trim().toUpperCase() : '';
      // Sin alias guardado se precarga el alias del día según el monto
      const sugerido = aliasActual ? null : aliasDelDiaDelPedido(id);
      const aliasInputEl = document.getElementById('waAliasInput');
      aliasInputEl.value = aliasActual || (sugerido ? sugerido.alias : '');
      aliasInputEl.dataset.precargar = aliasActual ? '0' : '1';
      actualizarEtiquetaAliasDelDia();

      const telefonoActual = (pedido.cliente && pedido.cliente.telefono) ? pedido.cliente.telefono : '';
      const telInput = document.getElementById('waTelefonoInput');
      telInput.value = telefonoActual;
      telInput.placeholder = telefonoActual ? '' : 'Ej: 11 2189-1006';

      cerrarListaAlias();

      document.getElementById('waModal').style.display = 'flex';
      // Si no hay teléfono, enfocar primero ese campo; si ya hay, enfocar alias
      if (!telefonoActual) telInput.focus();
      else document.getElementById('waAliasInput').focus();
    }

    function cerrarModalWhatsapp() {
      cerrarListaAlias();
      document.getElementById('waModal').style.display = 'none';
      whatsappPedidoId = null;
    }

    // "15 2367-4133" y "11 2367-4133" son el mismo teléfono: se guarda siempre
    // con código de área. '' si no se reconoce (o en la tablet y el colector, que
    // no cargan comprobantesLogica.js): queda como se escribió.
    function telefonoNormalizado(texto) {
      return window.ComprobantesLogica ? ComprobantesLogica.telefonoDe(texto) : '';
    }

    // Guarda alias y teléfono en Firebase + caché local. Devuelve true si OK.
    // `enviado`: además anota cuándo se mandó el alias (pagos.aliasEnviado), que
    // ayuda a reconocer el comprobante (comprobantesLogica.js). No se muestra.
    // `id`: el pedido; sin él, el del modal abierto (lo pasa aliasDirecto.js).
    async function persistirDatosModal({ alias, telefono, enviado, id = whatsappPedidoId }) {
      if (!id) return false;
      telefono = telefonoNormalizado(telefono) || telefono;
      const pedido = pedidosCache[id];
      if (!pedido) { alert('Pedido no encontrado'); return false; }

      const aliasActual = (pedido.pagos && pedido.pagos.alias) ? pedido.pagos.alias.trim().toUpperCase() : '';
      const telefonoActual = (pedido.cliente && pedido.cliente.telefono) ? pedido.cliente.telefono : '';

      const updates = {};
      if (alias !== aliasActual) updates['pedidos/' + id + '/pagos/alias'] = alias;
      if (telefono !== telefonoActual) updates['pedidos/' + id + '/cliente/telefono'] = telefono;
      const datosCambiaron = Object.keys(updates).length > 0;
      if (enviado) updates['pedidos/' + id + '/pagos/aliasEnviado'] = firebase.database.ServerValue.TIMESTAMP;

      if (Object.keys(updates).length === 0) return true;

      try {
        await db.ref().update(updates);
        if (datosCambiaron) regHistorial(`Pedido ${idCortoPedido(id)}: guardó alias ${alias || '(vacío)'} y teléfono ${telefono || '(vacío)'}`);
        if (!pedidosCache[id]) return true;
        if (!pedidosCache[id].pagos) pedidosCache[id].pagos = {};
        if (!pedidosCache[id].cliente) pedidosCache[id].cliente = {};
        if (alias) {
          pedidosCache[id].pagos.alias = alias;
          guardarAliasEnLocalStorage(alias);
        }
        pedidosCache[id].cliente.telefono = telefono;
        return true;
      } catch (e) {
        console.error('Error guardando datos del modal:', e);
        alert('Error al guardar en Firebase');
        return false;
      }
    }

    async function guardarDatosModal() {
      if (!whatsappPedidoId) return;
      const aliasInput = document.getElementById('waAliasInput').value.trim().toUpperCase();
      const telefonoInput = document.getElementById('waTelefonoInput').value.trim();

      if (!aliasInput && !telefonoInput) {
        alert('Debe ingresar al menos un alias o un teléfono');
        return;
      }

      const ok = await persistirDatosModal({ alias: aliasInput, telefono: telefonoInput });
      if (ok) {
        const btn = document.getElementById('waBtnGuardar');
        const txtOriginal = btn.innerHTML;
        btn.innerHTML = '✓ Guardado';
        btn.disabled = true;
        setTimeout(() => {
          btn.innerHTML = txtOriginal;
          btn.disabled = false;
          cerrarModalWhatsapp();
        }, 700);
      }
    }

    async function enviarWhatsapp() {
      if (!whatsappPedidoId) return;

      const aliasInput = document.getElementById('waAliasInput').value.trim().toUpperCase();
      if (!aliasInput) { alert('Debe ingresar un alias'); return; }

      const telefonoInput = document.getElementById('waTelefonoInput').value.trim();
      const telefonoDigits = telefonoInput.replace(/\D/g, '');
      if (!telefonoDigits) { alert('Debe ingresar un teléfono'); return; }

      const ok = await persistirDatosModal({ alias: aliasInput, telefono: telefonoInput, enviado: true });
      if (!ok) return;

      // Formatear teléfono: asegurar prefijo 54 para Argentina
      let tel = telefonoNormalizado(telefonoInput) || telefonoDigits;
      if (!tel.startsWith('54')) tel = '54' + tel;

      regHistorial(`Pedido ${idCortoPedido(whatsappPedidoId)}: envió el alias ${aliasInput} por WhatsApp a ${tel}`);
      const url = `https://api.whatsapp.com/send/?phone=${tel}&text=${encodeURIComponent(aliasInput)}`;
      window.open(url, '_blank');
      cerrarModalWhatsapp();
    }

    // === MODAL PAGO PARCIAL ===
    // Muestra con qué dos medios se cobró un pedido Parcial y cuánto con cada
    // uno (pagos.desglose, lo guarda ingresoPedidoV2.js) y permite corregirlo.
    // El total del pedido no cambia: se escribe el monto del 1º medio y el 2º
    // es lo que falta. Lo leen resumenFacturacion.html y controlTransferencias.html.
    let parcialPedidoId = null;
    const NOMBRES_MEDIO = { Efectivo: 'Efectivo', Transferencia: 'Transferencia', Debito: 'Débito', Credito: 'Crédito' };

    function esPagoParcial(pagos) {
      return slugMedio((pagos || {}).medioPago) === 'parcial';
    }

    // Desglose guardado del pedido, o null si es un Parcial cargado sin detalle
    function desgloseGuardado(pagos) {
      const d = (pagos || {}).desglose;
      return Array.isArray(d) && d.length === 2 ? d : null;
    }

    // Texto para el title de la fila: "Efectivo $30.000 + Transferencia $45.000"
    function textoDesgloseParcial(pagos) {
      const d = desgloseGuardado(pagos);
      if (!d) return 'Pago parcial sin detalle de medios: clic para completarlo';
      return d.map(p => `${NOMBRES_MEDIO[p.medio] || p.medio} ${pesos(Number(p.monto) || 0)}`).join(' + ') + ' · clic para ver o editar';
    }

    function leerModalParcial() {
      const pedido = pedidosCache[parcialPedidoId] || {};
      const total = montoPedido(pedido.pagos);
      const medio1 = document.getElementById('parcialMedio1').value;
      const medio2 = document.getElementById('parcialMedio2').value;
      const monto1 = parseInt(document.getElementById('parcialMonto1').value.replace(/\D/g, ''), 10) || 0;
      return {
        total, medio1, medio2, monto1,
        partes: [
          { medio: medio1, monto: monto1 },
          { medio: medio2, monto: total - monto1 }
        ]
      };
    }

    // Mensaje de error, o null si el desglose está completo y suma el total
    function validarModalParcial(d) {
      if (d.total <= 0) return 'El pedido no tiene un importe a cobrar.';
      if (d.medio1 === d.medio2) return 'Los dos medios tienen que ser distintos.';
      if (d.monto1 <= 0) return `Ingresá cuánto pagó con ${NOMBRES_MEDIO[d.medio1]}.`;
      if (d.partes[1].monto <= 0) return `Lo pagado con ${NOMBRES_MEDIO[d.medio1]} cubre todo el total: no es un pago parcial.`;
      return null;
    }

    function actualizarModalParcial() {
      const d = leerModalParcial();
      const cancelado = ((pedidosCache[parcialPedidoId] || {}).status || '').toUpperCase() === 'CANCELADO';
      document.getElementById('parcialMonto2').value = d.monto1 > 0 ? pesos(d.partes[1].monto) : '';
      const estado = document.getElementById('parcialEstado');
      const error = validarModalParcial(d);
      if (cancelado) {
        estado.textContent = 'El pedido está cancelado: no se puede modificar.';
        estado.className = 'parcial-estado';
      } else if (error) {
        estado.textContent = error;
        estado.className = 'parcial-estado' + (d.monto1 > 0 ? ' error' : '');
      } else {
        estado.textContent = '✓ Suma el total';
        estado.className = 'parcial-estado ok';
      }
      document.getElementById('parcialBtnGuardar').disabled = cancelado || !!error;
    }

    function abrirModalParcial(id) {
      const pedido = pedidosCache[id];
      if (!pedido) { alert('Pedido no encontrado'); return; }
      parcialPedidoId = id;
      const pagos = pedido.pagos || {};
      const guardado = desgloseGuardado(pagos);
      const cancelado = (pedido.status || '').toUpperCase() === 'CANCELADO';

      document.getElementById('parcialCliente').textContent = (pedido.cliente && pedido.cliente.nombre) || 'Sin nombre';
      document.getElementById('parcialTotal').textContent = pesos(montoPedido(pagos));
      document.getElementById('parcialMedio1').value = guardado ? guardado[0].medio : 'Efectivo';
      document.getElementById('parcialMedio2').value = guardado ? guardado[1].medio : 'Transferencia';
      const monto1 = guardado ? Number(guardado[0].monto) || 0 : 0;
      document.getElementById('parcialMonto1').value = monto1 > 0 ? monto1.toLocaleString('es-AR') : '';
      // Parcial cargado antes del desglose: se avisa que falta completarlo
      document.getElementById('parcialAviso').hidden = !!guardado;

      ['parcialMedio1', 'parcialMedio2', 'parcialMonto1'].forEach(campo => {
        document.getElementById(campo).disabled = cancelado;
      });

      actualizarModalParcial();
      document.getElementById('parcialModal').style.display = 'flex';
      if (!cancelado) document.getElementById('parcialMonto1').focus();
    }

    function cerrarModalParcial() {
      document.getElementById('parcialModal').style.display = 'none';
      parcialPedidoId = null;
    }

    async function guardarModalParcial() {
      if (!parcialPedidoId) return;
      const pedido = pedidosCache[parcialPedidoId];
      if (!pedido || (pedido.status || '').toUpperCase() === 'CANCELADO') return;
      const d = leerModalParcial();
      const error = validarModalParcial(d);
      if (error) { alert(error); return; }

      const btn = document.getElementById('parcialBtnGuardar');
      btn.disabled = true;
      try {
        await db.ref('pedidos/' + parcialPedidoId + '/pagos/desglose').set(d.partes);
        regHistorial(`Pedido ${idCortoPedido(parcialPedidoId)}: corrigió el pago parcial · ` +
          d.partes.map(p => `${p.medio} $ ${Number(p.monto || 0).toLocaleString('es-AR')}`).join(' + '));
        if (!pedido.pagos) pedido.pagos = {};
        pedido.pagos.desglose = d.partes;
        const txtOriginal = btn.innerHTML;
        btn.innerHTML = '✓ Guardado';
        setTimeout(() => {
          btn.innerHTML = txtOriginal;
          cerrarModalParcial();
          renderPedidos();
        }, 700);
      } catch (e) {
        console.error('Error guardando el pago parcial:', e);
        alert('Error al guardar en Firebase');
        btn.disabled = false;
      }
    }

    document.addEventListener('DOMContentLoaded', function() {
      // Calcular fecha de hoy en Argentina (UTC-3) antes de armar la query
      const now = new Date();
      const argentinaTime = new Date(now.getTime() - (3 * 60 * 60 * 1000));
      const fechaHoy = argentinaTime.toISOString().split('T')[0]; // YYYY-MM-DD

      // Query optimizada: solo descarga registros del día de hoy desde Firebase.
      // orderByChild('fecha') con startAt/endAt limita los datos en el servidor.
      // createdby = admin se filtra en cliente (no requiere descarga extra).
      db.ref('pedidos')
        .orderByChild('fecha')
        .startAt(fechaHoy)
        .endAt(fechaHoy + '\uf8ff')
        .on('value', snap => {
          pedidosCache = {};
          snap.forEach(child => {
            const val = child.val();
            if (val.createdby === 'admin') {
              pedidosCache[child.key] = val;
            }
          });
          renderPedidos();
        });

      // Permitir aplicar filtros con Enter en los campos de filtro
      document.getElementById('filtroNombre').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') aplicarFiltros();
      });

      // Doble clic sobre un medio del desglose = ver solo esos pagos. El
      // listener va en el contenedor porque los ítems se redibujan en cada
      // render. Enter/Espacio hacen lo mismo para quien navega con teclado.
      const desglose = document.getElementById('hdrDesglose');
      if (desglose) {
        desglose.addEventListener('dblclick', function(e) {
          const item = e.target.closest('.medio-item');
          if (item) toggleFiltroMedio(item.dataset.medio);
        });
        desglose.addEventListener('keydown', function(e) {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          const item = e.target.closest('.medio-item');
          if (!item) return;
          e.preventDefault();
          toggleFiltroMedio(item.dataset.medio);
        });
      }
    });

    // === PAGINACIÓN ===
    // Los pedidos del día ya vienen descargados y filtrados (fecha de hoy +
    // createdby = admin). La paginación es 100% en cliente: solo se renderizan
    // 30 filas por página, evitando construir cientos de nodos del DOM de una.
    const PAGE_SIZE = 30;
    let paginaActual = 1;
    // Filtro por medio de pago (slug), lo activa el doble clic en el desglose
    // de la cabecera. Vacío = sin filtro.
    let filtroMedio = '';

    // El tipo de cliente vive en cliente.tipoCliente ('admin', 'mayorista',
    // 'consumidor final'…). Se compara normalizado porque el dato se carga a mano.
    function esClienteAdmin(pedido) {
      return ((pedido || {}).cliente || {}).tipoCliente?.toString().trim().toLowerCase() === 'admin';
    }

    function toggleFiltroMedio(slug) {
      if (!slug) return;
      // Volver a marcar el mismo medio lo apaga: el doble clic es un interruptor.
      filtroMedio = (filtroMedio === slug) ? '' : slug;
      paginaActual = 1;
      renderPedidos();
    }

    function renderPedidos() {
      const tbody = document.getElementById('pedidosBody');
      const pedidos = pedidosCache;
      const filtroNombre = document.getElementById('filtroNombre').value.trim().toLowerCase();

      // Los registros ya vienen filtrados por fecha de hoy y createdby = admin desde Firebase
      let keys = Object.keys(pedidos).reverse();

      // Pedidos de clientes tipo Admin (consumo interno): ocultos por defecto.
      // Se descartan ANTES de renderIndicadores para que los totales del día
      // reflejen exactamente lo que se está mostrando.
      if (!document.getElementById('chkMostrarAdmin').checked) {
        keys = keys.filter(id => !esClienteAdmin(pedidos[id]));
      }

      renderIndicadores(keys);

      // Comprobantes de WhatsApp (comprobantesCaja.js, sólo en la PC): reparte
      // los recibidos y, si está prendido, deja sólo los que faltan.
      if (window.ComprobantesCaja) keys = ComprobantesCaja.filtrar(keys);

      if (filtroNombre) {
        keys = keys.filter(id => (pedidos[id].cliente?.nombre || '').toLowerCase().includes(filtroNombre));
      }

      if (filtroMedio) {
        keys = keys.filter(id => slugMedio((pedidos[id].pagos || {}).medioPago) === filtroMedio);
      }

      const totalRegistros = keys.length;
      const totalPaginas = Math.max(1, Math.ceil(totalRegistros / PAGE_SIZE));
      // Mantener la página dentro de rango (p. ej. si llegaron/cancelaron pedidos en vivo)
      if (paginaActual > totalPaginas) paginaActual = totalPaginas;
      if (paginaActual < 1) paginaActual = 1;

      if (totalRegistros === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="tabla-vacia">No hay pedidos del día de hoy que coincidan con los filtros.</td></tr>';
        renderPaginacion(0, 1, 1);
        return;
      }

      const inicio = (paginaActual - 1) * PAGE_SIZE;
      const keysPagina = keys.slice(inicio, inicio + PAGE_SIZE);

      // Render optimizado: se arma un array de filas y se asigna innerHTML una
      // sola vez (un único reflow), en lugar de reconcatenar innerHTML por fila.
      const filas = keysPagina.map(id => {
        const p = pedidos[id];
        const cliente = p.cliente || {};
        const vendedor = p.vendedor || 'No asignado';
        const isCancelado = (p.status || '').toUpperCase() === 'CANCELADO';
        const pagos = p.pagos || {};
        // Todas las filas son del día de hoy: la hora es el dato que ordena la
        // lectura; la fecha queda como línea secundaria para no perder contexto.
        const hora = p.timestamp
          ? new Date(p.timestamp).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
          : '—';
        // p.fecha puede traer la hora pegada ('2026-08-26 14:32:05'): se corta
        // el sello de tiempo para que la celda no arme un tercer renglón.
        const fechaSolo = String(p.fecha || '').trim().split(/[ T]/)[0];
        // totalFinal y subtotal pueden ser string o number, se fuerza a number si es posible
        const totalFinal = pagos.totalFinal !== undefined ? `$${Number(pagos.totalFinal).toLocaleString('es-AR', {maximumFractionDigits:0})}` : '';
        const medioPagoNorm = (pagos.medioPago || '').toString().trim().toLowerCase();
        // Slug sin acentos para la clase del chip (débito -> debito)
        const medioPagoSlug = medioPagoNorm.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
        const waPorMedio = medioPagoNorm === 'transferencia' || medioPagoNorm === 'parcial';
        const waHabilitado = waPorMedio && !isCancelado;
        const waTitulo = isCancelado ? 'El pedido está cancelado'
          : (waPorMedio ? 'Enviar alias por WhatsApp' : 'Solo disponible para pagos por transferencia o parcial');
        // Parcial: total y chip abren el detalle de los dos medios
        const esParcial = esPagoParcial(pagos);
        const ayudaParcial = esParcial ? textoDesgloseParcial(pagos).replace(/"/g, '&quot;') : '';
        const celdaTotal = esParcial && totalFinal
          ? `<button type="button" class="total-parcial" onclick="abrirModalParcial('${id}')" title="${ayudaParcial}">${totalFinal}</button>`
          : totalFinal;
        const chipMedio = !pagos.medioPago ? ''
          : esParcial
            ? `<button type="button" class="chip-pago chip-pago--${medioPagoSlug} chip-pago--btn${desgloseGuardado(pagos) ? '' : ' chip-pago--incompleto'}" onclick="abrirModalParcial('${id}')" title="${ayudaParcial}">${pagos.medioPago}</button>`
            : `<span class="chip-pago chip-pago--${medioPagoSlug}">${pagos.medioPago}</span>`;
        // Caja (cajaTurno.js): la parte en efectivo de la venta.
        const chipCaja = chipCajaHtml(id, p);
        const indComprobante = window.ComprobantesCaja ? ComprobantesCaja.indicadorHtml(id, p) : '';
        const botonCobrado = botonCobradoHtml(id, p);
        // Enviar el alias sin abrir WhatsApp (aliasDirecto.js, sólo en la PC)
        const botonAlias = window.AliasDirecto ? AliasDirecto.botonHtml(id, waHabilitado, waTitulo) : '';
        const botonFactura = window.FacturaCaja ? FacturaCaja.botonHistorial(id, p) : '';
        // La calculadora de vuelto sólo tiene sentido si hay algo en efectivo
        // (Efectivo, o la parte en efectivo de un Parcial).
        const calcHabilitado = medioPagoNorm === 'efectivo' || efectivoDelPedido(p) > 0;
        return `
          <tr${isCancelado ? ' class="row-cancelado"' : ''}>
            <td class="col-hora"><span class="hora">${hora}</span><span class="fecha-sub">${fechaSolo}</span></td>
            <td>
              <button type="button" class="link-cliente" onclick="verPedido('${id}')" title="Abrir pedido">${cliente.nombre || 'Sin nombre'}</button>
              ${isCancelado ? '<span class="badge-cancelado">Cancelado</span>' : ''}
            </td>
            <td class="col-total">${celdaTotal}</td>
            <td><div class="chips-pago">${chipMedio}${indComprobante}${chipCaja}</div></td>
            <td class="col-vendedor">${vendedor}</td>
            <td>
              <div class="acciones">
              <button class="icon-btn icon-btn--wa" onclick="abrirModalWhatsapp('${id}')" title="${waTitulo}" aria-label="WhatsApp"${waHabilitado ? '' : ' disabled'}><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.116.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.116-.198-.012-.304.087-.403.089-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.325-.336-.445-.342-.116-.007-.248-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.13 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.116-.943-.05-.084-.182-.133-.38-.232z"/></svg></button>
              ${botonAlias}
              ${botonCobrado}
              <button class="icon-btn icon-btn--calc" onclick="abrirCalcCobro('${id}')" title="${calcHabilitado ? 'Calculadora de cobro' : 'Solo disponible si se paga algo en efectivo'}" aria-label="Calculadora de cobro"${calcHabilitado ? '' : ' disabled'}><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 6h6"/><path d="M9 11h.01M12 11h.01M15 11h.01M9 15h.01M12 15h.01M15 15h.01M9 19h.01M12 19h.01M15 19h.01"/></svg></button>
              <button class="icon-btn icon-btn--ver" onclick="verPedido('${id}')" title="Ver pedido" aria-label="Ver pedido"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8zM1.173 8a13.133 13.133 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5c2.12 0 3.879 1.168 5.168 2.457A13.133 13.133 0 0 1 14.828 8c-.058.087-.122.183-.195.288-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5c-2.12 0-3.879-1.168-5.168-2.457A13.134 13.134 0 0 1 1.172 8z"/><path d="M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0z"/></svg></button>
              <button class="icon-btn icon-btn--print" onclick="imprimirPedido('${id}')" title="Imprimir ticket" aria-label="Imprimir"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2.5 8a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1z"/><path d="M5 1a2 2 0 0 0-2 2v2H2a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1v1a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-1h1a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1V3a2 2 0 0 0-2-2H5zM4 3a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2H4V3zm1 10a1 1 0 0 1-1-1V9h8v3a1 1 0 0 1-1 1H5z"/></svg></button>
              ${botonFactura}
              <button class="icon-btn icon-btn--danger" onclick="cancelarPedido('${id}')" title="${isCancelado ? 'El pedido ya está cancelado' : 'Cancelar pedido'}" aria-label="Cancelar pedido"${isCancelado ? ' disabled' : ''}><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/><path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0zM1 8a7 7 0 1 0 14 0A7 7 0 0 0 1 8z"/></svg></button>
              </div>
            </td>
          </tr>
        `;
      });
      tbody.innerHTML = filas.join('');

      renderPaginacion(totalRegistros, paginaActual, totalPaginas);
    }

    // === CAJA: venta con efectivo por cobrar (cajaTurno.js) ===
    // Sólo en un puesto de cobro y sólo mientras el efectivo no entró a
    // ninguna caja: ícono $ verde en Acciones (rojo si es una devolución).
    // Al cobrarlo se apaga.
    // Imprimir el ticket también lo da por cobrado (y suma o resta una diferencia por edición).
    // "Diferencia" / "Devolver" si se editó o canceló
    // después de cobrado (con confirmación).
    function pesosCaja(n) {
      const v = Math.round(Number(n) || 0);
      return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('es-AR');
    }
    function efectivoDelPedido(p) {
      return window.CajaTurno ? CajaTurno.efectivoDe((p || {}).pagos) : 0;
    }
    function chipCajaHtml(id, p) {
      if (!window.CajaTurno) return '';
      const e = CajaTurno.estadoCobro(id, p);
      if (!CajaTurno.esPuestoCobro()) return '';
      if (!e || e.estado === 'cobrado') return '';
      if (e.estado === 'pendiente') return '';   // va como ícono $ en Acciones
      const devolver = e.estado === 'anulacion' || e.monto < 0;
      const texto = (devolver ? 'Devolver ' : 'Diferencia ') + pesosCaja(Math.abs(e.monto));
      const titulo = e.estado === 'anulacion' ? 'Pedido cancelado después de cobrado' : 'Pedido editado después de cobrado';
      return `<button type="button" class="chip-caja chip-caja--${devolver ? 'devolver' : 'ajuste'} chip-caja--btn" onclick="resolverDiferenciaCaja('${id}')" title="${titulo}">${texto}</button>`;
    }
    // Ícono $ en Acciones (entre WhatsApp y la calculadora). Tres caras:
    //   · verde lleno: efectivo por cobrar → tocarlo lo da por cobrado (rojo
    //     si es una devolución). Sólo en un puesto de cobro.
    //   · modo Admin, venta ya cobrada: verde claro con la flecha de "volver"
    //     → tocarlo revierte el cobro (si se adjudicó por error). En cualquier
    //     equipo.
    //   · el resto: apagado, para que las columnas no se corran.
    const ICONO_PESOS = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5v19"/><path d="M17 6H9.75a3.25 3.25 0 0 0 0 6.5h4.5a3.25 3.25 0 0 1 0 6.5H6.5"/></svg>';
    const ICONO_VOLVER = '<span class="icon-btn-insignia" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg></span>';
    function botonCobradoHtml(id, p) {
      if (!window.CajaTurno) return '';
      const e = CajaTurno.estadoCobro(id, p);
      if (modoAdminHist && e && e.estado === 'cobrado') {
        const cuando = e.ts ? ' a las ' + new Date(e.ts).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '';
        const titulo = `Cobrado en ${e.caja}${e.por ? ' por ' + e.por : ''}${cuando} (${pesosCaja(e.monto)}) · tocá para revertir el cobro`;
        return `<button class="icon-btn icon-btn--cobrado icon-btn--cobrado-rev" onclick="revertirCobroCaja('${id}')" title="${titulo}" aria-label="Revertir cobro">${ICONO_PESOS}${ICONO_VOLVER}</button>`;
      }
      // Fuera del modo Admin, sólo lo muestra un puesto de cobro.
      if (!CajaTurno.esPuestoCobro()) {
        return modoAdminHist ? `<button class="icon-btn icon-btn--cobrado" title="Sin cobro en efectivo para revertir" aria-label="Cobrado" disabled>${ICONO_PESOS}</button>` : '';
      }
      if (!e || e.estado !== 'pendiente') {
        const titulo = e && e.estado === 'cobrado' ? `Ya cobrado en ${e.caja}` : 'Sin efectivo por cobrar';
        return `<button class="icon-btn icon-btn--cobrado" title="${titulo}" aria-label="Cobrado" disabled>${ICONO_PESOS}</button>`;
      }
      const devolver = e.monto < 0;
      const titulo = `${devolver ? 'Devuelto' : 'Cobrado'}: ${pesosCaja(Math.abs(e.monto))} en efectivo${e.tipo === 'offline' ? ' (venta sin conexión)' : ''} · se suma a ${CajaTurno.nombre()}`;
      return `<button class="icon-btn icon-btn--cobrado icon-btn--cobrado-pend${devolver ? ' icon-btn--cobrado-dev' : ''}" onclick="cobrarEnCaja('${id}')" title="${titulo}" aria-label="${devolver ? 'Devuelto' : 'Cobrado'}">${ICONO_PESOS}</button>`;
    }

    function cobrarEnCaja(id) {
      if (window.CajaTurno) CajaTurno.cobrarDesdeHistorial(id, { modo: 'boton', pedido: pedidosCache[id] });
    }
    function revertirCobroCaja(id) {
      if (window.CajaTurno && modoAdminHist) CajaTurno.revertirCobroAdmin(id, pedidosCache[id]);
    }

    // === MODO ADMIN DEL HISTORIAL ===
    // Igual que el botón Admin de la caja: sólo Alejandro, Javier y Sabrina,
    // con su clave personal. Dura hasta cambiar de usuario o salir de la página.
    let modoAdminHist = false;
    function pintarAdminHist() {
      const btn = document.getElementById('adminHistBtn');
      if (!btn) return;
      const nombre = window.UsuarioActivo ? UsuarioActivo.actual() : '';
      const puede = !!(window.UsuarioActivo && UsuarioActivo.esAdmin && UsuarioActivo.esAdmin(nombre));
      if (!puede && modoAdminHist) { modoAdminHist = false; renderPedidos(); }
      btn.hidden = !puede;
      btn.setAttribute('aria-pressed', modoAdminHist ? 'true' : 'false');
      btn.classList.toggle('admin-hist-activo', modoAdminHist);
      btn.title = modoAdminHist ? 'Modo Admin activo: tocá para salir' : 'Modo Admin (revertir cobros adjudicados por error)';
    }
    let verificandoAdminHist = false;
    async function alternarAdminHist() {
      if (verificandoAdminHist || !window.UsuarioActivo) return;
      if (modoAdminHist) {
        modoAdminHist = false;
        regHistorial('Salió del modo Admin');
        pintarAdminHist();
        renderPedidos();
        return;
      }
      const nombre = UsuarioActivo.actual();
      if (!UsuarioActivo.esAdmin(nombre)) return;
      verificandoAdminHist = true;
      try {
        const r = await UsuarioActivo.verificarClavePersonal(nombre);
        if (r === true) {
          modoAdminHist = true;
          regHistorial('Entró al modo Admin');
        } else if (r === 'sinclave') {
          alert('Primero creá tu clave personal (al elegir tu usuario) para usar el modo Admin.');
        }
      } finally {
        verificandoAdminHist = false;
      }
      pintarAdminHist();
      renderPedidos();
    }
    document.addEventListener('DOMContentLoaded', () => {
      const btn = document.getElementById('adminHistBtn');
      if (btn) btn.addEventListener('click', alternarAdminHist);
      pintarAdminHist();
    });
    // Cambiar de usuario (o volver al selector por inactividad) apaga el modo.
    document.addEventListener('usuarioactivo:cambio', () => {
      if (modoAdminHist) { modoAdminHist = false; renderPedidos(); }
      pintarAdminHist();
    });

    function resolverDiferenciaCaja(id) {
      if (window.CajaTurno) CajaTurno.cobrarDesdeHistorial(id, { modo: 'confirmar', pedido: pedidosCache[id] });
    }
    // Imprimir el ticket: si había efectivo por cobrar (o una diferencia por edición),
    // queda cobrado en la caja de este equipo (no hace nada en otro caso).
    function cobradoAutomatico(id) {
      if (window.CajaTurno) CajaTurno.cobrarDesdeHistorial(id, { modo: 'auto', pedido: pedidosCache[id] });
    }
    // Cambió algo de la caja (se cobró, llegó una ficha): se repintan las etiquetas.
    document.addEventListener('cajaturno:cambio', () => {
      if (Object.keys(pedidosCache).length) renderPedidos();
    });

    // Pulso del día en la cabecera: cantidad de pedidos vigentes y lo facturado.
    // Se calcula sobre todos los pedidos descargados (no sobre el filtro) y
    // deja fuera los cancelados, que no suman al total del día.
    // Orden fijo del desglose: el cajero busca siempre en el mismo lugar.
    const ORDEN_MEDIOS = ['efectivo', 'transferencia', 'debito', 'credito', 'parcial', 'sincargo'];

    // Slug sin acentos ni espacios (Débito -> debito, "Sin cargo" -> sincargo)
    function slugMedio(txt) {
      return (txt || '').toString().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '');
    }

    // totalFinal puede venir number o string en formato es-AR
    function montoPedido(pagos) {
      const bruto = (pagos || {}).totalFinal;
      const n = typeof bruto === 'number'
        ? bruto
        : parseFloat(String(bruto || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
      return isNaN(n) ? 0 : n;
    }

    const pesos = (n) => '$' + Math.round(n).toLocaleString('es-AR');

    function renderIndicadores(keys) {
      const elPedidos = document.getElementById('hdrPedidos');
      const elFacturado = document.getElementById('hdrFacturado');
      const elDesglose = document.getElementById('hdrDesglose');
      if (!elPedidos || !elFacturado) return;

      let vigentes = 0;
      let facturado = 0;
      // clave = slug del medio; conserva la etiqueta tal cual la guardó el pedido
      const porMedio = new Map();
      let sinCobrar = 0;
      let sinCobrarPedidos = 0;
      let sinCobrarDif = 0;

      keys.forEach(id => {
        const p = pedidosCache[id] || {};
        if ((p.status || '').toUpperCase() === 'CANCELADO') return;
        vigentes++;
        const monto = montoPedido(p.pagos);
        facturado += monto;

        const etiqueta = ((p.pagos || {}).medioPago || '').toString().trim() || 'Sin especificar';
        const slug = slugMedio(etiqueta) || 'otro';
        const acum = porMedio.get(slug) || { etiqueta: etiqueta, monto: 0, pedidos: 0 };
        acum.monto += monto;
        acum.pedidos++;
        porMedio.set(slug, acum);

        // Efectivo todavía sin marcar como cobrado (cajaTurno.js): ventas por
        // cobrar y diferencias por edición sin confirmar (con su signo: una
        // diferencia a devolver resta).
        if (window.CajaTurno) {
          const e = CajaTurno.estadoCobro(id, p);
          if (e && e.estado === 'pendiente' && e.monto > 0) {
            sinCobrar += e.monto;
            sinCobrarPedidos++;
          } else if (e && e.estado === 'ajuste' && e.monto) {
            sinCobrar += e.monto;
            sinCobrarDif++;
          }
        }
      });

      elPedidos.textContent = vigentes;
      elFacturado.textContent = pesos(facturado);

      if (!elDesglose) return;
      const filas = [...porMedio.entries()]
        .filter(([, v]) => Math.round(v.monto) !== 0)
        .sort((a, b) => {
          const ia = ORDEN_MEDIOS.indexOf(a[0]);
          const ib = ORDEN_MEDIOS.indexOf(b[0]);
          if (ia !== ib) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          return b[1].monto - a[1].monto;
        });

      elDesglose.innerHTML = filas.map(([slug, v]) => {
        const plural = v.pedidos === 1 ? 'pedido' : 'pedidos';
        const activo = filtroMedio === slug;
        const ayuda = activo
          ? `Doble clic para quitar el filtro · ${v.pedidos} ${plural}`
          : `Doble clic para ver solo ${v.etiqueta} · ${v.pedidos} ${plural}`;
        return `<button type="button" class="medio-item" data-medio="${slug}" aria-pressed="${activo}" title="${ayuda}">` +
               `<span class="medio-label">${v.etiqueta}</span>` +
               `<span class="medio-valor">${pesos(v.monto)}</span></button>`;
      }).join('') + (Math.round(sinCobrar) !== 0
        // Sólo informativo: no es un medio de pago ni filtra la tabla.
        ? `<span class="medio-item medio-sincobrar" title="Efectivo que todavía no se marcó como cobrado · ${sinCobrarPedidos} ${sinCobrarPedidos === 1 ? 'venta' : 'ventas'}${sinCobrarDif ? ` y ${sinCobrarDif} ${sinCobrarDif === 1 ? 'diferencia' : 'diferencias'} por edición` : ''}">` +
          `<span class="medio-label">Efectivo sin cobrar</span>` +
          `<span class="medio-valor">${sinCobrar < 0 ? '−' : ''}${pesos(Math.abs(sinCobrar))}</span></span>`
        : '');
    }

    // Dibuja la barra de paginación (info + botones anterior/siguiente)
    function renderPaginacion(totalRegistros, pagina, totalPaginas) {
      const cont = document.getElementById('paginacion');
      if (!cont) return;
      if (totalRegistros === 0) {
        cont.innerHTML = '';
        return;
      }
      const desde = (pagina - 1) * PAGE_SIZE + 1;
      const hasta = Math.min(pagina * PAGE_SIZE, totalRegistros);
      const prevDisabled = pagina <= 1;
      const nextDisabled = pagina >= totalPaginas;
      cont.innerHTML = `
        <span class="paginacion-info">Mostrando ${desde}-${hasta} de ${totalRegistros}</span>
        <div class="paginacion-nav">
          <button type="button" class="secondary" onclick="paginaAnterior()"${prevDisabled ? ' disabled' : ''}>‹ Anterior</button>
          <span class="paginacion-pag">Página ${pagina} de ${totalPaginas}</span>
          <button type="button" class="secondary" onclick="paginaSiguiente()"${nextDisabled ? ' disabled' : ''}>Siguiente ›</button>
        </div>
      `;
    }

    // El listado scrollea dentro de .card-tabla-scroll: al pasar de página hay
    // que volver ese contenedor arriba, no sólo la ventana.
    function volverArribaListado() {
      const cont = document.querySelector('.card-tabla-scroll');
      if (cont) cont.scrollTo({ top: 0, behavior: 'smooth' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    function paginaAnterior() {
      if (paginaActual > 1) { paginaActual--; renderPedidos(); volverArribaListado(); }
    }
    function paginaSiguiente() {
      paginaActual++; renderPedidos(); volverArribaListado();
    }

    function aplicarFiltros() {
      paginaActual = 1; // al cambiar el filtro, volver a la primera página
      renderPedidos();
    }
    function limpiarFiltros() {
      document.getElementById('filtroNombre').value = '';
      document.getElementById('chkMostrarAdmin').checked = false;
      filtroMedio = '';
      if (window.ComprobantesCaja) ComprobantesCaja.limpiarFiltro();
      paginaActual = 1;
      renderPedidos();
    }
    function verPedido(id) {
      regHistorial(`Abrió el pedido ${idCortoPedido(id)} para ver o editar`);
      // Misma ventana: la caja es una app de una sola ventana, no se abren
      // ventanas sueltas. La marca en sessionStorage (que sobrevive a la
      // navegación dentro de la misma pestaña) le avisa a ingresoPedidoV2 que,
      // al terminar de guardar, tiene que volver acá y no a un pedido nuevo.
      try { sessionStorage.setItem('cajaVolverAlHistorial', '1'); } catch (e) {}
      // La tablet (historialTablet.html) abre su propia pantalla de ingreso.
      window.location.href = `${(window.HP_PAGINAS && window.HP_PAGINAS.ingreso) || 'ingresoPedidoV2.html'}?id=${id}`;
    }
    
    // ====================================================================
    // IMPRESIÓN ESC-POS (fuente nativa FONTA de la 3nStar RPT008 vía QZ Tray)
    // ====================================================================
    // El navegador no puede mandar bytes ESC-POS por window.print() (siempre
    // rasteriza). QZ Tray es una app local que recibe la orden desde la web y
    // envía texto crudo a la impresora, que lo dibuja con su generador interno
    // FONTA: nítido y definido, no un mapa de bits.

    // Nombre exacto de la impresora como figura en Windows.
    // null = usar la impresora por defecto del sistema.
    const POS_PRINTER_NAME = 'POS-80C';

    // Ancho de línea de FONTA a 72 mm según el selftest: 48 caracteres.
    const POS_COLS = 48;

    // Normaliza a ASCII/PC437 (Page0, code page por defecto de la impresora):
    // sin esto, acentos y ñ saldrían como basura en modo texto.
    function posPlain(val) {
      if (val === null || val === undefined) return '';
      return String(val)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[¿¡]/g, '')
        .replace(/[^\x00-\x7F]/g, '');
    }

    // Helpers de formato a 48 columnas
    function posSep() { return '-'.repeat(POS_COLS) + '\n'; }

    function posFila(izq, der) {
      izq = posPlain(izq); der = posPlain(der);
      const espacio = POS_COLS - izq.length - der.length;
      if (espacio < 1) {
        izq = izq.slice(0, Math.max(0, POS_COLS - der.length - 1));
        return izq + ' ' + der + '\n';
      }
      return izq + ' '.repeat(espacio) + der + '\n';
    }

    function posWrap(texto) {
      texto = posPlain(texto);
      let out = '';
      while (texto.length > POS_COLS) {
        out += texto.slice(0, POS_COLS) + '\n';
        texto = texto.slice(POS_COLS);
      }
      return out + texto + '\n';
    }

    // Dirección y teléfono del encabezado del ticket según el punto de venta
    // del equipo (puntoVenta.js). Sin punto conocido, queda Munro.
    const DATOS_LOCAL = {
      '1': { direccion: 'Vélez Sársfield 4127, Munro', tel: 'Tel. 11 2189-1006' },
      '2': { direccion: 'Av San Martín 2724, Caseros', tel: 'Tel. 11 2403-8349' }
    };
    function datosLocal() {
      const id = window.PuntoVenta ? PuntoVenta.actual() : null;
      return DATOS_LOCAL[id] || DATOS_LOCAL['1'];
    }

    // Comandos ESC-POS como bytes hex / texto plano (formato que entiende QZ)
    const escCmd = (hex) => ({ type: 'raw', format: 'hex', data: hex });
    const escTxt = (s) => ({ type: 'raw', format: 'plain', data: s });

    // Construye el documento ESC-POS completo del recibo.
    // conLogo=false omite la imagen (el logo es lo único raster; si la
    // impresora/QZ no lo puede procesar, igual sale todo el texto nativo).
    // Partes de un pago Parcial para el ticket ([{ medio, monto }], lo guarda
    // ingresoPedidoV2.js en pagos.desglose). Vacío en los demás pagos.
    function partesParcialTicket(pagos) {
      const nombres = { Debito: 'Débito', Credito: 'Crédito' };
      if (pagos.medioPago !== 'Parcial' || !Array.isArray(pagos.desglose)) return [];
      return pagos.desglose.map(p => ({ medio: nombres[p.medio] || p.medio, monto: p.monto }));
    }

    function construirESCPOS(pedido, conLogo, id) {
      const cliente = pedido.cliente || {};
      const nombre = cliente.nombre || '';
      const telefono = cliente.telefono || '';
      const pagos = pedido.pagos || {};
      const medioPago = pagos.medioPago || '';

      const parseNum = (val) => {
        if (val === null || val === undefined || val === '') return NaN;
        if (typeof val === 'number') return val;
        const clean = String(val).replace(/[^\d,.-]/g, '');
        return parseFloat(clean.replace(/\./g, '').replace(',', '.'));
      };
      const soloEntero = (val) => {
        if (val === null || val === undefined || val === '') return '';
        const n = parseNum(val);
        if (isNaN(n)) return String(val);
        return Math.round(n).toLocaleString('es-AR', { maximumFractionDigits: 0 });
      };
      const ultimos5BC = (cb) => {
        if (!cb) return '';
        return String(cb).split(',').map(s => s.replace(/\D/g, '').slice(-5)).filter(Boolean).join(' ');
      };

      const data = [];
      data.push(escCmd('1B40'));   // ESC @  -> reset
      data.push(escCmd('1B7400')); // ESC t 0 -> code page PC437 (Page0)
      data.push(escCmd('1B5200')); // ESC R 0 -> juego de caracteres USA

      // Encabezado centrado
      data.push(escCmd('1B6101')); // centrar
      if (conLogo) {
        // Logo: única parte raster. Si QZ/impresora no lo procesa, se
        // reintenta sin logo (ver imprimirReciboESCPOS) y el texto igual sale.
        try {
          const logoUrl = new URL('logo.png', window.location.href).href;
          data.push({ type: 'raw', format: 'image', flavor: 'file', data: logoUrl,
                      options: { language: 'ESCPOS', dotDensity: 'double' } });
          data.push(escTxt('\n'));
        } catch (e) { /* sin logo, el ticket igual sale */ }
      } else {
        // Sin logo: nombre del local como texto nativo (doble alto/ancho)
        data.push(escCmd('1D2111')); // GS ! 0x11 -> doble alto y ancho
        data.push(escTxt('HOMEPOINT\n'));
        data.push(escCmd('1D2100')); // GS ! 0x00 -> tamaño normal
      }
      data.push(escTxt('\n'));
      const local = datosLocal();
      data.push(escTxt(posPlain(local.direccion) + '\n'));
      data.push(escTxt(local.tel + '\n'));
      data.push(escTxt('\n')); // línea en blanco antes del título
      data.push(escCmd('1B4501')); // negrita on
      data.push(escTxt('PRESUPUESTO\n'));
      data.push(escCmd('1B4500')); // negrita off
      data.push(escTxt(posPlain(new Date(pedido.timestamp).toLocaleString('es-AR', { hour12: false })) + '\n'));

      // Cuerpo alineado a la izquierda
      data.push(escCmd('1B6100'));
      data.push(escTxt(posSep()));
      // Encabezado de la operación: un cambio no es una venta y el ticket tiene que decirlo.
      // Mismo formato que el ticket de la caja (ingresoPedidoV2.js).
      const cambio = datosCambioTicket(pedido);
      if (cambio.esCambio) {
        data.push(escCmd('1B4501'));
        data.push(escTxt(posWrap('*** CAMBIO / DEVOLUCION ***')));
        data.push(escCmd('1B4500'));
        if (cambio.pedidosOrigen.length) {
          data.push(escTxt(posWrap('Ref. ticket: ' + cambio.pedidosOrigen.map(idCortoPedido).join(', '))));
        }
        data.push(escTxt(posSep()));
      }
      data.push(escTxt(posWrap('Nombre: ' + nombre)));
      data.push(escTxt(posWrap('Telefono: ' + telefono)));
      data.push(escTxt(posSep()));

      if (pedido.items && Array.isArray(pedido.items)) {
        pedido.items.forEach(it => {
          const cant = it.cantidad || 0;
          const vU = it.valorU || 0;
          const tipo = it.tipoLinea || 'VENTA';
          const bc = ultimos5BC(it.codigoBarras);
          const prefijo = tipo === 'DEVOLUCION' ? '(-) ' : tipo === 'GARANTIA' ? '(G) ' : '';
          const importe = tipo === 'GARANTIA' ? 'SIN CARGO' : soloEntero(totalLineaTicket(it));
          data.push(escCmd('1B4501'));
          data.push(escTxt(posWrap(prefijo + (it.oferta ? '[OFERTA] ' : '') + (it.nombre || '').toUpperCase())));
          data.push(escCmd('1B4500'));
          data.push(escTxt(posFila(cant + ' x ' + soloEntero(vU), importe)));
          data.push(escTxt(posWrap('COD.' + (it.codigo || '') + (bc ? ' - ' + bc : ''))));
        });
      }

      data.push(escTxt(posSep()));
      data.push(escTxt(posFila('Subtotal', soloEntero(pagos.subtotal))));
      data.push(escTxt(posFila('Medio de Pago', medioPago)));
      partesParcialTicket(pagos).forEach(p => data.push(escTxt(posFila('  ' + p.medio, soloEntero(p.monto)))));
      if (parseNum(pagos.recargo)) data.push(escTxt(posFila('Recargo', soloEntero(pagos.recargo))));
      if (parseNum(pagos.descuento)) data.push(escTxt(posFila('Descuento', soloEntero(pagos.descuento))));
      if (parseNum(pagos.envio)) data.push(escTxt(posFila('Costo de Envio', soloEntero(pagos.envio))));
      data.push(escCmd('1B4501'));
      data.push(escTxt(posFila(rotuloTotalTicket(cambio.esCambio, parseNum(pagos.totalFinal)), '$ ' + soloEntero(pagos.totalFinal))));
      data.push(escCmd('1B4500'));

      data.push(escTxt(posSep()));
      data.push(escCmd('1B6101')); // centrar leyenda
      data.push(escCmd('1B4501'));
      data.push(escTxt(posWrap('- DOCUMENTO NO VALIDO COMO FACTURA -')));
      data.push(escCmd('1B4500'));

      // Vendedor + ID de pedido (ver codigoTicket), discreto y centrado al pie del ticket
      if (id) {
        data.push(escTxt('\n'));
        data.push(escTxt(posWrap(codigoTicket(id, pedido.vendedor))));
      }

      data.push(escTxt('\n\n\n'));
      data.push(escCmd('1D564203')); // GS V 66 3 -> avanza y corta (parcial)
      return data;
    }

    // QZ Tray — certificado propio (importar C:\Users\alero\.claude\qz-cert.pem en Site Manager para eliminar el diálogo).
    let qzConfigurado = false;
    function configurarQZ() {
      if (qzConfigurado || typeof qz === 'undefined') return;
      const QZ_CERT = `-----BEGIN CERTIFICATE-----
MIIDXTCCAkWgAwIBAgIUPMCoqhpYQ4z55zCYiyngpH47VAwwDQYJKoZIhvcNAQEL
BQAwPjELMAkGA1UEBhMCQVIxEjAQBgNVBAoMCUhvbWVQb2ludDEbMBkGA1UEAwwS
SG9tZVBvaW50IEFkbWluIFFaMB4XDTI2MDUxOTE2NTAxOFoXDTM2MDUxNjE2NTAx
OFowPjELMAkGA1UEBhMCQVIxEjAQBgNVBAoMCUhvbWVQb2ludDEbMBkGA1UEAwwS
SG9tZVBvaW50IEFkbWluIFFaMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC
AQEA0G3Pek2EDxsUuyRoqYttHqkmudOhJ56FrUqqdks01dB52+kfoElM995N4Xqm
GkBTkPLV30lUkEF1W5xKdCe3DcTp0qcZpIDf2468SKlvyi4WI9ji8rIBB4b/jN6l
ECKUooi4iEeihKQ2WY2o7d7vhD52ITvJ9rKXJ1TWe9yyaW2sz3b7DfGKqZv+VwWY
bQfZwLtymkGOi0IIplHwWmRoQdrl3rXE8tOIeB7Br15vKbIoXGwkV6W4rVmg+ngA
M0BYqmcg08hRXZqUZ1nmyNsRrXijTv6D8qLvefO7D3eqIKXs0okmacGWZzfGLGnD
YlEXTAVnMNmolKaRSVNVbF230wIDAQABo1MwUTAdBgNVHQ4EFgQUJbmYNOzALjUF
zMY93JIwa2M6bi8wHwYDVR0jBBgwFoAUJbmYNOzALjUFzMY93JIwa2M6bi8wDwYD
VR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAYO72+pxaqZifKkimB0tw
mvKuqEfOOiXBawh7xBlLaTvHDaVH6v6ABqj7S73vSRBiD00oFKf5FQ42I+O1bUoN
QYdIsxA2Q8ka7HaxMTB5v4ZBvbyXWLrRIavwY5XI2JWzArvZ8oTKB/gHF5lo9yDI
nfvKQ9SL9y+GfwHOGkmUaw2ViScT17KdMJzSWoE37Qasp50Du+boRdmOgL0fN4nL
zRY73MMEek1ny+DkbJ2OR7vmF2FSHaPqJzZb+UCINC3Pbf5KxqUPn+K2CEfT53hW
3ALNhGIFw9E7pN6IE5LEdNkZCwpZRDksRo3UeBVcowsdmKzZ7Uwbe1dzxygzaLxX
tw==
-----END CERTIFICATE-----`;
      const QZ_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDQbc96TYQPGxS7
JGipi20eqSa506EnnoWtSqp2SzTV0Hnb6R+gSUz33k3heqYaQFOQ8tXfSVSQQXVb
nEp0J7cNxOnSpxmkgN/bjrxIqW/KLhYj2OLysgEHhv+M3qUQIpSiiLiIR6KEpDZZ
jajt3u+EPnYhO8n2spcnVNZ73LJpbazPdvsN8Yqpm/5XBZhtB9nAu3KaQY6LQgim
UfBaZGhB2uXetcTy04h4HsGvXm8psihcbCRXpbitWaD6eAAzQFiqZyDTyFFdmpRn
WebI2xGteKNO/oPyou9587sPd6ogpezSiSZpwZZnN8YsacNiURdMBWcw2aiUppFJ
U1VsXbfTAgMBAAECggEACsutQ+3w6aFi9QCBRUrZ940WWuipv7YXwW6NHrxte6el
MC1GfJRfXrVOfl/Oa6yqR2c0ibCwJxqk2/5f4t1Nv3JUFBugmeMs9R/TA8Z26ldx
wSCSPLTYlc25vc+oaAoKfdKsEC75rXod8IyEU/HIoSZlEvqYTuVYK+ragybevNQf
69UNrSovGjHuwDj3+tyZh0V7/Tp9Ch3iDRxFEZeqXtH0C8g4SxR0pTafyAIasyhV
q6Y2ETEJWMVNUIIyrqtvWIQsewV6ykwUns09Qi6mFbBtz8uCLPsSyV7FccpOuWEk
evL37yDL6HwdzA/xDnBST+eZeaRqBkB9rZs4W0kjpQKBgQD7fBZdudKO1/63AND4
0DeVW/g3XZ6JiqBNFTtY1Q3pZRKbJhS+fSrZdReI7/7SZg9Tpgp9L6ih0aGe/Xqm
Utz2SHQEk9D5nr8aTmn6E/YK956XuW1h6OGAdvxYfnnJibMIzT6yVVDYlFY1olj/
VzXsmT0NM1JO/T4MCCfAKicEfwKBgQDUK9LU5NE/SaLwXslUK+jccTSP6cGUn+D0
2IVTsccrh1lnD1ZlMoUR+5RTXAV5cyBzDL3ogvhpHTTaS8LGrJsw6c9wUvlbAVis
hZ9WhXcC/U62ww5wZXFb+ShrYqrOLIv1Ul62Ixdoi2wofUOzT13tyGVgfuAtdeJ5
QY4US/FSrQKBgQCKNi5MoH26B7dzeD1hIX4K1hrawtcInGlxM8QEFEOrC+Nn5Uvt
TPkpvhKLLesMUw8FV/HXz0OMe5upt4Gau1u49yTcBykIp1g76vCPgjzs1h4RINWe
w9B7O+l/8TKZstX0dmiIth7SiOPAYlMrMhDu0WEeSiBoTQG2txyxnfkHnQKBgHP9
kUD55rrmksE90GrHpoH9EXMro7yQuvaf+CONKQlO8T06UUz5lW4DT09TG1sN6Ut8
R8X487zjTqWYjV73tc/DwrfxZIiv775BPp6aUDm+KW4YrKgdjR9u0v4B7sbP66Ot
6EFCZeWtcu+fq4c3eG4qA+IA+qVfsPQBNp859S/xAoGBALKK0Wx/OHaWPrAaThP0
swiTwxojtYcW2WoyuWXzJClYn1id6V+kpFuDiLDJjg6ngdeXvZ9BHRY8J/eWe1JE
0YPZcP39H64LvTr+s65TtMrhCs5eNKd5hiGAB0T5Ctardy4f5liqQ8EqNa7YzcR/
8xJFkCasp5SwyHnKysUl8ViY
-----END PRIVATE KEY-----`;
      qz.security.setCertificatePromise((resolve) => resolve(QZ_CERT));
      qz.security.setSignatureAlgorithm('SHA512');
      qz.security.setSignaturePromise(function(toSign) {
        return function(resolve, reject) {
          const pem = QZ_KEY.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
          const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
          crypto.subtle.importKey('pkcs8', der.buffer,
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' }, false, ['sign'])
            .then(function(key) {
              return crypto.subtle.sign('RSASSA-PKCS1-v1_5', key,
                new TextEncoder().encode(toSign));
            })
            .then(function(sig) {
              const bytes = new Uint8Array(sig);
              let str = '';
              for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
              resolve(btoa(str));
            })
            .catch(reject);
        };
      });
      qzConfigurado = true;
    }

    async function conectarQZ() {
      if (typeof qz === 'undefined') throw new Error('La librería de QZ Tray no se cargó');
      configurarQZ();
      if (qz.websocket.isActive()) return;
      await qz.websocket.connect();
    }

    async function seleccionarImpresoraPOS() {
      if (POS_PRINTER_NAME) return POS_PRINTER_NAME;
      let lista = await qz.printers.find();
      if (!Array.isArray(lista)) lista = [lista];
      const m = lista.find(n => /3n[\s-]?star|rpt[\s-]?008|pos[\s-]?80|thermal|ticket/i.test(n));
      if (m) return m;
      return await qz.printers.getDefault();
    }

    async function imprimirReciboESCPOS(pedido, id) {
      await conectarQZ();
      const printerName = await seleccionarImpresoraPOS();
      if (!printerName) throw new Error('No se encontró ninguna impresora');
      const config = qz.configs.create(printerName, { encoding: 'CP437' });
      try {
        // Intento 1: con logo (imagen raster)
        await qz.print(config, construirESCPOS(pedido, true, id));
      } catch (eLogo) {
        // Intento 2: sin logo (solo texto nativo). Si esto también falla,
        // se propaga el error y el llamador ofrece el respaldo HTML.
        console.warn('Print con logo falló, reintentando sin logo:', eLogo);
        await qz.print(config, construirESCPOS(pedido, false, id));
      }
    }

    // Código QR centrado, con los comandos propios de la impresora. Lo usa el
    // ticket de la factura (facturaCaja.js).
    function escQR(texto) {
      const hex2 = n => n.toString(16).padStart(2, '0').toUpperCase();
      const bytes = Array.from(new TextEncoder().encode(texto));
      const largo = bytes.length + 3;
      return [
        escCmd('1B6101'),
        escCmd('1D286B040031413200'),       // modelo 2
        escCmd('1D286B0300314305'),         // tamaño del punto: 5
        escCmd('1D286B0300314531'),         // corrección de errores M
        escCmd('1D286B' + hex2(largo % 256) + hex2(largo >> 8) + '315030' + bytes.map(hex2).join('')),
        escCmd('1D286B0300315130'),         // imprimir
        escTxt('\n')
      ];
    }

    // Ticket de texto simple en la térmica: el comprobante del cierre de turno
    // (cajaTurno.js), con el mismo camino ESC-POS que el ticket del pedido.
    // lineas: [{ texto | fila: [izq, der] | sep | qr, negrita?, centrado?, grande? }]
    window.imprimirTicketPOS = async function(lineas) {
      await conectarQZ();
      const impresora = await seleccionarImpresoraPOS();
      if (!impresora) throw new Error('No se encontró ninguna impresora');
      const data = [escCmd('1B40'), escCmd('1B7400'), escCmd('1B5200')];
      lineas.forEach(l => {
        if (l.qr) { data.push(...escQR(l.qr)); return; }
        data.push(escCmd(l.centrado ? '1B6101' : '1B6100'));
        if (l.negrita) data.push(escCmd('1B4501'));
        if (l.grande) data.push(escCmd('1D2111'));   // doble ancho y alto
        if (l.sep) data.push(escTxt(posSep()));
        else if (l.fila) data.push(escTxt(posFila(l.fila[0], l.fila[1])));
        else data.push(escTxt(posWrap(l.texto || '')));
        if (l.grande) data.push(escCmd('1D2100'));
        if (l.negrita) data.push(escCmd('1B4500'));
      });
      data.push(escCmd('1B6100'));
      data.push(escTxt('\n\n\n'));
      data.push(escCmd('1D564203')); // avanza y corta
      await qz.print(qz.configs.create(impresora, { encoding: 'CP437' }), data);
    };

    async function imprimirPedido(id) {
      regHistorial(`Reimprimió el ticket ${idCortoPedido(id)}`);
      // Caja: imprimir el ticket de una venta en efectivo por cobrar la da por cobrada; si se editó y quedó una diferencia, la suma o la resta.
      cobradoAutomatico(id);
      // Usar caché local: el pedido ya fue descargado, no se hace otro fetch a Firebase
      const pedido = pedidosCache[id];
      if (!pedido) {
        alert('Pedido no encontrado');
        return;
      }
      try {
        // Camino principal: modo texto ESC-POS con la fuente nativa FONTA
        await imprimirReciboESCPOS(pedido, id);
      } catch (e) {
        // El fallback NO es silencioso: mostramos el motivo real para poder
        // diagnosticar por qué no entró el modo ESC-POS.
        console.error('Fallo impresión ESC-POS:', e);
        let motivo = (e && e.message) ? e.message : String(e);
        if (typeof qz === 'undefined') {
          motivo = 'La librería de QZ Tray no se cargó (¿sin internet o CDN bloqueado?).';
        } else if (!qz.websocket.isActive()) {
          motivo = 'No se pudo conectar con QZ Tray. Verificá que QZ Tray esté instalado y CORRIENDO (ícono en la bandeja del sistema).\n\nDetalle técnico: ' + motivo;
        }
        const usarHTML = confirm(
          'No se pudo imprimir en modo ESC-POS (fuente nativa).\n\n' +
          motivo + '\n\n' +
          '¿Querés imprimir con el método HTML de respaldo (menos nítido)?'
        );
        if (usarHTML) generarReciboYImprimir(pedido, id);
      }
    }
    
    // Código del pie del ticket: iniciales del vendedor + ID corto, ej. "SA - HVO45923".
    // Mismo formato que ingresoPedidoV2.js. Sin vendedor queda sólo el ID. Sin
    // tildes: la impresora térmica usa CP437.
    function codigoTicket(id, vendedor) {
      if (!id) return '';
      const corto = String(id).slice(-8).toUpperCase();
      const ini = String(vendedor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
      return ini ? ini + ' - ' + corto : corto;
    }

    // === TICKET DE CAMBIO / DEVOLUCIÓN ===
    // Mismo criterio que ingresoPedidoV2.js: cada línea guarda su tipo en tipoLinea
    // (VENTA / DEVOLUCION / GARANTIA) y valorU siempre en positivo. Los pedidos
    // históricos no tienen tipoLinea: la ausencia se interpreta como VENTA.
    function esLineaCambioTicket(it) {
      return !!it && !!it.tipoLinea && it.tipoLinea !== 'VENTA';
    }

    // DEVOLUCION resta (signo -1), GARANTIA no aporta importe (signo 0).
    function totalLineaTicket(it) {
      const signo = (!it || !it.tipoLinea || it.tipoLinea === 'VENTA') ? 1
        : it.tipoLinea === 'DEVOLUCION' ? -1 : 0;
      return signo * (parseInt(it && it.cantidad, 10) || 0) * (parseInt(it && it.valorU, 10) || 0);
    }

    // Etiqueta corta del pedido de origen: el mismo fragmento del pie de su ticket.
    function idCortoPedido(id) {
      return id ? String(id).slice(-8).toUpperCase() : '';
    }

    function datosCambioTicket(pedido) {
      const items = Array.isArray(pedido.items) ? pedido.items : [];
      const lineas = items.filter(esLineaCambioTicket);
      return {
        esCambio: lineas.length > 0 || pedido.tipoOperacion === 'CAMBIO',
        pedidosOrigen: [...new Set(lineas.map(it => it.pedidoOrigenId).filter(Boolean))]
      };
    }

    // Rótulo del importe final según el signo de la operación.
    function rotuloTotalTicket(esCambio, total) {
      if (!esCambio) return 'TOTAL';
      if (total > 0) return 'DIFERENCIA';
      if (total < 0) return 'A DEVOLVER';
      return 'SIN CARGO';
    }

    function generarReciboYImprimir(pedido, id) {
      // Obtener datos del pedido
      const cliente = pedido.cliente || {};
      const nombre = cliente.nombre || '';
      const telefono = cliente.telefono || '';
      const pagos = pedido.pagos || {};
      const medioPago = pagos.medioPago || '';
      const subtotal = pagos.subtotal;
      const recargo = pagos.recargo;
      const descuento = pagos.descuento;
      const envio = pagos.envio;
      const totalFinal = pagos.totalFinal;

      // Helper: parsea cualquier valor a número (soporta formato es-AR)
      const parseNum = (val) => {
        if (val === null || val === undefined || val === '') return NaN;
        if (typeof val === 'number') return val;
        const clean = String(val).replace(/[^\d,.-]/g, '');
        // Formato es-AR: '.' separador de miles, ',' decimal
        return parseFloat(clean.replace(/\./g, '').replace(',', '.'));
      };

      // Helper: convierte cualquier valor a entero formateado es-AR (sin decimales)
      const soloEntero = (val) => {
        if (val === null || val === undefined || val === '') return '';
        const n = parseNum(val);
        if (isNaN(n)) return String(val);
        return Math.round(n).toLocaleString('es-AR', { maximumFractionDigits: 0 });
      };

      // Helper: últimos 5 dígitos de cada código de barras asignado
      const ultimos5BC = (cb) => {
        if (!cb) return '';
        return String(cb)
          .split(',')
          .map(s => s.replace(/\D/g, '').slice(-5))
          .filter(Boolean)
          .join(' ');
      };

      // Helper: normaliza texto para la impresora POS 3nStar RPT008.
      // Su code page por defecto es Page0 (PC437 Std.Europe), que NO incluye
      // á é í ó ú ñ ü ¿ ¡. Sin esta normalización los acentos saldrían como
      // caracteres basura en el ticket. Se descomponen los diacríticos (NFD),
      // se eliminan las marcas combinantes y se descarta cualquier byte no ASCII.
      const posText = (val) => {
        if (val === null || val === undefined) return '';
        return String(val)
          .normalize('NFD')
          .replace(/[̀-ͯ]/g, '')
          .replace(/¿|¡/g, '')
          .replace(/[^\x00-\x7F]/g, '');
      };

      const cambio = datosCambioTicket(pedido);

      // Items en formato ticket
      let itemsHtml = '';
      if (pedido.items && Array.isArray(pedido.items)) {
        pedido.items.forEach(it => {
          const cant = it.cantidad || 0;
          const vU = it.valorU || 0;
          const tipo = it.tipoLinea || 'VENTA';
          const bc = ultimos5BC(it.codigoBarras);
          const prefijo = tipo === 'DEVOLUCION' ? '(-) ' : tipo === 'GARANTIA' ? '(G) ' : '';
          const importe = tipo === 'GARANTIA' ? 'SIN CARGO' : soloEntero(totalLineaTicket(it));
          itemsHtml += `
            <div class="item">
              <div class="item-nombre">${prefijo}${it.oferta ? '[OFERTA] ' : ''}${(it.nombre || '').toUpperCase()}</div>
              <div class="item-linea">
                <span>${cant} x ${soloEntero(vU)}</span>
                <span>${importe}</span>
              </div>
              <div class="item-cod">COD.${it.codigo || ''}${bc ? ' - ' + bc : ''}</div>
            </div>`;
        });
      }
      // Recibo HTML (formato ticket, ancho máx 8cm)
      const reciboHtml = `
        <html>
        <head>
          <title>Orden de Pedido</title>
          <style>
            /* 3nStar RPT008: ancho de papel 80mm, área imprimible 72mm (ver selftest).
               El cuadro se limita a 72mm para que nada se recorte ni se reescale. */
            @page { size: 80mm auto; margin: 0; }
            html, body { margin: 0; padding: 0; }
            /* Tamaño de fuente único para todo el ticket: la variación de
               tamaños se elimina; solo se conserva negrita para jerarquía. */
            body { font-family: 'Courier New', Courier, monospace; font-size: 12px; line-height: 1.35; color: #000; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .recibo-box { width: 72mm; max-width: 72mm; margin: 0 auto; padding: 6px 4px; background: #fff; box-sizing: border-box; }
            .logo { display: block; margin: 0 auto 6px auto; max-width: 60mm; max-height: 22mm; object-fit: contain; }
            .local { text-align: center; }
            .titulo { text-align: center; font-weight: bold; margin: 1.4em 0 4px 0; }
            .fecha { text-align: center; margin-bottom: 6px; }
            .datos { }
            .sep { border: none; border-top: 1px dashed #000; margin: 6px 0; }
            .item { margin-bottom: 6px; }
            .item-nombre { font-weight: bold; word-break: break-word; }
            .item-linea { display: flex; justify-content: space-between; }
            .item-cod { color: #000; }
            .tot { padding: 2px 2px; }
            .tot-fila { display: flex; justify-content: space-between; padding: 1px 0; }
            .tot-final { font-weight: bold; }
            .legend { text-align: center; font-weight: bold; margin-top: 12px; }
            .pedido-id { text-align: center; margin-top: 10px; font-size: 9px; color: #555; }
            @media print { button { display: none !important; } }
          </style>
        </head>
        <body>
          <div class='recibo-box'>
            <img src="logo.png" alt="Logo" class="logo">
            <div class="local">${datosLocal().direccion}</div>
            <div class="local">${datosLocal().tel}</div>
            <div class="titulo">${cambio.esCambio ? '*** CAMBIO / DEVOLUCION ***' : 'PRESUPUESTO'}</div>
            <div class="fecha">${new Date(pedido.timestamp).toLocaleString('es-AR', { hour12: false })}</div>
            <hr class="sep">
            <div class="datos">
              ${cambio.esCambio && cambio.pedidosOrigen.length ? `<div>Ref. ticket: ${cambio.pedidosOrigen.map(idCortoPedido).join(', ')}</div>` : ''}
              <div>Nombre: ${nombre}</div>
              <div>Telefono: ${telefono}</div>
            </div>
            <hr class="sep">
            ${itemsHtml}
            <hr class="sep">
            <div class="tot">
              <div class="tot-fila"><span>Subtotal</span><span>${soloEntero(subtotal)}</span></div>
              <div class="tot-fila"><span>Medio de Pago</span><span>${medioPago}</span></div>
              ${partesParcialTicket(pagos).map(p => `<div class="tot-fila"><span>&nbsp;&nbsp;${p.medio}</span><span>${soloEntero(p.monto)}</span></div>`).join('')}
              ${parseNum(recargo) ? `<div class="tot-fila"><span>Recargo</span><span>${soloEntero(recargo)}</span></div>` : ''}
              ${parseNum(descuento) ? `<div class="tot-fila"><span>Descuento</span><span>${soloEntero(descuento)}</span></div>` : ''}
              ${parseNum(envio) ? `<div class="tot-fila"><span>Costo de Envío</span><span>${soloEntero(envio)}</span></div>` : ''}
              <div class="tot-fila tot-final"><span>${rotuloTotalTicket(cambio.esCambio, parseNum(totalFinal))}</span><span>$ ${soloEntero(totalFinal)}</span></div>
            </div>
            <hr class="sep">
            <div class="legend">- DOCUMENTO NO VALIDO COMO FACTURA -</div>
            ${id ? `<div class="pedido-id">${codigoTicket(id, pedido.vendedor)}</div>` : ''}
          </div>
          <script>window.onload = function(){ window.print(); }<\/script>
        </body>
        </html>
      `;

      // Abrir ventana e imprimir.
      // Una única pasada por posText() normaliza TODO el ticket (texto fijo y
      // dinámico) a ASCII/PC437, el code page por defecto de la 3nStar RPT008.
      const w = window.open('', '_blank', 'width=600,height=800');
      w.document.write(posText(reciboHtml));
      w.document.close();
    }
    
    // === ACTUALIZACIÓN DE STOCK EN TIEMPO REAL ===
    /**
     * Actualiza el stock de un artículo usando transacciones de Firebase para garantizar atomicidad.
     * @param {string} codigo - Código del artículo
     * @param {string} nombre - Nombre del artículo
     * @param {number} cantidad - Cantidad a modificar
     * @param {string} tipo - Tipo de movimiento: 'ENTRADA', 'SALIDA', 'RETIRO'
     */
    async function actualizarStock(codigo, nombre, cantidad, tipo) {
      if (!codigo || !nombre || !cantidad) return;
      
      const stockRef = db.ref('stock/' + codigo);
      
      try {
        await stockRef.transaction(function(currentData) {
          // Si no existe data previa, crear objeto base
          if (currentData === null) {
            currentData = {
              nombre: nombre,
              stockActual: 0
            };
          }
          
          let stockActual = currentData.stockActual || 0;
          
          // Calcular nuevo stock según tipo de movimiento
          if (tipo === 'ENTRADA') {
            stockActual += cantidad;
          } else if (tipo === 'SALIDA' || tipo === 'RETIRO') {
            stockActual -= cantidad;
          }
          
          // Stock mínimo es 0
          stockActual = Math.max(0, stockActual);
          
          // Preservar todos los campos existentes y solo actualizar stockActual
          return {
            ...currentData,
            nombre: nombre,
            stockActual: stockActual
          };
        });
      } catch (error) {
        console.error('Error actualizando stock:', error, { codigo, nombre, cantidad, tipo });
      }
    }
    
    async function cancelarPedido(id) {
      // prompt() no existe en la app de caja (Electron lo ignora y devuelve null, por eso
      // el botón "no respondía"): la contraseña se pide con un modal propio.
      const clave = await pedirClaveCancelacion();
      if (clave === null) return;
      if (clave !== '2574') { regHistorial(`Quiso cancelar el pedido ${idCortoPedido(id)}: contraseña incorrecta`); alert('Contraseña incorrecta'); return; }
      // Factura (facturaCaja.js): cancelar el pedido no la anula.
      const factura = (pedidosCache[id] || {}).factura;
      if (factura && !factura.prueba && ['facturada', 'incierta', 'emitiendo'].includes(factura.estado) &&
          !confirm(factura.estado === 'facturada'
            ? `Este pedido tiene la Factura ${factura.letra} ${factura.nro}.\n\nCancelar el pedido NO anula la factura: después hay que hacer la nota de crédito en el Facturador de ${factura.pc || 'la PC que la emitió'}.\n\n¿Continuar?`
            : 'La factura de este pedido todavía no está confirmada por ARCA: conviene esperar.\n\n¿Cancelar el pedido igual?')) return;
      if (!confirm('¿Seguro que desea cancelar este pedido? Esta acción es IRREVERSIBLE y el pedido no podrá ser modificado ni reactivado.')) return;

      try {
        // Primero obtener los movimientos antes de eliminarlos
        const movimientosSnap = await db.ref('movimientos').orderByChild('pedidoId').equalTo(id).once('value');
        const movimientos = movimientosSnap.val() || {};

        // Revertir cada movimiento en stock/: la SALIDA vuelve a entrar y la ENTRADA
        // de una devolución (pedido de cambio) vuelve a salir.
        for (const mov of Object.values(movimientos)) {
          if (!mov || !mov.codigo || !mov.nombre || !mov.cantidad) continue;
          if (mov.tipo === 'SALIDA') await actualizarStock(mov.codigo, mov.nombre, mov.cantidad, 'ENTRADA');
          else if (mov.tipo === 'ENTRADA') await actualizarStock(mov.codigo, mov.nombre, mov.cantidad, 'SALIDA');
        }

        // Una sola escritura: borra los movimientos, marca el pedido como cancelado y,
        // si era un cambio, suelta la retro-referencia que dejó en cada pedido de origen
        // (sin esto esas unidades seguirían figurando como devueltas). Mismo criterio
        // que la caja al abrir un pedido cancelado (ingresoPedidoV2.js).
        const updates = {};
        Object.keys(movimientos).forEach(key => {
          updates['movimientos/' + key] = null;
        });
        let pedido = pedidosCache[id];
        if (!pedido) pedido = (await db.ref('pedidos/' + id).once('value')).val() || {};
        const origenes = [...new Set((pedido.items || [])
          .map(it => it && it.pedidoOrigenId).filter(o => o && o !== id))];
        origenes.forEach(origenId => {
          updates[`pedidos/${origenId}/devoluciones/${id}`] = null;
        });
        // Caja (cajaTurno.js): si esperaba ser cobrado, sale de "Por cobrar"; si ya
        // se cobró en efectivo, queda una ficha "Pedido cancelado" para que la
        // caja registre que devolvió la plata (reemplaza cualquier ficha previa).
        const cobroCaja = pedido.cobro || {};
        const efectivoCobrado = Math.round(Number(cobroCaja.efectivo) || 0);
        if (cobroCaja.pendiente) {
          updates[`cajaPendientes/${id}`] = null;
        } else if (cobroCaja.caja && efectivoCobrado) {
          updates[`cajaPendientes/${id}`] = {
            tipo: 'anulacion',
            efectivo: -efectivoCobrado,
            cliente: String((pedido.cliente && pedido.cliente.nombre) || '').slice(0, 50),
            vendedor: String(pedido.vendedor || '').slice(0, 30),
            ts: Date.now()
          };
        }
        updates[`pedidos/${id}/status`] = 'CANCELADO';
        updates[`pedidos/${id}/locked`] = true;
        updates[`pedidos/${id}/movimientosRegistrados`] = false;
        await db.ref().update(updates);
        const datosCancelado = pedidosCache[id] || pedido || {};
        regHistorial(`✖ CANCELÓ el pedido ${idCortoPedido(id)} · Cliente ${(datosCancelado.cliente && datosCancelado.cliente.nombre) || '—'} · ` +
          `Total ${(datosCancelado.pagos && datosCancelado.pagos.totalFinal) || '—'} · stock restaurado`);

        alert('Pedido cancelado. Ya no podrá ser modificado. Los movimientos asociados han sido eliminados y el stock ha sido restaurado.');
      } catch (e) {
        console.error('Error al cancelar pedido:', e);
        regHistorial(`Error al cancelar el pedido ${idCortoPedido(id)}: ${(e && e.message) || e}`);
        alert('Error al cancelar o eliminar movimientos');
      }
    }
