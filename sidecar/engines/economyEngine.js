// Motor y scheduler de economía para Nagato / luis Bot (#daily, #dep all, #w, #slut, #crime)
// Respeta cooldowns reales (+2s de margen), batching de #dep all (60 min por defecto) y prioridad absoluta al Gacha.

const { parseEconomyCooldown, parseEconomyReward } = require("../parsers/economyParser.js");

const COOLDOWN_MARGIN_SEC = 2;
const ECONOMY_COMMAND_GAP_MS = 2000;

const BASE_COOLDOWNS_SEC = {
    "#w": 60,
    "#slut": 240,
    "#crime": 300,
    "#daily": 86400,
};

const UNKNOWN_RW_COOLDOWN_INTERVAL_MIN = 60;

const DISPATCH_ORDER = [
    { command: "#daily", configKey: "auto_daily" },
    { command: "#dep all", configKey: "auto_deposit" },
    { command: "#buy 1", configKey: "auto_buy_rw_reset" },
    { command: "#w", configKey: "auto_work" },
    { command: "#slut", configKey: "auto_slut" },
    { command: "#crime", configKey: "auto_crime" },
];

class EconomyEngine {
    constructor(options = {}) {
        this.nextAllowedAt = {
            "#daily": 0,
            "#dep all": 0,
            "#buy 1": 0,
            "#w": 0,
            "#slut": 0,
            "#crime": 0,
        };
        this.lastSentAt = {};
        this.lastAnySentAt = 0;
        this.minGapMs = typeof options.minGapMs === "number" && options.minGapMs >= 0
            ? options.minGapMs
            : ECONOMY_COMMAND_GAP_MS;
        this.lastReward = null;
        this.unknownRwFallbackAnchor = null;
    }

    /**
     * Marca un comando como enviado y programa su cooldown base + 2s de margen.
     * @param {string} command
     * @param {number} [nowMs]
     * @param {object} [economyCfg]
     */
    markCommandSent(command, nowMs = Date.now(), economyCfg = {}) {
        const cmd = command === "#work" ? "#w" : (command === "#buy" ? "#buy 1" : command);
        this.lastSentAt[cmd] = nowMs;
        this.lastAnySentAt = nowMs;

        if (cmd === "#dep all") {
            const intervalMin = Number(economyCfg.deposit_interval_min);
            const effectiveMin = Number.isFinite(intervalMin) && intervalMin > 0 ? intervalMin : 60;
            this.nextAllowedAt["#dep all"] = nowMs + effectiveMin * 60_000;
            return;
        }

        if (cmd === "#buy 1") {
            const intervalMin = Number(economyCfg.buy_rw_reset_interval_min);
            const effectiveMin = Number.isFinite(intervalMin) && intervalMin > 0 ? intervalMin : 240;
            this.nextAllowedAt["#buy 1"] = nowMs + effectiveMin * 60_000;
            return;
        }

        const baseSec = BASE_COOLDOWNS_SEC[cmd];
        if (typeof baseSec === "number") {
            this.nextAllowedAt[cmd] = nowMs + (baseSec + COOLDOWN_MARGIN_SEC) * 1000;
        }
    }

    /**
     * Procesa una respuesta de Nagato para actualizar cooldowns reales (+2s) o registrar recompensas.
     * @param {string} text
     * @param {number} [nowMs]
     * @returns {object | null}
     */
    handleEconomyMessage(text, nowMs = Date.now()) {
        const cd = parseEconomyCooldown(text);
        if (cd && cd.command in this.nextAllowedAt) {
            const nextAt = nowMs + (cd.seconds + COOLDOWN_MARGIN_SEC) * 1000;
            this.nextAllowedAt[cd.command] = nextAt;
            return {
                type: "cooldown",
                command: cd.command,
                seconds: cd.seconds,
                nextAllowedAt: nextAt,
            };
        }

        const reward = parseEconomyReward(text);
        if (reward) {
            this.lastReward = { ...reward, at: nowMs };
            if (reward.command === "#daily") {
                this.nextAllowedAt["#daily"] = nowMs + (BASE_COOLDOWNS_SEC["#daily"] + COOLDOWN_MARGIN_SEC) * 1000;
            }
            return {
                type: "reward",
                command: reward.command,
                amount: reward.amount,
            };
        }

        return null;
    }

    /**
     * Devuelve el siguiente comando de economía listo para despachar (máximo uno por tick),
     * o null si está desactivado, todos en cooldown, o hay trabajo prioritario de Gacha pendiente.
     * @param {object} economyCfg
     * @param {number} [nowMs]
     * @param {boolean} [hasPendingGachaWork]
     * @param {{ rwCooldownActive?: boolean, claimAvailable?: boolean, rwRecentlySent?: boolean }} [options]
     * @returns {string | null}
     */
    getNextEconomyCommand(economyCfg, nowMs = Date.now(), hasPendingGachaWork = false, options = {}) {
        if (!economyCfg || economyCfg.enabled !== true) return null;
        if (hasPendingGachaWork) return null;
        if (this.lastAnySentAt > 0 && nowMs - this.lastAnySentAt < this.minGapMs) return null;

        const rwCdState = options && typeof options.rwCooldownActive === "boolean"
            ? options.rwCooldownActive
            : undefined;
        const claimAvailable = options && typeof options.claimAvailable === "boolean"
            ? options.claimAvailable
            : undefined;
        const rwRecentlySent = options && typeof options.rwRecentlySent === "boolean"
            ? options.rwRecentlySent
            : undefined;

        for (const entry of DISPATCH_ORDER) {
            if (economyCfg[entry.configKey] !== true) continue;
            const readyAt = this.nextAllowedAt[entry.command] || 0;
            if (nowMs < readyAt) continue;

            if (entry.command === "#buy 1") {
                // No comprar reset de #rw si no tiene claim disponible (es inmediato, no acumulable)
                if (claimAvailable === false) continue;
                // No comprar si no ha tirado un #rw recientemente (o aún no pasan 2s)
                if (rwRecentlySent === false) continue;
                if (rwCdState === false) continue;
                if (rwCdState === undefined) {
                    if (this.unknownRwFallbackAnchor === null) {
                        this.unknownRwFallbackAnchor = nowMs;
                    }
                    if (nowMs < this.unknownRwFallbackAnchor + UNKNOWN_RW_COOLDOWN_INTERVAL_MIN * 60_000) {
                        continue;
                    }
                }
            }

            return entry.command;
        }

        return null;
    }

    /**
     * Resumen serializable para el dashboard WebSocket.
     * @param {number} [nowMs]
     */
    getStatus(nowMs = Date.now()) {
        const cooldowns = {};
        for (const cmd of Object.keys(this.nextAllowedAt)) {
            const remMs = (this.nextAllowedAt[cmd] || 0) - nowMs;
            cooldowns[cmd] = remMs > 0 ? Math.ceil(remMs / 1000) : 0;
        }
        return {
            cooldowns,
            lastReward: this.lastReward,
        };
    }
}

module.exports = {
    COOLDOWN_MARGIN_SEC,
    ECONOMY_COMMAND_GAP_MS,
    BASE_COOLDOWNS_SEC,
    DISPATCH_ORDER,
    EconomyEngine,
};
