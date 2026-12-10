// Corre al empezar a cargar cada pagina de MiCorreo, antes que el codigo del sitio: el cotizador abre
// envioCla con #cotizador=<id>, y ese id puede perderse si MiCorreo manda al login. Se anota para esta
// pestana, asi cada una carga el envio con el que se abrio aunque haya varios esperando.
globalThis.cotizadorId = (/[#&]cotizador=([0-9a-f]+)$/.exec(location.hash) || [])[1] || null;
if (globalThis.cotizadorId) chrome.runtime.sendMessage({ tipo: "marcar", id: globalThis.cotizadorId }, () => void chrome.runtime.lastError);
