/*
 * Shim que se inyecta en las páginas de la Caja Colector (ingresoColector.html,
 * historialColector.html) cuando corren adentro del APK.
 *   - marca la página como app (APP_ANDROID / APP_TABLET) y pasa la versión;
 *   - portapapeles nativo (el del WebView falla en silencio a veces);
 *   - window.print no hace nada: el colector no imprime.
 */
(function () {
  'use strict';

  var nativo = window.AppCaja;
  if (!nativo || window.__puenteCajaColector) return;
  window.__puenteCajaColector = true;
  window.APP_ANDROID = true;
  window.APP_TABLET = true;

  try {
    if (typeof nativo.versionApp === 'function') window.APP_VERSION = String(nativo.versionApp() || '');
  } catch (e) { /* nada */ }
  if (typeof window.pintarVersionApp === 'function') window.pintarVersionApp();

  // Estado del lector al cargar (después lo avisa MainActivity al cambiar).
  try {
    var conectado = !!nativo.lectorConectado();
    var nombre = String(nativo.nombreLector() || '');
    if (typeof window.__lectorCambio === 'function') window.__lectorCambio(conectado, nombre);
    else window.__lectorPendiente = { conectado: conectado, nombre: nombre };
  } catch (e) { /* nada */ }

  try {
    var copiar = function (texto) {
      nativo.copiar(String(texto));
      return Promise.resolve();
    };
    if (navigator.clipboard) {
      navigator.clipboard.writeText = copiar;
    } else {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: copiar }, configurable: true });
    }
  } catch (e) { /* queda el respaldo de la página */ }

  window.print = function () {
    try { nativo.aviso('Este equipo no imprime'); } catch (e) { /* nada */ }
  };
})();
