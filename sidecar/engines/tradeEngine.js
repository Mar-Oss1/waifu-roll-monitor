const {STRIP_RE, normalizeText, parseValueToken} = require("../utils/text.js");

function extractTradeValue(raw) {
    if (!raw || typeof raw !== "string") return null;
    const m = /[\(\[]\s*([0-9.,kK]+)\s*(?:pts|puntos)?\s*[\)\]]/i.exec(raw);
    if (!m) return null;
    const parsed = parseValueToken(m[1]);
    return parsed !== null && !isNaN(parsed) ? parsed : null;
}

function extractAnimeAndCleanName(raw) {
    if (!raw || typeof raw !== "string") return { name: "", anime: "" };
    const m = /\(([^)]+)\)/.exec(raw);
    let anime = "";
    if (m) {
        const inner = m[1].trim();
        // Si el interior es solo un número/puntos (ej: valor 4619), no es el anime
        if (!/^[0-9.,kK]+(?:\s*(?:pts|puntos))?$/i.test(inner)) {
            anime = inner;
        }
    }
    const name = raw
        .replace(/\([^)]+\)/g, "")
        .replace(/\[[^\]]+\]/g, "")
        .trim();
    return { name, anime };
}

function cleanTradePj(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.replace(STRIP_RE, "").trim();
    // Eliminar menciones al inicio ej: @521... o @Marvin o [@Marvin]
    s = s.replace(/^\[?@\S+\]?\s*/, "").trim();
    // Eliminar artículos/pronombres iniciales ej: "a Rem", "tu Kirito", "su Asuna", "el personaje"
    s = s.replace(/^(?:a|tu|su|el|la)\s+/i, "").trim();
    // Eliminar valores numéricos entre paréntesis o corchetes ej: "Laia (4619)" -> "Laia"
    s = s.replace(/[\(\[]\s*[0-9.,kK]+\s*(?:pts|puntos)?\s*[\)\]]/gi, "").trim();
    // Eliminar signos de puntuación o preguntas finales ej: "Kirito. ¿Aceptas?" -> "Kirito"
    s = s.replace(/[.!?¿¡].*$/, "").trim();
    return s.trim();
}

