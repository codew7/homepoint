// ingresoTablet.js — capa táctil de la Caja Tablet (ingresoTablet.html).
//
// No guarda nada ni decide nada del pedido: todo eso lo sigue haciendo
// ingresoPedidoV2.js, igual que en la PC. Esta capa sólo maneja los controles
// de la caja original desde botones grandes:
//   · dos pasos (Artículos / Cliente y pago) con el botón "atrás" de Android;
//   · teclado numérico propio para cantidades, precios y montos (el teclado de
//     Android tapa media pantalla y no hace falta para números);
//   · botones − / + y "quitar con dos toques" en cada artículo;
//   · tarjetas de medio de pago que manejan el <select id="medioPago">;
//   · estado del lector Bluetooth, que avisa la app Android (puente.js).
//
// Cada cambio se hace como lo haría una persona en la PC: se escribe el valor
// en el campo original y se disparan sus eventos input/change, así los cálculos,
// los topes de cambios y el registro diario funcionan exactamente igual.
(function () {
  'use strict';

  const $id = (id) => document.getElementById(id);
  const body = document.body;
  const form = $id('orderForm');
  const searchInput = $id('searchInput');
  const searchResults = $id('searchResults');
  const searchQuantity = $id('searchQuantity');
  const addSearchItemBtn = $id('addSearchItemBtn');
  const manualSearchBtn = $id('manualSearchBtn');
  const manualSearchLabel = $id('manualSearchLabel');
  const itemsBody = $id('itemsBody');
  const scanPanel = $id('searchArticulosContainer');
  const medioPago = $id('medioPago');
  const totalFinal = $id('totalFinal');

  if (!form || !searchInput || !itemsBody) return;

  body.dataset.paso = '1';

  function disparar(el, tipo) {
    el.dispatchEvent(new Event(tipo, { bubbles: true }));
  }

  // Escribe un valor en un campo de la caja como si lo hubiera tipeado alguien.
  function escribirEnCampo(input, valor) {
    if (!input) return;
    // El registro de la PC anota "antes → después" leyendo dataset.regAntes,
    // que se guarda al enfocar el campo (focusin).
    if (input.dataset.regAntes === undefined) input.dataset.regAntes = input.value;
    input.value = valor;
    disparar(input, 'input');
    disparar(input, 'change');
  }

  function pesos(n) {
    return Math.round(Number(n) || 0).toLocaleString('es-AR');
  }

  // ====================================================================
  // CAPAS (paso 2, hojas, teclado) y el botón "atrás" de Android
  // ====================================================================
  // Cada capa abierta suma una entrada al historial: el "atrás" de Android
  // (MainActivity → webView.goBack) la cierra en vez de salir de la página.
  const capas = [];

  function abrirCapa(nombre, cerrar) {
    if (capas.some(c => c.nombre === nombre)) return;
    capas.push({ nombre, cerrar });
    try { history.pushState({ tbCapa: nombre }, ''); } catch (e) {}
  }

  function cerrarCapa(nombre) {
    const i = capas.findIndex(c => c.nombre === nombre);
    if (i < 0) return;
    if (i === capas.length - 1) {
      history.back(); // popstate la cierra
    } else {
      const [c] = capas.splice(i, 1);
      c.cerrar();
    }
  }

  // Cierra todas las capas de una vez (pedido ingresado): un solo salto atrás.
  let ignorarPop = false;
  function cerrarTodas() {
    const n = capas.length;
    if (!n) return;
    capas.splice(0).reverse().forEach(c => c.cerrar());
    ignorarPop = true;
    history.go(-n);
  }

  window.addEventListener('popstate', function () {
    if (ignorarPop) { ignorarPop = false; return; }
    const c = capas.pop();
    if (c) c.cerrar();
  });

  // ====================================================================
  // PASOS
  // ====================================================================
  function irAPaso(n) {
    if (n === 2) {
      if (body.dataset.paso === '2') return;
      body.dataset.paso = '2';
      sincronizarMedios();
      abrirCapa('paso2', () => {
        body.dataset.paso = '1';
        if (!$id('cambiosPanel') || $id('cambiosPanel').hidden) enfocarBuscador();
      });
    } else {
      if (body.dataset.paso === '1') return;
      cerrarCapa('paso2');
    }
  }

  $id('tbContinuarBtn').addEventListener('click', () => irAPaso(2));
  $id('tbVolverBtn').addEventListener('click', () => irAPaso(1));

  // Pedido ingresado (o formulario limpiado): de vuelta a los artículos.
  form.addEventListener('reset', () => {
    setTimeout(() => {
      cerrarTodas();
      body.dataset.paso = '1';
    }, 0);
  });

  // Enter del teclado de Android en un campo de texto del paso 2: cierra el
  // teclado. Sin esto el formulario se enviaba antes de elegir el medio de pago.
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || t === searchInput) return;
    if (!t.closest('.tb-paso-cobro')) return;
    e.preventDefault();
    t.blur();
  });

  function enfocarBuscador() {
    // inputmode="none": enfocar no abre el teclado de Android, sólo deja al
    // lector Bluetooth escribiendo en el lugar correcto.
    try { searchInput.focus({ preventScroll: true }); } catch (e) { searchInput.focus(); }
  }

  // ====================================================================
  // TECLADO NUMÉRICO PROPIO
  // ====================================================================
  const teclado = {
    velo: $id('tbTeclado'),
    titulo: $id('tbTecladoTitulo'),
    sub: $id('tbTecladoSub'),
    antes: $id('tbTecladoAntes'),
    valorEl: $id('tbTecladoValor'),
    rapidas: $id('tbTecladoRapidas'),
    teclas: $id('tbTecladoTeclas'),
    ok: $id('tbTecladoOk'),
    alfa: $id('tbTecladoAlfa'),
    estado: null
  };

  // modo: 'entero' (cantidades), 'monto' (pesos), 'pct' (porcentaje), 'codigo'
  const LARGO_MAX = { entero: 3, monto: 9, pct: 5, codigo: 30 };

  function mostrarValorTeclado() {
    const e = teclado.estado;
    let txt;
    if (e.modo === 'monto') txt = '$ ' + pesos(parseInt(e.valor || '0', 10));
    else if (e.modo === 'pct') txt = (e.valor || '0') + ' %';
    else if (e.modo === 'codigo') txt = e.valor || '—';
    else txt = String(parseInt(e.valor || '0', 10));
    teclado.valorEl.textContent = txt;
    const vacio = e.modo === 'entero' ? !(parseInt(e.valor, 10) > 0) : (e.modo === 'codigo' && !e.valor);
    teclado.ok.disabled = vacio;
  }

  function tocarTecla(t) {
    const e = teclado.estado;
    if (!e) return;
    if (e.nuevo) { e.valor = ''; e.nuevo = false; }
    if (t === 'borrar') {
      e.valor = e.valor.slice(0, -1);
    } else if (t === '.') {
      if (!e.valor.includes('.')) e.valor = (e.valor || '0') + '.';
    } else {
      if (e.valor.replace('.', '').length >= LARGO_MAX[e.modo]) return;
      e.valor = (e.valor === '0' && e.modo !== 'codigo') ? t : e.valor + t;
    }
    mostrarValorTeclado();
  }

  function armarTeclas(modo) {
    const extra = modo === 'pct' ? '.' : (modo === 'monto' ? '00' : (modo === 'codigo' ? '00' : ''));
    const lista = ['1', '2', '3', '4', '5', '6', '7', '8', '9', extra, '0', 'borrar'];
    teclado.teclas.innerHTML = lista.map(t => {
      if (t === '') return '<span aria-hidden="true"></span>';
      if (t === 'borrar') return '<button type="button" class="tb-tecla-borrar" data-tecla="borrar" aria-label="Borrar">⌫</button>';
      return `<button type="button" data-tecla="${t}">${t === '.' ? ',' : t}</button>`;
    }).join('');
  }

  function armarRapidas(lista) {
    teclado.rapidas.innerHTML = (lista || []).map((r, i) =>
      `<button type="button" data-rapida="${i}">${r.texto}</button>`).join('');
  }

  teclado.teclas.addEventListener('click', e => {
    const b = e.target.closest('[data-tecla]');
    if (b) tocarTecla(b.dataset.tecla);
  });
  teclado.rapidas.addEventListener('click', e => {
    const b = e.target.closest('[data-rapida]');
    const st = teclado.estado;
    if (!b || !st || !st.rapidas) return;
    const r = st.rapidas[parseInt(b.dataset.rapida, 10)];
    if (!r) return;
    st.valor = String(r.aplicar(parseInt(st.nuevo ? '0' : (st.valor || '0'), 10)));
    st.nuevo = false;
    mostrarValorTeclado();
  });
  teclado.ok.addEventListener('click', () => {
    const st = teclado.estado;
    if (!st) return;
    const valor = st.valor;
    cerrarCapa('teclado');
    st.alAplicar(valor);
  });
  teclado.alfa.addEventListener('click', () => {
    const st = teclado.estado;
    cerrarCapa('teclado');
    if (st && st.alUsarTeclado) st.alUsarTeclado();
  });

  // Un escaneo con el teclado abierto no es para este campo: se cierra y el
  // código sigue su curso hacia el buscador (ingresoPedidoV2.js lo captura).
  function cerrarTecladoSiEscanean(e) {
    if (!teclado.estado || teclado.velo.hidden) return;
    if (e.key && e.key.length === 1) {
      const ahora = e.timeStamp || Date.now();
      if (teclado._ultTecla && ahora - teclado._ultTecla < 40) cerrarCapa('teclado');
      teclado._ultTecla = ahora;
    }
  }
  document.addEventListener('keydown', cerrarTecladoSiEscanean, true);

  function abrirTeclado(op) {
    const modo = op.modo || 'entero';
    teclado.estado = {
      modo,
      valor: op.valor == null ? '' : String(op.valor).replace(/[^\d.]/g, ''),
      nuevo: true, // la primera tecla reemplaza el valor que había
      rapidas: op.rapidas || null,
      alAplicar: op.alAplicar,
      alUsarTeclado: op.alUsarTeclado || null
    };
    teclado.titulo.textContent = op.titulo || 'Cantidad';
    teclado.sub.textContent = op.sub || '';
    teclado.antes.textContent = op.antes || '';
    armarTeclas(modo);
    armarRapidas(op.rapidas);
    teclado.alfa.hidden = !op.alUsarTeclado;
    mostrarValorTeclado();
    teclado.velo.hidden = false;
    abrirCapa('teclado', () => {
      teclado.velo.hidden = true;
      teclado.estado = null;
    });
  }

  const RAPIDAS_MONTO = [
    { texto: '+ 1.000', aplicar: v => v + 1000 },
    { texto: '+ 10.000', aplicar: v => v + 10000 },
    { texto: 'Redondear', aplicar: v => Math.round(v / 100) * 100 }
  ];
  const RAPIDAS_CANT = [
    { texto: '+ 1', aplicar: v => Math.min(999, v + 1) },
    { texto: '+ 5', aplicar: v => Math.min(999, v + 5) },
    { texto: '+ 10', aplicar: v => Math.min(999, v + 10) }
  ];
  const RAPIDAS_PCT = [
    { texto: '5 %', aplicar: () => 5 },
    { texto: '10 %', aplicar: () => 10 },
    { texto: '15 %', aplicar: () => 15 }
  ];

  // ====================================================================
  // BUSCADOR: cantidad, escribir código, búsqueda por nombre
  // ====================================================================
  const cantBtn = $id('tbCantBtn');
  cantBtn.addEventListener('click', () => {
    abrirTeclado({
      modo: 'entero',
      titulo: 'Cantidad del próximo artículo',
      sub: 'Se aplica al próximo que escanees',
      valor: searchQuantity.value || '1',
      rapidas: RAPIDAS_CANT,
      alAplicar: v => {
        searchQuantity.value = Math.max(1, Math.min(999, parseInt(v, 10) || 1));
        enfocarBuscador();
      }
    });
  });

  $id('tbEscribirBtn').addEventListener('click', () => {
    abrirTeclado({
      modo: 'codigo',
      titulo: 'Código de barras o código interno',
      valor: '',
      alAplicar: codigo => {
        if (!codigo) return;
        searchInput.value = codigo;
        // Mismo camino que el Enter del lector (confirmarBusqueda).
        addSearchItemBtn.click();
      },
      alUsarTeclado: () => usarTecladoAndroid()
    });
  });

  // Teclado de Android en el buscador (códigos con letras, o la búsqueda por
  // nombre). Al salir del campo vuelve a quedar sólo para el lector.
  function usarTecladoAndroid() {
    searchInput.setAttribute('inputmode', 'text');
    searchInput.blur();
    setTimeout(() => searchInput.focus(), 30);
  }
  searchInput.addEventListener('blur', () => {
    if (!busquedaManual) searchInput.setAttribute('inputmode', 'none');
  });

  // Búsqueda por nombre: la habilita el botón original (#manualSearchBtn),
  // sin contraseña y sólo para el próximo artículo.
  let busquedaManual = false;
  function textoBuscador(manual) {
    if (body.classList.contains('colector')) return manual ? 'Nombre del artículo' : 'Escaneá un código';
    return manual ? 'Escribí el nombre del artículo' : 'Escaneá un código de barras';
  }
  // La caja de la PC reescribe su texto (largo) al arrancar y después de cada
  // artículo: se cambia por el corto cada vez que lo toca.
  function corregirTextoBuscador() {
    const corto = textoBuscador(busquedaManual);
    if (searchInput.placeholder !== corto) searchInput.placeholder = corto;
  }
  new MutationObserver(corregirTextoBuscador).observe(searchInput, { attributes: true, attributeFilter: ['placeholder'] });
  corregirTextoBuscador();
  const buscarBtn = $id('tbBuscarBtn');
  buscarBtn.addEventListener('click', () => manualSearchBtn.click());
  $id('scanNotFoundBtn').addEventListener('click', () => {
    // El botón original ya activa la búsqueda manual; acá sólo se abre el teclado.
    setTimeout(() => { if (busquedaManual) usarTecladoAndroid(); }, 50);
  });

  function revisarBusquedaManual() {
    const activa = (manualSearchLabel && manualSearchLabel.textContent.trim() === 'Modo manual');
    if (activa === busquedaManual) return;
    busquedaManual = activa;
    buscarBtn.setAttribute('aria-pressed', activa ? 'true' : 'false');
    $id('tbBuscarTexto').textContent = activa ? 'Buscando por nombre' : 'Buscar por nombre';
    searchInput.placeholder = textoBuscador(activa);
    if (activa) {
      usarTecladoAndroid();
    } else {
      // Sale del modo (lo apaga la caja tras agregar): se esconde el teclado.
      searchInput.setAttribute('inputmode', 'none');
      if (document.activeElement === searchInput) {
        searchInput.blur();
        setTimeout(enfocarBuscador, 30);
      }
    }
  }
  if (manualSearchLabel) {
    new MutationObserver(revisarBusquedaManual).observe(manualSearchLabel, { childList: true, characterData: true, subtree: true });
  }

  $id('tbLimpiarBusqueda').addEventListener('click', () => {
    searchInput.value = '';
    disparar(searchInput, 'input');
    searchResults.style.display = 'none';
    enfocarBuscador();
  });

  // Elegir un artículo de la lista: la caja lo deja seleccionado y pide la
  // cantidad; acá se pregunta con el teclado y se agrega de una.
  searchResults.addEventListener('click', e => {
    const item = e.target.closest('.search-result-item');
    if (!item) return;
    const nombre = (item.querySelector('.search-result-name') || {}).textContent || '';
    setTimeout(() => {
      if (searchInput.value.trim() !== nombre.trim()) return; // no quedó elegido
      abrirTeclado({
        modo: 'entero',
        titulo: '¿Cuántas unidades?',
        sub: nombre,
        valor: searchQuantity.value || '1',
        rapidas: RAPIDAS_CANT,
        alAplicar: v => {
          searchQuantity.value = Math.max(1, Math.min(999, parseInt(v, 10) || 1));
          addSearchItemBtn.click();
        }
      });
    }, 0);
  });

  // La lista de resultados arranca justo debajo del panel de escaneo.
  const pasoArticulos = document.querySelector('.tb-paso-articulos');
  function medirPanel() {
    if (pasoArticulos && scanPanel) pasoArticulos.style.setProperty('--tb-scan-h', scanPanel.offsetHeight + 'px');
  }
  if (window.ResizeObserver) new ResizeObserver(medirPanel).observe(scanPanel);
  medirPanel();

  // ====================================================================
  // TARJETAS DE ARTÍCULOS
  // ====================================================================
  function decorarFila(tr) {
    if (tr.dataset.tb) return;
    tr.dataset.tb = '1';
    const cant = tr.querySelector('.cantidad');
    if (cant && !cant.parentNode.classList.contains('tb-paso-cant')) {
      cant.setAttribute('inputmode', 'none');
      const caja = document.createElement('div');
      caja.className = 'tb-paso-cant';
      cant.parentNode.insertBefore(caja, cant);
      caja.innerHTML = '<button type="button" class="tb-menos" aria-label="Restar uno">−</button>';
      caja.appendChild(cant);
      caja.insertAdjacentHTML('beforeend', '<button type="button" class="tb-mas" aria-label="Sumar uno">+</button>');
    }
    const pu = tr.querySelector('.valorU');
    if (pu) pu.setAttribute('inputmode', 'none');
    const img = tr.querySelector('.articulo-img');
    if (img) img.loading = 'lazy';
  }

  function refrescarVacio() {
    const hay = !!itemsBody.querySelector('tr[data-idx]');
    $id('tbVacio').hidden = hay;
  }

  new MutationObserver(muts => {
    muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1 && n.tagName === 'TR') decorarFila(n); }));
    refrescarVacio();
  }).observe(itemsBody, { childList: true });
  itemsBody.querySelectorAll('tr').forEach(decorarFila);
  refrescarVacio();

  function nombreDeFila(tr) {
    const n = tr && tr.querySelector('.nombre-display');
    if (!n) return '';
    const copia = n.cloneNode(true);
    copia.querySelectorAll('.linea-badge, .linea-origen').forEach(x => x.remove());
    return copia.textContent.trim();
  }

  // − y +
  itemsBody.addEventListener('click', e => {
    const b = e.target.closest('.tb-menos, .tb-mas');
    if (!b) return;
    const input = b.parentNode.querySelector('.cantidad');
    if (!input) return;
    const actual = parseInt(input.value, 10) || 1;
    const max = parseInt(input.getAttribute('max'), 10) || 999;
    const nuevo = Math.max(1, Math.min(max, actual + (b.classList.contains('tb-mas') ? 1 : -1)));
    if (nuevo === actual) { vibrar(15); return; }
    input.dataset.regAntes = String(actual);
    escribirEnCampo(input, String(nuevo));
  });

  // Tocar la cantidad o el precio abre el teclado numérico.
  itemsBody.addEventListener('focusin', e => {
    const t = e.target;
    if (!t.classList) return;
    const esCant = t.classList.contains('cantidad');
    const esPu = t.classList.contains('valorU');
    if (!esCant && !esPu) return;
    if (t.readOnly) return;
    const tr = t.closest('tr');
    t.blur();
    abrirTeclado({
      modo: esCant ? 'entero' : 'monto',
      titulo: esCant ? 'Cantidad' : 'Precio unitario',
      sub: nombreDeFila(tr),
      antes: esPu ? 'Antes $ ' + pesos(t.value) : '',
      valor: t.value,
      rapidas: esCant ? RAPIDAS_CANT : RAPIDAS_MONTO,
      alAplicar: v => {
        const limpio = String(parseInt(v || '0', 10) || (esCant ? 1 : 0));
        escribirEnCampo(t, limpio);
      }
    });
  });

  // Quitar un artículo pide dos toques: el primero arma el botón (rojo) y el
  // segundo, dentro de 3 segundos, lo quita. Un roce no borra nada.
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('#itemsBody .remove-btn');
    if (!btn) return;
    if (btn.classList.contains('tb-armado')) return; // segundo toque: pasa
    e.stopPropagation();
    e.preventDefault();
    itemsBody.querySelectorAll('.remove-btn.tb-armado').forEach(b => b.classList.remove('tb-armado'));
    btn.classList.add('tb-armado');
    btn.setAttribute('aria-label', 'Tocá otra vez para quitar');
    vibrar(20);
    clearTimeout(btn._tbDesarmar);
    btn._tbDesarmar = setTimeout(() => {
      btn.classList.remove('tb-armado');
      btn.setAttribute('aria-label', 'Quitar artículo');
    }, 3000);
  }, true);

  // En la tablet la foto se agranda al tocarla; el "hover" de la PC no aplica
  // (en pantallas táctiles quedaba colgado sobre la lista).
  document.addEventListener('mouseenter', e => {
    if (e.target && e.target.classList && e.target.classList.contains('articulo-img')) e.stopImmediatePropagation();
  }, true);
  const foto = $id('tbFoto');
  const fotoImg = $id('tbFotoImg');
  itemsBody.addEventListener('click', e => {
    const img = e.target.closest('.articulo-img');
    if (!img) return;
    fotoImg.src = img.currentSrc || img.src;
    fotoImg.alt = nombreDeFila(img.closest('tr'));
    foto.hidden = false;
    abrirCapa('foto', () => { foto.hidden = true; fotoImg.removeAttribute('src'); });
  });
  foto.addEventListener('click', () => cerrarCapa('foto'));

  // ====================================================================
  // PASO 2: medio de pago y campos numéricos
  // ====================================================================
  const mediosCont = $id('tbMedios');
  const SUB_MEDIO = {
    Efectivo: 'Por cobrar',
    Transferencia: 'Alias del día',
    Credito: 'Con recargo',
    Parcial: 'Dos medios'
  };
  mediosCont.innerHTML = Array.from(medioPago.options)
    .filter(o => o.value)
    .map(o => `<button type="button" class="tb-medio" role="radio" aria-checked="false" data-medio="${o.value}">${o.textContent}${SUB_MEDIO[o.value] ? `<small>${SUB_MEDIO[o.value]}</small>` : ''}</button>`)
    .join('');

  mediosCont.addEventListener('click', e => {
    const b = e.target.closest('[data-medio]');
    if (!b) return;
    if (medioPago.value !== b.dataset.medio) {
      medioPago.value = b.dataset.medio;
      disparar(medioPago, 'change');
    }
    sincronizarMedios();
    if (b.dataset.medio === 'Parcial') {
      const m1 = $id('parcialMonto1');
      if (m1 && !m1.value) setTimeout(() => m1.focus(), 60);
    }
  });

  function sincronizarMedios() {
    const v = medioPago.value;
    mediosCont.querySelectorAll('[data-medio]').forEach(b => {
      b.setAttribute('aria-checked', b.dataset.medio === v ? 'true' : 'false');
    });
    const p1 = $id('parcialMedio1'), p2 = $id('parcialMedio2');
    const conEfectivo = v === 'Efectivo' ||
      (v === 'Parcial' && ((p1 && p1.value === 'Efectivo') || (p2 && p2.value === 'Efectivo')));
    // Sólo si este equipo no es un puesto de cobro (lo normal en la tablet).
    const puesto = window.CajaTurno && typeof CajaTurno.esPuestoCobro === 'function' && CajaTurno.esPuestoCobro();
    $id('tbAvisoEfectivo').hidden = !conEfectivo || !!puesto;
  }
  medioPago.addEventListener('change', sincronizarMedios);
  ['parcialMedio1', 'parcialMedio2'].forEach(id => { const el = $id(id); if (el) el.addEventListener('change', sincronizarMedios); });

  // Campos con data-teclado (recargo, descuento, monto del parcial).
  form.addEventListener('focusin', e => {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.teclado || t.readOnly) return;
    t.blur();
    const modo = t.dataset.teclado === 'pct' ? 'pct' : 'monto';
    abrirTeclado({
      modo,
      titulo: t.dataset.tecladoTitulo || 'Monto',
      valor: t.value,
      rapidas: modo === 'pct' ? RAPIDAS_PCT : RAPIDAS_MONTO,
      alAplicar: v => {
        let limpio = v;
        if (modo === 'pct') {
          limpio = String(v || '').replace(/\.$/, '');
          if (limpio === '0') limpio = '';
        } else {
          const n = parseInt(v || '0', 10) || 0;
          limpio = n ? String(n) : '';
        }
        escribirEnCampo(t, limpio);
      }
    });
  });

  // ====================================================================
  // MENÚ
  // ====================================================================
  const menu = $id('tbMenu');
  $id('tbMenuBtn').addEventListener('click', () => {
    menu.hidden = false;
    abrirCapa('menu', () => { menu.hidden = true; });
  });
  menu.addEventListener('click', e => {
    if (e.target === menu || e.target.closest('[data-cerrar-hoja]') ||
        e.target.closest('#cambiosModeBtn, #adminModeBtn, #cajaNavBtn, #tbKioscoBtn')) {
      cerrarCapa('menu');
    }
  });
  teclado.velo.addEventListener('click', e => {
    if (e.target === teclado.velo || e.target.closest('[data-cerrar-hoja]')) cerrarCapa('teclado');
  });

  // Panel de cambios: pantalla completa; el "atrás" de Android lo cierra.
  const cambiosPanel = $id('cambiosPanel');
  if (cambiosPanel) {
    new MutationObserver(() => {
      if (!cambiosPanel.hidden) {
        abrirCapa('cambios', () => { if (!cambiosPanel.hidden) $id('cambiosCerrarBtn').click(); });
      } else if (capas.some(c => c.nombre === 'cambios')) {
        cerrarCapa('cambios');
      }
    }).observe(cambiosPanel, { attributes: true, attributeFilter: ['hidden'] });
  }

  // ====================================================================
  // ESTADO EN PANTALLA (pie, contadores, lector)
  // ====================================================================
  const continuarBtn = $id('tbContinuarBtn');
  const limpiarBtn = $id('tbLimpiarBusqueda');
  const cantValor = $id('tbCantValor');
  let ultimo = {};

  // Los campos de la caja los escribe ingresoPedidoV2.js sin avisar (value =
  // ...), así que se revisan cuatro veces por segundo. Es una lectura barata.
  function refrescar() {
    const hayItems = !!itemsBody.querySelector('tr[data-idx]');
    if (hayItems !== ultimo.hayItems) {
      continuarBtn.disabled = !hayItems;
      ultimo.hayItems = hayItems;
    }
    const conTexto = !!searchInput.value;
    if (conTexto !== ultimo.conTexto) { limpiarBtn.hidden = !conTexto; ultimo.conTexto = conTexto; }
    const q = searchQuantity.value || '1';
    if (q !== ultimo.q) {
      cantValor.textContent = q;
      cantBtn.classList.toggle('con-valor', q !== '1');
      ultimo.q = q;
    }
    if (medioPago.value !== ultimo.medio) { ultimo.medio = medioPago.value; sincronizarMedios(); }
  }
  setInterval(refrescar, 250);
  refrescar();

  // Respuesta al escanear: vibración y un "bip" corto.
  let audio = null;
  function bip(frec, ms) {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = frec;
      o.type = 'square';
      g.gain.value = 0.05;
      o.connect(g); g.connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + ms / 1000);
    } catch (e) { /* sin audio */ }
  }
  function vibrar(patron) {
    try {
      if (window.AppCaja && typeof AppCaja.vibrar === 'function') AppCaja.vibrar(Array.isArray(patron) ? patron[0] : patron);
      else if (navigator.vibrate) navigator.vibrate(patron);
    } catch (e) {}
  }
  // El AudioContext sólo arranca después de un toque del usuario.
  document.addEventListener('pointerdown', function despertar() {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) {}
  }, { once: true, capture: true });

  if (scanPanel) {
    new MutationObserver(() => {
      const est = scanPanel.getAttribute('data-estado');
      if (est === ultimo.scan) return;
      ultimo.scan = est;
      // El colector ya pita y vibra solo al leer: acá sólo se avisa lo que falló.
      if (est === 'ok') { if (!body.classList.contains('colector')) { vibrar(35); bip(1800, 70); } }
      else if (est === 'error') { vibrar([80, 60, 80]); bip(420, 220); }
      else if (est === 'elegir') { vibrar(50); }
    }).observe(scanPanel, { attributes: true, attributeFilter: ['data-estado'] });
  }

  // Lector de códigos Bluetooth: la app Android avisa al conectar/desconectar.
  const lector = $id('tbLector');
  const lectorTexto = $id('tbLectorTexto');
  // En el colector (body.colector) el escáner es el del propio equipo.
  const esColector = body.classList.contains('colector');
  window.__lectorCambio = function (conectado, nombre) {
    lector.dataset.estado = conectado ? 'conectado' : 'desconectado';
    lectorTexto.textContent = conectado
      ? (esColector ? 'Escáner listo' : 'Lector conectado')
      : (esColector ? 'Escáner sin conexión' : 'Lector sin conexión');
    lector.title = nombre || '';
    if (conectado) enfocarBuscador();
  };
  if (window.__lectorPendiente) {
    window.__lectorCambio(window.__lectorPendiente.conectado, window.__lectorPendiente.nombre);
  }

  // Modo kiosco (opcional): lo maneja la app Android, con contraseña. Acá
  // sólo está el botón del menú, visible únicamente dentro de la app.
  const kioscoBtn = $id('tbKioscoBtn');
  function pintarKiosco() {
    const app = window.AppCaja;
    const hay = !!(app && typeof app.abrirKiosco === 'function');
    kioscoBtn.hidden = !hay;
    if (!hay) return;
    let activo = false;
    try { activo = !!app.kioscoActivo(); } catch (e) {}
    $id('tbKioscoTexto').textContent = activo ? 'Modo kiosco · activo' : 'Modo kiosco';
  }
  kioscoBtn.addEventListener('click', () => {
    try { window.AppCaja.abrirKiosco(); } catch (e) {}
  });
  window.__kioscoCambio = pintarKiosco;
  $id('tbMenuBtn').addEventListener('click', pintarKiosco);

  // Código leído por el escáner del colector cuando lo manda por "intent" (no
  // como teclado): entra por el mismo camino que un código tipeado + Enter.
  window.__escaneoNativo = function (codigo) {
    codigo = String(codigo || '').replace(/[\r\n\t]+/g, '').trim();
    if (!codigo) return;
    if (capas.some(c => c.nombre === 'teclado')) cerrarCapa('teclado');
    const panelCambios = $id('cambiosPanel');
    const buscadorCambios = $id('cambiosBuscarInput');
    if (panelCambios && !panelCambios.hidden && buscadorCambios) {
      // Con Cambios abierto el código busca el pedido de origen, como en la PC.
      buscadorCambios.value = codigo;
      disparar(buscadorCambios, 'input');
      buscadorCambios.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return;
    }
    if (body.dataset.paso === '2') irAPaso(1);
    // Escape limpia el buscador: si había un artículo elegido o una lista
    // abierta, "Agregar" cargaría ese en lugar del que se acaba de escanear.
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    searchInput.value = codigo;
    addSearchItemBtn.click();
  };

  // Lo que usa camaraColector.js (sólo en el colector).
  window.CajaTactil = {
    abrirCapa, cerrarCapa, bip, vibrar,
    despertarAudio() {
      try {
        if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
        if (audio.state !== 'running') audio.resume();
      } catch (e) {}
    }
  };

  // Versión de la app (la pasa puente.js)
  function pintarVersion() {
    const v = window.APP_VERSION;
    $id('tbVersion').textContent = v ? 'Caja Tablet · app ' + v : '';
  }
  window.pintarVersionApp = function () { pintarVersion(); pintarKiosco(); };
  pintarVersion();
  pintarKiosco();

  // Toques fuera de un campo: el foco vuelve al buscador para que el lector
  // siga escribiendo donde corresponde (sólo en el paso de artículos).
  document.addEventListener('click', e => {
    if (body.dataset.paso !== '1') return;
    if (capas.length) return;
    const t = e.target;
    if (t.closest('input, select, textarea, .modal-overlay, .usr-overlay, .chat-drawer, #loginOverlay')) return;
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || a === document.body || a.tagName === 'BUTTON') enfocarBuscador();
    }, 0);
  });
})();
