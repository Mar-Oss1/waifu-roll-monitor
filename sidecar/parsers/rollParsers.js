// Parsers puros para rolls, harems, fichas de anime, #winfo, #ginfo y cooldowns

const {
    STRIP_RE,
    HAREM_INVISIBLE_RE,
    KEY_ALIASES,
    normalizeText,
    classifyGender,
    parseValueToken,
} = require("../utils/text.js");
const { isEconomyMessage } = require("./economyParser.js");

function parseRwImageError(text) {
    if (!text || typeof text !== "string") return null;
    const match = /Ha\s+ocurrido\s+un\s+error\s+con\s+la\s+imagen\s+del\s+personaje(?:\s+([a-z0-9_-]+))?/i.exec(text);
    if (!match) return null;
    return {
        isImageError: true,
        characterId: match[1] || null,
    };
}

function parseRollText(text, msgId = "", author = "") {
    if (!text || typeof text !== "string") return null;
    if (isEconomyMessage(text) || parseRwImageError(text)) return null;
    const fields = {};

    for (const rawLine of text.split(/\r?\n/)) {
        // Limpiamos caracteres no alfabéticos iniciales (como » o flores) que puedan desplazar el key al dividir
        const cleanLine = rawLine.replace(/^[^a-zA-ZáéíóúÁÉÍÓÚñÑ*]+/, "");
        const sepMatch = /^\s*([^»:=]+)\s*([»:=])\s*(.+)$/.exec(cleanLine);
        if (!sepMatch) continue;

        // De la parte izquierda dejamos ÚNICAMENTE letras (ignora cualquier flor, emoji o símbolo)
        const rawKey = sepMatch[1].replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ\s]/g, "").trim();
        const key = normalizeText(rawKey);
        const canonicalKey = KEY_ALIASES[key];
        if (!canonicalKey) continue;

        // De la parte derecha limpiamos asteriscos de markdown (*Ouka Tadaomi* -> Ouka Tadaomi)
        const val = sepMatch[3].replace(STRIP_RE, "").trim();
        if (val) fields[canonicalKey] = val;
    }

    if (Object.keys(fields).length > 0) {
        console.log("[sidecar][parse-debug] Campos detectados:", fields);
    }

    if (!fields.nombre || !fields.genero || !fields.valor || !fields.estado || !fields.fuente) {
        return null;
    }

    const digits = fields.valor.replace(/\D/g, "");
    if (!digits) return null;

    return {
        messageId: msgId,
        detectedAt: new Date().toISOString(),
        author,
        nombre: fields.nombre,
        nombreNorm: normalizeText(fields.nombre),
        genero: fields.genero,
        genderClass: classifyGender(fields.genero),
        valor: parseInt(digits, 10),
        estado: fields.estado,
        fuente: fields.fuente,
        fuenteNorm: normalizeText(fields.fuente),
        evento: fields.evento || null,
        rawText: text.trim(),
    };
}

