# Waifu Roll Monitor (`evertale-wa-sidecar`)

Bot autónomo y monitor en tiempo real para WhatsApp diseñado para automatizar, supervisar y optimizar la participación en minijuegos de **Waifu Roll** (`#rw`, `#c`, `#wimage`, `#winfo`, `#ginfo`, `#trade`), acompañado de un **Dashboard Web** en vivo.

---

## ¿Qué hace el proyecto?

- **Monitoreo y Auto-Roll (`#rw` / `#ginfo`):** Ejecuta rolls periódicos respetando cooldowns globales y de reclamo, sincronizando tiempos reales con `#ginfo` y vigilando bloqueos con un canario anti-ceguera.
- **Motor de Reclamo (`claimEngine.js`):** Evalúa cada roll por género, valor, filtros personalizados y catálogo de **Animes Especiales** (pase directo para personajes femeninos), aplicando retardos *stealth* y candados síncronos (`inFlightLocks`) para evitar dobles reclamos.
- **Wishlists Multi-Usuario y Reclamo Diferido:** Gestiona listas globales de personajes (`.wish`) y animes (`.awish`), notifica menciones en el grupo/privado y programa reclamos diferidos de cortesía (~29s) en rolls ajenos.
- **Radar Pasivo (`characterRegistryManager.js`):** Registra automáticamente personajes, valores, dueños y estados observados en rolls, `#winfo`, harems y fichas de anime, detectando oportunidades libres en tiempo real.
- **Motor de Intercambios (`tradeEngine.js`):** Analiza propuestas de `#trade` entrantes y decide `ACCEPT`, `REJECT` o `CONSULT` protegiendo personajes/animes **Intocables**, wishlists y márgenes porcentuales de valor.
- **Sistema de Préstamos (`.prestar` / `.devolver`):** Administra solicitudes de claims prestados, reintentos automáticos ante protecciones temporales y contabilidad de deudas por usuario.
- **Comandos por Chat (`.`):** Interfaz de comandos públicos y de dueño con prefijo `.` (sin colisionar con el prefijo `#` del bot de juego) y resolución de identidades `@lid` mediante `.alias`.
- **Dashboard Web en Tiempo Real:** Interfaz oscura servida en `http://127.0.0.1:8765` para visualizar rolls, imágenes, cola de `#wimage`, radar, préstamos, decisiones de trade y código QR.

---

## Arquitectura Modular

```text
waifu-roll-monitor/
├── data/                         # Configuración y persistencia en JSON (ver *.example.json)
└── sidecar/
    ├── sidecar.js                # Orquestador principal: Baileys, loops autónomos y servidor HTTP/WS
    ├── dashboard.html            # Dashboard Web en tiempo real
    ├── commands/botCommands.js   # Router de comandos '.' públicos y de administrador
    ├── engines/
    │   ├── claimEngine.js        # Reglas de decisión de reclamos
    │   └── tradeEngine.js        # Parser y evaluador de intercambios
    ├── managers/                 # Repositorios con estado y persistencia JSON debounced
    ├── parsers/rollParsers.js    # Parsers puros de rolls, harems, #winfo, #ginfo y tiempos
    ├── utils/text.js             # Normalización Unicode NFD, limpieza y rangos numéricos
    ├── scripts/patch-baileys.js  # Parche defensivo postinstall para Baileys v7
    └── test/run_all_tests.js     # Suite de 106 pruebas unitarias y de integración
```

### Stack Tecnológico

- **Backend / Runtime:** Node.js (CommonJS)
- **Cliente WhatsApp:** `@whiskeysockets/baileys` (`^7.0.0-rc14`) + `qrcode-terminal` + `pino`
- **Tiempo Real / Servidor:** Servidor `http` nativo de Node.js + WebSockets (`ws`)
- **Frontend:** HTML5 / JavaScript vanilla + Tailwind CSS (vía CDN)
- **Empaquetado opcional:** `pkg` (`npm run build` para generar ejecutable Windows)

---

## Instalación y Uso

1. **Clonar el repositorio e instalar dependencias:**
   ```bash
   cd sidecar
   npm install
   ```
   *(El script `postinstall` aplica automáticamente el parche defensivo en `scripts/patch-baileys.js`.)*

2. **Crear los archivos de datos a partir de las plantillas:**
   Copia cada archivo `*.example.json` dentro de `data/` quitando el sufijo `.example`:
   ```bash
   # En PowerShell (desde la raíz del repositorio):
   Get-ChildItem data\*.example.json | ForEach-Object {
     Copy-Item $_.FullName ($_.FullName -replace '\.example\.json$', '.json')
   }
   ```
   Edita `data/bot_config.json` con el nombre exacto de tu grupo (`whatsapp.group_name`) y tu nombre (`automation.owner_name`).

3. **Ejecutar el bot y el Dashboard:**
   ```bash
   cd sidecar
   npm start
   ```
   Escanea el código QR en la terminal (o desde `http://127.0.0.1:8765`) para vincular tu sesión de WhatsApp.

### Variables de Entorno Opcionales

| Variable | Descripción | Valor por defecto |
| :--- | :--- | :--- |
| `WA_WS_PORT` | Puerto del servidor HTTP y WebSocket | `8765` |
| `WA_AUTH_DIR` | Carpeta de credenciales de Baileys | `sidecar/auth` |
| `WA_DATA_DIR` | Carpeta de archivos JSON de datos | `data/` |

---

## Pruebas

La suite de verificación incluye **106 pruebas** (parsers, motores de decisión, comandos `.`, concurrencia, radar, aliases y flujos simulados con socket mock):

```bash
cd sidecar
npm test
# o directamente:
node test/run_all_tests.js
```
