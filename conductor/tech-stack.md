# Technology Stack: Waifu Roll Monitor

## Core Runtime & Language
- **Runtime:** Node.js (CommonJS)
- **Language:** JavaScript (ES2022+)

## WhatsApp & Real-Time Communication
- **WhatsApp Client:** `@whiskeysockets/baileys` (`^7.0.0-rc14`) con parche defensivo postinstall (`sidecar/scripts/patch-baileys.js`)
- **Logging & QR:** `pino` (`^9.5.0`), `qrcode-terminal` (`^0.12.0`)
- **HTTP & WebSocket Server:** Módulo nativo `http` de Node.js + `ws` (`^8.18.0`) en puerto `8765` (`WA_WS_PORT`)

## Frontend (Dashboard Web)
- **Markup & Scripting:** HTML5 + Vanilla JavaScript (`sidecar/dashboard.html`)
- **Styling:** Tailwind CSS (vía CDN)

## Persistence & Storage
- **Estado y Configuración:** Archivos JSON locales en `data/` (`bot_config.json`, `bot_state.json`, `wishlist.json`, `anime_wishlist.json`, `intocables.json`, `special_anime.json`, `character_registry.json`)
- **Sesión WhatsApp:** Credenciales locales de Baileys en `sidecar/auth/`
- **Imágenes Temporales:** Caché rotativa en `sidecar/roll_images/` (máximo 20 archivos `.jpg`)

## Testing & Packaging
- **Test Suite:** Runner propio en Node.js (`node sidecar/test/run_all_tests.js`, 108 pruebas unitarias y de integración con mocks de socket y estado)
- **Packaging (opcional):** `pkg` (`^5.8.1`) para ejecutable Windows

## Production Infrastructure & Deployment
- **Host:** VM Ubuntu en Azure (`74.249.150.184`)
- **Process Manager:** PM2 (`pm2 restart waifu-bot`)
- **Deployment:** Transferencia selectiva vía `scp`/`ssh` únicamente de archivos modificados en `sidecar/` (excluyendo estrictamente `data/` y `sidecar/auth/`)
