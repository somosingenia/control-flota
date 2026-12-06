# Control de flota — sitio (GitHub Pages)

Subir TODO el contenido de esta carpeta a la raíz del repo `control-flota` (cuenta somosingenia), rama main, y activar Pages (Settings > Pages > main / root).
Dirección final: https://somosingenia.github.io/control-flota/

- `index.html`: la app (un solo archivo, con las etiquetas de compartir)
- `config.js`: acá se pega la URL /exec del Apps Script (única cosa que conecta con la hoja)
- `claude-shim.js`: pantalla de entrada (nombre + clave) y conexión con la hoja
- `manifest.webmanifest`, `assets/`: app instalable, íconos, favicon e imagen de compartir

Si el repo se llama distinto: `BASE=https://somosingenia.github.io/<repo>/ node build-site.js`
Si WhatsApp muestra una imagen vieja: cambiar ?v=1 por ?v=2 en og:image.
