const fs = require("fs");
const {normalizeText} = require("../utils/text.js");

class WishlistManager {
    constructor(filePath, options = {}) {
        this.filePath = filePath;
        this.getOwnerName = typeof options.getOwnerName === "function" ? options.getOwnerName : () => "";
        this.items = [];
        this.reload();
    }

    get characters() {
        return this.items.map(item => item.name);
    }

    reload() {
        if (!this.filePath || !fs.existsSync(this.filePath)) {
            this.save([]);
            return;
        }
        try {
            const data = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
            const rawList = Array.isArray(data) ? data : (data.characters || []);
            const seen = new Set();
            this.items = [];
            for (const entry of rawList) {
                if (typeof entry === "string") {
                    const clean = entry.trim();
                    const norm = normalizeText(clean);
                    if (clean && norm && !seen.has(norm)) {
                        seen.add(norm);
                        this.items.push({
                            name: clean,
                            nameNorm: norm,
                            users: []
                        });
                    }
                } else if (entry && typeof entry === "object") {
                    const clean = (entry.name || entry.nombre || "").trim();
                    const norm = entry.nameNorm || normalizeText(clean);
                    if (clean && norm && !seen.has(norm)) {
                        seen.add(norm);
                        const rawUsers = Array.isArray(entry.users) ? entry.users : [];
                        const validUsers = rawUsers.map(u => ({
                            jid: u.jid || (u.number ? `${u.number}@s.whatsapp.net` : ""),
                            number: u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : ""),
                            name: u.name || u.pushName || u.number || "Usuario",
                            addedAt: u.addedAt || Date.now()
                        })).filter(u => Boolean(u.jid || u.number));
                        this.items.push({
                            name: clean,
                            nameNorm: norm,
                            users: validUsers
                        });
                    }
                }
            }
            this.items.sort((a, b) => a.name.localeCompare(b.name));
        } catch (e) {
            console.error("[sidecar][wishlist] Error leyendo wishlist.json:", e.message);
        }
    }

    save(list = null) {
        if (list !== null) {
            const existingMap = new Map();
            for (const item of this.items) {
                existingMap.set(item.nameNorm, item);
            }
            const updatedItems = [];
            const seenNorms = new Set();
            const sourceList = Array.isArray(list) ? list : [];
            for (const raw of sourceList) {
                if (!raw) continue;
                if (typeof raw === "string") {
                    const clean = raw.trim();
                    const norm = normalizeText(clean);
                    if (!clean || !norm || seenNorms.has(norm)) continue;
                    seenNorms.add(norm);
                    const existing = existingMap.get(norm);
                    if (existing) {
                        updatedItems.push(existing);
                    } else {
                        updatedItems.push({
                            name: clean,
                            nameNorm: norm,
                            users: []
                        });
                    }
                } else if (typeof raw === "object") {
                    const clean = (raw.name || raw.nombre || "").trim();
                    const norm = raw.nameNorm || normalizeText(clean);
                    if (!clean || !norm || seenNorms.has(norm)) continue;
                    seenNorms.add(norm);
                    const existing = existingMap.get(norm);
                    const users = Array.isArray(raw.users) ? raw.users : (existing ? existing.users : []);
                    updatedItems.push({
                        name: clean,
                        nameNorm: norm,
                        users
                    });
                }
            }
            this.items = updatedItems;
        }

        this.items.sort((a, b) => a.name.localeCompare(b.name));

        if (!this.filePath) return;
        const payload = {
            version: 2,
            description: "Lista global de personajes deseados (Wishlist) con alertas y menciones.",
            characters: this.items,
        };
        fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), "utf8");
    }

    isWishlisted(nombre) {
        return this.findMatches(nombre).length > 0;
    }

    isWishlistedByOwner(nombre, ownerJid = "", ownerNumber = "", ownerName = "") {
        const matches = this.findMatches(nombre);
        if (matches.length === 0) return false;
        const normOwnerNum = ownerNumber || (ownerJid ? ownerJid.split("@")[0].split(":")[0] : "");
        const resolvedOwnerName = ownerName || this.getOwnerName() || "";
        const normOwnerName = resolvedOwnerName ? normalizeText(resolvedOwnerName) : "";
        return matches.some(entry => {
            // Si no tiene usuarios asociados, es una entrada del Dueño / Dashboard / Legacy
            if (!entry.users || entry.users.length === 0) return true;
            // Si tiene usuarios, verificar si el dueño está entre ellos
            return entry.users.some(u => {
                const uNum = u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : "");
                const uName = u.name ? normalizeText(u.name) : "";
                return (normOwnerNum && uNum === normOwnerNum) ||
                       (ownerJid && u.jid === ownerJid) ||
                       (normOwnerName && uName && uName === normOwnerName);
            });
        });
    }

    findMatches(nombre) {
        const norm = normalizeText(nombre);
        if (!norm) return [];
        return this.items.filter(item => {
            if (item.nameNorm === norm) return true;
            // Coincidencia exacta de conjunto de palabras (ej. "Sakurajima Mai" vs "Mai Sakurajima")
            const itemWords = item.nameNorm.split(/\s+/).filter(w => w.length > 1);
            const rollWords = norm.split(/\s+/).filter(w => w.length > 1);
            if (itemWords.length > 0 && itemWords.every(w => rollWords.includes(w))) return true;
            if (rollWords.length > 0 && rollWords.every(w => itemWords.includes(w))) return true;
            // Coincidencia por palabra completa delimitada por espacios o extremos
            const escapedItem = item.nameNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re1 = new RegExp("(^|\\s)" + escapedItem + "(\\s|$)", "i");
            if (re1.test(norm)) return true;
            const escapedRoll = norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re2 = new RegExp("(^|\\s)" + escapedRoll + "(\\s|$)", "i");
            if (re2.test(item.nameNorm)) return true;
            return false;
        });
    }

    add(nombre, user = null) {
        if (!nombre || typeof nombre !== "string") return { ok: false, error: "INVALID_NAME" };
        const clean = nombre.replace(/\s+/g, " ").trim();
        const norm = normalizeText(clean);
        if (!clean || !norm) return { ok: false, error: "INVALID_NAME" };

        let entry = this.items.find(item => item.nameNorm === norm || item.name.toLowerCase() === clean.toLowerCase());
        if (entry) {
            // Personaje ya está en la Wishlist
            if (user && (user.jid || user.number)) {
                const userNum = user.number || (user.jid ? user.jid.split("@")[0].split(":")[0] : "");
                const userJid = user.jid || (userNum ? `${userNum}@s.whatsapp.net` : "");
                const alreadyHasUser = entry.users.some(u => {
                    const uNum = u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : "");
                    return (userNum && uNum === userNum) || (userJid && u.jid === userJid);
                });
                if (alreadyHasUser) {
                    return { ok: false, error: "ALREADY_IN_USER_WISHLIST", entry };
                }
                entry.users.push({
                    jid: userJid,
                    number: userNum,
                    name: user.name || userNum || "Usuario",
                    addedAt: Date.now()
                });
                this.save();
                return { ok: true, isNewChar: false, userAdded: true, entry };
            } else {
                return { ok: false, error: "ALREADY_IN_WISHLIST", entry };
            }
        } else {
            // Personaje nuevo
            const users = [];
            if (user && (user.jid || user.number)) {
                const userNum = user.number || (user.jid ? user.jid.split("@")[0].split(":")[0] : "");
                const userJid = user.jid || (userNum ? `${userNum}@s.whatsapp.net` : "");
                users.push({
                    jid: userJid,
                    number: userNum,
                    name: user.name || userNum || "Usuario",
                    addedAt: Date.now()
                });
            }
            const newEntry = {
                name: clean,
                nameNorm: norm,
                users
            };
            this.items.push(newEntry);
            this.save();
            return { ok: true, isNewChar: true, userAdded: users.length > 0, entry: newEntry };
        }
    }

    remove(nombre, user = null, isOwner = false) {
        if (!nombre || typeof nombre !== "string") return { ok: false, error: "INVALID_NAME" };
        const clean = nombre.trim();
        const norm = normalizeText(clean);
        if (!clean || !norm) return { ok: false, error: "INVALID_NAME" };

        let idx = this.items.findIndex(item => item.nameNorm === norm);
        if (idx === -1) {
            idx = this.items.findIndex(item => {
                const itemNorm = item.nameNorm;
                if (itemNorm.startsWith(norm) || norm.startsWith(itemNorm)) return true;
                const re = new RegExp("(^|\\s)" + norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s|$)", "i");
                return re.test(itemNorm);
            });
        }
        if (idx === -1) return { ok: false, error: "NOT_FOUND" };

        const entry = this.items[idx];
        const charName = entry.name;

        if (isOwner) {
            // El dueño puede remover cualquier personaje por completo
            this.items.splice(idx, 1);
            this.save();
            return { ok: true, removedCompletely: true, charName, remainingUsers: 0 };
        }

        // Usuario común: solo puede remover personajes que él mismo haya añadido
        if (!user || (!user.jid && !user.number)) {
            return { ok: false, error: "NO_USER_CONTEXT", entry };
        }

        const userNum = user.number || (user.jid ? user.jid.split("@")[0].split(":")[0] : "");
        const userJid = user.jid || (userNum ? `${userNum}@s.whatsapp.net` : "");

        const userIdx = entry.users.findIndex(u => {
            const uNum = u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : "");
            return (userNum && uNum === userNum) || (userJid && u.jid === userJid);
        });

        if (userIdx === -1) {
            return { ok: false, error: "NOT_YOUR_WISH", entry };
        }

        entry.users.splice(userIdx, 1);

        if (entry.users.length === 0) {
            this.items.splice(idx, 1);
            this.save();
            return { ok: true, removedCompletely: true, charName, remainingUsers: 0 };
        } else {
            this.save();
            return { ok: true, removedCompletely: false, charName, remainingUsers: entry.users.length };
        }
    }
}

module.exports = {
    WishlistManager,
};
