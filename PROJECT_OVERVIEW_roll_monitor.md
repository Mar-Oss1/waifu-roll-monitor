# PROJECT_OVERVIEW.md — Waifu Roll Monitor (`evertale-wa-sidecar`)

> Documentación técnica generada exclusivamente a partir del código fuente, configuración y archivos reales del repositorio.

---

## 1. Resumen ejecutivo

**Propósito:**  
`waifu-roll-monitor` (paquete `evertale-wa-sidecar`) es un bot y monitor autónomo para WhatsApp construido sobre Node.js y Baileys que automatiza, supervisa y asiste la participación en un minijuego de "Waifu Roll" dentro de un grupo de WhatsApp, acompañado de un Dashboard Web en tiempo real.

**Problema que resuelve:**  
En grupos de WhatsApp con bots de colección de personajes (que operan con comandos `#rw`, `#c`, `#wimage`, `#winfo`, `#ginfo`, `#trade`), los jugadores deben reaccionar rápido a los rolls, respetar cooldowns globales y de reclamo, recordar listas de personajes/animes deseados o protegidos, calcular si un intercambio conviene y rastrear qué personajes siguen libres. Este proyecto automatiza todo ese ciclo evitando condiciones de carrera, colisiones de comandos y bloqueos por sincronización offline de WhatsApp.

**Flujo principal de principio a fin:**
1. **Conexión:** `sidecar/sidecar.js` levanta un servidor HTTP/WebSocket local (`127.0.0.1:8765`) y conecta una sesión de WhatsApp vía Baileys (`startSock()`), drenando mensajes offline pendientes.
2. **Escucha y Parsing:** Al llegar mensajes del grupo objetivo (`groupJid`) o mensajes privados del dueño, extrae texto y citas (`extractText`, `extractQuoted`) y los interpreta con parsers dedicados (`parseRollText`, `parseWinfoResponse`, `parseCharacterList`, `parseGinfoResponse`, `parseTradeProposalFromText`).
3. **Evaluación y Decisión:**
   - Si es un roll `#rw`, evalúa reglas de reclamo (`evaluateClaimDecision`) considerando estado, duplicados, cooldowns, animes especiales (`special_anime.json`), filtros y umbrales de valor por género.
   - Si es un roll ajeno de *Wishlist* o *Anime Wishlist*, notifica al grupo/dueño o programa un reclamo diferido de cortesía (`anime_wishlist_claim_delay_sec`, ~29s).
   - Si es una propuesta de intercambio entrante, `evaluateTradeProposal` decide `ACCEPT`, `REJECT` o `CONSULT` según `intocables.json`, wishlists, animes especiales y margen porcentual de valor (`margin_percent`).
   - De forma pasiva, alimenta el **Radar de Personajes** (`character_registry.json`) con cada roll, `#winfo`, harem o ficha de anime observada.
4. **Ejecución y Salida:** Envía comandos al grupo (`#rw`, `#c`, `#wimage`, `#winfo`, `#ginfo`, `#trade`) con retardos aleatorios (*stealth*), responde comandos `.` de usuarios y del dueño (`botCommands.js`), persiste el estado en `data/*.json` y transmite actualizaciones en vivo al Dashboard Web (`sidecar/dashboard.html`) vía WebSocket.

---

## 2. Arquitectura y cómo está hecho