function createTradeEngine({
    configMgr,
    claimRegistry,
    characterRegistryMgr = null,
    intocablesMgr,
    specialCatalog,
    wishlistMgr,
    animeWishlistMgr,
    getMyJid = () => null,
    getMyLid = () => null,
} = {}) {
    function isOwnerUser(u, ownerOpts = {}) {
        if (!u || typeof u !== "string") return false;
        const currentJid = getMyJid();
        const currentLid = getMyLid();
        const ownerName = ownerOpts.owner_name || configMgr?.data?.automation?.owner_name || "マーヴィン";
        const myUser = ownerOpts.myUser || (currentJid ? currentJid.split("@")[0].split(":")[0] : "");
        const myLidNum = ownerOpts.myLid || (currentLid ? currentLid.split("@")[0].split(":")[0] : "");

        const uClean = u.replace(/^@/, "").replace(STRIP_RE, "").trim();
        const norm = normalizeText(uClean);
        const normOwner = normalizeText(ownerName);
        if (norm && normOwner && (norm === normOwner || norm.includes(normOwner) || normOwner.includes(norm))) return true;
        const uCleanDigits = u.replace(/\D/g, "");
        if (myUser && (u.includes(myUser) || (uCleanDigits && uCleanDigits === myUser))) return true;
        if (myLidNum && (u.includes(myLidNum) || (uCleanDigits && uCleanDigits === myLidNum))) return true;
        return false;
    }

    function parseTradeProposalFromText(text, ownerOpts = {}) {
        if (!text || typeof text !== "string") return null;

        const currentJid = getMyJid();
        const currentLid = getMyLid();
        const ownerName = ownerOpts.owner_name || configMgr?.data?.automation?.owner_name || "マーヴィン";
        const myUser = ownerOpts.myUser || (currentJid ? currentJid.split("@")[0].split(":")[0] : "");
        const myLidNum = ownerOpts.myLid || (currentLid ? currentLid.split("@")[0].split(":")[0] : "");

        const checkIsOwner = (u) => isOwnerUser(u, { owner_name: ownerName, myUser, myLid: myLidNum });

        // Formato 0: Formato oficial del Waifu Bot en WhatsApp:
        // 「⚡」 @UserA, @UserB te ha enviado una solicitud de intercambio.
        // ✦ [@User1] Pj1 (Val1)
        // ✦ [@User2] Pj2 (Val2)
        const waifuBotLines = [];
        for (const rawLine of text.split(/\r?\n/)) {
            const line = rawLine.trim();
            const m = /\[@([^\]]+)\]\s*(.+)$/.exec(line);
            if (m) {
                const u = m[1].replace(STRIP_RE, "").trim();
                const rawPj = m[2].trim();
                const pj = cleanTradePj(rawPj);
                const val = extractTradeValue(rawPj);
                if (u && pj) {
                    waifuBotLines.push({ user: u, pj, val, raw: rawPj });
                }
            }
        }
        if (waifuBotLines.length === 0) {
            const itemRe = /[✦•\-\*~_`\s]*\[@([^\]]+)\]\s*([^\n]+)/g;
            let match;
            while ((match = itemRe.exec(text)) !== null) {
                const u = match[1].replace(STRIP_RE, "").trim();
                const rawPj = match[2].trim();
                const pj = cleanTradePj(rawPj);
                const val = extractTradeValue(rawPj);
                if (u && pj) {
                    waifuBotLines.push({ user: u, pj, val, raw: rawPj });
                }
            }
        }

        if (waifuBotLines.length >= 2) {
            const mHeader = /@([^\s,]+),\s*@([^\s,]+)\s+te\s+ha\s+enviado\s+una\s+solicitud\s+de\s+intercambio/i.exec(text);
            const headerRecipient = mHeader ? mHeader[1].replace(STRIP_RE, "").trim() : null;
            const headerProposer = mHeader ? mHeader[2].replace(STRIP_RE, "").trim() : null;

            const line1 = waifuBotLines[0];
            const line2 = waifuBotLines[1];

            // Determinar si el trade proviene del dueño (saliente) o hacia el dueño (entrante)
            const isOwnerLine1 = checkIsOwner(line1.user) || (headerProposer && checkIsOwner(headerProposer));
            const isOwnerLine2 = checkIsOwner(line2.user) || (headerRecipient && checkIsOwner(headerRecipient));

            if (isOwnerLine1) {
                // El dueño es el primer usuario / emisor: trade saliente enviado por el dueño
                return {
                    pjOffered: line1.pj,
                    pjRequested: line2.pj,
                    valOffered: line1.val ?? null,
                    valRequested: line2.val ?? null,
                    isOutgoing: true,
                    isIncoming: false,
                    direction: "outgoing",
                    proposer: line1.user,
                    target: line2.user,
                    rawLines: [line1.raw, line2.raw],
                };
            } else if (isOwnerLine2) {
                // El dueño es el segundo usuario / destinatario: trade entrante hacia el dueño
                return {
                    pjOffered: line1.pj,   // lo que el otro ofrece
                    pjRequested: line2.pj, // lo que el otro pide de la colección del dueño
                    valOffered: line1.val ?? null,
                    valRequested: line2.val ?? null,
                    isOutgoing: false,
                    isIncoming: true,
                    direction: "incoming",
                    proposer: line1.user,
                    target: line2.user,
                    rawLines: [line1.raw, line2.raw],
                };
            } else {
                // Trade entre terceros
                return {
                    pjOffered: line1.pj,
                    pjRequested: line2.pj,
                    valOffered: line1.val ?? null,
                    valRequested: line2.val ?? null,
                    isOutgoing: false,
                    isIncoming: false,
                    direction: "third_party",
                    proposer: line1.user,
                    target: line2.user,
                    rawLines: [line1.raw, line2.raw],
                };
            }
        }

        // Formato 1: #trade @usuario? X / Y o X | Y
        const mQuoted = /#trade\s+(?:@(\S+)\s+)?([^\n\/|]+?)\s*[\/|]\s*([^\n\/|]+)/i.exec(text);
        if (mQuoted) {
            const targetUser = mQuoted[1] ? mQuoted[1].replace(STRIP_RE, "").trim() : null;
            const pjOffered = cleanTradePj(mQuoted[2]);
            const pjRequested = cleanTradePj(mQuoted[3]);
            if (pjOffered && pjRequested) {
                const senderIsOwner = Boolean(
                    ownerOpts.isOwner ||
                    (ownerOpts.sender && checkIsOwner(ownerOpts.sender)) ||
                    (ownerOpts.pushName && checkIsOwner(ownerOpts.pushName))
                );
                const targetIsOwner = Boolean(targetUser && checkIsOwner(targetUser));

                if (senderIsOwner) {
                    return {
                        pjOffered,
                        pjRequested,
                        isOutgoing: true,
                        isIncoming: false,
                        direction: "outgoing",
                        proposer: ownerName,
                        target: targetUser,
                    };
                }
                if (targetIsOwner) {
                    return {
                        pjOffered,
                        pjRequested,
                        isOutgoing: false,
                        isIncoming: true,
                        direction: "incoming",
                        proposer: ownerOpts.sender || ownerOpts.pushName || "otro",
                        target: ownerName,
                    };
                }
                if (Object.keys(ownerOpts).length === 0) {
                    return { pjOffered, pjRequested };
                }
                return {
                    pjOffered,
                    pjRequested,
                    isOutgoing: false,
                    isIncoming: false,
                    direction: "third_party",
                };
            }
        }

        // Formato 2: Multilínea: Ofrecen: X \n Piden: Y
        const mOfrece = /(?:te\s+)?ofrecen?\s*[:»]?\s*[*_~`]?([^\n]+?)[*_~`]?$/im.exec(text);
        const mPide = /(?:te\s+)?piden?\s*[:»]?\s*[*_~`]?([^\n]+?)[*_~`]?$/im.exec(text);
        if (mOfrece && mPide) {
            const pjOffered = cleanTradePj(mOfrece[1]);
            const pjRequested = cleanTradePj(mPide[1]);
            if (pjOffered && pjRequested) return { pjOffered, pjRequested };
        }

        // Formato 3: En línea: ofrece/ofrecen/trade X por Y
        const mTextA = /(?:intercambi\w*|trade\w*|ofrecen?|propone\w*|cambi\w*)\s*[:»]?\s*[*_~`]?([^\n\/|]+?)[*_~`]?\s*(?:por|x|\/|a cambio de)\s*[*_~`]?([^\n\/|]+?)[*_~`]?$/im.exec(text);
        if (mTextA) {
            const pjOffered = cleanTradePj(mTextA[1]);
            const pjRequested = cleanTradePj(mTextA[2]);
            if (pjOffered && pjRequested) return { pjOffered, pjRequested };
        }

        return null;
    }

    function evaluateTradeProposal(pjOffered, pjRequested, proposer = "", opts = {}) {
        const options = typeof proposer === "object" && proposer !== null ? proposer : (typeof opts === "object" && opts !== null ? opts : {});
        if (options.isOutgoing || options.direction === "outgoing") {
            return {
                decision: "OUTGOING",
                code: "OWNER_OUTGOING_TRADE",
                reason: `Trade saliente iniciado por el dueño (ofrecido '${pjOffered}' por '${pjRequested}'). No se evalúa auto-rechazo de intocables.`,
            };
        }
        const normOffered = normalizeText(pjOffered);
        const normRequested = normalizeText(pjRequested);

        const cleanReq = extractAnimeAndCleanName(pjRequested);
        const cleanOff = extractAnimeAndCleanName(pjOffered);
        const effRequestedName = cleanReq.name || pjRequested;
        const effOfferedName = cleanOff.name || pjOffered;

        // Buscar en el registro histórico de rolls para obtener información detallada (fuente/anime, valor, género)
        let rollOffered = null;
        let rollRequested = null;

        const rolls = claimRegistry?.rolls || [];
        for (const r of rolls) {
            if (
                !rollOffered &&
                (r.nombreNorm === normOffered ||
                    r.nombreNorm.includes(normOffered) ||
                    normOffered.includes(r.nombreNorm) ||
                    (cleanOff.name && r.nombreNorm === normalizeText(cleanOff.name)))
            ) {
                rollOffered = r;
            }
            if (
                !rollRequested &&
                (r.nombreNorm === normRequested ||
                    r.nombreNorm.includes(normRequested) ||
                    normRequested.includes(r.nombreNorm) ||
                    (cleanReq.name && r.nombreNorm === normalizeText(cleanReq.name)))
            ) {
                rollRequested = r;
            }
            if (rollOffered && rollRequested) break;
        }

        const regOffered = characterRegistryMgr?.getCharacter?.(effOfferedName) || characterRegistryMgr?.getCharacter?.(pjOffered) || null;
        const regRequested = characterRegistryMgr?.getCharacter?.(effRequestedName) || characterRegistryMgr?.getCharacter?.(pjRequested) || null;

        const requestedAnime = rollRequested?.fuente || regRequested?.fuente || cleanReq.anime || "";
        const offeredAnime = rollOffered?.fuente || regOffered?.fuente || cleanOff.anime || "";

        const valOffered = options.valOffered ?? rollOffered?.valor ?? (regOffered?.valor > 0 ? regOffered.valor : null);
        const valRequested = options.valRequested ?? rollRequested?.valor ?? (regRequested?.valor > 0 ? regRequested.valor : null);

        const offeredIsSpecial =
            specialCatalog.isSpecial(pjOffered) ||
            specialCatalog.isSpecial(effOfferedName) ||
            (offeredAnime && specialCatalog.isSpecial(offeredAnime));
        const requestedIsSpecial =
            specialCatalog.isSpecial(pjRequested) ||
            specialCatalog.isSpecial(effRequestedName) ||
            (requestedAnime && specialCatalog.isSpecial(requestedAnime));

        // 1. ¿El personaje pedido es INTOCABLE (o de anime intocable / favorito / wishlist)?
        if (intocablesMgr.isIntocable(pjRequested, requestedAnime) ||
            intocablesMgr.isIntocable(effRequestedName, requestedAnime)) {
            return {
                decision: "REJECT",
                code: "INTOCABLE_REQUESTED",
                reason: `El personaje pedido '${pjRequested}' está en tu lista de INTOCABLES / PROTEGIDOS`,
            };
        }
        if (requestedIsSpecial) {
            if (offeredIsSpecial) {
                const valInfo = valOffered !== null && valRequested !== null ? ` (${valOffered} vs ${valRequested})` : "";
                return {
                    decision: "CONSULT",
                    code: "SPECIAL_FOR_SPECIAL",
                    valOffered,
                    valRequested,
                    reason: `Intercambio de Anime Especial por Anime Especial: ofrecen '${pjOffered}' (${offeredAnime || pjOffered}) por tu '${pjRequested}' (${requestedAnime || pjRequested})${valInfo}; requiere tu confirmación`,
                };
            }
            return {
                decision: "REJECT",
                code: "FAVORITE_ANIME_REQUESTED",
                reason: `El personaje pedido '${pjRequested}' pertenece a un Anime Favorito protegido ('${requestedAnime || pjRequested}')`,
            };
        }
        const currentJid = getMyJid();
        const myOwnerNum = currentJid ? currentJid.split("@")[0].split(":")[0] : "";
        if (wishlistMgr.isWishlistedByOwner(pjRequested, currentJid, myOwnerNum) ||
            wishlistMgr.isWishlistedByOwner(effRequestedName, currentJid, myOwnerNum)) {
            return {
                decision: "REJECT",
                code: "WISHLIST_REQUESTED",
                reason: `El personaje pedido '${pjRequested}' está en tu Wishlist personal`,
            };
        }
        if (requestedAnime && animeWishlistMgr.isWishlistedByOwner(requestedAnime, currentJid, myOwnerNum)) {
            return {
                decision: "REJECT",
                code: "ANIME_WISHLIST_REQUESTED",
                reason: `El personaje pedido '${pjRequested}' pertenece a un Anime en tu Wishlist personal ('${requestedAnime}')`,
            };
        }

        // 2. ¿Nos ofrecen un Anime Favorito o Wishlist a cambio de un Personaje Genérico?
        const offeredIsAnimeWishlist =
            (offeredAnime && animeWishlistMgr.isWishlistedByOwner(offeredAnime, currentJid, myOwnerNum)) ||
            animeWishlistMgr.isWishlistedByOwner(pjOffered, currentJid, myOwnerNum);
        const offeredIsWishlist =
            wishlistMgr.isWishlistedByOwner(pjOffered, currentJid, myOwnerNum) ||
            wishlistMgr.isWishlistedByOwner(effOfferedName, currentJid, myOwnerNum) ||
            offeredIsAnimeWishlist;
        const autoFav = configMgr.data.trade?.auto_accept_favorites !== false;

        if ((offeredIsSpecial || offeredIsWishlist) && autoFav) {
            const tag = offeredIsWishlist
                ? "Wishlist personal"
                : `Anime Favorito (${offeredAnime || pjOffered})`;
            if (valOffered !== null && valRequested !== null && valRequested > 0) {
                const marginPct = Number(configMgr.data.trade?.margin_percent ?? 15);
                const margin = marginPct / 100;
                const ratio = valOffered / valRequested;
                if (ratio < 1.0 - margin) {
                    return {
                        decision: "CONSULT",
                        code: "FAVORITE_VALUE_GAP",
                        valOffered,
                        valRequested,
                        ratio,
                        reason: `Protección de valor: te ofrecen '${pjOffered}' (${tag}, ${valOffered}) por tu '${pjRequested}' (${valRequested}, -${Math.round((1 - ratio) * 100)}%); requiere confirmación manual`,
                    };
                }
            }
            return {
                decision: "ACCEPT",
                code: "UPGRADE_FAVORITE",
                valOffered,
                valRequested,
                reason: `Upgrade de colección: te ofrecen '${pjOffered}' (${tag}) por personaje genérico '${pjRequested}'`,
            };
        }

        // 3. Comparar valores numéricos si están disponibles

        if (valOffered !== null && valRequested !== null && valRequested > 0) {
            const ratio = valOffered / valRequested;
            const marginPct = Number(configMgr.data.trade?.margin_percent ?? 15);
            const margin = marginPct / 100;

            if (ratio >= 1.0 + margin) {
                return {
                    decision: "ACCEPT",
                    code: "VALUE_PROFIT",
                    valOffered,
                    valRequested,
                    ratio,
                    reason: `Ganancia neta de valor (+${Math.round((ratio - 1) * 100)}%): ${valOffered} vs ${valRequested}`,
                };
            }
            if (ratio < 1.0 - margin) {
                return {
                    decision: "REJECT",
                    code: "VALUE_LOSS",
                    valOffered,
                    valRequested,
                    ratio,
                    reason: `Oferta muy baja (-${Math.round((1 - ratio) * 100)}% valor): ${valOffered} vs ${valRequested}`,
                };
            }
            return {
                decision: "CONSULT",
                code: "BALANCED_TRADE",
                valOffered,
                valRequested,
                ratio,
                reason: `Trade parejo dentro del margen ±${marginPct}% (${valOffered} vs ${valRequested})`,
            };
        }

        return {
            decision: "CONSULT",
            code: "UNKNOWN_VALUES",
            valOffered,
            valRequested,
            reason: `Valores de '${pjOffered}' o '${pjRequested}' no encontrados en memoria; requiere confirmación manual`,
        };
    }

    return {
        isOwnerUser,
        parseTradeProposalFromText,
        evaluateTradeProposal,
    };
}

module.exports = {
    extractAnimeAndCleanName,
    cleanTradePj,
    createTradeEngine,
};
