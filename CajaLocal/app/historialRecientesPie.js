// historialRecientesPie.js — modales del Historial (alias, pago parcial,
// calculadora y cancelación). Va al final del <body>, después de su markup.
// Lo cargan historialRecientes.html e historialTablet.html.

    // Lista de alias: abrir con clic, filtrar al escribir, navegar y borrar con teclado
    (function() {
      const input = document.getElementById('waAliasInput');
      const ul = document.getElementById('waAliasLista');

      input.addEventListener('click', () => {
        if (aliasListaAbierta) cerrarListaAlias(); else abrirListaAlias(true);
      });
      input.addEventListener('input', () => {
        // Lo escribió el cajero: ya no se vuelve a precargar el alias del día
        input.dataset.precargar = '0';
        abrirListaAlias(false);
        actualizarEtiquetaAliasDelDia();
      });
      input.addEventListener('blur', () => cerrarListaAlias());
      // Evita que el clic en la lista saque el foco del input (y la cierre)
      ul.addEventListener('mousedown', e => e.preventDefault());

      // Se escucha en el input, antes que el keydown global del modal,
      // para que Enter/Escape actúen sobre la lista cuando está abierta.
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!aliasListaAbierta) { abrirListaAlias(true); return; }
          if (aliasFiltrados.length === 0) return;
          const paso = e.key === 'ArrowDown' ? 1 : -1;
          aliasMarcado = (aliasMarcado + paso + aliasFiltrados.length) % aliasFiltrados.length;
          marcarItemAlias();
          return;
        }
        if (!aliasListaAbierta || aliasMarcado < 0) {
          if (e.key === 'Escape' && aliasListaAbierta) { e.stopPropagation(); cerrarListaAlias(); }
          return;
        }
        const alias = aliasFiltrados[aliasMarcado];
        if (e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation();
          elegirAlias(alias);
        } else if (e.key === 'Delete') {
          e.preventDefault(); e.stopPropagation();
          eliminarAlias(alias);
          if (aliasFiltrados.length) { aliasMarcado = Math.min(aliasMarcado, aliasFiltrados.length - 1); marcarItemAlias(); }
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          cerrarListaAlias();
        }
      });
    })();

    // Cerrar modal con Escape y enviar con Enter
    document.addEventListener('keydown', function(e) {
      if (document.getElementById('waModal').style.display === 'flex') {
        if (e.key === 'Escape') cerrarModalWhatsapp();
        if (e.key === 'Enter' && document.activeElement.id === 'waAliasInput') enviarWhatsapp();
      }
    });
    // Cerrar modal al hacer clic fuera
    document.getElementById('waModal').addEventListener('click', function(e) {
      if (e.target === this) cerrarModalWhatsapp();
    });

    // Modal de pago parcial: recalcular al cambiar medios o monto, Escape
    // cierra, Enter guarda, clic afuera cierra.
    (function() {
      const overlay = document.getElementById('parcialModal');
      const medio1 = document.getElementById('parcialMedio1');
      const medio2 = document.getElementById('parcialMedio2');
      const monto1 = document.getElementById('parcialMonto1');
      [medio1, medio2].forEach(sel => {
        sel.addEventListener('change', () => {
          // Si los dos quedan iguales, el otro pasa al primer medio distinto
          const otro = sel === medio1 ? medio2 : medio1;
          if (otro.value === sel.value) {
            otro.value = Array.from(otro.options).find(o => o.value !== sel.value).value;
          }
          actualizarModalParcial();
        });
      });
      monto1.addEventListener('input', function() {
        const n = parseInt(this.value.replace(/\D/g, ''), 10) || 0;
        this.value = n ? n.toLocaleString('es-AR') : '';
        actualizarModalParcial();
      });
      document.addEventListener('keydown', e => {
        if (overlay.style.display !== 'flex') return;
        if (e.key === 'Escape') cerrarModalParcial();
        if (e.key === 'Enter' && document.activeElement === monto1) guardarModalParcial();
      });
      overlay.addEventListener('click', e => { if (e.target === overlay) cerrarModalParcial(); });
    })();

    // === CALCULADORA DE COBRO ===
    // Misma mecánica que el modal de ingresoPedidoV2.html, pero el total no se
    // lee de un input del formulario sino del pedido cacheado de la fila.
    (function() {
      const overlay = document.getElementById('calcModal');
      const abonaInput = document.getElementById('calcAbona');
      const vueltoContainer = document.getElementById('calcVueltoContainer');
      const faltaContainer = document.getElementById('calcFaltaContainer');
      const vueltoEl = document.getElementById('calcVuelto');
      const faltaEl = document.getElementById('calcFalta');
      const totalEl = document.getElementById('calcTotal');
      let calcTotalFinal = 0;

      // Dígitos tipeados en el input ($12.500 -> 12500)
      function parseNumber(str) {
        if (!str) return 0;
        return parseInt(String(str).replace(/\D/g, ''), 10) || 0;
      }

      // totalFinal de Firebase puede venir como number o como string es-AR
      function parseTotalPedido(val) {
        if (val === null || val === undefined || val === '') return 0;
        if (typeof val === 'number') return Math.round(val);
        const clean = String(val).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
        const n = parseFloat(clean);
        return isNaN(n) ? 0 : Math.round(n);
      }

      function formatNumber(n) {
        return '$' + Math.round(n).toLocaleString('es-AR').replace(/,/g, '.');
      }

      function formatInputMiles(input) {
        const num = parseNumber(input.value);
        if (num > 0) {
          const pos = input.selectionStart;
          const lenAntes = input.value.length;
          input.value = '$' + num.toLocaleString('es-AR').replace(/,/g, '.');
          const lenDespues = input.value.length;
          input.setSelectionRange(pos + (lenDespues - lenAntes), pos + (lenDespues - lenAntes));
        } else {
          input.value = '';
        }
      }

      function abrirCalcCobro(id) {
        const pedido = pedidosCache[id];
        if (!pedido) { alert('Pedido no encontrado'); return; }
        // Parcial: sólo se cobra en efectivo la parte en efectivo.
        const pagos = pedido.pagos || {};
        const esParcialCalc = slugMedio(pagos.medioPago) === 'parcial';
        calcTotalFinal = esParcialCalc ? efectivoDelPedido(pedido) : parseTotalPedido(pagos.totalFinal);
        document.getElementById('calcTotalLabel').textContent = esParcialCalc ? 'Efectivo a cobrar (Parcial)' : 'Total a cobrar';
        totalEl.textContent = formatNumber(calcTotalFinal);
        abonaInput.value = '';
        vueltoContainer.style.display = 'none';
        faltaContainer.style.display = 'none';
        overlay.style.display = 'flex';
        setTimeout(() => abonaInput.focus(), 100);
      }

      // La calculadora sólo calcula el vuelto: no marca nada como cobrado
      // (eso se hace con el botón $ de la fila o al imprimir el ticket).
      function cerrarCalcCobro() {
        overlay.style.display = 'none';
      }

      function calcularVuelto() {
        formatInputMiles(abonaInput);
        const abona = parseNumber(abonaInput.value);
        if (!abona) {
          vueltoContainer.style.display = 'none';
          faltaContainer.style.display = 'none';
          return;
        }
        const diff = abona - calcTotalFinal;
        if (diff >= 0) {
          vueltoEl.textContent = formatNumber(diff);
          vueltoContainer.style.display = 'block';
          faltaContainer.style.display = 'none';
        } else {
          faltaEl.textContent = formatNumber(Math.abs(diff));
          faltaContainer.style.display = 'block';
          vueltoContainer.style.display = 'none';
        }
      }

      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) cerrarCalcCobro();
      });
      abonaInput.addEventListener('input', calcularVuelto);
      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && overlay.style.display === 'flex') cerrarCalcCobro();
      });

      // Las filas de la tabla se generan con onclick inline: hace falta el global
      window.abrirCalcCobro = abrirCalcCobro;
      window.cerrarCalcCobro = cerrarCalcCobro;
    })();

    // === CONTRASEÑA PARA CANCELAR PEDIDO ===
    // Reemplaza a prompt(), que la app de caja (Electron) no soporta. Devuelve una
    // promesa con el texto ingresado, o null si se cierra sin continuar.
    (function() {
      const overlay = document.getElementById('cancelarModal');
      const form = document.getElementById('cancelarForm');
      const input = document.getElementById('cancelarClave');
      let resolver = null;

      function pedirClaveCancelacion() {
        if (resolver) resolver(null);
        input.value = '';
        overlay.style.display = 'flex';
        setTimeout(() => input.focus(), 100);
        return new Promise(resolve => { resolver = resolve; });
      }

      function cerrarClaveCancelacion(valor) {
        overlay.style.display = 'none';
        const r = resolver;
        resolver = null;
        if (r) r(valor);
      }

      form.addEventListener('submit', function(e) {
        e.preventDefault();
        cerrarClaveCancelacion(input.value);
      });
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) cerrarClaveCancelacion(null);
      });
      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && overlay.style.display === 'flex') cerrarClaveCancelacion(null);
      });

      window.pedirClaveCancelacion = pedirClaveCancelacion;
      window.cerrarClaveCancelacion = cerrarClaveCancelacion;
    })();
