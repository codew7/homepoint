# Instaladores

Acá queda siempre **la última versión** de cada aplicación de HomePoint, para Windows y Android.
En el panel están en **Administración → Instaladores** (`instaladores.html`).

- **Se guardan solos**: cada programa que arma una aplicación llama a `guardar.ps1`, que copia el
  instalador nuevo y saca el anterior.
- **`ACTUALIZAR INSTALADORES.bat`** pone todo al día y sube al panel las aplicaciones que no tienen
  su propio SUBIR (SoundBoard, Cotizador, Facturador, WiFi Clientes, Verificador, Troquel, LED y
  Cartelera). Hay que correrlo después de armar una versión nueva de cualquiera de ellas.
- Los `.exe` y `.apk` **no van al repositorio** (GitHub no acepta archivos de más de 100 MB): el
  panel los baja de GitHub Releases.

## Sumar una aplicación nueva

1. Agregarla a `catalogo.json`: `archivo` es el nombre en esta carpeta (`{v}` = versión), `origen`
   es dónde la deja su compilación y `tag` el release de GitHub. Sin release propio, usar
   `"tag": "instaladores"`.
2. Al final de su compilación, llamar a `guardar.ps1 -Id <id>`.
