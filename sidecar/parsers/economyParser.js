// Parser puro para mensajes de economía de Nagato / luis Bot (#w, #slut, #crime, #daily, #dep all)

const ECONOMY_COMMANDS = ["#w", "#work", "#slut", "#crime", "#daily", "#dep", "#buy", "#buy 1"];

/**
 * Extrae el total en segundos de una cadena de tiempo en español (tolerando asteriscos de WhatsApp).
 * @param {string} timePart
 * @returns {number | null}
 */
function parseSpanishDurationSeconds(timePart) {
    if (!timePart || typeof timePart !== "string") return null;
    const clean = timePart.replace(/\*/g, "");
    let totalSeconds = 0;
    let foundUnit = false;

    const hoursMatch = /(\d+)\s*horas?\b/i.exec(clean);
    if (hoursMatch) {
        totalSeconds += parseInt(hoursMatch[1], 10) * 3600;
        foundUnit = true;
    }

    const minutesMatch = /(\d+)\s*minutos?\b/i.exec(clean);
    if (minutesMatch) {
        totalSeconds += parseInt(minutesMatch[1], 10) * 60;
        foundUnit = true;
    }

    const secondsMatch = /(\d+)\s*segundos?\b/i.exec(clean);
    if (secondsMatch) {
        totalSeconds += parseInt(secondsMatch[1], 10);
        foundUnit = true;
    }

    return foundUnit ? totalSeconds : null;
}

/**
 * Detecta si un mensaje corresponde a una respuesta de economía de Nagato
 * (cooldowns, recompensas diarias, ganancias en ¥, compra/cooldown/fondos de #buy 1)
 * para aislarlo de los parsers de Gacha.
 * @param {string} text
 * @returns {boolean}
 */
function isEconomyMessage(text) {
    if (!text || typeof text !== "string") return false;
    return (
        /Debes\s+esperar\s+.+?\s+para\s+usar\s+#(?:w|work|slut|crime|daily|dep|buy)(?:\s+\d+)?\b/i.test(text) ||
        /Compraste\s+un\s+reinicio\s+de\s+rw/i.test(text) ||
        /Ya\s+compraste\s+un\s+reinicio\s+de\s+rw/i.test(text) ||
        /No\s+tienes\s+suficientes\s+\*?Coins\*?\s+para\s+comprarlo/i.test(text) ||
        /recompensa\s+diaria\s+de\s+[¥$€]?\s*[\d.,]+/i.test(text) ||
        /D[ií]a\s+\d+\s*[»:=]\s*\+?\s*[¥$€]\s*[\d.,]+/i.test(text) ||
        /has\s+reclamado\s+tu\s+recompensa\s+diaria/i.test(text) ||
        /(?:depositaste|has\s+depositado).{0,40}[¥$€]?\s*[\d.,]+/i.test(text)
    );
}

/**
 * Parsea la respuesta real de Nagato al ejecutar #buy 1 (reinicio de cooldown de #rw),
 * tolerando asteriscos `*` de WhatsApp.
 * @param {string} text
 * @returns {object | null}
 */
