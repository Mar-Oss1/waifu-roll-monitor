const {isRollStateClaimed, normalizeText} = require("../utils/text.js");

function compareValue(val, threshold, op) {
    switch (op) {
        case ">":
            return val > threshold;
        case ">=":
            return val >= threshold;
        case "<":
            return val < threshold;
        case "<=":
            return val <= threshold;
        case "==":
            return val === threshold;
        default:
            return val >= threshold;
    }
}

function evaluateClaimDecision(roll, {catalog, registry, cfg, filters = {}, cooldowns = {}}) {
    if (!roll) {
        return {allow: false, code: "INVALID_ROLL", reason: "Roll inválido"};
    }

    const autoCfg = cfg.automation ? cfg.automation : cfg;
    const fMin = autoCfg.female_min_valor ?? autoCfg.femaleMinValor ?? 10000;
    const fCmp = autoCfg.female_compare ?? autoCfg.femaleCompare ?? ">=";
    const mMin = autoCfg.male_min_valor ?? autoCfg.maleMinValor ?? 15000;
    const mCmp = autoCfg.male_compare ?? autoCfg.maleCompare ?? ">=";

    // 1. Verificar si en el propio texto del roll ya figura como reclamado
    if (isRollStateClaimed(roll.estado)) {
        return {
            allow: false,
            code: "ALREADY_CLAIMED_IN_ROLL",
            reason: `Estado del roll indica que ya tiene dueño ('${roll.estado}')`,
        };
    }

    // 2. Verificar idempotencia / no duplicados en memoria y persistencia
    const dup = registry.hasBeenClaimed(roll.messageId, roll.nombreNorm);
    if (dup.duplicate) {
        return {
            allow: false,
            code: "DUPLICATE_CLAIM",
            reason: dup.reason,
        };
    }

    // 3. Cooldowns por regla (global_seconds y per_character_seconds de config.yaml)
    const now = Date.now();
    if (cooldowns.global_seconds > 0 && registry.lastGlobalAcceptedAt > 0) {
        const limit = registry.lastGlobalAcceptedAt + (cooldowns.global_seconds * 1000);
        if (now < limit) {
            return {
                allow: false,
                code: "GLOBAL_RULE_COOLDOWN",
                reason: `Cooldown global de filtro activo (${Math.ceil((limit - now) / 1000)}s)`,
            };
        }
    }
    if (cooldowns.per_character_seconds > 0 && registry.lastAcceptedPerChar[roll.nombreNorm]) {
        const limit = registry.lastAcceptedPerChar[roll.nombreNorm] + (cooldowns.per_character_seconds * 1000);
        if (now < limit) {
            return {
                allow: false,
                code: "CHAR_RULE_COOLDOWN",
                reason: `Cooldown de personaje activo para ${roll.nombre}`,
            };
        }
    }

    // 3b. Regla prioritaria de PERSONAJES DE EVENTO (prioridad Wishlist)
    // Aplica a cualquier género y valor, omitiendo filters.*, cuando claim_events está activo.
    const claimEventsEnabled = (autoCfg.claim_events ?? true) === true;
    if (claimEventsEnabled && roll.evento) {
        return {
            allow: true,
            code: "EVENT_PRIORITY_CLAIM",
            reason: `Evento: ${roll.evento} (prioridad Wishlist)`,
        };
    }

    // 4. Regla prioritaria de ANIMES ESPECIALES
    // Solo las mujeres tienen pase directo sin importar valor.
    // Hombres y Desconocidos continúan al paso 6 para evaluarse por su valor (male_min_valor).
    if (catalog.isSpecial(roll.fuente) && roll.genderClass === "female") {
        return {
            allow: true,
            code: "SPECIAL_ANIME_FEMALE",
            reason: `Anime especial '${roll.fuente}' + Mujer ('${roll.genero}')`,
        };
    }

    // 5. Filtros adicionales (filters de config.yaml para animes NO especiales)
    if (filters.min_valor > 0 && roll.valor < filters.min_valor) {
        return {
            allow: false,
            code: "FILTER_MIN_VALOR",
            reason: `Valor ${roll.valor} menor al filtro general (${filters.min_valor})`,
        };
    }
    if (Array.isArray(filters.generos) && filters.generos.length > 0) {
        const allowedG = new Set(filters.generos.map(normalizeText));
        if (!allowedG.has(normalizeText(roll.genero))) {
            return {
                allow: false,
                code: "FILTER_GENERO",
                reason: `Género '${roll.genero}' no está en filters.generos`,
            };
        }
    }
    if (Array.isArray(filters.estados) && filters.estados.length > 0) {
        const allowedE = new Set(filters.estados.map(normalizeText));
        if (!allowedE.has(normalizeText(roll.estado))) {
            return {
                allow: false,
                code: "FILTER_ESTADO",
                reason: `Estado '${roll.estado}' no está en filters.estados`,
            };
        }
    }
    if (Array.isArray(filters.fuentes) && filters.fuentes.length > 0) {
        const allowedF = new Set(filters.fuentes.map(normalizeText));
        if (!allowedF.has(roll.fuenteNorm)) {
            return {
                allow: false,
                code: "FILTER_FUENTE",
                reason: `Fuente '${roll.fuente}' no está en filters.fuentes`,
            };
        }
    }
    if (filters.nombre_regex) {
        try {
            const re = new RegExp(filters.nombre_regex, "i");
            if (!re.test(roll.nombre)) {
                return {
                    allow: false,
                    code: "FILTER_NOMBRE_REGEX",
                    reason: `Nombre '${roll.nombre}' no coincide con regex '${filters.nombre_regex}'`,
                };
            }
        } catch {
        }
    }

    // 6. Evaluación estándar por Género y Valor (Mujeres normales, Hombres y Desconocidos/Pokémon)
    if (roll.genderClass === "female") {
        const ok = compareValue(roll.valor, fMin, fCmp);
        return {
            allow: ok,
            code: ok ? "NORMAL_FEMALE_OK" : "NORMAL_FEMALE_LOW_VALUE",
            reason: ok
                ? `Mujer con valor ${roll.valor} cumple ${fCmp} ${fMin}`
                : `Mujer con valor ${roll.valor} no cumple ${fCmp} ${fMin}`,
        };
    }

    // Hombres y Género Desconocido/Ambos/Pokémon usan el umbral male_min_valor
    const ok = compareValue(roll.valor, mMin, mCmp);
    const label = roll.genderClass === "male" ? "Hombre" : `Género '${roll.genero}'`;
    return {
        allow: ok,
        code: ok ? "VALUE_THRESHOLD_OK" : "VALUE_THRESHOLD_LOW",
        reason: ok
            ? `${label} con valor ${roll.valor} cumple ${mCmp} ${mMin}`
            : `${label} con valor ${roll.valor} no cumple ${mCmp} ${mMin}`,
    };
}

module.exports = {
    compareValue,
    evaluateClaimDecision,
};
