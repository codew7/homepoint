/* ==========================================================================
   temporadas.js · miniaturas de las temporadas
   Los dibujos son los mismos que usa el catálogo (CatalogoWeb/cms/
   temporadas.json), así no hay dos copias. Se muestran como <img>: nada de lo
   que venga en ese archivo se ejecuta acá. Si no se pudo bajar, queda el emoji.
   ========================================================================== */
import { urlBase } from './preview.js';
import { h } from './ui.js';

let pedido = null;
function cargar() {
    if (!pedido) {
        pedido = fetch(urlBase() + 'cms/temporadas.json')
            .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then((j) => (j && j.temas) || {})
            .catch(() => { pedido = null; return {}; });
    }
    return pedido;
}

// Composición de 3 piezas (la del medio va adelante), con el emoji de respaldo.
export function miniatura(tema, simbolo) {
    const caja = h('span', { class: 'mini', 'aria-hidden': 'true' }, h('span', { class: 'mini-simbolo' }, simbolo));
    cargar().then((temas) => {
        const t = Object.prototype.hasOwnProperty.call(temas, tema) ? temas[tema] : null;
        if (!t || !Array.isArray(t.muestra)) return;
        caja.replaceChildren(...t.muestra.filter((n) => t.piezas[n]).map((n) => h('img', { class: 'mini-pieza', alt: '', draggable: 'false', src: 'data:image/svg+xml,' + encodeURIComponent(t.piezas[n]) })));
    });
    return caja;
}
