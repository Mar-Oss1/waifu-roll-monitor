const fs = require("fs");
const {normalizeText} = require("../utils/text.js");

class SpecialAnimeCatalog {
    constructor(filePath, fallbackList = []) {
        this.filePath = filePath;
        this.rawList = [];
        this.animesNorm = [];
        this._init(fallbackList);
    }

    _init(fallbackList) {
        try {
            if (this.filePath && !fs.existsSync(this.filePath) && fallbackList.length > 0) {
                this.saveList(fallbackList);
            } else {
                this.reload();
                if (this.rawList.length === 0 && fallbackList.length > 0) {
                    this.saveList(fallbackList);
                }
            }
        } catch (e) {
            this.setList(fallbackList);
        }
    }

    setList(list) {
        const clean = Array.from(
            new Set((Array.isArray(list) ? list : []).map((s) => String(s).trim()).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b));
        this.rawList = clean;
        this.animesNorm = clean.map((a) => normalizeText(a)).filter(Boolean);
    }

    reload() {
        if (!this.filePath || !fs.existsSync(this.filePath)) return;
        try {
            const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
            const list = Array.isArray(parsed)
                ? parsed
                : parsed.animes || parsed.special_animes || [];
            this.setList(list);
            console.log(`[sidecar][catalog] ✅ ${this.rawList.length} animes especiales activos.`);
        } catch (e) {
            console.error("[sidecar][catalog] Error leyendo special_anime.json:", e.message);
        }
    }

    saveList(list) {
        this.setList(list);
        if (!this.filePath) return;
        const payload = {
            version: 1,
            description: "Catálogo de animes especiales. Solo reclama personajes femeninos.",
            animes: this.rawList,
        };
        fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), "utf8");
    }

    watch(onUpdate) {
        if (!this.filePath || !fs.existsSync(this.filePath)) return;
        fs.watchFile(this.filePath, {interval: 2000}, () => {
            this.reload();
            if (onUpdate) onUpdate();
        });
    }

    isSpecial(fuente) {
        const fNorm = normalizeText(fuente);
        if (!fNorm) return false;
        return this.animesNorm.some((animeNorm) => animeNorm === fNorm || fNorm.includes(animeNorm));
    }
}

module.exports = {
    SpecialAnimeCatalog,
};
