# Especificación: Soporte de reclamo prioritario para personajes de Evento (`claim_events`)

## Descripción general
Detectar personajes con etiqueta de evento en tarjetas `#rw` (por ejemplo `❄️ Evento » Navidad 2026` o cualquier otro evento futuro) y tratarlos automáticamente con prioridad de **Wishlist** cuando `automation.claim_events` esté habilitado (`true` por defecto).

## Requisitos funcionales

### 1. Parser (`sidecar/parsers/rollParsers.js` y `sidecar/utils/text.js`)
- Mantener `evento|event` ignorado en `parseCharacterList` para no romper `isRwRollResponse`.
- Añadir los alias `evento` y `event` en `KEY_ALIASES` mapeados a `"evento"` (case-insensitive).
- En `parseRollText`, extraer el campo opcional `evento` desde líneas `[emoji opcional] Evento » <texto>` (limpiando markdown) y devolver `evento: fields.evento || null`. El campo no es obligatorio para rolls normales.

### 2. Configuración y Dashboard (`sidecar/managers/configManager.js`, `data/bot_config.example.json`, `sidecar/dashboard.html`)
- Agregar `claim_events: true` en `DEFAULT_CONFIG.automation` en `ConfigManager` para proveer un fallback seguro automático si `bot_config.json` en producción aún no tiene la clave.
- Documentar `"claim_events": true` en `data/bot_config.example.json` (sin modificar ningún archivo vivo en `data/`).
- Añadir un toggle booleano `c_claim_events` en la sección de automatización de `sidecar/dashboard.html` junto a `allow_claim_foreign` y `skip_roll_if_claim_cooldown`, con lectura segura (`a.claim_events !== false`) y guardado en `automation.claim_events`.

### 3. Motor de decisión (`sidecar/engines/claimEngine.js`) y flujo de reclamo (`sidecar/sidecar.js`)
- **Apagado general respetado:** `automation.enabled === false` o `automation.allow_claim === false` desactivan cualquier reclamo automático, incluidos los personajes de evento (tanto propios como ajenos).
- En `evaluateClaimDecision`: después de validar estado reclamado (paso 1), duplicados (paso 2) y cooldowns de regla (paso 3), si `roll.evento` tiene valor y `(autoCfg.claim_events ?? true) === true`, devolver:
  ```js
  { allow: true, code: "EVENT_PRIORITY_CLAIM", reason: `Evento: ${roll.evento} (prioridad Wishlist)` }
  ```
  Esto aplica a **todos los géneros y valores** y omite `filters.*`.
- Si `claim_events === false` o `roll.evento` es `null`, continuar evaluación normal (pasos 4–6).
- En `sidecar/sidecar.js`:
  - **Roll propio:** reclamar inmediato por el flujo estándar (`EVENT_PRIORITY_CLAIM`, motivo claro `Evento: <evento>`) si `auto.enabled && auto.allow_claim`.
  - **Roll ajeno:** cuando `claim_events === true && auto.enabled && auto.allow_claim`, reutilizar la ventana de cortesía diferida existente de Anime Wishlist (`anime_wishlist_claim_delay_sec`, default `31s`), candado síncrono (`claimRegistry.acquireLockAndMark`) y cancelación automática (`activeAnimeWishlistClaims`) si otro jugador reclama antes, **incluso con `allow_claim_foreign: false`**.
    - Respetar `claimCdRem > courtesyDelaySec` igual que Anime Wishlist.
    - Registrar en logs y dashboard con motivo claro `Evento: <evento> - Esperando ventana de cortesía (<delay>s anti-robo)`.

### 4. Pruebas unitarias e integración (TDD en `sidecar/test/run_all_tests.js`)
- `parseRollText` extrae `evento` con `❄️`, sin emoji, case-insensitive, y devuelve `null` en rolls normales.
- `parseCharacterList` sigue devolviendo `[]` en tarjetas con `Evento »`.
- `ConfigManager` aplica fallback `claim_events === true` cuando falta en `bot_config.json`.
- `evaluateClaimDecision` prioriza rolls de evento de cualquier género/valor (omitiendo `filters.*`) cuando `claim_events: true`, y los evalúa normal cuando `claim_events: false`.
- `processIncomingGroupMessage` reclama de inmediato un roll propio de evento, programa ventana diferida (cancelable si otro jugador reclama antes) para un roll ajeno de evento aun con `allow_claim_foreign: false`, y **no** reclama (ni propio ni ajeno) cuando `allow_claim: false`.

### 5. Despliegue
- Mostrar comandos `scp` únicamente para los archivos modificados en `sidecar/` + `pm2 restart waifu-bot` para aprobación manual del usuario. Prohibido tocar `data/` o `sidecar/auth/`.

## Requisitos no funcionales
- No romper `isRwRollResponse` ni el flujo existente de `.w` / `.wi`.
- Cero modificaciones a archivos vivos de `data/` o `sidecar/auth/`.
- Compatibilidad retroactiva total con `bot_config.json` existente en producción sin migración manual.

## Criterios de aceptación
- `node sidecar/test/run_all_tests.js` pasa al **100%**.
- Tarjetas de evento con o sin emoji son detectadas, priorizadas (propio inmediato, ajeno con delay configurable de 31s) y registradas con motivo claro en logs y Dashboard.
- Al desactivar `claim_events` desde el Dashboard, los rolls de evento vuelven a evaluarse con las reglas normales sin reiniciar PM2.
- Con `allow_claim: false` o `automation.enabled: false`, no se reclama ningún personaje de evento.

## Fuera de alcance
- Filtros o listas negras por nombre de evento específico.
- Tiempos de cortesía separados del `anime_wishlist_claim_delay_sec` existente.
- Cambios a archivos vivos de `data/` o `sidecar/auth/`.
