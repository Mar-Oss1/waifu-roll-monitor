const fs = require("fs");
const {normalizeText} = require("../utils/text.js");

class ClaimRegistry {
    constructor(filePath, options = {}) {
        this.filePath = filePath;
        this.saveDebounceMs = typeof options.saveDebounceMs === "number" ? options.saveDebounceMs : 2000;
        this._saveTimer = null;
        this._dirty = false;
        this._writing = false;
        this.claimedMessageIds = new Set();
        this.claimedCharacters = new Set();
        this.inFlightLocks = new Set();
        this.rolls = [];
        this.events = [];
        this.lastClaimAt = 0;
        this.nextRollAt = 0;
        this.lastGlobalAcceptedAt = 0;
        this.lastAcceptedPerChar = {};
        this.lending = {
            history: [],
            users: {},
            stats: {
                totalPrestamos: 0,
                totalDevueltos: 0,
            },
        };
        this._load();
    }

    _load() {
        if (!this.filePath || !fs.existsSync(this.filePath)) return;
        try {
            const data = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
            (data.claimedCharacters || []).forEach((c) => this.claimedCharacters.add(normalizeText(c)));
            (data.claimedMessageIds || []).slice(-500).forEach((id) => this.claimedMessageIds.add(id));
            this.rolls = (data.rolls || []).slice(0, 300);
            this.events = (data.events || []).slice(0, 200);
            this.lastClaimAt = data.lastClaimAt || 0;
            this.nextRollAt = data.nextRollAt || 0;
            this.lastGlobalAcceptedAt = data.lastGlobalAcceptedAt || 0;
            this.lastAcceptedPerChar = data.lastAcceptedPerChar || {};
            if (data.lending) {
                this.lending = {
                    history: Array.isArray(data.lending.history) ? data.lending.history : [],
                    users: typeof data.lending.users === "object" && data.lending.users !== null ? data.lending.users : {},
                    stats: {
                        totalPrestamos: Number(data.lending.stats?.totalPrestamos || 0),
                        totalDevueltos: Number(data.lending.stats?.totalDevueltos || 0),
                    },
                };
            }
        } catch (e) {
            console.warn("[sidecar][state] Error cargando estado:", e.message);
        }
    }

    _buildPayloadString() {
        const payload = {
            updatedAt: new Date().toISOString(),
            lastClaimAt: this.lastClaimAt,
            nextRollAt: this.nextRollAt,
            lastGlobalAcceptedAt: this.lastGlobalAcceptedAt,
            lastAcceptedPerChar: this.lastAcceptedPerChar,
            claimedCharacters: Array.from(this.claimedCharacters),
            claimedMessageIds: Array.from(this.claimedMessageIds).slice(-500),
            rolls: this.rolls.slice(0, 300),
            events: this.events.slice(0, 200),
            lending: this.lending,
        };
        return JSON.stringify(payload, null, 2);
    }

    _flushAsync() {
        if (!this._dirty || !this.filePath) return;
        if (this._writing) return;
        this._dirty = false;
        this._writing = true;
        let content;
        try {
            content = this._buildPayloadString();
        } catch (e) {
            this._writing = false;
            console.warn("[sidecar][state] Error serializando estado:", e.message);
            return;
        }
        fs.writeFile(this.filePath, content, "utf8", (err) => {
            this._writing = false;
            if (err) {
                console.warn("[sidecar][state] Error guardando estado:", err.message);
            }
            if (this._dirty) {
                this.save();
            }
        });
    }

    flushSync() {
        if (this._saveTimer) {
            clearTimeout(this._saveTimer);
            this._saveTimer = null;
        }
        if (!this.filePath) return;
        if (!this._dirty && fs.existsSync(this.filePath)) return;
        try {
            this._dirty = false;
            fs.writeFileSync(this.filePath, this._buildPayloadString(), "utf8");
        } catch (e) {
            console.warn("[sidecar][state] Error guardando estado:", e.message);
        }
    }