// Parsea el texto crudo del Harem y Fichas de Anime (multi-formato con rangos numéricos)
function parseCharacterList(texto, options = {}) {
    if (!texto || typeof texto !== "string") return [];

    // Ignorar por completo alertas de radar, notificaciones de trade, alertas de wishlist, mensajes de economía o mensajes propios del bot
    if (
        isEconomyMessage(texto) ||
        parseRwImageError(texto) ||
        /¡?RADAR:\s*OPORTUNIDAD/i.test(texto) ||
        /solicitud\s+de\s+intercambio/i.test(texto) ||
        /¡?Intercambio\s+(?:aceptado|rechazado)!?/i.test(texto) ||
        /¡?ALERTA\s*DE\s*(?:ANIME\s*)?WISHLIST!/i.test(texto) ||
        /^\s*╭─\s/m.test(texto)
    ) {
        return [];
    }

    let minVal = null;
    let maxVal = null;
    if (typeof options === "number") {
        minVal = options > 0 ? options : null;
    } else if (options && typeof options === "object") {
        minVal = typeof options.minVal === "number" ? options.minVal : null;
        maxVal = typeof options.maxVal === "number" ? options.maxVal : null;
    }

    const resultado = [];
    const vistos = new Set();
    const lineas = (texto || "").split(/\r?\n/);

    // Detección de anime del encabezado de la ficha si está presente
    let sheetAnime = null;
    for (const rawL of lineas) {
        const l = rawL.replace(HAREM_INVISIBLE_RE, "").trim();
        if (!l) continue;

        // Formato 1: '❀ Nombre: <Anime>', '*❀ Nombre: `<Anime>`*', 'Nombre » <Anime>', '❀ Serie: <Anime>', 'Anime » <Anime>', etc.
        const stripped = l.replace(/^[^\p{L}\p{N}]+/u, "").trim();
        const metaMatch = /^(?:nombre|serie|series|anime|fuente|source|origen)\b[*_~`\s]*[»:=–—\-]\s*(.+)$/iu.exec(stripped);
        if (metaMatch) {
            let extracted = metaMatch[1];
            // Limpiar conteo si viene en la misma línea: ej. Re:Zero (15 personajes)
            extracted = extracted.replace(/\s*\(\s*\d+\s*(?:personajes|waifus|pjs)\s*\)/i, "");
            // Limpiar markdown, zero-width y decoraciones
            extracted = extracted.replace(STRIP_RE, "").trim();
            // Limpiar comillas y decoraciones al inicio o final
            extracted = extracted
                .replace(/^["'«“]+/, "")
                .replace(/["'»”]+$/, "")
                .replace(/^[*_~`❀✿❖🌸✦★☆•»\-–—◆◇■□⚜👑🎗♦\s]+/u, "")
                .replace(/[*_~`❀✿❖🌸✦★☆•»\-–—◆◇■□⚜👑🎗♦\s]+$/u, "")
                .trim();
            if (extracted && extracted.length >= 2) {
                sheetAnime = extracted;
                break;
            }
        }

        // Formato 2: *Sword Art Online* (4 personajes) o ❀ SAO (10 waifus)
        const countHeaderMatch = /^\s*[*_~`❀✿❖🌸✦★☆•»\-–—◆◇■□⚜👑🎗♦\s]*([^*()\n]+?)\*?\s*\(\s*\d+\s*(?:personajes|waifus|pjs)\s*\)/iu.exec(l);
        if (countHeaderMatch) {
            let extracted = countHeaderMatch[1].replace(STRIP_RE, "").trim();
            extracted = extracted.replace(/^(?:nombre|serie|series|anime|fuente|source|origen)\b[*_~`\s]*[»:=–—\-]\s*/iu, "").trim();
            if (extracted && extracted.length >= 2) {
                sheetAnime = extracted;
                break;
            }
        }
    }

    for (const cruda of lineas) {
        const linea = cruda.replace(HAREM_INVISIBLE_RE, "").trim();
        if (!linea) continue;

        // 0) Ignorar líneas decorativas o separadores (ej: ━━━━━━━━━━━━, ────────────, ---------------)
        if (/^[\s━─\-_=*~•.·#+]{3,}$/u.test(linea)) {
            continue;
        }

        // 1) Ignorar pie de página con navegación/símbolo ⌦ o indicadores de página (ej. ⌦ _Página 1 de 2_, Página 1/2)
        if (/^\s*⌦/u.test(linea) ||
            /^\s*[*_~`⌦\s]*(?:p[aá]g(?:ina)?|page)\b.*?\d+\s*(?:de|\/|of)\s*\d+/iu.test(linea) ||
            /^\s*[*_~`⌦\s]*(?:p[aá]g(?:ina)?|page)\s*[:.]?\s*\d+/iu.test(linea)) {
            continue;
        }

        // 2) Ignorar encabezados con conteo: *Sword Art Online* (4 personajes) o ❀ SAO (10 waifus)
        if (/^\s*[*_~`❀✿❖🌸✦★☆•»\-–—◆◇■□⚜👑🎗♦\s]*[^*()\n]+?\*?\s*\(\s*\d+\s*(?:personajes|waifus|pjs)\s*\)/iu.test(linea)) {
            continue;
        }

        // 3) Ignorar encabezados de sección que terminan en dos puntos ':' (ej: ❏ Lista de personajes:, *Lista de waifus:*, Personajes:)
        if (/:\s*[*_~`\s]*$/u.test(linea)) {
            continue;
        }

        // 3b) Ignorar líneas de alertas de radar propio, wishlist o notificaciones de intercambio
        if (/^\s*↳\s*deseado\s+por/i.test(linea) ||
            /¡?RADAR:\s*OPORTUNIDAD/i.test(linea) ||
            /¡?ALERTA\s*DE\s*(?:ANIME\s*)?WISHLIST!/i.test(linea) ||
            /solicitud\s+de\s+intercambio/i.test(linea) ||
            /¡?Intercambio\s+(?:aceptado|rechazado)!?/i.test(linea)) {
            continue;
        }

        // 4) Ignorar líneas informativas, metadatos y estadísticas de fichas de anime / listas:
        // Ej: 'Nombre: ...', '❀ Nombre: ...', '❏ Personajes » 12', '♡ Reclamados » 8', '♡ Reclamadas » ...',
        // '❏ Libres » 4', 'Total » 10 personajes', '❀ Total: 3 waifus', 'Página: 1/1', 'Estado: ...', etc.
        const strippedHead = linea.replace(/^[^\p{L}\p{N}]+/u, "").trim();
        const cleanHead = strippedHead.replace(/^(?:\[[^\]]*\]|\([^\)]*\))\s*/, "");
        const metaKeyPattern = /^(?:lista(?:\s+de\s+[^\n»:=–—\-]+)?|nombre|personajes?|name|characters?|pjs?|serie|series|anime|fuente|source|origen|total(?:es)?|p[aá]g(?:ina)?s?|pages?|rango|range|waifus?|husbandos?|fichas?|harem|reclamados?|reclamadas?|claimed|libres?|disponibles?|free|deseados?|deseadas?|wishlist|g[eé]neros?|estado|valor|value|evento|event|estreno|tipo|categor[ií]a|autor|estudio)\b/iu;
        const metaKeyMatch = metaKeyPattern.exec(cleanHead);
        if (metaKeyMatch) {
            const key = metaKeyMatch[0].toLowerCase();
            const afterKey = cleanHead.slice(metaKeyMatch[0].length).trim();
            // Si la clave es un indicador directo de lista/metadato o si le sigue un separador (», :, =, -, conteo numérico)
            if (/^(?:lista|total|p[aá]g|page|rango|range|waifus?|husbandos?|fichas?|harem|reclamad|claimed|libre|disponible|desead|wishlist)/i.test(key)) {
                continue;
            }
            if (!afterKey || /^[*_~`\s]*[»:=–—\-]/.test(afterKey) || /^\s*\d+/.test(afterKey)) {
                continue;
            }
        }

        let estado = "libre";
        let owner = null;

        const recPorMatch = /\[\s*reclamado(?:\s+por\s+([^\]]+))?\s*\]/i.exec(linea) ||
                            /\(\s*reclamado(?:\s+por\s+([^\)]+))?\s*\)/i.exec(linea);
        if (recPorMatch) {
            estado = "reclamado";
            if (recPorMatch[1]) owner = recPorMatch[1].replace(STRIP_RE, "").trim();
        } else if (/\[\s*(?:libre|disponible|free)\s*\]/i.test(linea) || /\(\s*(?:libre|disponible|free)\s*\)/i.test(linea)) {
            estado = "libre";
        }

        let rawName = null;
        let valor = null;

        // Caso 1: Paréntesis o corchetes que contienen número (ej. » Asuna (18,500) [Reclamado] o 1. Asuna [18k])
        const valBracketMatch = /[\(\[]\s*([0-9.,kK]+)\s*(?:pts|puntos)?\s*[\)\]]/.exec(linea);
        if (valBracketMatch) {
            const parsedVal = parseValueToken(valBracketMatch[1]);
            if (parsedVal !== null) {
                valor = parsedVal;
                const beforeVal = linea.slice(0, valBracketMatch.index).trim();
                rawName = beforeVal
                    .replace(/^\s*(?:[»•\-\*~_`❀✿❖🌸✦★☆◆◇■□⚜👑🎗♦]|(?:\d+[\.\)\-]))+\s*/u, "")
                    .replace(STRIP_RE, "")
                    .trim();
            }
        }

        // Caso 2: Separado por flecha » o guión con valor (ej. Asuna » 22,000 » Reclamado o *Asuna* - 22,000 pts)
        if (!rawName) {
            const sepMatch = /^\s*(?:[»•\-\*~_`❀✿❖🌸✦★☆◆◇■□⚜👑🎗♦]|(?:\d+[\.\)\-]))*\s*\*?([^\n»:=\-]+?)\*?\s*[»:=\-]+\s*([0-9.,kK]+)\s*(?:pts|puntos)?(?:\s*[»:=\-|\(\[].*)?$/iu.exec(linea);
            if (sepMatch) {
                const parsedVal = parseValueToken(sepMatch[2]);
                if (parsedVal !== null) {
                    valor = parsedVal;
                    rawName = sepMatch[1].replace(STRIP_RE, "").trim();
                }
            }
        }

        // Caso 3: Fallback estándar sin valor detectado (ej. » *Asuna* o `Asuna` o *Emilia*)
        if (!rawName) {
            const fallbackMatch = /^\s*(?:[»•\-\*~_`❀✿❖🌸✦★☆◆◇■□⚜👑🎗♦]|(?:\d+[\.\)\-]))*\s*([^\n]+?)\s*$/u.exec(linea);
            if (fallbackMatch) {
                rawName = fallbackMatch[1].replace(STRIP_RE, "").trim();
            }
        }

        if (!rawName || rawName.length < 2) continue;

        // Limpiar únicamente corchetes/paréntesis de estado o valor numérico (ej. [Reclamado por Marvin], (426), (Libre)),
        // conservando identificadores de anime entre paréntesis dentro del nombre (ej. Nanaka (Saihito))
        rawName = rawName
            .replace(/\[[^\]]+\]/g, "")
            .replace(/\(\s*[0-9.,kK]+\s*(?:pts|puntos)?\s*\)/gi, "")
            .replace(/\(\s*(?:reclamad[oa](?:\s+por\s+[^\)]+)?|libre|disponible|free)\s*\)/gi, "")
            .trim();

        // Limpiar cualquier residuo de valor concatenado de alertas (ej: "- Valor: N/D", "- Valor: 15,000 pts")
        rawName = rawName.replace(/\s*-\s*valor\s*:\s*.*$/i, "").trim();

        // Limpiar cualquier residuo de formato markdown (*, _, `, ~)
        rawName = rawName.replace(STRIP_RE, "").trim();

        // Limpiar decoraciones/símbolos residuales al inicio y final del nombre (ej. ❀, •, », -)
        rawName = rawName
            .replace(/^[\s»•\-\*~_`❀✿❖🌸✦★☆◆◇■□⚜👑🎗♦:–—.]+/u, "")
            .replace(/[\s»•\*~_`❀✿❖🌸✦★☆◆◇■□⚜👑🎗♦:–—]+$/u, "")
            .trim();

        if (!rawName || rawName.length < 2) continue;

        // Si el nombre resultante sigue siendo un encabezado o metadato conocido, ignorar
        const cleanNameHead = rawName.replace(/^[^\p{L}\p{N}]+/u, "").trim();
        if (/^(?:lista(?:\s+de\s+[^\n»:=–—\-]+)?|nombre|personajes?|name|characters?|pjs?|serie|series|anime|fuente|source|origen|total(?:es)?|p[aá]g(?:ina)?s?|pages?|rango|range|waifus?|husbandos?|fichas?|harem|reclamados?|reclamadas?|claimed|libres?|disponibles?|free|deseados?|deseadas?|wishlist|g[eé]neros?|estado|valor|value|evento|event|estreno|tipo|categor[ií]a|autor|estudio)\b/iu.test(cleanNameHead)) {
            continue;
        }

        // Validar filtro de rango
        if (minVal !== null && (valor === null || valor < minVal)) continue;
        if (maxVal !== null && (valor === null || valor > maxVal)) continue;

        const clave = rawName.toLowerCase();
        if (vistos.has(clave)) continue;
        vistos.add(clave);

        resultado.push({
            nombre: rawName,
            valor: valor ?? 0,
            afinidad: valor ?? 0, // retrocompatibilidad
            estado,
            owner,
            fuente: sheetAnime || null,
        });
    }

    return resultado;
}

function parseWinfoResponse(text) {
    if (!text || typeof text !== "string") return null;
    const fields = {};

    for (const rawLine of text.split(/\r?\n/)) {
        const cleanLine = rawLine.replace(/^[^a-zA-ZáéíóúÁÉÍÓÚñÑ*]+/, "");
        const sepMatch = /^\s*([^»:=]+)\s*([»:=])\s*(.+)$/.exec(cleanLine);
        if (!sepMatch) continue;

        const rawKey = sepMatch[1].replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ\s]/g, "").trim();
        const key = normalizeText(rawKey);
        const canonicalKey = KEY_ALIASES[key];
        if (!canonicalKey) continue;

        const val = sepMatch[3].replace(STRIP_RE, "").trim();
        if (val) fields[canonicalKey] = val;
    }

    if (!fields.nombre) return null;
    if (!fields.fuente && !fields.valor && !fields.estado) return null;

    let valor = 0;
    if (fields.valor) {
        const parsedVal = parseValueToken(fields.valor);
        if (parsedVal !== null) valor = parsedVal;
    }

    let estado = "libre";
    let owner = null;
    const rawEstado = fields.estado ? fields.estado.toLowerCase() : "";
    if (rawEstado.includes("reclam") || rawEstado.includes("claim") || rawEstado.includes("casad")) {
        estado = "reclamado";
        const ownerMatch = /(?:por|by|de|:)\s*([^\n\(\)\[\]]+)/i.exec(fields.estado) || /\(([^\)]+)\)/.exec(fields.estado);
        if (ownerMatch) {
            owner = ownerMatch[1].replace(STRIP_RE, "").trim();
        }
    } else if (rawEstado.includes("libre") || rawEstado.includes("free") || rawEstado.includes("disp")) {
        estado = "libre";
    }

    return {
        nombre: fields.nombre,
        nombreNorm: normalizeText(fields.nombre),
        fuente: fields.fuente || null,
        fuenteNorm: fields.fuente ? normalizeText(fields.fuente) : null,
        valor,
        estado,
        owner,
        rawText: text.trim(),
    };
}

