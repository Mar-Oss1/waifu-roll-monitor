const fs = require("fs");
const {normalizeText} = require("../utils/text.js");

class CharacterRegistryManager {
    constructor(filePath, options = {}) {
        this.filePath = filePath;
        this.saveDebounceMs = typeof options.saveDebounceMs === "number" ? options.saveDebounceMs : 2000;
        this._saveTimer = null;
        this._dirty = false;
        this._writing = false;
        this.characters = new Map(); // key: nombreNorm -> character object
        this.reload();
    }

    reload() {
        if (!this.filePath || !fs.existsSync(this.filePath)) {
            this.save({immediate: true});
            return;
        }
        try {
            const raw = fs.readFileSync(this.filePath, "utf8");
            const data = JSON.parse(raw);
            this.characters.clear();
            const list = data.characters
                ? (Array.isArray(data.characters) ? data.characters : Object.values(data.characters))
                : [];
            for (const c of list) {
                if (c && c.nombre) {
                    const norm = c.nombreNorm || normalizeText(c.nombre);
                    this.characters.set(norm, {
                        nombre: c.nombre,
                        nombreNorm: norm,
                        fuente: c.fuente || null,
                        fuenteNorm: c.fuente ? normalizeText(c.fuente) : null,
                        valor: Number(c.valor || 0),
                        estado: c.estado === "reclamado" ? "reclamado" : "libre",
                        owner: c.owner || null,
                        source: c.source || "unknown",
                        updatedAt: Number(c.updatedAt || Date.now()),
                        updatedAtIso: c.updatedAtIso || new Date(c.updatedAt || Date.now()).toISOString(),
                    });
                }
            }
        } catch (e) {
            console.error("[sidecar][radar] Error leyendo character_registry.json:", e.message);
        }
    }