    save(options = {}) {
        if (!this.filePath) return;
        if (options && options.immediate) {
            this._dirty = true;
            this.flushSync();
            return;
        }
        this._dirty = true;
        if (this._saveTimer) {
            clearTimeout(this._saveTimer);
        }
        this._saveTimer = setTimeout(() => {
            this._saveTimer = null;
            this._flushAsync();
        }, this.saveDebounceMs);
        if (typeof this._saveTimer.unref === "function") {
            this._saveTimer.unref();
        }
    }

    hasBeenClaimed(messageId, nombreNorm) {
        if (messageId && (this.claimedMessageIds.has(messageId) || this.inFlightLocks.has(messageId))) {
            return {duplicate: true, reason: `El mensaje (${messageId}) ya fue reclamado`};
        }
        if (
            nombreNorm &&
            (this.claimedCharacters.has(nombreNorm) || this.inFlightLocks.has(`char:${nombreNorm}`))
        ) {
            return {duplicate: true, reason: `El personaje '${nombreNorm}' ya fue reclamado previamente`};
        }
        return {duplicate: false, reason: null};
    }

    acquireLockAndMark(messageId, nombreNorm) {
        const check = this.hasBeenClaimed(messageId, nombreNorm);
        if (check.duplicate) return false;
        if (messageId) {
            this.inFlightLocks.add(messageId);
            this.claimedMessageIds.add(messageId);
        }
        if (nombreNorm) {
            this.inFlightLocks.add(`char:${nombreNorm}`);
            this.claimedCharacters.add(nombreNorm);
        }
        this.save();
        return true;
    }

    unclaimCharacter(nombreRaw, messageId = null) {
        const norm = normalizeText(nombreRaw);
        if (norm) {
            this.claimedCharacters.delete(norm);
            this.inFlightLocks.delete(`char:${norm}`);
        }
        if (messageId) {
            this.claimedMessageIds.delete(messageId);
            this.inFlightLocks.delete(messageId);
        }
        this.save();
    }

    recordRoll(rollEntry) {
        this.rolls.unshift(rollEntry);
        if (this.rolls.length > 300) this.rolls.length = 300;
        if (rollEntry.accepted) {
            const now = Date.now();
            this.lastGlobalAcceptedAt = now;
            this.lastAcceptedPerChar[rollEntry.nombreNorm] = now;
        }
        this.save();
    }

    logEvent(type, details) {
        const evt = {ts: new Date().toISOString(), type, details};
        this.events.unshift(evt);
        if (this.events.length > 200) this.events.length = 200;
        this.save();
        return evt;
    }

