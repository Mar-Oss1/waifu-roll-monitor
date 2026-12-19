# Plan de Implementación: Soporte de reclamo prioritario para personajes de Evento (`claim_events`)

## Fase 1: Parser de `evento` y configuración con fallback seguro [checkpoint: cb67e3b]
- [x] Task: Escribir pruebas fallidas (Red) para `parseRollText`, `parseCharacterList` y `ConfigManager` en `sidecar/test/run_all_tests.js` (cb67e3b)
  - [x] Verificar que `parseRollText` extrae `evento` con emoji (`❄️ Evento » Navidad 2026`), sin emoji (`Evento » Verano 2027`), case-insensitive y devuelve `null` en rolls normales.
  - [x] Verificar que `parseCharacterList` sigue devolviendo `[]` en tarjetas con `Evento »`.
  - [x] Verificar que `ConfigManager` aplica fallback `automation.claim_events === true` cuando la clave no existe en `bot_config.json`.
- [x] Task: Implementar extracción de `evento` en `sidecar/utils/text.js` y `sidecar/parsers/rollParsers.js`, y `claim_events: true` en `sidecar/managers/configManager.js` y `data/bot_config.example.json` (Green) (cb67e3b)
  - [x] Añadir alias `evento` y `event` en `KEY_ALIASES` (`sidecar/utils/text.js`).
  - [x] Devolver `evento: fields.evento || null` en `parseRollText` sin afectar `parseCharacterList` ni `isRwRollResponse`.
  - [x] Añadir `claim_events: true` en `DEFAULT_CONFIG.automation` (`sidecar/managers/configManager.js`) y en la plantilla `data/bot_config.example.json`.
  - [x] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar paso al 100%.
- [x] Task: Phase Verification & Checkpoint (Refer to `workflow.md`) (cb67e3b)

## Fase 2: Motor de decisión (`claimEngine.js`) y flujo diferido (`sidecar.js`) [checkpoint: f6f8b9c]
- [x] Task: Escribir pruebas fallidas (Red) para `evaluateClaimDecision` y `processIncomingGroupMessage` en `sidecar/test/run_all_tests.js` (f6f8b9c)
  - [x] `evaluateClaimDecision` con `claim_events: true` prioriza rolls de evento de cualquier género y valor bajo, omitiendo `filters.*` (`code: "EVENT_PRIORITY_CLAIM"`, motivo `Evento: <evento>`).
  - [x] `evaluateClaimDecision` con `claim_events: false` evalúa el roll de evento con reglas normales de género/valor/filtros.
  - [x] `processIncomingGroupMessage` reclama inmediatamente un roll **propio** de evento con `claim_events: true`.
  - [x] `processIncomingGroupMessage` entra en ventana diferida (`anime_wishlist_claim_delay_sec`, 31s por defecto) para un roll **ajeno** de evento aun con `allow_claim_foreign: false`, adquiere candado síncrono y cancela si otro jugador reclama antes.
  - [x] `processIncomingGroupMessage` **no** reclama rolls de evento (ni propios ni ajenos) cuando `allow_claim: false`.
- [x] Task: Implementar prioridad de evento en `sidecar/engines/claimEngine.js` y flujo propio/ajeno en `sidecar/sidecar.js` (Green) (f6f8b9c)
  - [x] Añadir regla prioritaria de evento en `evaluateClaimDecision` tras validar estado reclamado, duplicados y cooldowns de regla.
  - [x] En `sidecar/sidecar.js`, reutilizar la cola diferida de cortesía (`anime_wishlist_claim_delay_sec`, `claimRegistry.acquireLockAndMark`, `activeAnimeWishlistClaims`) para rolls ajenos de evento cuando `claim_events === true && auto.enabled && auto.allow_claim`, respetando `claimCdRem > courtesyDelaySec` y manteniendo `allow_claim: false` como apagado general.
  - [x] Registrar código `EVENT_PRIORITY_CLAIM` y motivo claro (`Evento: <nombre>`) en logs y broadcast del Dashboard.
  - [x] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar paso al 100%.
- [x] Task: Phase Verification & Checkpoint (Refer to `workflow.md`) (f6f8b9c)

## Fase 3: Toggle en Dashboard Web y cierre para despliegue [checkpoint: 467337e]
- [x] Task: Agregar toggle `claim_events` en `sidecar/dashboard.html` (467337e)
  - [x] Añadir interruptor `c_claim_events` en el bloque de automatización junto a `allow_claim_foreign` y `skip_roll_if_claim_cooldown`.
  - [x] Sincronizar lectura (`a.claim_events !== false`) y guardado (`automation.claim_events`) en el JS del Dashboard.
  - [x] Validar sintaxis y consistencia de `sidecar/dashboard.html`, y ejecutar `node sidecar/test/run_all_tests.js`.
- [x] Task: Preparar comandos de despliegue para aprobación manual (467337e)
  - [x] Presentar comandos `scp` únicamente para los archivos modificados en `sidecar/` (`utils/text.js`, `parsers/rollParsers.js`, `managers/configManager.js`, `engines/claimEngine.js`, `sidecar.js`, `dashboard.html`) y `pm2 restart waifu-bot` sin tocar `data/` ni `sidecar/auth/`.
- [x] Task: Phase Verification & Checkpoint (Refer to `workflow.md`) (467337e)
