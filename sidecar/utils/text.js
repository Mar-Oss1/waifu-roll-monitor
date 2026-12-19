// Utilidades puras de normalización de texto, clasificación de género/estado y rangos numéricos

const STRIP_RE = /[*_~`\u200b\u200c\u200d\u200e\u200f\u2060\ufeff]/g;
const SPACE_RE = /\s+/g;
const LINE_RE = /^\s*([^\n»:=\-]+?)\s*[»:=\-]+\s*(.+?)\s*$/;
const HAREM_INVISIBLE_RE = /[\u200b\u200c\u200d\u200e\u200f\ufeff\u2060]/g;

const KEY_ALIASES = {
    nombre: "nombre",
    personaje: "nombre",
    name: "nombre",
    character: "nombre",
    genero: "genero",
    gender: "genero",
    sexo: "genero",
    valor: "valor",
    value: "valor",
    puntos: "valor",
    points: "valor",
    estado: "estado",
    state: "estado",
    status: "estado",
    fuente: "fuente",
    source: "fuente",
    origen: "fuente",
    anime: "fuente",
    serie: "fuente",
    evento: "evento",
    event: "evento",
};

// Reconocimiento estricto de género
const FEMALE_VALUES = new Set([
    "mujer",
    "female",
    "f",
    "woman",
    "girl",
    "chica",
    "femenino",
]);

const MALE_VALUES = new Set([
    "hombre",
    "male",
    "m",
    "man",
    "boy",
    "chico",
    "masculino",
    "varon",
]);

const ALREADY_CLAIMED_STATE_RE =
    /\b(reclamad[oa]|claimed|casad[oa]|married|ocupad[oa]|taken|pertenece|dueñ[oa]|owner)\b/i;
const FREE_STATE_RE = /\b(libre|free|disponible|unclaimed|nadie|solter[oa])\b/i;

function normalizeText(value) {
    if (!value || typeof value !== "string") return "";
    return value
        .replace(STRIP_RE, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(SPACE_RE, " ")
        .trim()
        .toLowerCase();
}

function classifyGender(rawGender) {
    const norm = normalizeText(rawGender);
    if (!norm) return "unknown";
    if (FEMALE_VALUES.has(norm)) return "female";
    if (MALE_VALUES.has(norm)) return "male";
    return "unknown";
}

function isRollStateClaimed(rawEstado) {
    if (!rawEstado || typeof rawEstado !== "string") return false;
    const norm = normalizeText(rawEstado);
    if (!norm) return false;
    if (ALREADY_CLAIMED_STATE_RE.test(norm)) return true;
    if (FREE_STATE_RE.test(norm)) return false;
    return true;
}

function parseValueToken(token) {
    if (!token || typeof token !== "string") return null;
    const clean = token.trim().toLowerCase().replace(/\s*(?:pts|puntos)$/i, "").trim();
    const kMatch = /^(\d+(?:[.,]\d+)?)\s*k$/i.exec(clean);
    if (kMatch) {
        const num = parseFloat(kMatch[1].replace(",", "."));
        return isNaN(num) ? null : Math.round(num * 1000);
    }
    const digitsOnly = clean.replace(/[,.]/g, "");
    if (/^\d+$/.test(digitsOnly)) {
        const val = parseInt(digitsOnly, 10);
        return isNaN(val) ? null : val;
    }
    return null;
}

function parseRangeArgs(args) {
    if (!args) return { minVal: null, maxVal: null };
    let tokens = [];
    if (Array.isArray(args)) {
        for (const item of args) {
            if (typeof item === "string") {
                const sub = item.trim().split(/[\s\-–—/]+/);
                tokens.push(...sub.filter(Boolean));
            }
        }
    } else if (typeof args === "string") {
        tokens = args.trim().split(/[\s\-–—/]+/).filter(Boolean);
    }

    const nums = [];
    for (const t of tokens) {
        const val = parseValueToken(t);
        if (val !== null) nums.push(val);
    }

    if (nums.length === 0) {
        return { minVal: null, maxVal: null };
    }
    if (nums.length === 1) {
        return { minVal: nums[0], maxVal: null };
    }
    let [minVal, maxVal] = [nums[0], nums[1]];
    if (minVal > maxVal) {
        const tmp = minVal;
        minVal = maxVal;
        maxVal = tmp;
    }
    return { minVal, maxVal };
}

function formatTimeAgo(timestamp) {
    if (!timestamp) return "hace poco";
    const sec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (sec < 60) return `hace ${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `hace ${min}m`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `hace ${hours}h`;
    const days = Math.floor(hours / 24);
    return `hace ${days}d`;
}

module.exports = {
    STRIP_RE,
    SPACE_RE,
    LINE_RE,
    HAREM_INVISIBLE_RE,
    KEY_ALIASES,
    FEMALE_VALUES,
    MALE_VALUES,
    ALREADY_CLAIMED_STATE_RE,
    FREE_STATE_RE,
    normalizeText,
    classifyGender,
    isRollStateClaimed,
    parseValueToken,
    parseRangeArgs,
    formatTimeAgo,
};
