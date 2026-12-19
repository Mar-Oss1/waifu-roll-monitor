// Helper centralizado de formato visual híbrido Nativo + RPG/Gamer
// Reglas estrictas:
// - Cabecera abierta: `╭─ <emoji> *<TÍTULO>* ──` (sin bordes de cierre ─╮ ni ╰─)
// - Viñeta única: `⪧`
// - Datos clave en `monospace`
// - NUNCA usar `Nombre »`, `Valor »` ni `Evento »` (usar `Edic.:` para eventos)

function sanitizeLabel(text) {
    if (text === null || text === undefined) return "";
    return String(text)
        .replace(/Nombre\s*»/gi, "Pj.:")
        .replace(/Valor\s*»/gi, "Val.:")
        .replace(/Evento\s*»/gi, "Edic.:")
        .trim();
}

function buildHeader(emoji, title) {
    const cleanEmoji = String(emoji || "").trim();
    const cleanTitle = sanitizeLabel(title);
    return cleanEmoji
        ? `╭─ ${cleanEmoji} *${cleanTitle}* ──`
        : `╭─ *${cleanTitle}* ──`;
}

function formatProgressBar(ratio = 0.4, width = 10) {
    const safeWidth = Math.max(4, Math.min(20, Math.round(Number(width) || 10)));
    const clamped = Math.max(0, Math.min(1, Number.isFinite(Number(ratio)) ? Number(ratio) : 0.4));
    const filled = Math.round(clamped * safeWidth);
    return `[${"█".repeat(filled)}${"░".repeat(safeWidth - filled)}]`;
}

function formatEventOwn({ nombre, valor, evento, claimCmd = "#c" }) {
    const lines = [
        buildHeader("❄️", "EVENTO • PROPIO"),
        `⪧ *${sanitizeLabel(nombre)}* (\`${valor}\`)`,
        `⪧ Edic.: ${sanitizeLabel(evento)}`,
        `⪧ Acción: ⚡ INMEDIATO · \`${claimCmd} ${sanitizeLabel(nombre)}\``,
    ];
    return lines.join("\n");
}

function formatEventForeign({ nombre, valor, evento, delaySec = 31, progressRatio = 0.4 }) {
    const bar = formatProgressBar(progressRatio, 10);
    const lines = [
        buildHeader("⏳", "EVENTO • AJENO"),
        `⪧ *${sanitizeLabel(nombre)}* (\`${valor}\`)`,
        `⪧ Edic.: ${sanitizeLabel(evento)}`,
        `⪧ Espera: \`${bar}\` \`${delaySec}s\` anti-robo`,
    ];
    return lines.join("\n");
}

function formatQueueMessage({ cmdAlias = ".w", cmdPrefix = "#wimage", count = 0, rangeDesc = "" }) {
    const cleanAlias = sanitizeLabel(cmdAlias);
    const cleanPrefix = sanitizeLabel(cmdPrefix);
    const lines = [
        buildHeader("🎯", `COLA \`${cleanAlias}\``),
        `⪧ \`${cleanPrefix}\` (\`${count}\` pj)`,
        `⪧ Inicio: en \`3s\` comenzamos el procesamiento de ${cleanPrefix} (${count} personajes detectados${sanitizeLabel(rangeDesc)})`,
    ];
    return lines.join("\n");
}

function formatQueueStopped({ cmdLabel = "wimage", canceledCount = 0 }) {
    const label = sanitizeLabel(cmdLabel);
    return [
        buildHeader("🛑", `COLA \`${label}\` DETENIDA`),
        `⪧ Cola de comandos ${label} detenida (\`${canceledCount}\` cancelados)`,
    ].join("\n");
}

function formatQueueStatus({ cmdLabel = "wimage", remaining = 0, sentCount = 0, intervalSec = 3.5, jitterSec = 0.4 }) {
    const label = sanitizeLabel(cmdLabel);
    return [
        buildHeader("📊", `Estado Harem (${label})`),
        `⪧ En cola restante: \`${remaining}\``,
        `⪧ Enviados en esta tanda: \`${sentCount}\``,
        `⪧ Intervalo: \`${intervalSec}s\` (±\`${jitterSec}s\`)`,
    ].join("\n");
}

function formatNotice({ emoji = "⚠️", title = "AVISO", lines = [] }) {
    const out = [buildHeader(emoji, title)];
    for (const line of lines) {
        if (line !== null && line !== undefined && String(line).trim() !== "") {
            out.push(`⪧ ${sanitizeLabel(line)}`);
        }
    }
    return out.join("\n");
}

function formatClaimNotice({ emoji = "✅", title = "RECLAMO", nombre, valor = null, evento = null, detalle = null }) {
    const out = [buildHeader(emoji, title)];
    if (nombre) {
        const valPart = valor !== null && valor !== undefined && valor !== "" ? ` (\`${valor}\`)` : "";
        out.push(`⪧ *${sanitizeLabel(nombre)}*${valPart}`);
    }
    if (evento) {
        out.push(`⪧ Edic.: ${sanitizeLabel(evento)}`);
    }
    if (detalle) {
        out.push(`⪧ Detalle: ${sanitizeLabel(detalle)}`);
    }
    return out.join("\n");
}

module.exports = {
    buildHeader,
    formatProgressBar,
    formatEventOwn,
    formatEventForeign,
    formatQueueMessage,
    formatQueueStopped,
    formatQueueStatus,
    formatNotice,
    formatClaimNotice,
};
