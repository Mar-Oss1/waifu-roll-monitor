// Parser puro para mensajes de economía de Nagato / luis Bot (#w, #slut, #crime, #daily, #dep all)

const ECONOMY_COMMANDS = ["#w", "#work", "#slut", "#crime", "#daily", "#dep", "#buy", "#buy 1"];

/**
 * Detecta si un mensaje corresponde a una respuesta de economía de Nagato
 * (cooldowns, recompensas diarias, ganancias en ¥, etc.) para aislarlo de los parsers de Gacha.
 * @param {string} text
 * @returns {boolean}
 */
function isEconomyMessage(text) {
    if (!text || typeof text !== "string") return false;
    return (
        /Debes\s+esperar\s+.+?\s+para\s+usar\s+#(?:w|work|slut|crime|daily|dep|buy)(?:\s+\d+)?\b/i.test(text) ||
        /recompensa\s+diaria\s+de\s+[¥$€]?\s*[\d.,]+/i.test(text) ||
        /D[ií]a\s+\d+\s*[»:=]\s*\+?\s*[¥$€]\s*[\d.,]+/i.test(text) ||
        /has\s+reclamado\s+tu\s+recompensa\s+diaria/i.test(text) ||
        /(?:depositaste|has\s+depositado).{0,40}[¥$€]?\s*[\d.,]+/i.test(text)
    );
}

/**
 * Extrae el comando y los segundos restantes desde un mensaje de cooldown de Nagato.
 * Ejemplos reales:
 * - "Debes esperar 42 segundos para usar #w de nuevo."
 * - "Debes esperar 3 minutos 15 segundos para usar #slut de nuevo."
 * - "Debes esperar 4 minutos 5 segundos para usar #crime de nuevo."
 * - "Debes esperar 2 horas 10 minutos 5 segundos para usar #daily de nuevo."
 * @param {string} text
 * @returns {{ command: string, seconds: number } | null}
 */
function parseEconomyCooldown(text) {
    if (!text || typeof text !== "string") return null;

    const match = /Debes\s+esperar\s+(.+?)\s+para\s+usar\s+(#[a-z]+(?:\s+\d+)?)\b/i.exec(text);
    if (!match) return null;

    const timePart = match[1];
    const rawCmd = match[2].toLowerCase().replace(/\s+/g, " ").trim();
    const command = rawCmd === "#work" ? "#w" : (rawCmd === "#buy" || rawCmd === "#buy 1" ? "#buy 1" : rawCmd);

    if (!ECONOMY_COMMANDS.includes(command)) return null;

    let totalSeconds = 0;
    let foundUnit = false;

    const hoursMatch = /(\d+)\s*horas?\b/i.exec(timePart);
    if (hoursMatch) {
        totalSeconds += parseInt(hoursMatch[1], 10) * 3600;
        foundUnit = true;
    }

    const minutesMatch = /(\d+)\s*minutos?\b/i.exec(timePart);
    if (minutesMatch) {
        totalSeconds += parseInt(minutesMatch[1], 10) * 60;
        foundUnit = true;
    }

    const secondsMatch = /(\d+)\s*segundos?\b/i.exec(timePart);
    if (secondsMatch) {
        totalSeconds += parseInt(secondsMatch[1], 10);
        foundUnit = true;
    }

    if (!foundUnit) return null;

    return { command, seconds: totalSeconds };
}

/**
 * Detecta ganancias o recompensas de economía (#daily, #w, #slut, #crime).
 * No coincide con mensajes de cooldown.
 * @param {string} text
 * @returns {{ command: string | null, amount: number, rawText: string } | null}
 */
function parseEconomyReward(text) {
    if (!text || typeof text !== "string") return null;
    if (parseEconomyCooldown(text)) return null;

    // Recompensa diaria exacta de Nagato:
    // "¡Has reclamado tu recompensa diaria de ¥35,000 Coins!\nDía 2 » +¥35,000"
    const dailyMatch =
        /recompensa\s+diaria\s+de\s+[¥$€]?\s*([\d.,]+)\s*(?:coins|monedas)?/i.exec(text) ||
        /D[ií]a\s+\d+\s*[»:=]\s*\+?\s*[¥$€]\s*([\d.,]+)/i.exec(text);
    if (dailyMatch) {
        const digits = dailyMatch[1].replace(/\D/g, "");
        if (digits) {
            return {
                command: "#daily",
                amount: parseInt(digits, 10),
                rawText: text.trim(),
            };
        }
    }

    // Ganancias genéricas de #w / #slut / #crime con símbolo ¥
    const gainMatch = /(?:ganaste|obtuviste|conseguiste|recibiste|te\s+dieron|robaste)[^¥\n]{0,30}[¥]\s*([\d.,]+)/i.exec(text);
    if (gainMatch) {
        const digits = gainMatch[1].replace(/\D/g, "");
        if (digits) {
            return {
                command: null,
                amount: parseInt(digits, 10),
                rawText: text.trim(),
            };
        }
    }

    return null;
}

module.exports = {
    ECONOMY_COMMANDS,
    isEconomyMessage,
    parseEconomyCooldown,
    parseEconomyReward,
};
