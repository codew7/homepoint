// ==========================================
// TROQUEL DE CORREO ARGENTINO (pedidosv2)
// ==========================================
// Recorta el troquel de la hoja A4 que se baja de la pagina del Correo y lo
// deja en una pagina de 100x150 mm. Es la misma logica del programa
// "Troquel 100x150" (pdfConvert/codigo/Troquel.cs): si se corrige algo en uno,
// corregirlo en el otro. No convierte nada a imagen: el contenido queda
// vectorial y al 100 %, solo cambia que parte de la hoja se ve.
//
// Se carga recien al adjuntar, ver o imprimir un troquel (pedidosv2.html).
//   TroquelCorreo.convertir(bytes) -> { bytes, paginas }   (pdf-lib)
//   TroquelCorreo.dibujar(bytes)   -> [canvas de 800x1200] (pdf.js, 203 dpi)
(function () {
  'use strict';

  const URL_PDFLIB = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
  const URL_PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';

  const MM = 72 / 25.4;
  const ANCHO = 100 * MM, ALTO = 150 * MM, MARGEN = 2 * MM;
  const PX_ANCHO = 800, PX_ALTO = 1200;   // la etiqueta en la impresora

  // Errores con un texto listo para mostrar.
  function aviso(texto) { return Object.assign(new Error(texto), { aviso: texto }); }

  const cargas = {};
  function cargarScript(src) {
    if (!cargas[src]) {
      cargas[src] = new Promise((listo, fallo) => {
        const et = document.createElement('script');
        et.src = src;
        et.onload = listo;
        et.onerror = () => { et.remove(); fallo(aviso('No se pudo cargar el lector de PDF. Revisá la conexión.')); };
        document.head.appendChild(et);
      }).catch(err => { delete cargas[src]; throw err; });
    }
    return cargas[src];
  }

  // ---------- Geometria ----------
  // Matriz PDF [a b c d e f]. por(m, n): primero m, despues n.
  const IDENTIDAD = [1, 0, 0, 1, 0, 0];
  function por(m, n) {
    return [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
            m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
            m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  }

  function cajaDe(m, puntos) {
    const c = { x1: 1e9, y1: 1e9, x2: -1e9, y2: -1e9 };
    puntos.forEach(([x, y]) => {
      const px = m[0] * x + m[2] * y + m[4], py = m[1] * x + m[3] * y + m[5];
      c.x1 = Math.min(c.x1, px); c.x2 = Math.max(c.x2, px);
      c.y1 = Math.min(c.y1, py); c.y2 = Math.max(c.y2, py);
    });
    return c;
  }
  const cajaRect = (m, x, y, w, h) => cajaDe(m, [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
  const ancho = c => c.x2 - c.x1;
  const alto = c => c.y2 - c.y1;
  const dentro = (a, b) => a.x1 >= b.x1 - 1 && a.x2 <= b.x2 + 1 && a.y1 >= b.y1 - 1 && a.y2 <= b.y2 + 1;
  const igual = (a, b) => Math.abs(a.x1 - b.x1) < 2 && Math.abs(a.x2 - b.x2) < 2 &&
                          Math.abs(a.y1 - b.y1) < 2 && Math.abs(a.y2 - b.y2) < 2;

  // ---------- Separa el contenido del PDF en instrucciones ----------
  const esBlanco = c => c === 32 || c === 10 || c === 13 || c === 9 || c === 0 || c === 12;
  const CORTES = new Set(Array.from('()<>[]{}/%', s => s.charCodeAt(0)));
  const esCorte = c => esBlanco(c) || CORTES.has(c);
  const ES_NUMERO = /^[+-]?(\d+\.?\d*|\.\d+)$/;

  function crearLector(b) {
    let p = 0;
    const lector = { huboTexto: false, siguiente };   // huboTexto: letras, no solo espacios

    function cadena() {
      let nivel = 0;
      for (; p < b.length; p++) {
        const c = b[p];
        if (c === 92) { p++; lector.huboTexto = true; }                    // barra invertida
        else if (c === 40) { if (nivel++ > 0) lector.huboTexto = true; }   // (
        else if (c === 41) { if (--nivel === 0) { p++; return; } }         // )
        else if (!esBlanco(c) && c !== 0xA0) lector.huboTexto = true;
      }
    }

    function saltarImagen() {
      for (; p + 3 < b.length; p++) {
        if (esBlanco(b[p]) && b[p + 1] === 69 && b[p + 2] === 73 && esBlanco(b[p + 3])) { p += 3; return; }
      }
      p = b.length;
    }

    function siguiente(operandos) {
      lector.huboTexto = false;
      while (p < b.length) {
        const c = b[p];
        // Blancos, corchetes, llaves y cierres sueltos no dicen nada.
        if (esBlanco(c) || c === 91 || c === 93 || c === 123 || c === 125 || c === 41 || c === 62) { p++; continue; }
        if (c === 37) { while (p < b.length && b[p] !== 10 && b[p] !== 13) p++; continue; }   // comentario
        if (c === 40) { cadena(); continue; }
        if (c === 60) {                                                                       // <hexa> o <<
          p++;
          if (b[p] === 60) { p++; continue; }
          for (; p < b.length && b[p] !== 62; p++) if (!esBlanco(b[p]) && b[p] !== 48) lector.huboTexto = true;
          continue;
        }
        const ini = p++;
        while (p < b.length && !esCorte(b[p])) p++;
        const s = String.fromCharCode.apply(null, b.subarray(ini, Math.min(p, ini + 200)));
        if (c === 47) operandos.push(s);
        else if (ES_NUMERO.test(s)) operandos.push(parseFloat(s));
        else {
          if (s === 'ID') saltarImagen();
          return s;
        }
      }
      return null;
    }
    return lector;
  }

  // ---------- Anota donde cae cada cosa dibujada en la pagina ----------
  function analizar(pagina) {
    const L = window.PDFLib;
    const nombre = t => L.PDFName.of(t);
    const recuadros = [], elementos = [];

    const bytesDe = s => s instanceof L.PDFRawStream ? L.decodePDFRawStream(s).decode() : new Uint8Array(0);

    function contenido() {
      const c = pagina.node.Contents();
      if (!c) return new Uint8Array(0);
      const partes = c instanceof L.PDFArray
        ? Array.from({ length: c.size() }, (_, i) => bytesDe(c.lookup(i))) : [bytesDe(c)];
      const todo = new Uint8Array(partes.reduce((n, x) => n + x.length + 1, 0));
      let pos = 0;
      partes.forEach(x => { todo.set(x, pos); pos += x.length; todo[pos++] = 10; });
      return todo;
    }

    const num = (o, i) => typeof o[i] === 'number' ? o[i] : 0;
    const matriz = o => [0, 1, 2, 3, 4, 5].map(i => num(o, i));

    function objeto(o, recursos, m, nivel) {
      const xs = recursos && recursos.lookup(nombre('XObject'));
      const x = xs instanceof L.PDFDict && typeof o[0] === 'string' ? xs.lookup(nombre(o[0].slice(1))) : null;
      if (!x || !x.dict) return;
      if (x.dict.lookup(nombre('Subtype')) !== nombre('Form')) { elementos.push(cajaRect(m, 0, 0, 1, 1)); return; }
      if (nivel > 8) return;
      const a = x.dict.lookup(nombre('Matrix'));
      if (a instanceof L.PDFArray && a.size() === 6) m = por([0, 1, 2, 3, 4, 5].map(i => a.lookup(i).asNumber()), m);
      const propios = x.dict.lookup(nombre('Resources'));
      recorrer(bytesDe(x), propios instanceof L.PDFDict ? propios : recursos, m, nivel + 1);
    }

    function recorrer(datos, recursos, inicial, nivel) {
      const lector = crearLector(datos);
      const pila = [];
      let g = { m: inicial, letra: 0 };
      let o = [], camino = [], rects = [];
      let linea = IDENTIDAD, interlineado = 0, ax = 0, ay = 0;
      const bajar = (x, y) => { linea = por([1, 0, 0, 1, x, y], linea); };
      const texto = () => {
        if (lector.huboTexto) elementos.push(cajaDe(por(linea, g.m), [[0, -0.2 * g.letra], [0, 0.7 * g.letra]]));
      };

      for (let op; (op = lector.siguiente(o)) !== null; o = []) {
        switch (op) {
          case 'q': pila.push({ m: g.m, letra: g.letra }); break;
          case 'Q': if (pila.length) g = pila.pop(); break;
          case 'cm': g.m = por(matriz(o), g.m); break;

          case 're': {
            const r = cajaRect(g.m, num(o, 0), num(o, 1), num(o, 2), num(o, 3));
            rects.push(r); camino.push(r); break;
          }
          case 'm': ax = num(o, 0); ay = num(o, 1); break;
          case 'l': case 'c': case 'v': case 'y': {
            const puntos = [[ax, ay]];
            for (let i = 0; i + 1 < o.length; i += 2) puntos.push([num(o, i), num(o, i + 1)]);
            ax = num(o, o.length - 2); ay = num(o, o.length - 1);
            camino.push(cajaDe(g.m, puntos)); break;
          }
          case 'S': case 's': case 'f': case 'F': case 'f*':
          case 'B': case 'B*': case 'b': case 'b*':
            rects.forEach(r => recuadros.push(r));
            camino.forEach(r => elementos.push(r));
            rects = []; camino = []; break;
          case 'n': rects = []; camino = []; break;

          case 'BT': linea = IDENTIDAD; break;
          case 'Tf': g.letra = num(o, 1); break;
          case 'TL': interlineado = num(o, 0); break;
          case 'Tm': linea = matriz(o); break;
          case 'Td': bajar(num(o, 0), num(o, 1)); break;
          case 'TD': interlineado = -num(o, 1); bajar(num(o, 0), num(o, 1)); break;
          case 'T*': bajar(0, -interlineado); break;
          case "'": case '"': bajar(0, -interlineado); texto(); break;
          case 'Tj': case 'TJ': texto(); break;

          case 'Do': objeto(o, recursos, g.m, nivel); break;
        }
      }
    }

    recorrer(contenido(), pagina.node.Resources(), IDENTIDAD, 0);
    return { recuadros, elementos };
  }

  // El marco: un rectangulo vertical grande que contiene varias cosas.
  function buscarTroqueles(pagina) {
    const { recuadros, elementos } = analizar(pagina);
    let marcos = [];
    recuadros.forEach(r => {
      if (ancho(r) < 150 || alto(r) < ancho(r) * 1.2 || alto(r) > ancho(r) * 2.6) return;
      if (marcos.some(m => igual(r, m) || dentro(r, m))) return;
      if (elementos.filter(e => dentro(e, r) && !igual(e, r)).length < 10) return;
      marcos = marcos.filter(m => !dentro(m, r));
      marcos.push(r);
    });
    // Si hay varios en la hoja: de arriba hacia abajo y de izquierda a derecha.
    marcos.sort((a, b) => Math.abs(a.y2 - b.y2) > 5 ? b.y2 - a.y2 : a.x1 - b.x1);
    return marcos.map(m => quitarPieVacio(m, elementos));
  }

  // El troquel termina con un recuadro que suele venir vacio. Si esta vacio se
  // corta en la ultima linea divisoria; si trae algo, se conserva entero.
  function quitarPieVacio(marco, elementos) {
    let contenido = marco.y2;
    const divisorias = [];
    elementos.forEach(e => {
      if (!dentro(e, marco) || igual(e, marco)) return;
      if (ancho(e) > ancho(marco) * 0.95 && alto(e) < 2) divisorias.push(e.y1);
      else contenido = Math.min(contenido, e.y1);
    });
    let corte = marco.y1;
    divisorias.forEach(d => { if (d <= contenido && d > corte) corte = d; });
    return Object.assign({}, marco, { y1: corte });
  }

  async function convertir(bytes) {
    await cargarScript(URL_PDFLIB);
    const { PDFDocument } = window.PDFLib;
    let entrada, paginas;
    try {
      entrada = await PDFDocument.load(bytes);
      paginas = entrada.getPages();
    } catch (e) { throw aviso('El archivo está protegido o no es un PDF válido.'); }

    // Ya esta en 100x150 (hecho con el programa de la PC): va tal cual.
    if (paginas.length && paginas.every(p => Math.abs(p.getWidth() - ANCHO) < 3 && Math.abs(p.getHeight() - ALTO) < 3)) {
      return { bytes, paginas: paginas.length };
    }

    const salida = await PDFDocument.create();
    for (const pagina of paginas) {
      for (const z of buscarTroqueles(pagina)) {
        // Tamaño original siempre que entre; solo se achica si no queda otra.
        const escala = Math.min(1, (ANCHO - 2 * MARGEN) / ancho(z), (ALTO - 2 * MARGEN) / alto(z));
        // Medio punto de mas por lado, para no cortar el borde del marco.
        const recorte = await salida.embedPage(pagina,
          { left: z.x1 - 0.5, bottom: z.y1 - 0.5, right: z.x2 + 0.5, top: z.y2 + 0.5 });
        salida.addPage([ANCHO, ALTO]).drawPage(recorte, {
          x: (ANCHO - ancho(z) * escala) / 2 - 0.5 * escala,
          y: (ALTO - alto(z) * escala) / 2 - 0.5 * escala,
          xScale: escala, yScale: escala
        });
      }
    }
    const n = salida.getPageCount();
    if (!n) throw aviso('No encontré ningún troquel de Correo Argentino en este PDF.');
    return { bytes: await salida.save(), paginas: n };
  }

  async function dibujar(bytes) {
    await cargarScript(URL_PDFJS + 'legacy/build/pdf.min.js');
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = URL_PDFJS + 'legacy/build/pdf.worker.min.js';
    const tarea = pdfjs.getDocument({
      data: bytes.slice(),   // pdf.js se queda con los datos que recibe
      standardFontDataUrl: URL_PDFJS + 'standard_fonts/'
    });
    try {
      const doc = await tarea.promise;
      const hojas = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const pagina = await doc.getPage(i);
        const base = pagina.getViewport({ scale: 1 });
        const canvas = document.createElement('canvas');
        canvas.width = PX_ANCHO;
        canvas.height = PX_ALTO;
        await pagina.render({
          canvasContext: canvas.getContext('2d'),
          viewport: pagina.getViewport({ scale: Math.min(PX_ANCHO / base.width, PX_ALTO / base.height) }),
          background: '#fff'
        }).promise;
        hojas.push(canvas);
      }
      return hojas;
    } finally { tarea.destroy(); }
  }

  window.TroquelCorreo = { convertir, dibujar };
})();