function parseHaremText(texto, minAfinidad = 0) {
    return parseCharacterList(texto, minAfinidad);
}

// Helpers de tiempo de cooldown (#ginfo y mensajes de espera del bot)
function parseTimeStringSeconds(str) {
    if (!str) return 0;
    let total = 0;
    const m = /(\d+)\s*(?:minutos?|min\b)/i.exec(str);
    const s = /(\d+)\s*(?:segundos?|seg\b|s\b)/i.exec(str);
    if (m) total += parseInt(m[1], 10) * 60;
    if (s) total += parseInt(s[1], 10);
    return total;
}

function parseRollCooldownSeconds(text) {
    if (!text || !text.toLowerCase().includes("esperar")) return null;
    const total = parseTimeStringSeconds(text);
    return total > 0 ? total : null;
}

function parseGinfoResponse(text) {
    if (!text) return {rwSeconds: null, claimSeconds: null};
    const clean = text.replace(STRIP_RE, ""); // Quita * y ` antes de evaluar
    let rwSeconds = null;
    let claimSeconds = null;

    const rwMatch = /RollWaifu\s*[»:]\s*([^\n]+)/i.exec(clean);
    if (rwMatch) {
        const t = rwMatch[1].trim();
        rwSeconds = t.toLowerCase().includes("ahora") ? 0 : parseTimeStringSeconds(t);
    }
    const claimMatch = /Claim\s*[»:]\s*([^\n]+)/i.exec(clean);
    if (claimMatch) {
        const t = claimMatch[1].trim();
        claimSeconds = t.toLowerCase().includes("ahora") ? 0 : parseTimeStringSeconds(t);
    }
    return {rwSeconds, claimSeconds};
}

module.exports = {
    parseRollText,
    parseCharacterList,
    parseHaremText,
    parseWinfoResponse,
    parseTimeStringSeconds,
    parseRollCooldownSeconds,
    parseGinfoResponse,
    parseRwImageError,
};