### Stack tecnológico y dependencias clave
Definido en [`sidecar/package.json`](file:///c:/waifu-roll-monitor/sidecar/package.json):
- **Runtime:** Node.js (CommonJS). Incluye script `build` con `pkg` (`^5.8.1`) para compilar un ejecutable Windows (`dist/sidecar.exe`, target `node18-win-x64`).
- **Cliente WhatsApp:** `@whiskeysockets/baileys` (`^7.0.0-rc14`).
- **Servidor WebSocket:** `ws` (`^8.18.0`) montado sobre el módulo nativo `http` de Node.js.
- **Logging y Terminal QR:** `pino` (`^9.5.0`, nivel `warn`) y `qrcode-terminal` (`^0.12.0`).
- **Frontend Dashboard:** [`sidecar/dashboard.html`](file:///c:/waifu-roll-monitor/sidecar/dashboard.html) (HTML/CSS/JS vanilla con Tailwind CSS cargado vía CDN `cdn.tailwindcss.com`).

### Patrones de diseño
- **Arquitectura modular por capas:**
  - `utils/` — Funciones puras de normalización Unicode, clasificación de género/estado y parseo de tokens numéricos (`15k`, `18,500`).
  - `parsers/` — Parsers puros sin efectos secundarios para rolls, listas/harems, `#winfo`, `#ginfo` y cooldowns.
  - `engines/` — Motores de decisión (`claimEngine.js`, `tradeEngine.js`) desacoplados del transporte de WhatsApp.
  - `managers/` — Capa de persistencia y estado en memoria sobre archivos JSON.
  - `commands/` — Router de comandos con prefijo `.` (`botCommands.js`).
  - `sidecar.js` — Orquestador de eventos Baileys, loops autónomos, servidor HTTP/WS y puente entre capas.
- **Inyección de dependencias (Factory Functions):** `createTradeEngine({...})` y `createBotCommands({...})` reciben sus managers, callbacks de envío/broadcast y getters de identidad (`getMyJid`, `getMyLid`), lo que facilita las pruebas unitarias e integración con mocks.
- **Bloqueo síncrono anti-carrera (*In-flight locks*):** `ClaimRegistry.acquireLockAndMark()` registra de inmediato en `inFlightLocks`, `claimedMessageIds` y `claimedCharacters` antes de esperar el delay *stealth*, evitando dobles reclamos en ráfagas `<500ms`.
- **Persistencia con *Debounce* y *Flush* síncrono:** `ClaimRegistry` y `CharacterRegistryManager` difieren escrituras a disco (`saveDebounceMs = 2000`) para no bloquear el event loop, pero exponen `flushSync()` en `beforeExit`, `SIGINT` y `SIGTERM`.
- **Auto-parche defensivo:** `sidecar/scripts/patch-baileys.js` se ejecuta en `postinstall` y al arrancar `sidecar.js` para parchar `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js` y evitar `SyntaxError` en `JSON.parse` sobre `messageStubParameters` durante notificaciones offline.

### Manejo de estado y datos
Todo el estado persistente vive en JSON dentro de `data/` (o `WA_DATA_DIR`):
- [`data/bot_config.json`](file:///c:/waifu-roll-monitor/data/bot_config.json): Configuración de WhatsApp, filtros, cooldowns, automatización, trades, modo stealth y `user_aliases` (mapeo de `@lid`/números a nombres canónicos).
- [`data/bot_state.json`](file:///c:/waifu-roll-monitor/data/bot_state.json): Estado operativo (`lastClaimAt`, `nextRollAt`, `lastGlobalAcceptedAt`, `lastAcceptedPerChar`), hasta 500 `claimedMessageIds`, `claimedCharacters`, historial de hasta 300 `rolls`, 200 `events` y módulo `lending` (`history`, `users`, `stats` de préstamos).
- [`data/character_registry.json`](file:///c:/waifu-roll-monitor/data/character_registry.json): Base de conocimiento del Radar pasivo (personaje normalizado -> fuente, valor, estado `libre`/`reclamado`, dueño, origen y timestamp).
- [`data/wishlist.json`](file:///c:/waifu-roll-monitor/data/wishlist.json) y [`data/anime_wishlist.json`](file:///c:/waifu-roll-monitor/data/anime_wishlist.json): Wishlists globales v2 con soporte multi-usuario (`users: [{ jid, number, name, addedAt }]`).
- [`data/special_anime.json`](file:///c:/waifu-roll-monitor/data/special_anime.json): Catálogo de animes especiales (pase directo de reclamo para personajes femeninos; observado con `fs.watchFile` cada 2s).
- [`data/intocables.json`](file:///c:/waifu-roll-monitor/data/intocables.json): Animes y personajes protegidos contra cualquier intercambio.
- **Estado volátil en memoria:** `messageCache` (máx. 300 mensajes), `rollImageMap` (máx. 20 imágenes `.jpg` en `sidecar/roll_images/`), `haremQueue`, `botSentMsgIds`, `processedTradeMsgIds`, `activeAnimeWishlistClaims`, `pendingTradeProposal` y `pendingLending`.

### Configuración, entorno y puntos de entrada
- **Variables de entorno** (en [`sidecar/sidecar.js`](file:///c:/waifu-roll-monitor/sidecar/sidecar.js#L47-L50) y [`sidecar/managers/intocablesManager.js`](file:///c:/waifu-roll-monitor/sidecar/managers/intocablesManager.js#L5-L7)):
  - `WA_WS_PORT`: Puerto HTTP/WebSocket (por defecto `8765`).
  - `WA_AUTH_DIR`: Directorio de credenciales multi-archivo de Baileys (por defecto `<RUNTIME_DIR>/auth`).
  - `WA_DATA_DIR`: Directorio de archivos JSON de datos (por defecto `<PROJECT_ROOT>/data`).
- **Migración legacy:** `migrateFromYamlIfNeeded` en `configManager.js` soporta leer un `config.yaml` si existiera en `PROJECT_ROOT` (actualmente el repo opera con `data/bot_config.json`).
- **Puntos de entrada:**
  - Aplicación principal: `node sidecar/sidecar.js` (`npm start` en `sidecar/`). Protegido con `if (require.main === module)` para permitir ser importado en pruebas sin abrir sockets.
  - Suite de pruebas: `node sidecar/test/run_all_tests.js` (`npm test` en `sidecar/`).
  - Parche Baileys: `node sidecar/scripts/patch-baileys.js` (`npm run postinstall`).

---

## 3. Estructura de carpetas y archivos

```text
waifu-roll-monitor/
├── .gitignore                          # Ignora sidecar/roll_images/
├── PROJECT_OVERVIEW.md                 # Esta documentación técnica
├── data/                               # Estado y configuración persistente en JSON
│   ├── anime_wishlist.json             # Animes deseados por usuario (v2)
│   ├── bot_config.json                 # Configuración viva del bot, reglas, trade y aliases
│   ├── bot_state.json                  # Historial de rolls, eventos, claims, cooldowns y préstamos
│   ├── character_registry.json         # Base de datos del Radar pasivo de personajes
│   ├── intocables.json                 # Animes y personajes bloqueados para trades
│   ├── special_anime.json              # Catálogo de animes especiales (auto-claim femenino)
│   └── wishlist.json                   # Personajes deseados por usuario (v2)
└── sidecar/                            # Código fuente del bot, servidor y dashboard
    ├── package.json                    # Dependencias, scripts (start, test, build, postinstall)
    ├── sidecar.js                      # Orquestador principal: Baileys, loops, HTTP/WS, flujo de grupo
    ├── dashboard.html                  # UI web en tiempo real conectada por WebSocket (127.0.0.1:8765)
    ├── dashboard.backup.html           # Copia de respaldo de la UI del dashboard
    ├── auth/                           # Credenciales y llaves de sesión de Baileys (useMultiFileAuthState)
    ├── roll_images/                    # Caché temporal en disco de hasta 20 imágenes de rolls (.jpg)
    ├── commands/
    │   └── botCommands.js              # Intérprete de comandos '.' públicos y de dueño
    ├── engines/
    │   ├── claimEngine.js              # Reglas de decisión de reclamo (evaluateClaimDecision)
    │   └── tradeEngine.js              # Parser y evaluador de intercambios (createTradeEngine)
    ├── managers/
    │   ├── animeWishlistManager.js     # CRUD y matching de anime_wishlist.json
    │   ├── characterRegistryManager.js # Registro del Radar, búsqueda y oportunidades libres
    │   ├── claimRegistry.js            # Locks de idempotencia, rolls, eventos, cooldowns y préstamos
    │   ├── configManager.js            # Carga/guardado de bot_config.json y migración YAML
    │   ├── intocablesManager.js        # CRUD y matching de intocables.json
    │   ├── specialAnimeCatalog.js      # Carga y watchFile de special_anime.json
    │   └── wishlistManager.js          # CRUD y matching de wishlist.json
    ├── parsers/
    │   └── rollParsers.js              # Parsers de rolls, listas/harems, #winfo, #ginfo y tiempos
    ├── scripts/
    │   └── patch-baileys.js            # Parche defensivo para Baileys v7 process-message.js
    ├── test/
    │   ├── run_all_tests.js            # Suite integral de pruebas unitarias y de integración
    │   └── temp_test_character_registry.json # Fixture/archivo temporal de pruebas del radar
    └── utils/
        └── text.js                     # Normalización Unicode, género, estado y rangos numéricos
```

---

## 4. Flujo de funcionamiento paso a paso

```mermaid
flowchart TD
    A[Inicio sidecar.js] --> B[Cargar Config y Managers JSON]
    B --> C[HTTP/WS Server 127.0.0.1:8765 + startAutonomousLoops]
    C --> D[startSock Baileys + Drenado Offline]
    D --> E{messages.upsert}
    E -->|Privado Dueño '.'| F[handleOwnerCommand]
    E -->|Grupo objetivo| G[processIncomingGroupMessage]
    G --> H{Tipo de mensaje}
    H -->|Roll / #winfo / Lista| I[Actualizar Radar character_registry]
    H -->|Comando '.'| J[handleBotCommand]
    H -->|Propuesta Trade| K[evaluateTradeProposal -> ACCEPT/REJECT/CONSULT]
    H -->|Confirmación / #ginfo / Error| L[Actualizar Cooldowns / Préstamos / Reintentos]
    H -->|Roll real #rw| M[Alertas WL/AWL + evaluateClaimDecision]
    M -->|Elegible| N[acquireLockAndMark -> Delay Stealth/Cortesía -> #c]
```

### Paso a paso detallado
1. **Arranque (`sidecar/sidecar.js`):**
   - Resuelve rutas (`resolveProjectRoot`, compatible con `node` y binario `pkg`).
   - Instancia `ConfigManager`, `SpecialAnimeCatalog`, `IntocablesManager`, `WishlistManager`, `AnimeWishlistManager`, `CharacterRegistryManager` y `ClaimRegistry`.
   - Inicia el servidor HTTP (sirve `dashboard.html` en `/` y las imágenes cacheadas en `/roll-images/<file>.jpg`) y el `WebSocketServer` en `127.0.0.1:8765`.
   - Arranca `startAutonomousLoops()` y `startSock()`.
2. **Conexión y Drenado Offline (`startSock`):**
   - Genera QR en consola y lo envía al Dashboard vía WS (`type: "qr"`).
   - Al abrir conexión (`connection === "open"`), resuelve el `groupJid` buscando `config.whatsapp.group_name` en `sock.groupFetchAllParticipating()`.
   - Si WhatsApp reporta >100 stanzas offline (`CB:ib,,offline_preview`), envía nodos `offline_batch` (`count: 300`) cada 2.5s hasta recibir `CB:ib,,offline` para evitar que el socket quede bloqueado sin recibir mensajes en vivo.
3. **Loops Autónomos (`startAutonomousLoops`):**
   - **Cada 1.5s** (si `automation.enabled` y no está pausado ni esperando respuesta):
     - Envía `#ginfo` cada 5 minutos para sincronizar cooldowns reales.
     - Envía `#rw` (`roll_command`) cuando `getNextRollRemainingSec() <= 0` y no hay cooldown de claim (si `skip_roll_if_claim_cooldown` está activo).
     - Vigila un **Canario anti-ceguera**: si pasan 40s tras `#rw` sin detectar roll, registra `canary_warn`.
   - **Worker de Harem (`haremWorker`):** Procesa `haremQueue` (`#wimage` / `#winfo`) respetando `wimage_interval_sec` + `wimage_jitter_sec`.
   - **Pulso cada 1s:** Emite `state_summary` por WebSocket al Dashboard.
4. **Procesamiento de Mensajes en Grupo (`processIncomingGroupMessage`):**
   - Descarta duplicados (`messageCache`), mensajes de otros grupos y mensajes propios del bot (`botSentMsgIds`).
   - **Detección de Roll y Radar pasivo:** Si el mensaje coincide con `parseRollText`, se guarda en `lastSeenRoll` y en `characterRegistryMgr`. Si proviene de `#winfo` (`parseWinfoResponse`) o una lista/harem/ficha (`parseCharacterList`), alimenta el Radar y dispara `notifyRadarOpportunities` si hay coincidencias libres con la Wishlist.
   - **Comandos `.` (`handleBotCommand` en `sidecar/commands/botCommands.js`):**
     - Públicos: `.wish`/`.wl` (gestionar deseos), `.awish`/`.awl` (animes deseados), `.radar`/`.rd` (consultar personajes libres u oportunidades), `.prestar`/`.p` (pedir claim prestado), `.deudas`/`.ranking`, `.status`, `.wimage`/`.harem` y `.winfo`/`.wi` (encolar consultas con filtro de rango), `.ayuda`.
     - Solo Dueño: `.alias` (mapear `@lid`/números), `.intocable`/`.i`, `.trade`/`.t` (activar/desactivar/aceptar/rechazar), `.devolver`/`.pagar`, más comandos de control en `handleOwnerCommand`.
   - **Motor de Trades:** Ante palabras clave de intercambio, `parseTradeProposalFromText` identifica dirección (`outgoing`, `incoming`, `third_party`). Solo actúa en `incoming` dirigidos al dueño: rechaza automáticamente intocables/wishlist/animes favoritos o pérdidas > `margin_percent`, acepta mejoras de wishlist/favoritos o ganancias >= `margin_percent`, y deja en `CONSULT` (notificando por privado y Dashboard) los casos ambiguos o parejos.
   - **Confirmaciones, `#ginfo` y Errores:**
     - Si coincide con `claim_success_regex`, actualiza `lastClaimAt`, limpia locks de anime wishlist, registra el personaje en el Radar y cierra `pendingLending` (sumando deuda al solicitante y publicando resumen).
     - Si `pendingCommand === "#ginfo"`, `parseGinfoResponse` recalibra `nextRollAt` y `lastClaimAt`.
     - Si llega un error (`bot_error_regex`) o cooldown (`parseRollCooldownSeconds`), libera locks (`unclaimCharacter`). En préstamos protegidos (`protegido por ... durante Xs`), programa un reintento automático único.
   - **Evaluación y Reclamo de Roll `#rw` (`isRwRollResponse`):**
     - Verifica que realmente sea respuesta a `#rw` (descarta fichas/listas para evitar falsos reclamos).
     - Emite alertas de Wishlist y Anime Wishlist (suprimidas durante `#winfo` activo).
     - Llama a `evaluateClaimDecision()`: prioriza `SPECIAL_ANIME_FEMALE` (pase directo sin importar valor), aplica `filters` y compara `valor` contra `female_min_valor` o `male_min_valor`.
     - Si es roll ajeno de *Anime Wishlist* del dueño, adquiere candado síncrono (`acquireLockAndMark`) y programa `#c` tras `anime_wishlist_claim_delay_sec` (29s de cortesía). Si es reclamo estándar elegible, adquiere candado, espera un delay *stealth* y envía `#c`.
5. **Manejo de errores y resiliencia:**
   - Reconexión automática en `connection === "close"` cada 5s (excepto `DisconnectReason.loggedOut`).
   - Reintento de bind HTTP cada 2s si el puerto `8765` devuelve `EADDRINUSE`.
   - Captura global de `unhandledRejection` y guardado síncrono (`flushPendingSavesSync`) al salir.

---

## 5. Guía rápida para defenderlo o explicarlo

### Decisiones técnicas notables
- **Prefijo `.` exclusivo para comandos del bot:** Se prohíbe `#` en comandos de usuario (`botCommands.js` / `sidecar.js`) para no disparar al mismo tiempo al bot de juego de WhatsApp y evitar bucles o spam.
- **Validación estricta de origen de roll (`isRwRollResponse`):** Evita que una ficha informativa (`#winfo`) o un harem (`#wimage`) dispare reclamos automáticos o alertas falsas de wishlist.
- **Normalización agresiva de texto (`utils/text.js`):** Elimina markdown, acentos (NFD) y caracteres Unicode invisibles (`HAREM_INVISIBLE_RE` como `\u200b`–`\u200f`, `\ufeff`), frecuentes en nombres copiados de bots de WhatsApp.
- **Identidad unificada (`@lid` + `user_aliases`):** WhatsApp multi-dispositivo mezcla JIDs telefónicos y `@lid`; `resolveContactName` y `resolveCanonicalUser` unifican identidades para wishlists, trades y préstamos.
- **Drenado manual de `offline_batch` + parche a Baileys:** Resuelve un problema real de Baileys v7 RC donde colas offline grandes congelan la recepción en vivo o lanzan `SyntaxError` al parsear participantes.

### Trade-offs y limitaciones reales del código
- **Persistencia en archivos JSON planos:** Simple y portable sin motor de BD externo, pero `character_registry.json` (~2.96 MB) se serializa completo en cada flush debounced y se mantiene entero en memoria (`Map`).
- **Visión artificial inactiva:** Existe un placeholder `visionAdapter` (`enabled: false`) en `sidecar.js` (`L159`), pero actualmente todo el reconocimiento depende del texto y expresiones regulares; las imágenes de rolls solo se descargan para mostrarlas en el Dashboard.
- **Un solo grupo activo:** La arquitectura rastrea un único `groupJid` principal configurado por `whatsapp.group_name`.
- **Dashboard local sin autenticación:** `server.listen(PORT, "127.0.0.1")` restringe el acceso a localhost, pero no implementa login ni tokens sobre HTTP/WS.
- **Acoplamiento de parche:** `patch-baileys.js` busca cadenas literales en `@whiskeysockets/baileys` (`^7.0.0-rc14`); una actualización mayor de Baileys podría requerir revisar el parche.

### Preguntas típicas (y respuestas directas)
- **¿Cómo evitas que el bot reclame dos veces el mismo personaje o choque consigo mismo?**  
  Con `ClaimRegistry.acquireLockAndMark()`, que marca síncronamente `inFlightLocks`, `claimedMessageIds` y `claimedCharacters` antes del `sleep()` *stealth*, junto con el filtro `botSentMsgIds` para ignorar mensajes propios.
- **¿Qué pasa si dos usuarios usan el bot para wishlist o préstamos?**  
  `wishlist.json` y `anime_wishlist.json` (v2) almacenan un arreglo `users` por entrada para etiquetar a cada interesado; los préstamos (`.prestar`) llevan contabilidad individual de deuda en `bot_state.json` (`lending.users`).
- **¿Cómo decides si aceptar o rechazar un intercambio?**  
  `createTradeEngine` (`tradeEngine.js`) ignora trades salientes del dueño y de terceros; en entrantes, rechaza si piden un intocable, wishlist o anime favorito (salvo especial por especial, que pasa a `CONSULT`), acepta si ofrecen un favorito/wishlist dentro de margen o ganancia `>= margin_percent`, y consulta al dueño si hay empate o faltan valores.
- **¿Qué ocurre si se cae la conexión o se cierra el proceso?**  
  Baileys reconecta automáticamente cada 5s (salvo `loggedOut`) y los hooks `SIGINT`/`SIGTERM`/`beforeExit` ejecutan `flushSync()` para no perder los últimos rolls, claims ni registros del radar.
- **¿Está probado el código?**  
  Sí, cuenta con [`sidecar/test/run_all_tests.js`](file:///c:/waifu-roll-monitor/sidecar/test/run_all_tests.js), que ejecuta 26 bloques de pruebas (106/106 tests aprobados al ejecutar `node test/run_all_tests.js` desde `sidecar/`) sobre parsers, motores de claim/trade, comandos `.`, radar, alias y flujos simulados de `processIncomingGroupMessage` con un socket mock.