function parseBuyRwResetResponse(text) {
    if (!text || typeof text !== "string") return null;
    const clean = text.replace(/\*/g, "");

    // 1. En cooldown (chequear ANTES que compra exitosa porque también contiene "compraste un reinicio de rw"):
    // "《✧》 Ya compraste un reinicio de rw en las últimas 4 horas.\n> Podrás comprar otro en *3 horas 56 minutos 25 segundos*."
    if (/Ya\s+compraste\s+un\s+reinicio\s+de\s+rw/i.test(clean) || /Podr[aá]s\s+comprar\s+otro\s+en/i.test(clean)) {
        const cdMatch = /Podr[aá]s\s+comprar\s+otro\s+en\s+([^.\n]+)/i.exec(clean);
        if (cdMatch) {
            const seconds = parseSpanishDurationSeconds(cdMatch[1]);
            if (seconds !== null) {
                return {
                    command: "#buy 1",
                    status: "cooldown",
                    seconds,
                };
            }
        }
        return null;
    }

    // 2. Sin fondos:
    // "《✧》 No tienes suficientes *Coins* para comprarlo.\n> Cuesta *¥50,000 Coins* y tienes *¥27,645 Coins*."
    if (/No\s+tienes\s+suficientes\s+Coins\s+para\s+comprarlo/i.test(clean)) {
        const costMatch = /Cuesta\s+[¥$€]?\s*([\d.,]+)/i.exec(clean);
        const balMatch = /tienes\s+[¥$€]?\s*([\d.,]+)/i.exec(clean);
        return {
            command: "#buy 1",
            status: "insufficient_funds",
            insufficientFunds: true,
            cost: costMatch ? parseInt(costMatch[1].replace(/\D/g, ""), 10) : null,
            balance: balMatch ? parseInt(balMatch[1].replace(/\D/g, ""), 10) : null,
        };
    }

    // 3. Compra exitosa:
    // "✐ Compraste un reinicio de rw por *¥50,000 Coins*.\n> Ya puedes usar *#rw*."
    if (!/\bya\s+compraste\s+un\s+reinicio\s+de\s+rw/i.test(clean) && /Compraste\s+un\s+reinicio\s+de\s+rw/i.test(clean)) {
        const costMatch = /[¥$€]\s*([\d.,]+)/i.exec(clean);
        const cost = costMatch ? parseInt(costMatch[1].replace(/\D/g, ""), 10) : null;
        return {
            command: "#buy 1",
            status: "success",
            cost,
        };
    }

    return null;
}

/**
 * Extrae el comando y los segundos restantes desde un mensaje de cooldown de Nagato.
 * Ejemplos reales:
 * - "Debes esperar 42 segundos para usar #w de nuevo."
 * - "Debes esperar 3 minutos 15 segundos para usar #slut de nuevo."
 * - "Debes esperar 4 minutos 5 segundos para usar #crime de nuevo."
 * - "Debes esperar 2 horas 10 minutos 5 segundos para usar #daily de nuevo."
 * - "《✧》 Ya compraste un reinicio de rw en las últimas 4 horas.\n> Podrás comprar otro en *3 horas 56 minutos 25 segundos*."
 * @param {string} text
 * @returns {{ command: string, seconds: number } | null}
 */
function parseEconomyCooldown(text) {
    if (!text || typeof text !== "string") return null;

    const buyRes = parseBuyRwResetResponse(text);
    if (buyRes && buyRes.status === "cooldown") {
        return { command: "#buy 1", seconds: buyRes.seconds };
    }

    const match = /Debes\s+esperar\s+(.+?)\s+para\s+usar\s+(#[a-z]+(?:\s+\d+)?)\b/i.exec(text);
    if (!match) return null;

    const timePart = match[1];
    const rawCmd = match[2].toLowerCase().replace(/\s+/g, " ").trim();
    const command = rawCmd === "#work" ? "#w" : (rawCmd === "#buy" || rawCmd === "#buy 1" ? "#buy 1" : rawCmd);

    if (!ECONOMY_COMMANDS.includes(command)) return null;

    const totalSeconds = parseSpanishDurationSeconds(timePart);
    if (totalSeconds === null) return null;

    return { command, seconds: totalSeconds };
}

/**
 * Detecta ganancias o recompensas de economía (#daily, #w, #slut, #crime).
 * No coincide con mensajes de cooldown ni respuestas de #buy 1.
 * @param {string} text
 * @returns {{ command: string | null, amount: number, rawText: string } | null}
 */
function parseEconomyReward(text) {
    if (!text || typeof text !== "string") return null;
    if (parseBuyRwResetResponse(text)) return null;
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
    parseSpanishDurationSeconds,
    parseBuyRwResetResponse,
    parseEconomyCooldown,
    parseEconomyReward,
};
