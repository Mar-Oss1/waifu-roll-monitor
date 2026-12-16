# Product Guidelines: Waifu Roll Monitor

## Voice, Tone & WhatsApp UX
- **Idioma y Formato:** Mensajes claros y concisos en español usando formato nativo de WhatsApp (`*negritas*`, `_cursivas_`, emojis funcionales).
- **Prefijo Único de Comandos:** Todos los comandos del bot hacia usuarios/dueño utilizan estrictamente el prefijo `.` (nunca `!`), evitando colisiones con el prefijo `#` del bot del juego.
- **Privacidad y Claridad:** En alertas privadas (`Me`), resolver nombres de contacto legibles (`resolveContactName`) en lugar de exponer `@lid` o números crudos cuando exista alias o pushName.

## Operational & Safety Principles (24/7 Production)
- **Preservación Crítica de Sesión y Estado:** Nunca sobrescribir, borrar ni subir al servidor remoto `sidecar/auth/` ni `data/`. Las plantillas en git son exclusivamente `data/*.example.json`.
- **Anti-Spam y Stealth:** Todo envío automático a WhatsApp debe pasar por retardos aleatorios configurables (`getStealthDelay`), candados síncronos (`inFlightLocks`) y colas con jitter (`#wimage`, `#winfo`).
- **Protección de Activos en Trades y Préstamos:** Proteger personajes/animes **Intocables**, validar umbrales de valor y consultar manualmente ante intercambios ambiguos o `Special vs Special`.

## Dashboard Web UX
- **Tema y Consistencia Visual:** Mantener el tema oscuro estilo Stitch, separación en las 6 pestañas horizontales y responsividad (`max-w-[98%]`).
- **Integridad del DOM:** Conservar el 100% de los `id` existentes en `sidecar/dashboard.html` usados por la lógica WebSocket/HTTP.
- **Confirmaciones Seguras:** Requerir `confirm()` antes de ejecutar acciones destructivas (eliminar deudas de usuario o vaciar historial de préstamos).