    _buildPayloadString() {
        const charObj = {};
        const sortedKeys = Array.from(this.characters.keys()).sort();
        for (const k of sortedKeys) {
            charObj[k] = this.characters.get(k);
        }
        const payload = {
            version: 1,
            description: "Registro y radar de personajes, dueños y estados observados en rolls, harems, fichas y winfo.",
            updatedAt: new Date().toISOString(),
            totalCharacters: this.characters.size,
            characters: charObj,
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
            console.error("[sidecar][radar] Error serializando character_registry.json:", e.message);
            return;
        }
        fs.writeFile(this.filePath, content, "utf8", (err) => {
            this._writing = false;
            if (err) {
                console.error("[sidecar][radar] Error guardando character_registry.json:", err.message);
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
            console.error("[sidecar][radar] Error guardando character_registry.json:", e.message);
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

    recordCharacter(charData, source = "unknown") {
        if (!charData || !charData.nombre) return null;
        const norm = normalizeText(charData.nombre);
        const existing = this.characters.get(norm);

        const now = Date.now();
        const nowIso = new Date(now).toISOString();

        let estado = "libre";
        if (charData.estado) {
            const st = String(charData.estado).toLowerCase();
            if (st.includes("reclam") || st.includes("claim") || st.includes("casad")) {
                estado = "reclamado";
            }
        }

        let owner = charData.owner || null;
        if (estado === "libre") {
            owner = null;
        } else if (!owner && existing?.owner) {
            owner = existing.owner;
        }

        const fuente = charData.fuente || existing?.fuente || null;
        const valor = (typeof charData.valor === "number" && charData.valor > 0)
            ? charData.valor
            : (existing?.valor || 0);

        const record = {
            nombre: charData.nombre,
            nombreNorm: norm,
            fuente,
            fuenteNorm: fuente ? normalizeText(fuente) : null,
            valor,
            estado,
            owner,
            source: source || charData.source || existing?.source || "unknown",
            updatedAt: now,
            updatedAtIso: nowIso,
        };

        this.characters.set(norm, record);
        this.save();
        return record;
    }

    recordBatch(list, source = "unknown") {
        if (!Array.isArray(list) || list.length === 0) return [];
        const records = [];
        const now = Date.now();
        const nowIso = new Date(now).toISOString();

        for (const item of list) {
            if (!item || !item.nombre) continue;
            const norm = normalizeText(item.nombre);
            const existing = this.characters.get(norm);

            let estado = "libre";
            if (item.estado) {
                const st = String(item.estado).toLowerCase();
                if (st.includes("reclam") || st.includes("claim") || st.includes("casad")) {
                    estado = "reclamado";
                }
            }

            let owner = item.owner || null;
            if (estado === "libre") {
                owner = null;
            } else if (!owner && existing?.owner) {
                owner = existing.owner;
            }

            const fuente = item.fuente || existing?.fuente || null;
            const valor = (typeof item.valor === "number" && item.valor > 0)
                ? item.valor
                : (existing?.valor || 0);

            const rec = {
                nombre: item.nombre,
                nombreNorm: norm,
                fuente,
                fuenteNorm: fuente ? normalizeText(fuente) : null,
                valor,
                estado,
                owner,
                source: source || item.source || existing?.source || "unknown",
                updatedAt: now,
                updatedAtIso: nowIso,
            };
            this.characters.set(norm, rec);
            records.push(rec);
        }

        this.save();
        return records;
    }

    get(nombre) {
        if (!nombre) return null;
        const norm = normalizeText(nombre);
        return this.characters.get(norm) || null;
    }

    find(query) {
        if (!query) return Array.from(this.characters.values());
        const qNorm = normalizeText(query);
        const results = [];
        for (const c of this.characters.values()) {
            if (
                c.nombreNorm.includes(qNorm) ||
                (c.fuenteNorm && c.fuenteNorm.includes(qNorm)) ||
                (c.owner && normalizeText(c.owner).includes(qNorm))
            ) {
                results.push(c);
            }
        }
        return results;
    }

    getStats() {
        let libres = 0;
        let reclamados = 0;
        const ownersSet = new Set();
        const animesSet = new Set();

        for (const c of this.characters.values()) {
            if (c.estado === "libre") {
                libres++;
            } else {
                reclamados++;
                if (c.owner) ownersSet.add(normalizeText(c.owner));
            }
            if (c.fuente) animesSet.add(c.fuenteNorm);
        }

        return {
            total: this.characters.size,
            libres,
            reclamados,
            ownersCount: ownersSet.size,
            animesCount: animesSet.size,
        };
    }

    crossCheckWishlist(records, wishlistMgr) {
        if (!Array.isArray(records) || !wishlistMgr) return [];
        const opportunities = [];
        for (const rec of records) {
            if (rec.estado !== "libre") continue;
            const matches = wishlistMgr.findMatches(rec.nombreNorm || rec.nombre);
            if (matches.length > 0) {
                const users = [];
                const seenJids = new Set();
                for (const m of matches) {
                    for (const u of (m.users || [])) {
                        if (u.jid && !seenJids.has(u.jid)) {
                            seenJids.add(u.jid);
                            users.push(u);
                        }
                    }
                }
                opportunities.push({
                    character: rec,
                    users,
                    matches,
                });
            }
        }
        return opportunities;
    }

    crossCheckIntocables(records, intocablesMgr) {
        if (!Array.isArray(records) || !intocablesMgr) return [];
        const protectedHolders = [];
        for (const rec of records) {
            const isProtected = intocablesMgr.isIntocable(rec.nombre, rec.fuente || "");
            if (isProtected) {
                protectedHolders.push({
                    character: rec,
                    owner: rec.owner || null,
                    estado: rec.estado,
                    isProtected: true,
                });
            }
        }
        return protectedHolders;
    }

    getFreeWishlistOpportunities(wishlistMgr) {
        const allLibres = Array.from(this.characters.values()).filter(c => c.estado === "libre");
        return this.crossCheckWishlist(allLibres, wishlistMgr);
    }

    getIntocableCandidates(intocablesMgr) {
        const all = Array.from(this.characters.values());
        return this.crossCheckIntocables(all, intocablesMgr);
    }
}

module.exports = {
    CharacterRegistryManager,
};