    recordLendSuccess({userJid, userName, userNumber, character, valor, genero, fuente, isSpecial}) {
        const id = `lend_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const record = {
            id,
            timestamp: new Date().toISOString(),
            userJid: userJid || null,
            userName: userName || userNumber || "Desconocido",
            userNumber: userNumber || (userJid ? userJid.split("@")[0].split(":")[0] : "Desconocido"),
            character: character || "Desconocido",
            characterNorm: normalizeText(character || ""),
            valor: Number(valor) || 0,
            genero: genero || "Desconocido",
            fuente: fuente || "Desconocido",
            isSpecial: !!isSpecial,
            returned: false,
        };

        this.lending.history.unshift(record);
        if (this.lending.history.length > 300) this.lending.history.length = 300;

        const uKey = record.userNumber || userJid || record.userName;
        if (!this.lending.users[uKey]) {
            this.lending.users[uKey] = {
                jid: userJid || null,
                name: record.userName,
                number: record.userNumber,
                prestamosHechos: 0,
                prestamosDevueltos: 0,
                deudaActual: 0,
                lastLendAt: null,
            };
        }
        const u = this.lending.users[uKey];
        u.name = record.userName;
        u.number = record.userNumber;
        if (userJid && !u.jid) u.jid = userJid;
        u.prestamosHechos = (u.prestamosHechos || 0) + 1;
        u.deudaActual = Math.max(0, u.prestamosHechos - (u.prestamosDevueltos || 0));
        u.lastLendAt = record.timestamp;

        this.lending.stats.totalPrestamos = (this.lending.stats.totalPrestamos || 0) + 1;

        this.save();
        return record;
    }

    recordLendReturn(userJidOrNumber, count = 1) {
        if (!userJidOrNumber) return null;
        const normTarget = normalizeText(String(userJidOrNumber)).replace(/@s\.whatsapp\.net$/, "");
        let uKey = Object.keys(this.lending.users).find((k) => {
            const u = this.lending.users[k];
            if (k === userJidOrNumber) return true;
            if (u.jid && u.jid === userJidOrNumber) return true;
            if (u.number && u.number === normTarget) return true;
            if (normalizeText(u.name) === normTarget) return true;
            return false;
        });

        if (!uKey) {
            uKey = normTarget;
            this.lending.users[uKey] = {
                jid: String(userJidOrNumber).includes("@") ? userJidOrNumber : `${normTarget}@s.whatsapp.net`,
                name: normTarget,
                number: normTarget,
                prestamosHechos: 0,
                prestamosDevueltos: 0,
                deudaActual: 0,
                lastLendAt: null,
            };
        }

        const u = this.lending.users[uKey];
        const qty = Math.max(1, Number(count) || 1);
        u.prestamosDevueltos = (u.prestamosDevueltos || 0) + qty;
        u.deudaActual = Math.max(0, (u.prestamosHechos || 0) - u.prestamosDevueltos);

        this.lending.stats.totalDevueltos = (this.lending.stats.totalDevueltos || 0) + qty;

        let pendingToMark = qty;
        for (let i = this.lending.history.length - 1; i >= 0 && pendingToMark > 0; i--) {
            const h = this.lending.history[i];
            if ((h.userNumber === u.number || (h.userJid && h.userJid === u.jid)) && !h.returned) {
                h.returned = true;
                h.returnedAt = new Date().toISOString();
                pendingToMark--;
            }
        }

        this.save();
        return u;
    }

    getUserLendingStats(userJidOrNumber) {
        if (!userJidOrNumber) return { prestamosHechos: 0, prestamosDevueltos: 0, deudaActual: 0, name: "", number: "" };
        const normTarget = normalizeText(String(userJidOrNumber)).replace(/@s\.whatsapp\.net$/, "");
        const u = Object.values(this.lending.users).find(
            (usr) =>
                usr.jid === userJidOrNumber ||
                usr.number === normTarget ||
                normalizeText(usr.name) === normTarget
        );
        if (!u) {
            return {
                name: normTarget,
                number: normTarget,
                prestamosHechos: 0,
                prestamosDevueltos: 0,
                deudaActual: 0,
            };
        }
        return {
            name: u.name,
            number: u.number,
            prestamosHechos: u.prestamosHechos || 0,
            prestamosDevueltos: u.prestamosDevueltos || 0,
            deudaActual: Math.max(0, (u.prestamosHechos || 0) - (u.prestamosDevueltos || 0)),
        };
    }

    deleteLendingUser(userJidOrNumber) {
        if (!userJidOrNumber) return null;
        const normTarget = normalizeText(String(userJidOrNumber)).replace(/@s\.whatsapp\.net$/, "");
        const uKey = Object.keys(this.lending.users).find((k) => {
            const u = this.lending.users[k];
            if (k === userJidOrNumber) return true;
            if (u.jid && u.jid === userJidOrNumber) return true;
            if (u.number && u.number === normTarget) return true;
            if (normalizeText(u.name) === normTarget) return true;
            return false;
        });
        if (!uKey) return null;
        const removed = this.lending.users[uKey];
        delete this.lending.users[uKey];
        this.save({ immediate: true });
        return removed;
    }

    clearLendingHistory() {
        const count = this.lending.history.length;
        this.lending.history = [];
        this.save({ immediate: true });
        return count;
    }
}

module.exports = {
    ClaimRegistry,
};
