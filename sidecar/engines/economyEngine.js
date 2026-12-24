// Motor y scheduler de economía para Nagato / luis Bot (#daily, #dep all, #w, #slut, #crime)
// Respeta cooldowns reales (+2s de margen), batching de #dep all (60 min por defecto) y prioridad absoluta al Gacha.

const {
    parseEconomyCooldown,
    parseEconomyReward,
    parseBuyRwResetResponse,
} = require("../parsers/economyParser.js");

const COOLDOWN_MARGIN_SEC = 2;
const BUY_RW_COOLDOWN_MARGIN_SEC = 1;
const ECONOMY_COMMAND_GAP_MS = 2000;
const BUY_RW_MIN_REMAINING_SEC = 600;
const BUY_RW_INSUFFICIENT_FUNDS_PAUSE_MIN = 30;
const DEFAULT_BUY_RW_INTERVAL_MIN = 240;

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
        this.tempFarmingActive = false;
        this.tempFarmingUntil = 0;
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
            const effectiveMin = Number.isFinite(intervalMin) && intervalMin > 0 ? intervalMin : DEFAULT_BUY_RW_INTERVAL_MIN;
            this.nextAllowedAt["#buy 1"] = nowMs + effectiveMin * 60_000;
            return;
        }

        const baseSec = BASE_COOLDOWNS_SEC[cmd];
        if (typeof baseSec === "number") {
            this.nextAllowedAt[cmd] = nowMs + (baseSec + COOLDOWN_MARGIN_SEC) * 1000;
        }
    }

    /**
     * Procesa una respuesta de Nagato para actualizar cooldowns reales (+2s, o +1s para #buy 1),
     * manejar resultados de #buy 1 (éxito, cooldown, sin fondos) o registrar recompensas.
     * @param {string} text
     * @param {number} [nowMs]
     * @param {object} [economyCfg]
     * @returns {object | null}
     */
    handleEconomyMessage(text, nowMs = Date.now(), economyCfg = {}) {
        const buyRes = parseBuyRwResetResponse(text);
        if (buyRes) {
            if (buyRes.status === "success") {
                const intervalMin = Number(economyCfg.buy_rw_reset_interval_min);
                const effectiveMin = Number.isFinite(intervalMin) && intervalMin > 0 ? intervalMin : DEFAULT_BUY_RW_INTERVAL_MIN;
                this.nextAllowedAt["#buy 1"] = Math.max(
                    this.nextAllowedAt["#buy 1"] || 0,
                    nowMs + effectiveMin * 60_000
                );
                this.tempFarmingActive = false;
                this.tempFarmingUntil = 0;
                return {
                    type: "buy_rw_reset_success",
                    command: "#buy 1",
                    cost: buyRes.cost,
                };
            }
            if (buyRes.status === "cooldown") {
                const nextAt = nowMs + (buyRes.seconds + BUY_RW_COOLDOWN_MARGIN_SEC) * 1000;
                this.nextAllowedAt["#buy 1"] = nextAt;
                return {
                    type: "cooldown",
                    command: "#buy 1",
                    seconds: buyRes.seconds,
                    nextAllowedAt: nextAt,
                };
            }
            if (buyRes.status === "insufficient_funds") {
                const nextAt = nowMs + BUY_RW_INSUFFICIENT_FUNDS_PAUSE_MIN * 60_000;
                this.nextAllowedAt["#buy 1"] = nextAt;
                this.tempFarmingActive = true;
                this.tempFarmingUntil = nextAt;
                return {
                    type: "insufficient_funds",
                    command: "#buy 1",
                    insufficientFunds: true,
                    cost: buyRes.cost,
                    balance: buyRes.balance,
                    nextAllowedAt: nextAt,
                    tempFarmingActive: true,
                };
            }
        }

        const cd = parseEconomyCooldown(text);
        if (cd && cd.command in this.nextAllowedAt) {
            const marginSec = cd.command === "#buy 1" ? BUY_RW_COOLDOWN_MARGIN_SEC : COOLDOWN_MARGIN_SEC;
            const nextAt = nowMs + (cd.seconds + marginSec) * 1000;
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
     * @param {{ rwCooldownActive?: boolean, rwRemainingSec?: number, claimAvailable?: boolean, rwRecentlySent?: boolean }} [options]
     * @returns {string | null}
     */
    getNextEconomyCommand(economyCfg, nowMs = Date.now(), hasPendingGachaWork = false, options = {}) {
        if (!economyCfg || economyCfg.enabled !== true) return null;
        if (hasPendingGachaWork) return null;
        if (this.lastAnySentAt > 0 && nowMs - this.lastAnySentAt < this.minGapMs) return null;

        if (this.tempFarmingActive && nowMs >= this.tempFarmingUntil) {
            this.tempFarmingActive = false;
            this.tempFarmingUntil = 0;
        }

        // Farmeo seguro temporal solo en memoria (no muta economyCfg ni bot_config.json)
        const effectiveCfg = this.tempFarmingActive
            ? {
                ...economyCfg,
                auto_work: true,
                auto_daily: true,
                auto_deposit: true,
            }
            : economyCfg;

        const rwRemainingSec = options && typeof options.rwRemainingSec === "number"
            ? options.rwRemainingSec
            : undefined;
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
            if (effectiveCfg[entry.configKey] !== true) continue;
            const readyAt = this.nextAllowedAt[entry.command] || 0;
            if (nowMs < readyAt) continue;

            if (entry.command === "#buy 1") {
                // No comprar reset de #rw si no tiene claim disponible (es inmediato, no acumulable)
                if (claimAvailable === false) continue;
                // No comprar si no ha tirado un #rw recientemente (o aún no pasan 2s)
                if (rwRecentlySent === false) continue;
                // Regla estricta: solo comprar si el cooldown de #rw es mayor a 10 minutos (> 600s)
                if (rwRemainingSec !== undefined) {
                    if (rwRemainingSec <= BUY_RW_MIN_REMAINING_SEC) continue;
                } else {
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
            tempFarmingActive: this.tempFarmingActive,
        };
    }
}

module.exports = {
    COOLDOWN_MARGIN_SEC,
    BUY_RW_COOLDOWN_MARGIN_SEC,
    ECONOMY_COMMAND_GAP_MS,
    BUY_RW_MIN_REMAINING_SEC,
    BUY_RW_INSUFFICIENT_FUNDS_PAUSE_MIN,
    DEFAULT_BUY_RW_INTERVAL_MIN,
    BASE_COOLDOWNS_SEC,
    DISPATCH_ORDER,
    EconomyEngine,
};
