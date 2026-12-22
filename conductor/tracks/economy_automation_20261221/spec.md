# Especificación: Automatización de Economía de bot (`economy_automation`)

## Descripción general
Automatizar de forma segura y configurable los comandos de economía del bot de WhatsApp **Nagato / luis Bot** (`#w`, `#slut`, `#crime`, `#daily`, `#dep all`), con parser completamente separado del Gacha, respeto estricto a los cooldowns reales devueltos por Nagato (`+2s` de margen), depósito por lotes cada **60 minutos** por defecto y prioridad absoluta a los reclamos/rolls de Gacha.

## Requisitos funcionales

### 1. Parser de economía separado (`sidecar/parsers/economyParser.js`)
- Módulo independiente de `parseRollText` y `parseCharacterList` en `sidecar/parsers/rollParsers.js`:
  - `parseEconomyCooldown(text)`: detecta y extrae el comando (`#w`, `#slut`, `#crime`, `#daily`, etc.) y el tiempo restante exacto en segundos a partir de mensajes reales de Nagato:
    - `#w`: `Debes esperar <N> segundos para usar #w de nuevo.`
    - `#slut`: `Debes esperar <M> minutos <S> segundos para usar #slut de nuevo.`
    - `#crime`: `Debes esperar <M> minutos <S> segundos para usar #crime de nuevo.`
    - Soporte defensivo para horas/minutos/segundos combinados o singulares (`hora/horas`, `minuto/minutos`, `segundo/segundos`).
  - `parseEconomyReward(text)`: detecta respuestas de ganancia o recompensa, incluyendo:
    - `#daily`: `¡Has reclamado tu recompensa diaria de ¥<monto> Coins!` (y líneas como `Día 2 » +¥35,000`).
    - Ganancias de `#w`, `#slut`, `#crime` (extracción segura del monto en `¥` si está presente).
- **Aislamiento del parser de Gacha:** `parseRollText` y `parseCharacterList` deben ignorar explícitamente mensajes de economía/recompensa diaria (por ejemplo `Día 2 » +¥35,000`) para evitar falsos positivos o contaminación del radar.

### 2. Gestión de cooldowns reales (`+2s` de margen)
- Cuando Nagato devuelva un mensaje de cooldown, reprogramar el próximo intento del comando exactamente en `remainingSec + 2` segundos.
- Cuando un comando se ejecute con éxito, aplicar su cooldown base + `2s` de margen para evitar spam:
  - `#w`: `60s` (+2s)
  - `#slut`: `240s` / 4 min (+2s)
  - `#crime`: `300s` / 5 min (+2s)
  - `#daily`: `86400s` / 24 h (+2s)
- **`#dep all` por lotes (batching):**
  - Se ejecuta periódicamente según `economy.deposit_interval_min` (por defecto **`60` minutos**), no tras cada `#w`/`#slut`/`#crime` ni una sola vez al día.

### 3. Configuración y Dashboard (`sidecar/managers/configManager.js`, `data/bot_config.example.json`, `sidecar/dashboard.html`)
- Añadir sección `economy` en `DEFAULT_CONFIG` de `ConfigManager` (compatibilidad retroactiva con `bot_config.json` existente sin requerir migración manual):
  ```json
  "economy": {
    "enabled": false,
    "auto_daily": false,
    "auto_work": false,
    "auto_crime": false,
    "auto_slut": false,
    "auto_deposit": false,
    "deposit_interval_min": 60
  }
  ```
- Documentar la misma estructura en `data/bot_config.example.json` (sin tocar archivos vivos de `data/`).
- Añadir controles en `sidecar/dashboard.html` para visualizar y guardar todos los campos de `economy` (`enabled`, `auto_daily`, `auto_work`, `auto_crime`, `auto_slut`, `auto_deposit`, `deposit_interval_min`) en tiempo real vía `saveConfig`.

### 4. Scheduler de economía y prioridad absoluta al Gacha (`sidecar/sidecar.js` / motor dedicado)
- El scheduler solo despacha comandos si `economy.enabled === true` y el toggle específico del comando está en `true`.
- **Prioridad absoluta al Gacha:** antes de enviar cualquier comando de economía, verificar que no exista:
  - un `#c` en vuelo o lock activo,
  - un reclamo diferido pendiente (`activeAnimeWishlistClaims`),
  - un roll prioritario o secuencia de `#rw`/`#ginfo` pendiente en ejecución.
- Si hay actividad prioritaria de Gacha, posponer el despacho de economía al siguiente ciclo.
- Despachar como máximo **un** comando de economía por tick respetando `whatsapp.send_gap_ms`.
- Orden sugerido de evaluación cuando varios estén vencidos: `#daily` → `#dep all` → `#w` → `#slut` → `#crime`.

### 5. Pruebas TDD (`sidecar/test/run_all_tests.js`)
- Tests de `parseEconomyCooldown` con los mensajes exactos de Nagato (`#w`, `#slut`, `#crime`) y casos borde (solo minutos, solo segundos, singular/plural, no-match).
- Tests de `parseEconomyReward` con el mensaje exacto de `#daily` (`¡Has reclamado tu recompensa diaria de ¥35,000 Coins!` + `Día 2 » +¥35,000`).
- Test de no contaminación: `parseRollText` devuelve `null` y `parseCharacterList` devuelve `[]` para mensajes de economía / `#daily`.
- Tests de `ConfigManager`: fallback con todos los toggles en `false` y `deposit_interval_min: 60`.
- Tests del scheduler:
  - Respeta cooldown devuelto por Nagato `+ 2s`.
  - No despacha economía si hay un `#c` o roll prioritario pendiente.
  - Despacha `#dep all` según el intervalo de `60` minutos y no tras cada `#w`.
  - No despacha nada cuando `economy.enabled` o el toggle individual está en `false`.

## Requisitos no funcionales
- **Protección de datos y sesión:** Prohibido modificar, sobrescribir, stagear o subir archivos vivos en `data/` o `sidecar/auth/`.
- **Despliegue controlado:** Al finalizar la implementación, mostrar los comandos `scp` únicamente para los archivos modificados en `sidecar/` + `pm2 restart waifu-bot` bajo aprobación manual explícita del usuario.

## Criterios de aceptación
- `node sidecar/test/run_all_tests.js` pasa al **100%** (0 fallos).
- Todos los flags de `economy` nacen en `false` y `deposit_interval_min` en `60`.
- Ningún mensaje de Nagato de economía contamina `parseRollText` ni `parseCharacterList`.
- Ningún comando de economía se envía si hay un `#c` o roll prioritario pendiente.

## Fuera de alcance
- Comandos de apuestas, robos a usuarios, transferencia de coins o manejo de inventario.
- Persistencia compleja de historial económico en base de datos externa.
- Modificaciones a archivos vivos de `data/` o `sidecar/auth/`.
