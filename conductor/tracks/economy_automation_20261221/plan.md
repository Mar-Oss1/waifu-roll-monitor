# Plan de Implementación: Automatización de Economía de bot (`economy_automation`)

## Fase 1: Parser de economía y aislamiento del parser de Gacha (TDD)
- [ ] Task: Escribir pruebas unitarias en rojo para `economyParser` y no contaminación de Gacha
  - [ ] Añadir en `sidecar/test/run_all_tests.js` pruebas para `parseEconomyCooldown` con los mensajes exactos de Nagato: `#w` (`Debes esperar <N> segundos para usar #w de nuevo.`), `#slut` (`Debes esperar <M> minutos <S> segundos para usar #slut de nuevo.`), `#crime` (`Debes esperar <M> minutos <S> segundos para usar #crime de nuevo.`), más casos borde (singular/plural, horas, no-match).
  - [ ] Añadir pruebas para `parseEconomyReward` con el mensaje exacto de `#daily` (`¡Has reclamado tu recompensa diaria de ¥35,000 Coins!` y `Día 2 » +¥35,000`) y respuestas de ganancia de `#w`/`#slut`/`#crime`.
  - [ ] Añadir pruebas de no contaminación verificando que `parseRollText` devuelve `null` y `parseCharacterList` devuelve `[]` ante mensajes de economía y `#daily`.
  - [ ] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar fase roja.
- [ ] Task: Implementar `sidecar/parsers/economyParser.js` y blindar `sidecar/parsers/rollParsers.js`
  - [ ] Crear `sidecar/parsers/economyParser.js` con `parseEconomyCooldown(text)` y `parseEconomyReward(text)` exportados (puros, sin efectos secundarios).
  - [ ] Añadir guarda en `sidecar/parsers/rollParsers.js` (`parseCharacterList` y `parseRollText` si aplica) para ignorar explícitamente mensajes de recompensa diaria / economía (`Día N » +¥...`, `recompensa diaria`).
  - [ ] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar fase verde.
- [ ] Task: Verificación y checkpoint de fase (ver `workflow.md`)

## Fase 2: Configuración (`ConfigManager`) y motor/scheduler de economía (TDD)
- [ ] Task: Escribir pruebas unitarias en rojo para `ConfigManager.economy` y `economyEngine`
  - [ ] Verificar en `sidecar/test/run_all_tests.js` que `ConfigManager` aplica fallback por defecto con todos los toggles en `false` (`enabled`, `auto_daily`, `auto_work`, `auto_crime`, `auto_slut`, `auto_deposit`) y `deposit_interval_min: 60` cuando falta la sección `economy` en `bot_config.json`.
  - [ ] Añadir pruebas para el scheduler/motor (`sidecar/engines/economyEngine.js`):
    - No despacha nada si `economy.enabled === false` o si el toggle individual es `false`.
    - Aplica cooldown real devuelto por Nagato `+ 2s` de margen al recibir un mensaje de espera.
    - Aplica cooldown base `+ 2s` tras éxito (`#w`: 60s, `#slut`: 240s, `#crime`: 300s, `#daily`: 86400s).
    - Despacha `#dep all` cada `deposit_interval_min` (`60` min) y **no** tras cada `#w`.
    - Prioridad absoluta al Gacha: devuelve `null` / pospone cuando hay `#c` o roll prioritario pendiente (`hasPendingGachaWork === true`).
    - Despacha máximo un comando por tick en orden `#daily` → `#dep all` → `#w` → `#slut` → `#crime`.
- [ ] Task: Implementar `economy` en `ConfigManager`, plantilla y `sidecar/engines/economyEngine.js`
  - [ ] Agregar `economy` a `DEFAULT_CONFIG`, `load()` y `update()` en `sidecar/managers/configManager.js`.
  - [ ] Documentar la sección `economy` en `data/bot_config.example.json` (sin tocar archivos vivos de `data/`).
  - [ ] Crear `sidecar/engines/economyEngine.js` con gestión de cooldowns por comando, manejo de respuestas de Nagato (`handleEconomyMessage`) y selección del siguiente comando (`getNextEconomyCommand`).
  - [ ] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar fase verde.
- [ ] Task: Verificación y checkpoint de fase (ver `workflow.md`)

## Fase 3: Integración en `sidecar/sidecar.js` y controles en `sidecar/dashboard.html`
- [ ] Task: Escribir pruebas de integración en rojo en `sidecar/test/run_all_tests.js`
  - [ ] Simular mensajes entrantes de Nagato (`#w`/`#slut`/`#crime` cooldown y `#daily`) y verificar que actualizan los cooldowns del motor sin contaminar `rolls` ni `characterRegistry`.
  - [ ] Verificar que el scheduler en `sidecar.js` no envía comandos de economía cuando hay reclamos diferidos pendientes (`activeAnimeWishlistClaims`) o locks de Gacha.
- [ ] Task: Integrar `economyEngine` en `sidecar/sidecar.js`
  - [ ] Instanciar `economyEngine`, conectar `handleEconomyMessage` en `processIncomingGroupMessage` y añadir tick periódico en el loop respetando `whatsapp.send_gap_ms` y prioridad absoluta al Gacha.
  - [ ] Incluir estado resumido de economía (opcional/ligero) en `broadcastStateSummary` si facilita monitoreo.
  - [ ] Ejecutar `node sidecar/test/run_all_tests.js` y confirmar fase verde.
- [ ] Task: Añadir controles de economía en `sidecar/dashboard.html`
  - [ ] Crear sección de **Economía (Nagato)** con checkboxes para `economy.enabled`, `auto_daily`, `auto_work`, `auto_crime`, `auto_slut`, `auto_deposit` e input numérico para `deposit_interval_min` (default `60`).
  - [ ] Conectar lectura desde config y guardado vía `saveConfig({ economy: ... })`.
- [ ] Task: Verificación y checkpoint de fase (ver `workflow.md`)

## Fase 4: Verificación final y preparación de despliegue controlado
- [ ] Task: Ejecutar suite completa `node sidecar/test/run_all_tests.js` y confirmar 100% pass (0 fallos).
- [ ] Task: Revisar `git status` / `git diff` confirmando que no se modificó ningún archivo vivo en `data/` ni `sidecar/auth/`.
- [ ] Task: Presentar comandos exactos de `scp` (solo archivos modificados en `sidecar/`) + `pm2 restart waifu-bot` y esperar aprobación manual del usuario antes de desplegar.
