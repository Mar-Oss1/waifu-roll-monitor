# Product Definition: Waifu Roll Monitor (`evertale-wa-sidecar`)

## Vision
**Waifu Roll Monitor** es un bot autónomo y monitor en tiempo real para WhatsApp diseñado para automatizar, supervisar y optimizar la participación en minijuegos de *Waifu Roll* (`#rw`, `#c`, `#wimage`, `#winfo`, `#ginfo`, `#trade`), acompañado de un Dashboard Web en vivo.

El sistema opera **24/7 en producción** en una máquina virtual Ubuntu de Azure gestionada con **PM2** (`waifu-bot`), donde preservar la sesión activa de WhatsApp (`sidecar/auth/`) y el estado vivo en disco (`data/`) es crítico para la continuidad del servicio.

## Core Capabilities
- **Monitoreo y Auto-Roll (`#rw` / `#ginfo`):** Ejecución periódica respetando cooldowns globales y de reclamo, sincronización de tiempos reales con `#ginfo` y vigilancia anti-ceguera.
- **Motor de Reclamo (`claimEngine.js`):** Evaluación por género, valor, filtros configurables y catálogo de *Animes Especiales*, con retardos *stealth* y candados síncronos (`inFlightLocks`).
- **Wishlists Multi-Usuario y Reclamo Diferido:** Gestión global de personajes (`.wish`) y animes (`.awish`), alertas en grupo/privado y reclamo diferido de cortesía (`anime_wishlist_claim_delay_sec`) en rolls ajenos.
- **Radar Pasivo (`characterRegistryManager.js`):** Registro continuo de personajes, valores, dueños y estados observados en rolls, `#winfo`, harems y fichas de anime.
- **Motor de Intercambios (`tradeEngine.js`):** Evaluación automática (`ACCEPT`, `REJECT`, `CONSULT`) de propuestas `#trade` protegiendo intocables, wishlists y márgenes de valor.
- **Sistema de Préstamos (`.prestar` / `.devolver`):** Gestión de reclamos prestados, reintentos automáticos ante protecciones temporales y contabilidad de deudas por usuario canónico (`.alias`).
- **Dashboard Web en Tiempo Real:** Interfaz oscura servida en `http://127.0.0.1:8765` vía HTTP/WebSockets para visualizar rolls, avatares, cola `#wimage`, radar, préstamos, trades y código QR.

## Target Users
- **Dueño / Operador del Bot:** Configura reglas, monitorea el Dashboard Web, aprueba trades en consulta y administra préstamos e intocables.
- **Miembros del Grupo de WhatsApp:** Interactúan mediante comandos públicos con prefijo `.` (`.wl`, `.prestar`, `.deudas`, `.w`, `.winfo`, `.status`).
