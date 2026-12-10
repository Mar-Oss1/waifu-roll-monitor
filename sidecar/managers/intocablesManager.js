const fs = require("fs");
const path = require("path");
const {normalizeText} = require("../utils/text.js");

const DEFAULT_INTOCABLES_PATH = process.env.WA_DATA_DIR
    ? path.join(process.env.WA_DATA_DIR, "intocables.json")
    : path.resolve(__dirname, "..", "..", "data", "intocables.json");

class IntocablesManager {
    constructor(filePath = DEFAULT_INTOCABLES_PATH) {
        this.filePath = filePath;
        this.animes = [];
        this.animesNorm = [];
        this.personajes = [];
        this.personajesNorm = [];
        this.reload();
    }

    reload() {
        if (!this.filePath || !fs.existsSync(this.filePath)) {
            this.save({animes: [], personajes: []});
            return;
        }
        try {
            const data = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
            this.animes = Array.isArray(data.animes) ? data.animes : [];
            this.animesNorm = this.animes.map(normalizeText).filter(Boolean);
            this.personajes = Array.isArray(data.personajes) ? data.personajes : [];
            this.personajesNorm = this.personajes.map(normalizeText).filter(Boolean);
        } catch (e) {
            console.error("[sidecar][intocables] Error leyendo intocables.json:", e.message);
        }
    }

    save({animes, personajes} = {}) {
        if (Array.isArray(animes)) {
            this.animes = Array.from(new Set(animes.map(String).map(s => s.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
            this.animesNorm = this.animes.map(normalizeText).filter(Boolean);
        }
        if (Array.isArray(personajes)) {
            this.personajes = Array.from(new Set(personajes.map(String).map(s => s.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
            this.personajesNorm = this.personajes.map(normalizeText).filter(Boolean);
        }
        if (!this.filePath) return;
        const payload = {
            version: 1,
            description: "Lista de animes y personajes intocables que bajo ningún motivo saldrán en trades.",
            animes: this.animes,
            personajes: this.personajes,
        };
        fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), "utf8");
    }

    isIntocable(nombre, anime = "") {
        const normN = normalizeText(nombre);
        const normA = normalizeText(anime);
        if (normN && this.personajesNorm.some(p => {
            if (p === normN) return true;
            const re = new RegExp("(^|\\s)" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s|$)", "i");
            return re.test(normN);
        })) return true;
        if (normA && this.animesNorm.some(a => {
            if (a === normA) return true;
            const re = new RegExp("(^|\\s)" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s|$)", "i");
            return re.test(normA);
        })) return true;
        if (normN && this.animesNorm.some(a => a === normN || normN.includes(a))) {
            return true;
        }
        return false;
    }

    addPersonaje(nombre) {
        if (!nombre || typeof nombre !== "string") return false;
        const clean = nombre.trim();
        if (this.personajesNorm.includes(normalizeText(clean))) return false;
        this.personajes.push(clean);
        this.save({personajes: this.personajes});
        return true;
    }

    removePersonaje(nombre) {
        const norm = normalizeText(nombre);
        const prevLen = this.personajes.length;
        this.personajes = this.personajes.filter(p => normalizeText(p) !== norm);
        if (this.personajes.length !== prevLen) {
            this.save({personajes: this.personajes});
            return true;
        }
        return false;
    }

    addAnime(anime) {
        if (!anime || typeof anime !== "string") return false;
        const clean = anime.trim();
        if (this.animesNorm.includes(normalizeText(clean))) return false;
        this.animes.push(clean);
        this.save({animes: this.animes});
        return true;
    }

    removeAnime(anime) {
        const norm = normalizeText(anime);
        const prevLen = this.animes.length;
        this.animes = this.animes.filter(a => normalizeText(a) !== norm);
        if (this.animes.length !== prevLen) {
            this.save({animes: this.animes});
            return true;
        }
        return false;
    }
}

module.exports = {
    IntocablesManager,
};
