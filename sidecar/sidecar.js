// Auto-parche defensivo de Baileys v7 (evita SyntaxError en process-message.js con offline notifications)
try {
    require("./scripts/patch-baileys.js");
} catch (_) {}

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
    normalizeMessageContent,
    downloadMediaMessage,
} = require("@whiskeysockets/baileys");
const {WebSocketServer, WebSocket} = require("ws");
const http = require("http");
const pino = require("pino");
const path = require("path");
const fs = require("fs");
const qrcode = require("qrcode-terminal");

// ─────────────────────────────────────────────
// 1. RESOLUCIÓN DE RUTAS (COMPATIBLE CON NODE Y PKG)
// ─────────────────────────────────────────────
const RUNTIME_DIR = process.pkg ? path.dirname(process.execPath) : __dirname;

function resolveProjectRoot(startDir) {
    const candidates = [
        startDir,
        path.resolve(startDir, ".."),
        path.resolve(startDir, "../.."),
    ];
    for (const dir of candidates) {
        if (
            fs.existsSync(path.join(dir, "config.yaml")) ||
            fs.existsSync(path.join(dir, "data", "special_anime.json")) ||
            fs.existsSync(path.join(dir, "data"))
        ) {
            return dir;
        }
    }
    return path.resolve(startDir, "..");
}

const PROJECT_ROOT = resolveProjectRoot(RUNTIME_DIR);
const PORT = parseInt(process.env.WA_WS_PORT || "8765", 10);
const AUTH_DIR = process.env.WA_AUTH_DIR || path.join(RUNTIME_DIR, "auth");
const DATA_DIR = process.env.WA_DATA_DIR || path.join(PROJECT_ROOT, "data");
const DASHBOARD_HTML_PATH = path.join(RUNTIME_DIR, "dashboard.html");
const ROLL_IMAGES_DIR = path.join(RUNTIME_DIR, "roll_images");

const CONFIG_JSON_PATH = path.join(DATA_DIR, "bot_config.json");
const CONFIG_YAML_PATH = path.join(PROJECT_ROOT, "config.yaml");
const SPECIAL_ANIMES_PATH = path.join(DATA_DIR, "special_anime.json");
const INTOCABLES_PATH = path.join(DATA_DIR, "intocables.json");
const WISHLIST_PATH = path.join(DATA_DIR, "wishlist.json");
const ANIME_WISHLIST_PATH = path.join(DATA_DIR, "anime_wishlist.json");
const STATE_DB_PATH = path.join(DATA_DIR, "bot_state.json");
const CHARACTER_REGISTRY_PATH = path.join(DATA_DIR, "character_registry.json");

const MAX_CACHE = 300;
const logger = pino({level: "warn"});

fs.mkdirSync(DATA_DIR, {recursive: true});
fs.mkdirSync(ROLL_IMAGES_DIR, {recursive: true});

const MAX_ROLL_IMAGES = 20;
const rollImageMap = new Map();

function pruneRollImagesDir() {
    try {
        const files = fs.readdirSync(ROLL_IMAGES_DIR)
            .filter((f) => f.endsWith(".jpg"))
            .map((f) => {
                const full = path.join(ROLL_IMAGES_DIR, f);
                return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs };
            })
            .sort((a, b) => a.mtimeMs - b.mtimeMs);
        while (files.length > MAX_ROLL_IMAGES) {
            const oldest = files.shift();
            try { fs.unlinkSync(oldest.full); } catch (_) {}
        }
    } catch (_) {}
}

async function downloadAndBroadcastRollImage(m, rollEntry) {
    if (!m?.message || !rollEntry?.messageId) return;
    const content = normalizeMessageContent(m.message) || m.message;
    if (!content?.imageMessage) return;
    const buffer = await downloadMediaMessage(
        m,
        "buffer",
        {},
        { logger, reuploadRequest: sock?.updateMediaMessage }
    );
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) return;

    const safeId = String(rollEntry.messageId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "roll";
    const fileName = `${safeId}_${Date.now()}.jpg`;
    const filePath = path.join(ROLL_IMAGES_DIR, fileName);
    fs.writeFileSync(filePath, buffer);
    pruneRollImagesDir();

    const imageUrl = `/roll-images/${fileName}`;
    rollImageMap.set(rollEntry.messageId, imageUrl);
    while (rollImageMap.size > MAX_ROLL_IMAGES) {
        const firstKey = rollImageMap.keys().next().value;
        rollImageMap.delete(firstKey);
    }
    broadcast({ type: "roll_image_ready", messageId: rollEntry.messageId, imageUrl });
}

// ─────────────────────────────────────────────
// 2. CONSTANTES, NORMALIZACIÓN DE TEXTO Y PARSERS (MODULARIZADOS)
// ─────────────────────────────────────────────
const {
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
} = require("./utils/text.js");

const {
    parseRollText,
    parseCharacterList,
    parseHaremText,
    parseWinfoResponse,
    parseTimeStringSeconds,
    parseRollCooldownSeconds,
    parseGinfoResponse,
    parseRwImageError,
} = require("./parsers/rollParsers.js");
const {
    formatEventOwn,
    formatEventForeign,
    formatClaimNotice,
} = require("./utils/formatMessage.js");

// ─────────────────────────────────────────────
// 3-5. CONFIGURACIÓN Y MANAGERS DE DATOS (MODULARIZADOS)
// ─────────────────────────────────────────────
const {DEFAULT_CONFIG, migrateFromYamlIfNeeded, ConfigManager} = require("./managers/configManager.js");
const {SpecialAnimeCatalog} = require("./managers/specialAnimeCatalog.js");
const {IntocablesManager} = require("./managers/intocablesManager.js");
const {WishlistManager} = require("./managers/wishlistManager.js");
const {AnimeWishlistManager} = require("./managers/animeWishlistManager.js");
const {CharacterRegistryManager} = require("./managers/characterRegistryManager.js");
const {ClaimRegistry} = require("./managers/claimRegistry.js");

// ─────────────────────────────────────────────
// 6. HOOK EXTENSIBLE DE VISIÓN FUTURA (INACTIVO)
// ─────────────────────────────────────────────
const visionAdapter = {
    enabled: false,
    async evaluateImage(_imageMsg, _roll) {
        return {allowed: true, reason: "vision_disabled"};
    },
};

// ─────────────────────────────────────────────
// 7. MOTOR DE REGLAS Y RECLAMOS (MODULARIZADO)
// ─────────────────────────────────────────────
const {compareValue, evaluateClaimDecision} = require("./engines/claimEngine.js");
const {EconomyEngine} = require("./engines/economyEngine.js");
const economyEngine = new EconomyEngine();

// Helpers de tiempo de cooldown importados desde ./parsers/rollParsers.js

// ─────────────────────────────────────────────
// 8. INSTANCIAS GLOBALES Y MOTOR DE EJECUCIÓN
// ─────────────────────────────────────────────
const configMgr = new ConfigManager(CONFIG_JSON_PATH, CONFIG_YAML_PATH);
const specialCatalog = new SpecialAnimeCatalog(
    SPECIAL_ANIMES_PATH,
    configMgr.yamlAnimesFallback
);
const intocablesMgr = new IntocablesManager(INTOCABLES_PATH);
const wishlistMgr = new WishlistManager(WISHLIST_PATH, {
    getOwnerName: () => configMgr?.data?.automation?.owner_name || "",
});
const animeWishlistMgr = new AnimeWishlistManager(ANIME_WISHLIST_PATH, {
    getOwnerName: () => configMgr?.data?.automation?.owner_name || "",
});
const claimRegistry = new ClaimRegistry(STATE_DB_PATH);
const characterRegistryMgr = new CharacterRegistryManager(CHARACTER_REGISTRY_PATH);
const radarOpportunityCooldown = new Map();

// Cola de Harem (#wimage) y Winfo (#winfo)
let haremQueue = [];
let haremSentCount = 0;
let autoPausedByHarem = false;
let haremExtraDelaySec = configMgr.data.whatsapp.wimage_interval_sec || 3.5;
let lastWimageAt = 0;
let winfoQueueActive = false;
let lastWinfoSentAt = 0;

function isWinfoActive() {
    if (winfoQueueActive) return true;
    if (haremQueue && haremQueue.some(cmd => typeof cmd === "string" && cmd.startsWith("#winfo"))) return true;
    if (lastWinfoSentAt > 0 && Date.now() - lastWinfoSentAt < 4000) return true;
    return false;
}

function setWinfoActive(val) {
    winfoQueueActive = Boolean(val);
    if (!winfoQueueActive) {
        lastWinfoSentAt = 0;
    } else {
        lastWinfoSentAt = Date.now();
    }
}

async function notifyRadarOpportunities(records, targetJid, replyFn = null, options = {}) {
    if (isWinfoActive()) {
        console.log("[sidecar][radar] Oportunidad de radar suprimida durante ejecución activa de #winfo");
        return;
    }
    const isRw = Boolean(options && options.isRw);
    if (!characterRegistryMgr || !wishlistMgr || !Array.isArray(records) || records.length === 0) return;
    const opps = characterRegistryMgr.crossCheckWishlist(records, wishlistMgr);
    if (!opps || opps.length === 0) return;

    const now = Date.now();
    const toNotify = [];

    for (const opp of opps) {
        const c = opp.character;
        const last = radarOpportunityCooldown.get(c.nombreNorm) || 0;
        // Cooldown defensivo de 10 minutos por personaje para no repetir alertas en caso de listas consecutivas
        if (now - last > 10 * 60 * 1000) {
            toNotify.push(opp);
        }
    }

    if (toNotify.length === 0) return;

    if (!isRw) {
        console.log("[sidecar][radar] Alerta pública de radar al grupo suprimida: no proviene de un roll #rw");
    } else {
        for (const opp of toNotify) {
            radarOpportunityCooldown.set(opp.character.nombreNorm, now);
        }
        const mentions = [];
        const lines = [];

        for (const opp of toNotify.slice(0, 5)) {
            const c = opp.character;
            const userTags = opp.users.map(u => {
                if (u.jid && !mentions.includes(u.jid)) mentions.push(u.jid);
                return `@${u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : u.name)}`;
            }).join(" ");

            const cleanNombre = (c.nombre || "").replace(/\s*-\s*valor\s*:\s*.*$/i, "").trim();
            lines.push(
                `• *${cleanNombre}*${c.fuente ? ` (${c.fuente})` : ""} - Valor: ${c.valor > 0 ? c.valor.toLocaleString() + " pts" : "N/D"}\n` +
                `  ↳ Deseado por: ${userTags || "Dueño"}`
            );
        }

        if (toNotify.length > 5) {
            lines.push(`_... y ${toNotify.length - 5} oportunidades más detectadas._`);
        }

        const alertMsg =
            `📡 🌟 *¡RADAR: OPORTUNIDAD EN WISHLIST!* 🌟\n\n` +
            `Se detectaron waifus *LIBRES* disponibles en lista/ficha:\n\n` +
            lines.join("\n\n") +
            `\n\n💡 _¡Usa *.prestar* o coordina para reclamarla!_`;

        if (targetJid) {
            await throttledSend(targetJid, { text: alertMsg, mentions }).catch(err => {
                console.error("[sidecar][radar] Error notificando oportunidad:", err.message);
            });
        }
    }

    for (const opp of toNotify) {
        const evt = claimRegistry.logEvent(
            "radar_opportunity",
            `Radar: detectada waifu libre ${opp.character.nombre} deseada por ${opp.users.length} usuarios`
        );
        broadcast({ type: "event_logged", event: evt });
        broadcast({ type: "radar_opportunity", opportunity: opp });
    }
}

let sock = null;
let groupJid = null;
let connected = false;
let myJid = null;
let myLid = null;
let currentQr = null;
let monitorActive = true; // Botón Iniciar / Detener del Dashboard

// Control de comandos pendientes y timers
let pendingCommand = null;
let pendingSince = 0;
let lastGinfoSentAt = 0;
let ginfoWindowUntil = 0;
let rwSentAt = 0;
let lastRwSentAt = 0;
let rwInFlight = false;
const RW_MIN_GAP_MS = 10_000;
let rwImageErrorRetries = 0;
let rwImageErrorRetryTimer = null;
const RW_IMAGE_ERROR_MAX_RETRIES = 3;
const RW_IMAGE_ERROR_RETRY_DELAY_MS = 5000;
let lastAnyGroupCmdSentAt = 0;
const GLOBAL_CMD_MIN_GAP_MS = 2000;
let ginfoBlockedUntil = 0;
const POST_CLAIM_PAUSE_MS = 5000;
let inFlightImmediateClaim = false;
let economyBlockedUntil = 0;
const ECONOMY_POST_ROLL_PAUSE_MS = 2000;
const ECONOMY_RW_GUARD_MS = 15_000;
let rollSeenAfterRw = true;
let canaryWarned = false;

// Control de Préstamos de Claim (.prestar)
let lastSeenRoll = null;
let activeLending = null;
let activeLendingTimer = null;
let pendingLending = null;

// Control de Reclamos Diferidos de Anime Wishlist (Cortesía / Anti-Robo ~29s)
let activeAnimeWishlistClaim = null;
let pendingAnimeWishlistClaim = null;
const activeAnimeWishlistClaims = new Map();

function getActiveAnimeWishlistClaim(charNorm = null) {
    if (charNorm) return activeAnimeWishlistClaims.get(charNorm) || null;
    return activeAnimeWishlistClaim;
}

function clearAnimeWishlistClaims() {
    for (const pending of activeAnimeWishlistClaims.values()) {
        if (pending.timer) clearTimeout(pending.timer);
    }
    activeAnimeWishlistClaims.clear();
    activeAnimeWishlistClaim = null;
    pendingAnimeWishlistClaim = null;
}

// Control de Trade Engine y Propuestas Pendientes
let pendingTradeProposal = null;
let pendingTradeTimer = null;

// Motor Stealth y Retardo Humano (Anti-Ban)
function getStealthDelay(minSec = 1.6, maxSec = 3.4) {
    const s = configMgr.data.stealth || {};
    if (s.enabled === false) return 0;
    const min = Math.max(0.4, Number(s.min_delay_sec ?? minSec));
    const max = Math.max(min, Number(s.max_delay_sec ?? maxSec));
    const rand = (Math.random() + Math.random() + Math.random()) / 3;
    return min + rand * (max - min);
}

// Caché de mensajes de Baileys
const messageCache = new Map();
const parsedRollCache = new Map();
const cacheOrder = [];

function cacheMessage(id, msg, parsedRoll = null) {
    if (!id || messageCache.has(id)) return;
    messageCache.set(id, msg);
    if (parsedRoll) parsedRollCache.set(id, parsedRoll);
    cacheOrder.push(id);
    while (cacheOrder.length > MAX_CACHE) {
        const old = cacheOrder.shift();
        messageCache.delete(old);
        parsedRollCache.delete(old);
    }
}

// Cola serializada de envíos a WhatsApp
let lastSendAt = 0;
let sendChain = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const botSentMsgIds = new Set();
const botSentOrder = [];
function recordBotSentId(id) {
    if (!id) return;
    botSentMsgIds.add(id);
    botSentOrder.push(id);
    while (botSentOrder.length > 500) {
        const old = botSentOrder.shift();
        botSentMsgIds.delete(old);
    }
}

// Registro para evitar procesar o responder más de una vez a la misma solicitud de intercambio
const processedTradeMsgIds = new Set();
const processedTradeOrder = [];
function recordProcessedTradeMsgId(id) {
    if (!id || processedTradeMsgIds.has(id)) return;
    processedTradeMsgIds.add(id);
    processedTradeOrder.push(id);
    while (processedTradeOrder.length > 500) {
        const old = processedTradeOrder.shift();
        processedTradeMsgIds.delete(old);
    }
}

function throttledSend(targetJid, body, opts = {}) {
    const gap = configMgr.data.whatsapp.send_gap_ms ?? 1200;
    const run = async () => {
        if (!connected || !sock || !targetJid) return null;
        const wait = lastSendAt + gap - Date.now();
        if (wait > 0) await sleep(wait);
        const sent = await sock.sendMessage(targetJid, body, opts);
        lastSendAt = Date.now();
        if (sent?.key?.id) {
            recordBotSentId(sent.key.id);
        }
        return sent;
    };
    const tail = sendChain.then(run, run);
    sendChain = tail.catch(() => null);
    return tail;
}

function extractText(msg) {
    if (!msg) return "";
    const m = normalizeMessageContent(msg) || msg;
    if (m.conversation) return m.conversation;
    if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
    if (m.imageMessage?.caption) return m.imageMessage.caption;
    if (m.videoMessage?.caption) return m.videoMessage.caption;
    if (m.documentMessage?.caption) return m.documentMessage.caption;
    return "";
}

function extractQuoted(msg) {
    const m = normalizeMessageContent(msg) || msg;
    const ctx =
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.documentMessage?.contextInfo ||
        m.audioMessage?.contextInfo ||
        m.stickerMessage?.contextInfo ||
        m.contextInfo ||
        null;
    if (!ctx || !ctx.quotedMessage) return null;
    return {
        id: ctx.stanzaId || null,
        sender: ctx.participant || null,
        text: extractText(ctx.quotedMessage),
    };
}

function extractCharacterFromQuoted(quoted) {
    if (!quoted) return null;

    // 1) Si el mensaje citado está en el caché de rolls analizados
    if (quoted.id && parsedRollCache.has(quoted.id)) {
        const roll = parsedRollCache.get(quoted.id);
        if (roll && roll.nombre) {
            return {
                nombre: roll.nombre,
                fuente: roll.fuente || null,
                valor: roll.valor || null,
                genero: roll.genero || null,
                isFullRoll: true,
            };
        }
    }

    // 2) Si hay texto en el mensaje citado
    const text = quoted.text;
    if (!text || typeof text !== "string") return null;

    // Intentar con el parser estricto de Rolls
    const roll = parseRollText(text, quoted.id || "", quoted.sender || "");
    if (roll && roll.nombre) {
        return {
            nombre: roll.nombre,
            fuente: roll.fuente || null,
            valor: roll.valor || null,
            genero: roll.genero || null,
            isFullRoll: true,
        };
    }

    // 3) Parser flexible por líneas (clave: valor o clave » valor)
    let foundNombre = null;
    let foundFuente = null;
    let foundValor = null;
    let foundGenero = null;

    for (const rawLine of text.split(/\r?\n/)) {
        const clean = rawLine.replace(/^[^a-zA-ZáéíóúÁÉÍÓÚñÑ*]+/, "");
        const sepMatch = /^\s*([^»:=]+)\s*([»:=])\s*(.+)$/.exec(clean);
        if (!sepMatch) continue;

        const rawKey = sepMatch[1].replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ\s]/g, "").trim();
        const key = normalizeText(rawKey);
        const canonicalKey = KEY_ALIASES[key];
        const val = sepMatch[3].replace(STRIP_RE, "").trim();
        if (!canonicalKey || !val) continue;

        if (canonicalKey === "nombre" && !foundNombre) foundNombre = val;
        if (canonicalKey === "fuente" && !foundFuente) foundFuente = val;
        if (canonicalKey === "valor" && !foundValor) {
            const digits = val.replace(/\D/g, "");
            if (digits) foundValor = parseInt(digits, 10);
        }
        if (canonicalKey === "genero" && !foundGenero) foundGenero = val;
    }

    // 4) Si no hay nombre por clave, buscar patrón estilo Harem: » *Asuna Yuuki* (100)
    if (!foundNombre) {
        const haremMatch = /^\s*»?\s*\*?([^\n*(]+?)\*?\s*\(\d+\)\s*$/m.exec(text);
        if (haremMatch) {
            foundNombre = haremMatch[1].replace(STRIP_RE, "").trim();
        }
    }

    // 5) Si encontramos el nombre pero no la fuente, buscar en el historial de rolls
    if (foundNombre && !foundFuente && claimRegistry && Array.isArray(claimRegistry.rolls)) {
        const norm = normalizeText(foundNombre);
        const hist = claimRegistry.rolls.find((r) => r.nombreNorm === norm);
        if (hist?.fuente) foundFuente = hist.fuente;
    }

    if (foundNombre) {
        return {
            nombre: foundNombre,
            fuente: foundFuente || null,
            valor: foundValor || null,
            genero: foundGenero || null,
            isFullRoll: false,
        };
    }

    return null;
}

const contactNameMap = new Map();

function rememberContactName(jidOrNum, name) {
    if (!jidOrNum || !name || typeof name !== "string") return;
    const cleanName = name.trim();
    if (!cleanName) return;
    const raw = String(jidOrNum).trim();
    const base = raw.split("@")[0].split(":")[0];
    if (raw) contactNameMap.set(raw, cleanName);
    if (base) contactNameMap.set(base, cleanName);
}

function resolveContactName(jidOrNum, fallback = "") {
    if (!jidOrNum) return fallback || "Desconocido";
    const raw = String(jidOrNum).trim();
    const base = raw.split("@")[0].split(":")[0];
    if (contactNameMap.has(raw)) return contactNameMap.get(raw);
    if (contactNameMap.has(base)) return contactNameMap.get(base);
    if (claimRegistry?.lending?.users) {
        const u = Object.values(claimRegistry.lending.users).find(
            (usr) => usr.jid === raw || usr.number === base
        );
        if (u?.name && u.name !== u.number) return u.name;
    }
    return fallback || (base ? `@${base}` : raw);
}

function resolveCanonicalUser(jidOrNum, fallbackName = "") {
    if (!jidOrNum) return fallbackName || "Desconocido";
    const raw = String(jidOrNum).trim();
    const base = raw.split("@")[0].split(":")[0];
    const aliases = configMgr.data.user_aliases || {};
    if (aliases[raw]) return aliases[raw];
    if (aliases[base]) return aliases[base];
    if (aliases[`@${base}`]) return aliases[`@${base}`];
    return resolveContactName(jidOrNum, fallbackName);
}

function formatOwnerAnimeWishAlert(roll, options = {}) {
    const charName = roll?.nombre || "Personaje desconocido";
    const animeName = roll?.fuente || "Anime desconocido";
    let valorStr = "N/D";
    if (roll?.valor !== null && roll?.valor !== undefined && roll?.valor !== "") {
        const num = Number(roll.valor);
        valorStr = !isNaN(num) ? `${num.toLocaleString()} pts` : `${roll.valor}`;
    }
    let aQuien = options.roller;
    if (!aQuien) {
        if (roll?.estado && isRollStateClaimed(roll.estado)) {
            aQuien = roll.owner ? `@${roll.owner}` : "Reclamado";
        } else {
            aQuien = "Libre (nadie)";
        }
    }
    const estado = roll?.estado || (aQuien.toLowerCase().includes("libre") ? "Libre" : "Reclamado");

    return (
        `🎬 🌟 *¡ALERTA DE ANIME WISHLIST!* 🌟\n\n` +
        `🎯 *Personaje que salió:* *${charName}*\n` +
        `❖ *Anime:* *${animeName}*\n` +
        `✰ *Poder / Valor:* ${valorStr}\n` +
        `👤 *A quién le salió:* ${aQuien}\n` +
        `⚥ *Estado actual:* ${estado}\n\n` +
        `💡 _Anime en tu Wishlist personal. ¡Aprovecha para coordinar un trade o pedir préstamo con *.prestar*!_`
    );
}

async function processAnimeWishlistAlert(parsedRoll, { quoted = null, pushName = "", sender = "", m = null, groupJid = null, ownRoll = false, isRw = null } = {}) {
    if (!parsedRoll || !parsedRoll.fuente || !animeWishlistMgr) return;

    const rwConfirmed = isRw !== null ? Boolean(isRw) : isRwRollResponse(quoted, parsedRoll?.rawText || "", m);
    if (!rwConfirmed) {
        console.log(`[sidecar][anime_wishlist] Alerta de anime wishlist para '${parsedRoll.fuente}' suprimida: no proviene de un roll #rw`);
        return;
    }

    const matchedAnimeWishlist = animeWishlistMgr.findMatches(parsedRoll.fuenteNorm || parsedRoll.fuente);
    if (!matchedAnimeWishlist || matchedAnimeWishlist.length === 0) return;

    const usersToTag = [];
    const seenJids = new Set();

    for (const entry of matchedAnimeWishlist) {
        for (const u of (entry.users || [])) {
            if (u.jid && !seenJids.has(u.jid)) {
                seenJids.add(u.jid);
                usersToTag.push(u);
            }
        }
    }

    if (usersToTag.length === 0 && myJid) {
        usersToTag.push({
            jid: jidNormalizedUser(myJid),
            number: myJid.split("@")[0].split(":")[0],
            name: configMgr.data.automation?.owner_name || "Dueño",
        });
    }

    let rollerTag = "";
    let rollerText = "";
    if (quoted?.sender) {
        const rollerNum = quoted.sender.split("@")[0].split(":")[0];
        rollerTag = `@${rollerNum}`;
        rollerText = resolveContactName(quoted.sender, `@${rollerNum}`);
    } else {
        const isClaimed = isRollStateClaimed(parsedRoll.estado);
        rollerTag = pushName || (isClaimed ? "Reclamado" : "Libre");
        rollerText = isClaimed ? (parsedRoll.owner ? parsedRoll.owner : "Reclamado") : "Libre (nadie)";
    }

    // 1) Alerta pública al grupo (con menciones @número de usuarios interesados)
    if (usersToTag.length > 0) {
        if (isWinfoActive()) {
            console.log(`[sidecar][anime_wishlist] Alerta pública de anime wishlist para '${parsedRoll.fuente}' suprimida durante ejecución de #winfo`);
        } else if (groupJid) {
            const mentionsList = usersToTag.map(u => u.jid).filter(Boolean);
            const tagString = usersToTag.map(u => `@${u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : u.name)}`).join(" ");

            if (quoted?.sender) {
                const rollerJid = jidNormalizedUser(quoted.sender);
                if (!mentionsList.includes(rollerJid)) mentionsList.push(rollerJid);
            }

            const alertText =
                `🎬 🌟 *¡ALERTA DE ANIME WISHLIST!* 🌟\n\n` +
                `🎯 *${parsedRoll.nombre}* de *${parsedRoll.fuente}* acaba de salir en el grupo!\n` +
                `❖ *Anime:* ${parsedRoll.fuente}\n` +
                `✰ *Valor:* ${parsedRoll.valor ? (typeof parsedRoll.valor === "number" ? parsedRoll.valor.toLocaleString() : parsedRoll.valor) : "N/D"} | ⚥ *Género:* ${parsedRoll.genero || "N/D"}\n` +
                `👤 *Tirado por / Estado:* ${rollerTag}\n\n` +
                `✨ *Interesados en este anime:* ${tagString}\n` +
                `💡 _¡Pide préstamo con *.prestar* o coordina un trade con el jugador!_`;

            throttledSend(groupJid, {
                text: alertText,
                mentions: mentionsList
            }, m ? { quoted: m } : {}).catch(err => console.error("[sidecar][anime_wishlist] Error enviando alerta al grupo:", err.message));
        }
    }

    // 2) Aviso al chat privado del dueño si el anime está en la Wishlist personal del dueño
    const myOwnerNum = myJid ? myJid.split("@")[0].split(":")[0] : "";
    const isOwnerAnimeWish = animeWishlistMgr.isWishlistedByOwner(parsedRoll.fuenteNorm || parsedRoll.fuente, myJid, myOwnerNum);

    if (!ownRoll && isOwnerAnimeWish && myJid && configMgr.data.trade?.notify_private_me !== false) {
        const myChat = jidNormalizedUser(myJid);
        const alertMsg = formatOwnerAnimeWishAlert(parsedRoll, {
            roller: rollerText,
            status: parsedRoll.estado || "Libre"
        });
        if (sock && sock.sendMessage) {
            sock.sendMessage(myChat, { text: alertMsg }).catch(err => console.error("[sidecar][anime_wishlist] Error enviando aviso privado al dueño:", err.message));
        }
    }

    broadcast({
        type: "anime_wishlist_alert",
        roll: parsedRoll,
        anime: parsedRoll.fuente,
        users: usersToTag,
        isOwnerWish: isOwnerAnimeWish
    });
}

// Helpers de Cooldown en vivo
function getClaimCooldownRemainingSec() {
    if (!claimRegistry.lastClaimAt) return 0;
    const cdMs = (configMgr.data.automation.claim_cooldown_minutes || 30) * 60 * 1000;
    const rem = Math.floor((claimRegistry.lastClaimAt + cdMs - Date.now()) / 1000);
    return Math.max(0, rem);
}

function getNextRollRemainingSec() {
    if (!claimRegistry.nextRollAt) return 0;
    const rem = Math.floor((claimRegistry.nextRollAt - Date.now()) / 1000);
    return Math.max(0, rem);
}

function isWaitingReply() {
    if (!pendingCommand || !pendingSince) return false;
    const timeoutMs = (configMgr.data.automation.wait_reply_timeout_sec || 25) * 1000;
    if (Date.now() > pendingSince + timeoutMs) {
        pendingCommand = null;
        pendingSince = 0;
        if (pendingLending) {
            const timedOut = pendingLending;
            pendingLending = null;
            if (timedOut.roll?.nombre) claimRegistry.unclaimCharacter(timedOut.roll.nombre);
        }
        if (pendingAnimeWishlistClaim) {
            const timedOut = pendingAnimeWishlistClaim;
            pendingAnimeWishlistClaim = null;
            if (timedOut.roll?.nombre) claimRegistry.unclaimCharacter(timedOut.roll.nombre);
        }
        return false;
    }
    return true;
}

function setPending(cmd) {
    pendingCommand = cmd;
    pendingSince = Date.now();
}

function clearPending() {
    pendingCommand = null;
    pendingSince = 0;
}

const NON_ROLL_PREFIX_RE = /^\s*(?:#|\.)?(?:wimage|wimg|wi|winfo|wf|ginfo|gi|harem|hr|top|series|serie|anime|perfil|profile|marry|divorce|claim|c|trade|t|prestar|p)\b/i;
const ROLL_CMD_RE = /^\s*(?:#|\.)?(?:rw|roll|rollwaifu|r)\b/i;

function isRwRollResponse(quoted, text = "", m = null) {
    const qText = (quoted?.text || "").trim();
    const rawText = (text || "").trim();

    // 1. Descalificación inmediata por comando citado que NO es un roll (#wimage, #winfo, #ginfo, etc.)
    if (qText && NON_ROLL_PREFIX_RE.test(qText)) {
        return false;
    }

    // 2. Descalificación si el texto citado contiene listas, harems o fichas de personajes
    if (qText) {
        if (
            /(?:personajes|waifus)\s*[:(]/i.test(qText) ||
            /^\s*\d+[\.\)]\s*[^»:=]+[»:=]/m.test(qText) ||
            (qText.includes("»") && (qText.includes("[Libre]") || qText.includes("[Reclamado]")))
        ) {
            return false;
        }
    }

    // 3. Descalificación si el cuerpo del mensaje corresponde a #ginfo o lista/harem
    if (rawText) {
        const ginfo = parseGinfoResponse(rawText);
        if (ginfo.rwSeconds !== null || ginfo.claimSeconds !== null) return false;
        if (/\*?(?:personajes reclamados|harem de|waifus detectadas)\*?/i.test(rawText)) return false;
        if (parseCharacterList(rawText).length >= 2) return false;
    }

    // 4. Verificación positiva si cita un comando de roll (#rw, .rw, #roll, #r, etc.)
    const autoRollCmd = (configMgr?.data?.automation?.roll_command || "#rw").trim().toLowerCase();
    if (qText) {
        if (ROLL_CMD_RE.test(qText) || qText.toLowerCase().startsWith(autoRollCmd)) {
            return true;
        }
    }

    // 5. Verificación si nuestro propio bot estaba esperando respuesta a un roll ejecutado
    if (typeof isWaitingReply === "function" && isWaitingReply()) {
        const pending = (pendingCommand || "").toLowerCase();
        if (pending === autoRollCmd || ROLL_CMD_RE.test(pending)) {
            return true;
        }
    }

    // 6. Si no hay cita confirmada ni estado activo de roll propio, se bloquea por seguridad
    return false;
}

function isOwnRoll(quotedSender, quotedText) {
    if (quotedSender) {
        const qUser = quotedSender.split("@")[0].split(":")[0];
        for (const mine of [myJid, myLid]) {
            if (mine && qUser === mine.split("@")[0].split(":")[0]) return true;
        }
    }
    if (quotedText) {
        const q = quotedText.toLowerCase();
        const auto = configMgr.data.automation;
        if (q.includes((auto.roll_command || "#rw").toLowerCase())) {
            if (q.includes("you") || (auto.owner_name && q.includes(auto.owner_name.toLowerCase()))) {
                return true;
            }
            if (isWaitingReply() && pendingCommand === auto.roll_command) return true;
        }
    }
    return false;
}

// ─────────────────────────────────────────────
// 8B. MOTOR DE TRADES, NEGOCIACIÓN Y COMANDOS REMOTOS
// ─────────────────────────────────────────────
const {extractAnimeAndCleanName, cleanTradePj, createTradeEngine} = require("./engines/tradeEngine.js");
const {isOwnerUser, parseTradeProposalFromText, evaluateTradeProposal} = createTradeEngine({
    configMgr,
    claimRegistry,
    characterRegistryMgr,
    intocablesMgr,
    specialCatalog,
    wishlistMgr,
    animeWishlistMgr,
    getMyJid: () => myJid,
    getMyLid: () => myLid,
});

async function acceptPendingTrade(source = "manual") {
    if (!pendingTradeProposal) return { ok: false, error: "No hay ningún trade pendiente" };
    const p = pendingTradeProposal;
    if (Date.now() > p.expiresAt) {
        pendingTradeProposal = null;
        return { ok: false, error: "El trade pendiente ya expiró" };
    }
    clearTimeout(pendingTradeTimer);
    pendingTradeTimer = null;
    pendingTradeProposal = null;

    const targetChat = p.botMessage?.key?.remoteJid || groupJid;
    if (!targetChat) {
        const error = "No se encontró el chat destino para enviar la aceptación del trade";
        console.error(`[sidecar][TRADE] ❌ ${error}`);
        return { ok: false, error };
    }

    const delayMs = getStealthDelay(1.8, 3.2) * 1000;
    await sleep(delayMs);

    const sent = await throttledSend(targetChat, { text: "Aceptar" }, { quoted: p.botMessage });
    const evt = claimRegistry.logEvent(
        "trade_accepted",
        `Trade aceptado (${source}): entregado ${p.pjRequested} por ${p.pjOffered}`
    );
    broadcast({ type: "event_logged", event: evt });
    broadcast({ type: "trade_resolved", status: "accepted", proposal: p, source });
    console.log(`[sidecar][TRADE] ✅ Trade aceptado (${source}): ${p.pjRequested} por ${p.pjOffered}`);

    if (myJid && configMgr.data.trade?.notify_private_me) {
        const myChat = jidNormalizedUser(myJid);
        sock.sendMessage(myChat, {
            text: `✅ *Trade Aceptado (${source}):*\n🎁 Recibiste: *${p.pjOffered}*\n🏷️ Entregaste: *${p.pjRequested}*`
        }).catch(() => null);
    }
    return { ok: true, proposal: p, sent: !!sent };
}

async function rejectPendingTrade(source = "manual", reason = "") {
    if (!pendingTradeProposal) return { ok: false, error: "No hay ningún trade pendiente" };
    const p = pendingTradeProposal;
    clearTimeout(pendingTradeTimer);
    pendingTradeTimer = null;
    pendingTradeProposal = null;

    const targetChat = p.botMessage?.key?.remoteJid || groupJid;
    if (!targetChat) {
        const error = "No se encontró el chat destino para enviar el rechazo del trade";
        console.error(`[sidecar][TRADE] ❌ ${error}`);
        return { ok: false, error };
    }

    const delayMs = getStealthDelay(1.5, 2.8) * 1000;
    await sleep(delayMs);

    const sent = await throttledSend(targetChat, { text: "Rechazar" }, { quoted: p.botMessage });
    const evt = claimRegistry.logEvent(
        "trade_rejected",
        `Trade rechazado (${source}): ${p.pjRequested} por ${p.pjOffered}. Motivo: ${reason || p.reason}`
    );
    broadcast({ type: "event_logged", event: evt });
    broadcast({ type: "trade_resolved", status: "rejected", proposal: p, source });
    console.log(`[sidecar][TRADE] 🚫 Trade rechazado (${source}): ${p.pjRequested} por ${p.pjOffered}. Motivo: ${reason || p.reason}`);

    if (myJid && configMgr.data.trade?.notify_private_me) {
        const myChat = jidNormalizedUser(myJid);
        sock.sendMessage(myChat, {
            text: `🚫 *Trade Rechazado (${source}):*\nPedían: *${p.pjRequested}*\nOfrecían: *${p.pjOffered}*\nMotivo: ${reason || p.reason}`
        }).catch(() => null);
    }
    return { ok: true, proposal: p, sent: !!sent };
}

async function executeManualTradeAction(action, parsedTrade, quotedMsg, source, reason = "") {
    const { pjOffered, pjRequested } = parsedTrade;
    const targetChat = quotedMsg?.key?.remoteJid || groupJid;
    if (!targetChat) return { ok: false, error: "No hay chat o grupo identificado para responder al trade" };

    const delayMs = getStealthDelay(1.5, 2.8) * 1000;
    await sleep(delayMs);

    const replyWord = action === "accept" ? "Aceptar" : "Rechazar";
    const sent = await throttledSend(targetChat, { text: replyWord }, { quoted: quotedMsg });

    const p = {
        id: `manual_trade_${Date.now()}`,
        pjOffered,
        pjRequested,
        reason: reason || (action === "accept" ? "Aceptado manualmente citando mensaje" : "Rechazado manualmente citando mensaje"),
        botMessage: quotedMsg,
    };

    const evtType = action === "accept" ? "trade_accepted" : "trade_rejected";
    const evtMsg = action === "accept"
        ? `Trade aceptado (${source}): entregado ${pjRequested} por ${pjOffered}`
        : `Trade rechazado (${source}): ${pjRequested} por ${pjOffered}. Motivo: ${p.reason}`;

    const evt = claimRegistry.logEvent(evtType, evtMsg);
    broadcast({ type: "event_logged", event: evt });
    broadcast({ type: "trade_resolved", status: action === "accept" ? "accepted" : "rejected", proposal: p, source });
    console.log(`[sidecar][TRADE] ${action === "accept" ? "✅" : "🚫"} ${evtMsg}`);

    return { ok: true, proposal: p, sent: !!sent };
}

const {createBotCommands} = require("./commands/botCommands.js");
const {handleBotCommand, handleOwnerCommand} = createBotCommands({
    resolveCanonicalUser,
    clearActiveLending: () => { clearTimeout(activeLendingTimer); activeLendingTimer = null; activeLending = null; },
    configMgr,
    specialCatalog,
    intocablesMgr,
    wishlistMgr,
    animeWishlistMgr,
    claimRegistry,
    characterRegistryMgr,
    getSock: () => sock,
    isConnected: () => connected,
    getGroupJid: () => groupJid,
    getMyJid: () => myJid,
    getMyLid: () => myLid,
    getHaremQueue: () => haremQueue,
    setHaremQueue: (v) => { haremQueue = v; },
    getHaremSentCount: () => haremSentCount,
    setHaremSentCount: (v) => { haremSentCount = v; },
    getAutoPausedByHarem: () => autoPausedByHarem,
    setAutoPausedByHarem: (v) => { autoPausedByHarem = v; },
    getHaremExtraDelaySec: () => haremExtraDelaySec,
    setHaremExtraDelaySec: (v) => { haremExtraDelaySec = v; },
    getWinfoQueueActive: () => winfoQueueActive,
    setWinfoQueueActive: (v) => { winfoQueueActive = v; },
    getPendingTradeProposal: () => pendingTradeProposal,
    setPendingTradeProposal: (v) => { pendingTradeProposal = v; },
    getActiveLending: () => activeLending,
    setActiveLending: (v) => { activeLending = v; },
    setPendingLending: (v) => { pendingLending = v; },
    setPending,
    getLastSeenRoll: () => lastSeenRoll,
    throttledSend,
    broadcast,
    broadcastStateSummary,
    acceptPendingTrade,
    rejectPendingTrade,
    notifyRadarOpportunities,
    parseTradeProposalFromText,
    extractText,
    extractCharacterFromQuoted,
    jidNormalizedUser,
    messageCache,
    parsedRollCache,
    activeAnimeWishlistClaims,
    getClaimCooldownRemainingSec,
    getNextRollRemainingSec,
    executeManualTradeAction,
    sleep,
    setLastWinfoSentAt: (v) => { lastWinfoSentAt = v; },
});


// ─────────────────────────────────────────────
// 9. WEBSOCKET + SERVIDOR WEB (DASHBOARD EN HTTP://127.0.0.1:8765)
// ─────────────────────────────────────────────
const clients = new Set();

function broadcast(obj) {
    const payload = JSON.stringify(obj);
    for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
}

function broadcastStateSummary(statusText = null) {
    broadcast({
        type: "bot_status",
        connected,
        monitorActive,
        myJid,
        myLid,
        groupJid,
        pendingCommand,
        claimCooldownSec: getClaimCooldownRemainingSec(),
        nextRollSec: getNextRollRemainingSec(),
        haremQueueCount: haremQueue.length,
        haremSentCount,
        autoPausedByHarem,
        statusText,
    });
}

function parseProtectionWaitSeconds(text) {
    if (!text || typeof text !== "string") return null;
    const protMatch = /protegid[oa]\s+por\s+[\s\S]+?\s+durante\s+(\d+)\s*s\b/i.exec(text);
    return protMatch ? parseInt(protMatch[1], 10) : null;
}

async function processIncomingGroupMessage(m) {
    const jid = m.key.remoteJid;
    const msgId = m.key.id;
    if (messageCache.has(msgId)) return;

    const text = extractText(m.message);
    const quoted = extractQuoted(m.message);
    const sender = m.key.fromMe
        ? (myJid ? jidNormalizedUser(myJid) : jidNormalizedUser(m.key.participant || ""))
        : jidNormalizedUser(m.key.participant || m.key.remoteJid || "");
    const pushName = m.pushName || sender.split("@")[0];
    if (sender && m.pushName) rememberContactName(sender, m.pushName);

    // Verificar si el mensaje proviene del bot de Rolls
    const waCfg = configMgr.data.whatsapp;
    const matchesAuthor =
        !waCfg.bot_author_regex || new RegExp(waCfg.bot_author_regex, "i").test(pushName);
    const matchesContent =
        !waCfg.bot_content_regex || new RegExp(waCfg.bot_content_regex, "i").test(text);
    const parsedRoll = matchesAuthor || matchesContent ? parseRollText(text, msgId, pushName) : null;
    if (parsedRoll) {
        lastSeenRoll = { roll: parsedRoll, msg: m, timestamp: Date.now() };
        const stRoll = isRollStateClaimed(parsedRoll.estado) ? "reclamado" : "libre";
        characterRegistryMgr.recordCharacter({
            nombre: parsedRoll.nombre,
            fuente: parsedRoll.fuente,
            valor: parsedRoll.valor,
            estado: stRoll,
            owner: null,
        }, "roll");
    }

    cacheMessage(msgId, m, parsedRoll);

    if (!groupJid) {
        groupJid = jid;
        broadcastStateSummary(`Grupo detectado: ${jid}`);
    }
    if (groupJid && jid !== groupJid) return;

    // Broadcast compatible con cliente legacy si sigue conectado
    broadcast({
        type: "message",
        id: msgId,
        chat: jid,
        sender,
        pushName,
        text,
        quoted,
        isFromMe: !!m.key.fromMe,
        timestamp: (Date.now() / 1000) | 0,
    });

    if (!monitorActive || !text) return;

    const trimmedText = text.trim();

    // ─────────────────────────────────────────────
    // IDENTIFICACIÓN DEL REMITENTE Y DUEÑO
    // ─────────────────────────────────────────────
    const myUser = myJid ? myJid.split("@")[0].split(":")[0] : "";
    const isBotSelf = !!(msgId && botSentMsgIds.has(msgId));
    const isFromMe = !!m.key.fromMe;
    const isBotJid = (myUser && sender.includes(myUser)) || (myLid && sender.includes(myLid.split("@")[0].split(":")[0]));
    const isBotSender = isBotSelf || isFromMe || isBotJid;
    const isOwner = !isBotSelf && (isFromMe || (myUser && sender.includes(myUser)) || isOwnerUser(pushName) || isOwnerUser(sender));

    // Ignorar mensajes generados por el bot o alertas para el radar pasivo (evita bucle infinito y spam)
    const isIgnoredRadarText = /¡RADAR:\s*OPORTUNIDAD\s*EN\s*WISHLIST!|¡ALERTA\s*DE\s*(?:ANIME\s*)?WISHLIST!|solicitud\s+de\s+intercambio|¡?Intercambio\s+(?:aceptado|rechazado)!?/i.test(trimmedText);

    if (!isBotSender && !isIgnoredRadarText) {
        // Respuestas de economía de Nagato (#w, #slut, #crime, #daily, #buy 1): actualizar cooldowns y cortar flujo Gacha
        const ecoEvent = economyEngine.handleEconomyMessage(trimmedText, Date.now(), configMgr.data.economy);
        if (ecoEvent) {
            if (ecoEvent.type === "buy_rw_reset_success") {
                console.log(`[sidecar][economia] #buy 1 confirmado (costo: ¥${ecoEvent.cost || "?"}). Enviando #rw en 2s...`);
                broadcastStateSummary("Reinicio de #rw comprado; enviando #rw en 2s");
                economyBlockedUntil = Math.max(economyBlockedUntil, Date.now() + ECONOMY_RW_GUARD_MS);
                await sleep(2000);
                claimRegistry.nextRollAt = 0;
                claimRegistry.save();
                await sendRwCommand({
                    source: "buy_rw_reset",
                    reason: "tras #buy 1",
                });
            } else if (ecoEvent.type === "insufficient_funds") {
                console.log(`[sidecar][economia] #buy 1 sin fondos (cuesta ¥${ecoEvent.cost}, tienes ¥${ecoEvent.balance}). Pausado 30m y farmeo seguro activado en memoria.`);
                broadcastStateSummary(`#buy 1 sin fondos (¥${ecoEvent.balance}/${ecoEvent.cost}) - farmeo seguro 30m`);
            } else if (ecoEvent.type === "cooldown") {
                const margin = ecoEvent.command === "#buy 1" ? 1 : 2;
                const msg = `[economia] Cooldown real detectado para ${ecoEvent.command}: ${ecoEvent.seconds}s (+${margin}s margen)`;
                console.log(`[sidecar]${msg}`);
                broadcastStateSummary(`Economía ${ecoEvent.command} en espera (${ecoEvent.seconds + margin}s)`);
            } else if (ecoEvent.type === "reward") {
                const label = ecoEvent.command || "economía";
                console.log(`[sidecar][economia] Recompensa ${label}: +¥${ecoEvent.amount}`);
                broadcastStateSummary(`Economía ${label}: +¥${ecoEvent.amount}`);
            }
            return;
        }

        // Error de imagen de Nagato tras #rw: limpiar pending/cooldown y reintentar (máx 3 consecutivos)
        const rwImgErr = parseRwImageError(trimmedText);
        if (rwImgErr) {
            clearPending();
            claimRegistry.nextRollAt = 0;
            if (rwImageErrorRetryTimer) {
                clearTimeout(rwImageErrorRetryTimer);
                rwImageErrorRetryTimer = null;
            }
            const autoCfg = configMgr.data.automation || {};
            const idLabel = rwImgErr.characterId ? ` (${rwImgErr.characterId})` : "";
            if (rwImageErrorRetries >= RW_IMAGE_ERROR_MAX_RETRIES) {
                console.warn(`[sidecar][rw-retry] ⚠️ Error de imagen de #rw${idLabel}. Tope de ${RW_IMAGE_ERROR_MAX_RETRIES} reintentos consecutivos alcanzado.`);
                const evt = claimRegistry.logEvent(
                    "rw_image_error_limit",
                    `Error de imagen en #rw${idLabel}: tope de ${RW_IMAGE_ERROR_MAX_RETRIES} reintentos alcanzado.`
                );
                broadcast({ type: "event_logged", event: evt });
                broadcastStateSummary(`#rw error de imagen${idLabel} (tope ${RW_IMAGE_ERROR_MAX_RETRIES}/${RW_IMAGE_ERROR_MAX_RETRIES})`);
                return;
            }

            rwImageErrorRetries += 1;
            const retryNum = rwImageErrorRetries;
            const delayMs = typeof autoCfg.rw_image_error_retry_ms === "number" && autoCfg.rw_image_error_retry_ms >= 0
                ? autoCfg.rw_image_error_retry_ms
                : RW_IMAGE_ERROR_RETRY_DELAY_MS;
            economyBlockedUntil = Math.max(economyBlockedUntil, Date.now() + delayMs + ECONOMY_POST_ROLL_PAUSE_MS);
            console.warn(`[sidecar][rw-retry] ⚠️ Error de imagen de #rw${idLabel}. Reintentando (${retryNum}/${RW_IMAGE_ERROR_MAX_RETRIES}) en ${(delayMs / 1000).toFixed(1)}s...`);
            const evt = claimRegistry.logEvent(
                "rw_image_error_retry",
                `Error de imagen en #rw${idLabel}. Reintento ${retryNum}/${RW_IMAGE_ERROR_MAX_RETRIES} en ${(delayMs / 1000).toFixed(1)}s.`
            );
            broadcast({ type: "event_logged", event: evt });
            broadcastStateSummary(`#rw error de imagen${idLabel}; reintento ${retryNum}/${RW_IMAGE_ERROR_MAX_RETRIES}`);

            if (!autoCfg.dry_run) {
                rwImageErrorRetryTimer = setTimeout(async () => {
                    rwImageErrorRetryTimer = null;
                    // Nunca reintentar si ya llegó un personaje válido
                    if (rollSeenAfterRw) return;
                    const curAuto = configMgr.data.automation || {};
                    const minGap = typeof curAuto.rw_min_gap_ms === "number" ? curAuto.rw_min_gap_ms : RW_MIN_GAP_MS;
                    await sendRwCommand({
                        source: "image_error_retry",
                        reason: `reintentado tras error de imagen (${retryNum}/${RW_IMAGE_ERROR_MAX_RETRIES})`,
                        minGapMs: minGap,
                    });
                }, delayMs);
            }
            return;
        }

        // Detección pasiva para el Radar de Personajes
        const winfoData = parseWinfoResponse(trimmedText);
        if (winfoData) {
            const rec = characterRegistryMgr.recordCharacter(winfoData, "winfo");
            if (winfoData.estado === "reclamado") {
                const wlRem = wishlistMgr.remove(winfoData.nombre, null, true);
                if (wlRem?.ok) broadcast({ type: "wishlist_updated", wishlist: wishlistMgr.characters });
            }
            if (rec) {
                notifyRadarOpportunities([rec], groupJid).catch(() => null);
            }
        } else if (trimmedText.includes("»") || trimmedText.includes("[Libre]") || trimmedText.includes("[Reclamado")) {
            const parsedList = parseCharacterList(trimmedText);
            if (parsedList.length >= 2) {
                const isAnime = /^\*?[^*]+?\*?\s*\(\s*\d+\s*(?:personajes|waifus)/i.test(trimmedText) || /(?:anime|serie)\s*[»:=]/i.test(trimmedText);
                const recs = characterRegistryMgr.recordBatch(parsedList, isAnime ? "anime" : "harem");
                notifyRadarOpportunities(recs, groupJid).catch(() => null);
            }
        }
    }

    // AÑADIR ESTO: Capturar si tú escribes #ginfo en el chat manualmente
    if (isOwner && trimmedText.toLowerCase() === "#ginfo") {
        setPending("#ginfo");
        ginfoWindowUntil = Date.now() + 15000;
    }

    // Comandos de control para nuestro bot usan estrictamente '.' (prohibido '#' para no disparar 2 bots a la vez)
    if (trimmedText.startsWith(".")) {
        const senderNum = sender.split("@")[0].split(":")[0];
        const callerUser = {
            jid: sender,
            number: senderNum,
            name: pushName || senderNum,
        };
        const replyFn = async (replyMsg, mentions = []) => {
            const opts = { text: replyMsg };
            if (mentions && mentions.length > 0) opts.mentions = mentions;
            return await throttledSend(groupJid, opts, { quoted: m });
        };
        const handled = await handleBotCommand(
            trimmedText,
            replyFn,
            false,
            quoted,
            m,
            { isOwner, user: callerUser, sender, pushName }
        );
        if (handled) return;
    }

    // ─────────────────────────────────────────────
    // DETECCIÓN DE OFERTAS DE TRADE (luis Bot -> Owner)
    // ─────────────────────────────────────────────
    const autoTrade = configMgr.data.trade?.enabled !== false;
    const isTradeKeyword = /\b(trade|intercambi\w*|propuesta|oferta|cambio)\b/i.test(text);

    if (autoTrade && isTradeKeyword && !isBotSender) {
        if (msgId && processedTradeMsgIds.has(msgId)) {
            return;
        }

        const ownerOpts = {
            owner_name: configMgr.data.automation?.owner_name || "マーヴィン",
            myUser,
            myLid: myLid ? myLid.split("@")[0].split(":")[0] : "",
            isOwner,
            sender,
            pushName,
        };

        // 1. Intentar parsear primero el texto del mensaje recibido (mensaje del bot de juego con la propuesta oficial)
        let parsed = parseTradeProposalFromText(text, ownerOpts);

        // 2. Si el cuerpo del mensaje no contiene una propuesta pero cita un mensaje, evaluar el mensaje citado
        if (!parsed && quoted?.text) {
            const quotedSenderIsOwner = quoted?.sender
                ? ((myUser && quoted.sender.includes(myUser)) || (myLid && quoted.sender.includes(myLid.split("@")[0].split(":")[0])) || isOwnerUser(quoted.sender))
                : false;
            parsed = parseTradeProposalFromText(quoted.text, {
                ...ownerOpts,
                isOwner: isOwner || quotedSenderIsOwner,
                sender: quoted?.sender || sender,
            });
        }

        if (parsed && parsed.pjOffered && parsed.pjRequested) {
            const quotedSenderIsOwner = quoted?.sender
                ? ((myUser && quoted.sender.includes(myUser)) || (myLid && quoted.sender.includes(myLid.split("@")[0].split(":")[0])) || isOwnerUser(quoted.sender))
                : false;
            const isOutgoing = Boolean(
                parsed.isOutgoing ||
                parsed.direction === "outgoing" ||
                ((isOwner || isOwnerUser(pushName) || isOwnerUser(sender)) && text.toLowerCase().startsWith("#trade")) ||
                (quotedSenderIsOwner && quoted?.text && quoted.text.toLowerCase().startsWith("#trade"))
            );

            if (isOutgoing) {
                console.log(`[sidecar][TRADE] ℹ️ Trade saliente iniciado por el dueño detectado (ofrecido '${parsed.pjOffered}' por '${parsed.pjRequested}'). No se auto-rechaza.`);
                return;
            }

            const isIncoming = parsed.isIncoming !== undefined ? Boolean(parsed.isIncoming) : false;
            if (!isIncoming) {
                console.log(`[sidecar][TRADE] ℹ️ Trade detectado entre terceros o no dirigido al dueño para responder.`);
                return;
            }

            // Marcar mensaje como procesado para evitar dobles respuestas
            if (msgId) recordProcessedTradeMsgId(msgId);

            const pjOffered = parsed.pjOffered;
            const pjRequested = parsed.pjRequested;
            console.log(`[sidecar][TRADE] 🤝 Propuesta entrante hacia el dueño: Ofrecen '${pjOffered}' por tu '${pjRequested}'`);
            const evalRes = evaluateTradeProposal(pjOffered, pjRequested, parsed.proposer || pushName, parsed);
            console.log(
                `[sidecar][TRADE] ⚖️ Decisión de Trade: ${evalRes.decision} [${evalRes.code}: ${evalRes.reason}]`
            );

            if (evalRes.decision === "OUTGOING") {
                console.log(`[sidecar][TRADE] ℹ️ Trade saliente del dueño verificado por evaluador. No se auto-rechaza.`);
                return;
            }

            if (evalRes.decision === "REJECT") {
                const delayMs = Math.round(getStealthDelay(1.8, 3.4) * 1000);
                await sleep(delayMs);
                await throttledSend(groupJid, { text: "Rechazar" }, { quoted: m });
                const evt = claimRegistry.logEvent(
                    "trade_auto_rejected",
                    `Auto-Rechazado: pedían ${pjRequested} por ${pjOffered}. Motivo: ${evalRes.reason}`
                );
                broadcast({ type: "event_logged", event: evt });
                broadcastStateSummary(`Trade rechazado: pedían ${pjRequested}`);

                if (myJid && configMgr.data.trade?.notify_private_me) {
                    const myChat = jidNormalizedUser(myJid);
                    sock.sendMessage(myChat, {
                        text: `🚫 *Trade Rechazado Automáticamente*\nPedían: *${pjRequested}*\nOfrecían: *${pjOffered}*\nMotivo: ${evalRes.reason}`,
                    }).catch(() => null);
                }
                return;
            }

            if (evalRes.decision === "ACCEPT") {
                const delayMs = Math.round(getStealthDelay(2.2, 4.0) * 1000);
                await sleep(delayMs);
                await throttledSend(groupJid, { text: "Aceptar" }, { quoted: m });
                const evt = claimRegistry.logEvent(
                    "trade_auto_accepted",
                    `Auto-Aceptado: recibido ${pjOffered} a cambio de ${pjRequested}. Motivo: ${evalRes.reason}`
                );
                broadcast({ type: "event_logged", event: evt });
                broadcastStateSummary(`Trade aceptado: ${pjOffered} por ${pjRequested}`);

                if (myJid && configMgr.data.trade?.notify_private_me) {
                    const myChat = jidNormalizedUser(myJid);
                    sock.sendMessage(myChat, {
                        text: `✅ *Trade Aceptado Automáticamente*\n🎁 Recibiste: *${pjOffered}*\n🏷️ Entregaste: *${pjRequested}*\nMotivo: ${evalRes.reason}`,
                    }).catch(() => null);
                }
                return;
            }

            if (evalRes.decision === "CONSULT") {
                const timeoutSec = configMgr.data.trade?.consult_timeout_sec || 60;
                pendingTradeProposal = {
                    id: `trade_${Date.now()}`,
                    botMessage: m,
                    fromSender: sender,
                    fromPushName: pushName,
                    pjOffered,
                    pjRequested,
                    reason: evalRes.reason,
                    createdAt: Date.now(),
                    expiresAt: Date.now() + timeoutSec * 1000,
                };

                const evt = claimRegistry.logEvent(
                    "trade_consult",
                    `Consulta de trade: ${pjOffered} por ${pjRequested}. Esperando decisión (${timeoutSec}s).`
                );
                broadcast({ type: "event_logged", event: evt });
                broadcast({ type: "trade_proposal_pending", proposal: pendingTradeProposal });
                broadcastStateSummary(`Trade pendiente: ${pjOffered} por ${pjRequested}`);

                if (myJid && configMgr.data.trade?.notify_private_me) {
                    const myChat = jidNormalizedUser(myJid);
                    const alertMsg =
                        `⚖️ *¡CONSULTA DE TRADE PENDIENTE!*\n\n` +
                        `👤 *De:* @${pushName || sender.split("@")[0]}\n` +
                        `🎁 *Te ofrecen:* *${pjOffered}*\n` +
                        `🏷️ *Te piden:* *${pjRequested}*\n` +
                        `📊 *Evaluación:* ${evalRes.reason}\n\n` +
                        `Responde aquí o en el Dashboard Web:\n` +
                        `👉 *.trade ok* para Aceptar\n` +
                        `👉 *.trade no* para Rechazar\n` +
                        `⏱️ _Tienes ${timeoutSec} segundos antes de que expire._`;
                    sock.sendMessage(myChat, { text: alertMsg }).catch(() => null);
                }

                clearTimeout(pendingTradeTimer);
                pendingTradeTimer = setTimeout(async () => {
                    if (pendingTradeProposal && pendingTradeProposal.id === pendingTradeProposal?.id) {
                        console.log("[sidecar][TRADE] ⏱️ Timeout de trade alcanzado, rechazando...");
                        await rejectPendingTrade(
                            "timeout",
                            "Expiró el tiempo de espera de 60s sin respuesta"
                        );
                    }
                }, timeoutSec * 1000);

                return;
            }
        }
    }

    if (m.key.fromMe) return;

    const auto = configMgr.data.automation;
    const reviewActive = haremQueue.length > 0 || Date.now() - lastWimageAt < 20000;

    // 1) Detectar confirmación de Claim en el grupo (tuyo o de otro jugador)
    const effectiveClaimSuccessPattern = auto.claim_success_regex
        ? (/ha sido reclamad/i.test(auto.claim_success_regex)
            ? auto.claim_success_regex
            : `${auto.claim_success_regex}|ha sido reclamad[oa] por`)
        : "se c[o0]?gi[o0ó] a|fue arrastrada a una cueva por|ha sido reclamad[oa] por";
    if (new RegExp(effectiveClaimSuccessPattern, "i").test(text)) {
        if (quoted?.id && parsedRollCache.has(quoted.id)) {
            const qRoll = parsedRollCache.get(quoted.id);
            claimRegistry.acquireLockAndMark(quoted.id, qRoll.nombreNorm);
        }

        // Si otro usuario reclamó el personaje mientras esperábamos los 28s
        if (activeLending && activeLending.roll) {
            const charNorm = activeLending.roll.nombreNorm;
            if (normalizeText(text).includes(charNorm) && (!auto.owner_name || !text.includes(auto.owner_name))) {
                clearTimeout(activeLendingTimer);
                const lostRoll = activeLending.roll;
                const lostUser = activeLending.requester;
                activeLending = null;
                activeLendingTimer = null;
                claimRegistry.unclaimCharacter(lostRoll.nombre);
                throttledSend(groupJid, {
                    text: `⚠️ @${lostUser.number} El préstamo de *${lostRoll.nombre}* fue cancelado porque otro jugador se adelantó y lo reclamó antes de finalizar los 28s anti-robo.`,
                    mentions: [lostUser.jid]
                });
            }
        }

        // Si otro usuario reclamó el personaje mientras esperábamos respuesta del bot
        if (pendingLending && pendingLending.roll) {
            const charNorm = pendingLending.roll.nombreNorm;
            if (normalizeText(text).includes(charNorm) && (!auto.owner_name || !text.includes(auto.owner_name))) {
                const lostRoll = pendingLending.roll;
                const lostUser = pendingLending.requester;
                pendingLending = null;
                clearPending();
                claimRegistry.unclaimCharacter(lostRoll.nombre);
                throttledSend(groupJid, {
                    text: `⚠️ @${lostUser.number} El préstamo de *${lostRoll.nombre}* no se completó: otro jugador se adelantó y lo reclamó.`,
                    mentions: [lostUser.jid]
                });
            }
        }

        // Si el dueño original u otro jugador reclamó el personaje durante la ventana de cortesía de Anime Wishlist
        for (const [charNorm, pendingClaim] of activeAnimeWishlistClaims.entries()) {
            const matchesChar = normalizeText(text).includes(charNorm) || (quoted?.id && quoted.id === pendingClaim.roll.messageId);
            if (matchesChar && (!auto.owner_name || !text.includes(auto.owner_name))) {
                clearTimeout(pendingClaim.timer);
                activeAnimeWishlistClaims.delete(charNorm);
                if (activeAnimeWishlistClaim === pendingClaim) {
                    activeAnimeWishlistClaim = null;
                }
                claimRegistry.unclaimCharacter(pendingClaim.roll.nombre);
                const cancelEvt = claimRegistry.logEvent(
                    "anime_wishlist_claim_cancelled",
                    `Reclamo diferido de ${pendingClaim.roll.nombre} cancelado: otro jugador lo reclamó antes de finalizar los ${pendingClaim.delaySec}s anti-robo.`
                );
                broadcast({ type: "event_logged", event: cancelEvt });
                broadcastStateSummary(`Reclamo cancelado: ${pendingClaim.roll.nombre} reclamado por otro`);
                console.log(`[sidecar][anime_wishlist] 🛑 Reclamo diferido de '${pendingClaim.roll.nombre}' CANCELADO: reclamado por otro jugador durante la ventana de cortesía.`);
            }
        }

        // Si otro usuario reclamó el personaje mientras esperábamos respuesta del bot
        if (pendingAnimeWishlistClaim && pendingAnimeWishlistClaim.roll) {
            const charNorm = pendingAnimeWishlistClaim.roll.nombreNorm;
            if ((normalizeText(text).includes(charNorm) || (quoted?.id && quoted.id === pendingAnimeWishlistClaim.roll.messageId)) && (!auto.owner_name || !text.includes(auto.owner_name))) {
                const lostRoll = pendingAnimeWishlistClaim.roll;
                pendingAnimeWishlistClaim = null;
                clearPending();
                claimRegistry.unclaimCharacter(lostRoll.nombre);
                const lostEvt = claimRegistry.logEvent(
                    "anime_wishlist_claim_lost",
                    `Reclamo de anime wishlist no se completó para ${lostRoll.nombre}: otro jugador se adelantó.`
                );
                broadcast({ type: "event_logged", event: lostEvt });
                broadcastStateSummary(`Reclamo perdido: ${lostRoll.nombre}`);
            }
        }

        if (
            isWaitingReply() &&
            pendingCommand === auto.claim_command &&
            (!auto.owner_name || text.includes(auto.owner_name))
        ) {
            claimRegistry.lastClaimAt = Date.now();
            clearPending();
            const evt = claimRegistry.logEvent("claim_ok", `Claim confirmado: ${text.slice(0, 120)}`);
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary("Claim confirmado; cooldown de 30 min activo");

            for (const [charNorm, pendingClaim] of activeAnimeWishlistClaims.entries()) {
                if (normalizeText(text).includes(charNorm)) {
                    clearTimeout(pendingClaim.timer);
                    activeAnimeWishlistClaims.delete(charNorm);
                    if (activeAnimeWishlistClaim === pendingClaim) activeAnimeWishlistClaim = null;
                }
            }

            if (pendingAnimeWishlistClaim) {
                characterRegistryMgr.recordCharacter({
                    nombre: pendingAnimeWishlistClaim.roll.nombre,
                    fuente: pendingAnimeWishlistClaim.roll.fuente,
                    valor: pendingAnimeWishlistClaim.roll.valor,
                    estado: "reclamado",
                    owner: auto.owner_name || "Owner",
                }, "roll");
                pendingAnimeWishlistClaim = null;
            } else if (lastSeenRoll?.roll?.nombre) {
                characterRegistryMgr.recordCharacter({
                    nombre: lastSeenRoll.roll.nombre,
                    fuente: lastSeenRoll.roll.fuente,
                    valor: lastSeenRoll.roll.valor,
                    estado: "reclamado",
                    owner: auto.owner_name || "Owner",
                }, "roll");
            }

            if (pendingLending) {
                const rec = claimRegistry.recordLendSuccess({
                    userJid: pendingLending.requester.jid,
                    userName: pendingLending.requester.name,
                    userNumber: pendingLending.requester.number,
                    character: pendingLending.roll.nombre,
                    valor: pendingLending.roll.valor,
                    genero: pendingLending.roll.genero,
                    fuente: pendingLending.roll.fuente,
                    isSpecial: pendingLending.isSpecial,
                });
                characterRegistryMgr.recordCharacter({
                    nombre: rec.character,
                    fuente: rec.fuente,
                    valor: rec.valor,
                    estado: "reclamado",
                    owner: rec.userName || rec.userNumber,
                }, "roll");
                const stats = claimRegistry.getUserLendingStats(pendingLending.requester.jid);
                const lendEvt = claimRegistry.logEvent(
                    "lend_success",
                    `Préstamo concretado para ${rec.userName} (@${rec.userNumber}) por ${rec.character}`
                );
                broadcast({type: "event_logged", event: lendEvt});
                broadcast({type: "lending_updated", lending: claimRegistry.lending});

                await throttledSend(groupJid, {
                    text: `🤖 🤝 *¡PRÉSTAMO COMPLETADO CON ÉXITO!*\n\n` +
                          `✅ Reclamé a *${rec.character}* para @${rec.userNumber}.\n` +
                          `❖ Anime: ${rec.fuente} | ✰ Valor: ${rec.valor} | ⚥ ${rec.genero}\n\n` +
                          `📊 *Estado de préstamos de @${rec.userNumber}:*\n` +
                          `• Préstamos recibidos: *${stats.prestamosHechos}*\n` +
                          `• Préstamos devueltos: *${stats.prestamosDevueltos}*\n` +
                          `• Saldo pendiente (por devolver): *${stats.deudaActual} claim(s)*`,
                    mentions: [pendingLending.requester.jid]
                });

                pendingLending = null;
            }

            return;
        }
    }

    // 2) Parsing de #ginfo
    if (
        Date.now() < ginfoWindowUntil &&
        pendingCommand === "#ginfo" &&
        !reviewActive &&
        (text.toLowerCase().includes("#ginfo") || text.toLowerCase().includes("rollwaifu"))
    ) {
        const {rwSeconds, claimSeconds} = parseGinfoResponse(text);
        if (rwSeconds !== null) {
            claimRegistry.nextRollAt = Date.now() + (rwSeconds + 3) * 1000;
        }
        if (claimSeconds !== null) {
            const totalMs = (auto.claim_cooldown_minutes || 30) * 60 * 1000;
            const elapsedMs = Math.max(0, totalMs - claimSeconds * 1000);
            claimRegistry.lastClaimAt = Date.now() - elapsedMs;
        }
        claimRegistry.save();
        clearPending();
        ginfoWindowUntil = 0;
        const evt = claimRegistry.logEvent(
            "ginfo",
            `Sincronizado #ginfo -> #rw: ${rwSeconds ?? "?"}s | #c: ${claimSeconds ?? "?"}s`
        );
        broadcast({type: "event_logged", event: evt});
        broadcastStateSummary("Cooldowns sincronizados vía #ginfo");
        return;
    }

    // 3) Respuestas de cooldown, protección o error del bot de WhatsApp
    if (isWaitingReply() || pendingLending || pendingAnimeWishlistClaim) {
        const cdSecs = parseRollCooldownSeconds(text);
        if (cdSecs !== null) {
            claimRegistry.nextRollAt = Date.now() + (cdSecs + 3) * 1000;
            claimRegistry.save();
            clearPending();
            const evt = claimRegistry.logEvent("cooldown_bot", `Cooldown reportado: ${cdSecs}s`);
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary(`Cooldown reportado: ${Math.floor(cdSecs / 60)}m ${cdSecs % 60}s`);
            return;
        }
        const waitSec = parseProtectionWaitSeconds(text);
        const matchesBotError = Boolean(
            waitSec !== null || (auto.bot_error_regex && new RegExp(auto.bot_error_regex, "i").test(text))
        );
        if (matchesBotError) {
            clearPending();
            if (pendingLending) {
                if (waitSec !== null && waitSec <= 60 && !pendingLending.retried) {
                    const retryLending = pendingLending;
                    retryLending.retried = true;
                    const quoteTarget = messageCache.get(retryLending.roll.messageId) || retryLending.msg || {
                        key: {
                            remoteJid: groupJid,
                            id: retryLending.roll.messageId,
                            participant: retryLending.roll.author || undefined,
                        },
                    };
                    if (retryLending.retryTimer) clearTimeout(retryLending.retryTimer);
                    retryLending.retryTimer = setTimeout(async () => {
                        try {
                            retryLending.retryTimer = null;
                            if (!connected || !groupJid || pendingLending !== retryLending) return;
                            const claimCmd = configMgr.data.automation.claim_command || "#c";
                            const sent = await throttledSend(groupJid, { text: claimCmd }, { quoted: quoteTarget });
                            if (sent) {
                                setPending(claimCmd);
                            } else {
                                pendingLending = null;
                                if (retryLending.roll?.nombre || retryLending.roll?.messageId) {
                                    claimRegistry.unclaimCharacter(retryLending.roll.nombre, retryLending.roll.messageId);
                                }
                            }
                        } catch (e) {
                            console.error("[sidecar][prestar] Error en reintento:", e.message);
                            if (pendingLending === retryLending) {
                                pendingLending = null;
                                if (retryLending.roll?.nombre || retryLending.roll?.messageId) {
                                    claimRegistry.unclaimCharacter(retryLending.roll.nombre, retryLending.roll.messageId);
                                }
                            }
                        }
                    }, (waitSec + 1) * 1000);
                    const evtRetry = claimRegistry.logEvent("lend_retry", `Reintento programado en ${waitSec + 1}s para ${retryLending.roll.nombre}`);
                    broadcast({type: "event_logged", event: evtRetry});
                    return;
                }
                const failedLending = pendingLending;
                if (failedLending.retryTimer) clearTimeout(failedLending.retryTimer);
                pendingLending = null;
                if (failedLending.roll?.nombre || failedLending.roll?.messageId) {
                    claimRegistry.unclaimCharacter(failedLending.roll.nombre, failedLending.roll.messageId);
                }
                throttledSend(groupJid, {
                    text: formatClaimNotice({
                        emoji: "⚠️",
                        title: "PRÉSTAMO • ERROR",
                        nombre: failedLending.roll.nombre,
                        valor: failedLending.roll.valor ?? null,
                        evento: failedLending.roll.evento || null,
                        detalle: `@${failedLending.requester.number} · ${text.slice(0, 100)}`,
                    }),
                    mentions: [failedLending.requester.jid]
                }).catch(() => null);
            }
            if (pendingAnimeWishlistClaim) {
                const failedClaim = pendingAnimeWishlistClaim;
                pendingAnimeWishlistClaim = null;
                if (failedClaim.roll?.nombre || failedClaim.roll?.messageId) {
                    claimRegistry.unclaimCharacter(failedClaim.roll.nombre, failedClaim.roll.messageId);
                }
            }
            const evt = claimRegistry.logEvent("bot_error", text.slice(0, 140));
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary(`Aviso del bot: ${text.slice(0, 60)}`);
            return;
        }
    }

    if (!parsedRoll) return;

    // 4) Procesar Roll detectado: restringir alertas y reclamos estrictamente a rolls reales #rw
    const isRw = isRwRollResponse(quoted, text, m);
    if (!isRw) {
        console.log(`[sidecar][roll] Ficha/personaje '${parsedRoll.nombre}' descartado para alertas de wishlist y reclamos: no proviene de un roll #rw (quoted: "${quoted?.text ? quoted.text.slice(0, 40) : 'ninguno'}").`);
        return;
    }

    rollSeenAfterRw = true;
    rwImageErrorRetries = 0;
    if (rwImageErrorRetryTimer) {
        clearTimeout(rwImageErrorRetryTimer);
        rwImageErrorRetryTimer = null;
    }
    const ownRoll = isOwnRoll(quoted?.sender, quoted?.text);
    if (ownRoll && pendingCommand === auto.roll_command) {
        clearPending();
    }

    // Limpieza pasiva de WL si el roll ya aparece como reclamado
    if (isRollStateClaimed(parsedRoll.estado)) {
        const wlRem = wishlistMgr.remove(parsedRoll.nombre, null, true);
        if (wlRem?.ok) {
            broadcast({ type: "wishlist_updated", wishlist: wishlistMgr.characters });
        }
    }

    // Alerta de Wishlist (solo para rolls ajenos; en #rw propio el bot se encarga de reclamarlo)
    const matchedWishlist = !ownRoll ? wishlistMgr.findMatches(parsedRoll.nombreNorm || parsedRoll.nombre) : [];
    if (matchedWishlist.length > 0) {
        const usersToTag = [];
        const seenJids = new Set();

        for (const entry of matchedWishlist) {
            for (const u of (entry.users || [])) {
                if (u.jid && !seenJids.has(u.jid)) {
                    seenJids.add(u.jid);
                    usersToTag.push(u);
                }
            }
        }

        // Si la waifu estaba registrada por el dueño (o sin usuarios, añadida desde dashboard/legacy)
        if (usersToTag.length === 0 && myJid) {
            usersToTag.push({
                jid: jidNormalizedUser(myJid),
                number: myJid.split("@")[0].split(":")[0],
                name: configMgr.data.automation?.owner_name || "Dueño",
            });
        }

        // Si hay usuarios interesados en el personaje, etiquetarlos en el grupo (suprimido durante #winfo)
        if (usersToTag.length > 0) {
            if (isWinfoActive()) {
                console.log(`[sidecar][wishlist] Alerta pública de wishlist para '${parsedRoll.nombre}' suprimida durante ejecución de #winfo`);
            } else {
                const mentionsList = usersToTag.map(u => u.jid).filter(Boolean);
                const tagString = usersToTag.map(u => `@${u.number || (u.jid ? u.jid.split("@")[0].split(":")[0] : u.name)}`).join(" ");

                // El roller es el jugador citado por el bot (quien ejecutó #rw), no el bot emisor
                let rollerTag = "";
                if (quoted?.sender) {
                    const rollerNum = quoted.sender.split("@")[0].split(":")[0];
                    rollerTag = `@${rollerNum}`;
                    const rollerJid = jidNormalizedUser(quoted.sender);
                    if (!mentionsList.includes(rollerJid)) mentionsList.push(rollerJid);
                } else {
                    rollerTag = pushName || "jugador";
                }

                const alertText =
                    `🌟 *¡ALERTA DE WISHLIST!* 🌟\n\n` +
                    `🎯 *${parsedRoll.nombre}* acaba de salir en el grupo!\n` +
                    `❖ *Anime:* ${parsedRoll.fuente}\n` +
                    `✰ *Valor:* ${parsedRoll.valor} | ⚥ *Género:* ${parsedRoll.genero}\n` +
                    `👤 *Tirado por:* ${rollerTag}\n\n` +
                    `✨ *Deseado por:* ${tagString}\n` +
                    `💡 _¡Pide préstamo con *.prestar* o coordina un trade con el jugador!_`;

                throttledSend(groupJid, {
                    text: alertText,
                    mentions: mentionsList
                }, { quoted: m }).catch(err => console.error("[sidecar][wishlist] Error enviando alerta al grupo:", err.message));
            }
        }

        // Notificar en privado al dueño solo si el personaje está en la Wishlist personal del dueño
        const myOwnerNum = myJid ? myJid.split("@")[0].split(":")[0] : "";
        const isOwnerWish = wishlistMgr.isWishlistedByOwner(parsedRoll.nombreNorm || parsedRoll.nombre, myJid, myOwnerNum);
        if (!ownRoll && isOwnerWish && myJid && configMgr.data.trade?.notify_private_me) {
            const myChat = jidNormalizedUser(myJid);
            const alertMsg =
                `🌟 *¡ALERTA DE TU WISHLIST!* 🌟\n\n` +
                `🎯 *${parsedRoll.nombre}* acaba de salir en el grupo!\n` +
                `❖ *Anime:* ${parsedRoll.fuente}\n` +
                `✰ *Valor:* ${parsedRoll.valor} | ⚥ *Género:* ${parsedRoll.genero}\n` +
                `👤 *Tirado por:* ${quoted?.sender ? resolveContactName(quoted.sender, `@${quoted.sender.split("@")[0].split(":")[0]}`) : (pushName || resolveContactName(sender))}\n\n` +
                `💡 _¡Pide préstamo con *.prestar* o coordina un trade con el jugador!_`;
            sock.sendMessage(myChat, { text: alertMsg }).catch(() => null);
        }

        broadcast({
            type: "wishlist_alert",
            roll: parsedRoll,
            rolledBy: quoted?.sender ? quoted.sender.split("@")[0].split(":")[0] : (pushName || sender.split("@")[0]),
            users: usersToTag
        });
    }

    // Alerta de Anime Wishlist (solo para rolls ajenos; en #rw propio el bot se encarga de reclamarlo)
    if (!ownRoll && parsedRoll.fuente) {
        processAnimeWishlistAlert(parsedRoll, { quoted, pushName, sender, m, groupJid, ownRoll, isRw: true }).catch(err => {
            console.error("[sidecar][anime_wishlist] Error procesando alerta de anime wishlist:", err.message);
        });
    }

    const decision = evaluateClaimDecision(parsedRoll, {
        catalog: specialCatalog,
        registry: claimRegistry,
        cfg: configMgr.data,
        filters: configMgr.data.filters,
        cooldowns: configMgr.data.cooldowns,
    });

    let shouldClaim = decision.allow;
    let finalReason = decision.reason;

    if (shouldClaim && !ownRoll) {
        if (!auto.allow_claim_foreign) {
            shouldClaim = false;
            finalReason = `${decision.reason} | Roll ajeno (reclamo ajeno desactivado)`;
        } else {
            finalReason = `${decision.reason} | Roll ajeno permitido`;
        }
    }

    const claimCdRem = getClaimCooldownRemainingSec();
    if (shouldClaim && claimCdRem > 0) {
        shouldClaim = false;
        finalReason = `Elegible (${decision.code}), pero en cooldown de claim (${Math.ceil(
            claimCdRem / 60
        )}m restantes)`;
    }

    // Evaluación de Reclamo Diferido para rolls ajenos de Evento o Anime Wishlist (Cortesía / Anti-Robo ~31s)
    const courtesyDelaySec = Number(auto.anime_wishlist_claim_delay_sec ?? 31);
    const ownerName = auto.owner_name || configMgr?.data?.automation?.owner_name || "マーヴィン";
    const myOwnerNum = myJid ? myJid.split("@")[0].split(":")[0] : "";
    const claimEventsEnabled = (auto.claim_events ?? true) === true;
    const isEventPriority = Boolean(claimEventsEnabled && parsedRoll.evento);
    const isAnimeWishlistMatch = Boolean(
        parsedRoll.fuente &&
        animeWishlistMgr &&
        animeWishlistMgr.isWishlistedByOwner(parsedRoll.fuenteNorm || parsedRoll.fuente, myJid, myOwnerNum, ownerName)
    );

    const isClaimedState = isRollStateClaimed(parsedRoll.estado);
    const dupCheck = claimRegistry.hasBeenClaimed(parsedRoll.messageId, parsedRoll.nombreNorm);

    if (shouldClaim && (!auto.enabled || !auto.allow_claim)) {
        shouldClaim = false;
        finalReason = `${decision.reason} | Reclamo automático desactivado`;
    }

    let isEligibleDeferredForeign = false;
    const deferredCode = isEventPriority ? "EVENT_PRIORITY_CLAIM" : "ANIME_WISHLIST_CLAIM";
    const deferredLabel = isEventPriority ? `Evento: ${parsedRoll.evento}` : `Anime Wishlist match ('${parsedRoll.fuente}')`;
    if (!ownRoll && (isEventPriority || isAnimeWishlistMatch) && !isClaimedState && !dupCheck.duplicate && auto.enabled && auto.allow_claim) {
        if (claimCdRem > courtesyDelaySec) {
            finalReason = `${deferredLabel}, pero en cooldown de claim (${Math.ceil(claimCdRem / 60)}m restantes)`;
        } else {
            isEligibleDeferredForeign = true;
            shouldClaim = false; // Se tramita de forma diferida tras la ventana de cortesía (~31s), no por el camino inmediato
            finalReason = `${deferredLabel} - Esperando ventana de cortesía (${courtesyDelaySec}s anti-robo)`;
        }
    }

    const rollEntry = {
        ...parsedRoll,
        isOwn: ownRoll,
        accepted: isEligibleDeferredForeign ? true : decision.allow,
        willClaim: isEligibleDeferredForeign ? true : shouldClaim,
        code: isEligibleDeferredForeign ? deferredCode : decision.code,
        reasons: finalReason,
    };

    claimRegistry.recordRoll(rollEntry);
    broadcast({type: "roll_processed", roll: rollEntry});
    downloadAndBroadcastRollImage(m, rollEntry).catch(() => null);
    broadcastStateSummary(
        `Roll: ${parsedRoll.nombre} (${(isEligibleDeferredForeign || decision.allow) ? "Elegible" : "Rechazado"})`
    );

    console.log(
        `[sidecar][ROLL] 🎲 ${parsedRoll.nombre} (${parsedRoll.fuente}) | ${parsedRoll.genero} | ${parsedRoll.valor} | ${
            ownRoll ? "PROPIO" : "AJENO"
        } -> claim=${isEligibleDeferredForeign || shouldClaim} [${isEligibleDeferredForeign ? deferredCode : decision.code}: ${finalReason}]`
    );

    // 5) Ejecutar reclamo automático en Node.js
    if (isEligibleDeferredForeign && auto.enabled && auto.allow_claim) {
        if (!auto.dry_run) {
            // Bloqueo inmediato síncrono para prevenir condiciones de carrera (<500ms)
            const locked = claimRegistry.acquireLockAndMark(parsedRoll.messageId, parsedRoll.nombreNorm);
            if (!locked) return;

            const pendingClaim = {
                roll: parsedRoll,
                msg: m,
                delaySec: courtesyDelaySec,
                startedAt: Date.now(),
                timer: null,
            };

            const delayMs = Math.max(10, Math.round(courtesyDelaySec * 1000));
            pendingClaim.timer = setTimeout(async () => {
                try {
                    if (!activeAnimeWishlistClaims.has(parsedRoll.nombreNorm)) return;
                    activeAnimeWishlistClaims.delete(parsedRoll.nombreNorm);
                    if (activeAnimeWishlistClaim === pendingClaim) {
                        activeAnimeWishlistClaim = null;
                    }

                    if (!connected || !groupJid) {
                        claimRegistry.unclaimCharacter(parsedRoll.nombre);
                        return;
                    }

                    // Verificar cooldown de claim antes de disparar reclamo
                    if (getClaimCooldownRemainingSec() > 0) {
                        claimRegistry.unclaimCharacter(parsedRoll.nombre);
                        console.log(`[sidecar][anime_wishlist] Reclamo diferido cancelado: cooldown de claim activo.`);
                        return;
                    }

                    const claimCmd = auto.claim_command || "#c";
                    const quoteTarget = messageCache.get(parsedRoll.messageId) || m || {
                        key: {
                            remoteJid: groupJid,
                            id: parsedRoll.messageId,
                            participant: parsedRoll.author || undefined,
                        },
                    };

                    const sent = await throttledSend(groupJid, { text: claimCmd }, { quoted: quoteTarget });
                    if (sent) {
                        const claimTs = Date.now();
                        ginfoBlockedUntil = Math.max(ginfoBlockedUntil, claimTs + POST_CLAIM_PAUSE_MS);
                        economyBlockedUntil = Math.max(economyBlockedUntil, claimTs + POST_CLAIM_PAUSE_MS);
                        lastAnyGroupCmdSentAt = claimTs;
                        setPending(claimCmd);
                        pendingAnimeWishlistClaim = pendingClaim;
                        const evt = claimRegistry.logEvent(
                            isEventPriority ? "event_claim_sent" : "anime_wishlist_claim_sent",
                            `${claimCmd} enviado tras ${courtesyDelaySec}s de cortesía por ${parsedRoll.nombre} (${isEventPriority ? `Evento: ${parsedRoll.evento}` : parsedRoll.fuente})`
                        );
                        broadcast({ type: "event_logged", event: evt, claimedChar: parsedRoll.nombreNorm });
                        broadcastStateSummary(`${claimCmd} enviado tras cortesía por ${parsedRoll.nombre}`);
                        console.log(`[sidecar][${isEventPriority ? "evento" : "anime_wishlist"}] ✅ ${claimCmd} enviado tras ${courtesyDelaySec}s de espera por '${parsedRoll.nombre}'`);
                    } else {
                        claimRegistry.unclaimCharacter(parsedRoll.nombre);
                    }
                } catch (err) {
                    console.error("[sidecar][anime_wishlist] Error en timer de reclamo diferido:", err);
                    claimRegistry.unclaimCharacter(parsedRoll.nombre);
                }
            }, delayMs);

            activeAnimeWishlistClaims.set(parsedRoll.nombreNorm, pendingClaim);
            activeAnimeWishlistClaim = pendingClaim;

            const evt = claimRegistry.logEvent(
                isEventPriority ? "event_claim_waiting" : "anime_wishlist_claim_waiting",
                `Reclamo diferido programado para ${parsedRoll.nombre} (${isEventPriority ? `Evento: ${parsedRoll.evento}` : parsedRoll.fuente}). Esperando ${courtesyDelaySec}s anti-robo.`
            );
            broadcast({ type: "event_logged", event: evt });
            broadcastStateSummary(`Espera cortesía (${courtesyDelaySec}s): ${parsedRoll.nombre}`);
            if (isEventPriority) {
                console.log(formatEventForeign({
                    nombre: parsedRoll.nombre,
                    valor: parsedRoll.valor,
                    evento: parsedRoll.evento,
                    delaySec: courtesyDelaySec,
                }));
            } else {
                console.log(`[sidecar][anime_wishlist] ⏳ Roll ajeno (anime wishlist): '${parsedRoll.nombre}' (${parsedRoll.fuente}). Candado síncrono adquirido. Esperando ${courtesyDelaySec}s de cortesía.`);
            }
        } else {
            const evt = claimRegistry.logEvent("dry_run", `Habría programado reclamo de cortesía (${courtesyDelaySec}s) para ${parsedRoll.nombre} (${isEventPriority ? `Evento: ${parsedRoll.evento}` : parsedRoll.fuente})`);
            broadcast({ type: "event_logged", event: evt });
        }
    } else if (shouldClaim && auto.enabled && auto.allow_claim && !auto.dry_run) {
        if (!isWaitingReply()) {
            const locked = claimRegistry.acquireLockAndMark(parsedRoll.messageId, parsedRoll.nombreNorm);
            if (!locked) {
                economyBlockedUntil = Date.now() + ECONOMY_POST_ROLL_PAUSE_MS;
                return;
            }

            inFlightImmediateClaim = true;
            try {
                const baseDelay = auto.claim_delay_sec ?? 2.0;
                const delayMs = Math.round(getStealthDelay(baseDelay * 0.8, baseDelay * 1.5) * 1000);
                await sleep(delayMs);

                const sent = await throttledSend(
                    groupJid,
                    {text: auto.claim_command},
                    {quoted: m}
                );
                if (sent) {
                    const claimTs = Date.now();
                    ginfoBlockedUntil = Math.max(ginfoBlockedUntil, claimTs + POST_CLAIM_PAUSE_MS);
                    economyBlockedUntil = Math.max(economyBlockedUntil, claimTs + POST_CLAIM_PAUSE_MS);
                    lastAnyGroupCmdSentAt = claimTs;
                    setPending(auto.claim_command);
                    const evt = claimRegistry.logEvent(
                        "claim_sent",
                        `${auto.claim_command} enviado por ${parsedRoll.nombre} (${parsedRoll.fuente})`
                    );
                    if (claimEventsEnabled && parsedRoll.evento) {
                        console.log(formatEventOwn({
                            nombre: parsedRoll.nombre,
                            valor: parsedRoll.valor,
                            evento: parsedRoll.evento,
                            claimCmd: auto.claim_command || "#c",
                        }));
                    }
                    broadcast({type: "event_logged", event: evt, claimedChar: parsedRoll.nombreNorm});
                    broadcastStateSummary(`${auto.claim_command} enviado por ${parsedRoll.nombre}`);
                }
            } finally {
                inFlightImmediateClaim = false;
                // Esperar 2s tanto si se envió #c como si no, para evitar atascar al otro bot
                economyBlockedUntil = Date.now() + ECONOMY_POST_ROLL_PAUSE_MS;
            }
        }
    } else if (ownRoll) {
        // Roll propio recibido sin reclamo automático: esperar solo 2s antes de reanudar economía
        economyBlockedUntil = Date.now() + ECONOMY_POST_ROLL_PAUSE_MS;
    }
}

// ─────────────────────────────────────────────
// 10. TIMERS AUTÓNOMOS (#GINFO, #RW, CANARIO, ECONOMÍA Y COLA HAREM)
// ─────────────────────────────────────────────
function canSendGinfo(nowMs = Date.now()) {
    if (
        isWaitingReply() ||
        inFlightImmediateClaim ||
        Boolean(activeLending) ||
        Boolean(activeAnimeWishlistClaim) ||
        activeAnimeWishlistClaims.size > 0
    ) {
        return false;
    }
    if (nowMs < ginfoBlockedUntil) return false;
    if (lastAnyGroupCmdSentAt > 0 && nowMs - lastAnyGroupCmdSentAt < GLOBAL_CMD_MIN_GAP_MS) {
        return false;
    }
    return true;
}

async function sendRwCommand(options = {}) {
    const {
        source = "scheduler",
        reason = "",
        allowDuringCooldown = false,
        nowMs = Date.now(),
        minGapMs = RW_MIN_GAP_MS,
    } = options;

    if (!connected || !groupJid || !monitorActive) return false;
    const autoCfg = configMgr.data.automation || {};
    if (autoCfg.dry_run) return false;
    if (rwInFlight) return false;
    if (lastRwSentAt > 0 && nowMs - lastRwSentAt < minGapMs) return false;
    if (!allowDuringCooldown && rollSeenAfterRw && getNextRollRemainingSec() > 0) return false;
    if (inFlightImmediateClaim || activeLending || activeAnimeWishlistClaim || activeAnimeWishlistClaims.size > 0) {
        return false;
    }

    const rollCmd = autoCfg.roll_command || "#rw";
    rwInFlight = true;
    try {
        const sent = await throttledSend(groupJid, { text: rollCmd });
        if (sent) {
            const ts = Date.now();
            lastRwSentAt = ts;
            rwSentAt = ts;
            lastAnyGroupCmdSentAt = ts;
            setPending(rollCmd);
            economyBlockedUntil = Math.max(economyBlockedUntil, ts + ECONOMY_RW_GUARD_MS);
            rollSeenAfterRw = false;
            canaryWarned = false;
            const detail = reason ? `${rollCmd} ${reason}` : `${rollCmd} enviado`;
            const evt = claimRegistry.logEvent("roll_sent", detail);
            broadcast({ type: "event_logged", event: evt });
            broadcastStateSummary(detail);
            return true;
        }
        return false;
    } finally {
        rwInFlight = false;
    }
}

async function runEconomyTick(nowMs = Date.now()) {
    if (!connected || !groupJid || !monitorActive) return null;
    const ecoCfg = configMgr.data.economy;
    if (!ecoCfg || ecoCfg.enabled !== true) return null;
    if (configMgr.data.automation?.dry_run) return null;

    const hasPendingGachaWork =
        isWaitingReply() ||
        inFlightImmediateClaim ||
        nowMs < economyBlockedUntil ||
        (lastAnyGroupCmdSentAt > 0 && nowMs - lastAnyGroupCmdSentAt < GLOBAL_CMD_MIN_GAP_MS) ||
        Boolean(activeLending) ||
        Boolean(activeAnimeWishlistClaim) ||
        activeAnimeWishlistClaims.size > 0;
    const claimAvailable = getClaimCooldownRemainingSec() <= 0;
    const rwRemainingSec = getNextRollRemainingSec();
    const rwCooldownActive = rwRemainingSec > 0;
    const rwRecentlySent = rwSentAt > 0 && nowMs - rwSentAt >= ECONOMY_POST_ROLL_PAUSE_MS;
    const ecoCmd = economyEngine.getNextEconomyCommand(
        ecoCfg,
        nowMs,
        hasPendingGachaWork,
        { rwCooldownActive, rwRemainingSec, claimAvailable, rwRecentlySent }
    );
    if (!ecoCmd) return null;

    const sent = await throttledSend(groupJid, {text: ecoCmd});
    if (sent) {
        lastAnyGroupCmdSentAt = nowMs;
        economyEngine.markCommandSent(ecoCmd, nowMs, ecoCfg);
        console.log(`[sidecar][economia] Enviado: ${ecoCmd}`);
        broadcastStateSummary(`Economía enviado: ${ecoCmd}`);
        return ecoCmd;
    }
    return null;
}

function startAutonomousLoops() {
    // Loop principal cada 1.5s para #ginfo, #rw y Canario
    setInterval(async () => {
        if (!connected || !groupJid || !monitorActive) return;
        const auto = configMgr.data.automation;
        if (!auto.enabled || autoPausedByHarem) return;
        if (isWaitingReply() || inFlightImmediateClaim || activeLending || activeAnimeWishlistClaim || activeAnimeWishlistClaims.size > 0) return;

        const now = Date.now();

        // 1) Enviar #ginfo cada 5 minutos (nunca si hay #c pendiente o dentro de 5s post-#c)
        if (now - lastGinfoSentAt >= 300_000 && canSendGinfo(now)) {
            lastGinfoSentAt = now;
            if (!auto.dry_run) {
                const sent = await throttledSend(groupJid, {text: "#ginfo"});
                if (sent) {
                    lastAnyGroupCmdSentAt = Date.now();
                    setPending("#ginfo");
                    ginfoWindowUntil = Date.now() + 12_000;
                    broadcastStateSummary("#ginfo enviado");
                    await sleep(2000);
                    return;
                }
            }
        }

        // 2) Enviar #rw si corresponde (vía helper centralizado con bloqueo rwInFlight + 10s min gap)
        if (auto.allow_roll_send) {
            const claimCdActive = getClaimCooldownRemainingSec() > 0;
            if (auto.skip_roll_if_claim_cooldown && claimCdActive) return;

            if (getNextRollRemainingSec() <= 0) {
                if (auto.dry_run) {
                    claimRegistry.nextRollAt = Date.now() + (auto.roll_interval_sec || 900) * 1000;
                    claimRegistry.save();
                    const evt = claimRegistry.logEvent("dry_run", `Habría enviado ${auto.roll_command}`);
                    broadcast({type: "event_logged", event: evt});
                    return;
                }

                const sent = await sendRwCommand({ source: "scheduler" });
                if (sent) {
                    claimRegistry.nextRollAt = Date.now() + (auto.roll_interval_sec || 900) * 1000;
                    claimRegistry.save();
                }
            }
        }

        // 3) Canario anti-ceguera (40s tras #rw sin respuesta)
        if (rwSentAt > 0 && !rollSeenAfterRw && !canaryWarned && Date.now() - rwSentAt > 40_000) {
            canaryWarned = true;
            const evt = claimRegistry.logEvent(
                "canary_warn",
                "⚠️ #rw enviado pero sin roll detectado en 40s."
            );
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary("⚠️ Sin respuesta tras #rw en 40s");
        }
    }, 1500);

    // Loop independiente de economía cada 2.5s (no se bloquea por skip_roll_if_claim_cooldown ni #ginfo)
    setInterval(() => {
        runEconomyTick();
    }, 2500);

    // Loop de cola de Harem (#wimage) con jitter
    (async function haremWorker() {
        while (true) {
            if (!connected || !groupJid || haremQueue.length === 0) {
                await sleep(500);
                continue;
            }
            const cmd = haremQueue.shift();
            const isWinfoCmd = typeof cmd === "string" && cmd.startsWith("#winfo");
            if (isWinfoCmd) {
                lastWinfoSentAt = Date.now();
                winfoQueueActive = true;
            }
            const sent = await throttledSend(groupJid, {text: cmd});
            lastWimageAt = Date.now();
            if (sent) haremSentCount++;

            broadcast({
                type: "harem_progress",
                cmd,
                sentCount: haremSentCount,
                remaining: haremQueue.length,
            });

            if (haremQueue.length === 0 && autoPausedByHarem) {
                autoPausedByHarem = false;
                winfoQueueActive = false;
                broadcastStateSummary("✅ Revisión de Harem completada");
            }

            const baseDelay = Math.max(0.6, haremExtraDelaySec);
            const jitter = Math.max(0, configMgr.data.whatsapp.wimage_jitter_sec || 0.4);
            const waitSec = Math.max(0.4, baseDelay + (Math.random() * 2 - 1) * jitter);
            await sleep(waitSec * 1000);
        }
    })();

    // Pulso cada 1s para actualizar contadores de cooldown en el Dashboard Web
    setInterval(() => broadcastStateSummary(), 1000);
}

// ─────────────────────────────────────────────
// 11. COMANDOS WEBSOCKET (DASHBOARD WEB + RETROCOMPATIBILIDAD)
// ─────────────────────────────────────────────
async function handleWsMessage(ws, req) {
    const {id, cmd} = req;
    const reply = (obj) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({id, ...obj}));
    };

    try {
        if (cmd === "getInitState") {
            reply({
                ok: true,
                config: configMgr.data,
                specialAnimes: specialCatalog.rawList,
                wishlist: wishlistMgr.characters,
                animeWishlist: animeWishlistMgr.animes,
                intocables: {
                    animes: intocablesMgr.animes,
                    personajes: intocablesMgr.personajes,
                },
                pendingTrade: pendingTradeProposal,
                claimedCharacters: Array.from(claimRegistry.claimedCharacters),
                rolls: claimRegistry.rolls.map((r) => {
                    const img = r?.messageId ? rollImageMap.get(r.messageId) : null;
                    return img ? { ...r, imageUrl: img } : r;
                }),
                events: claimRegistry.events,
                lending: claimRegistry.lending,
                qr: currentQr,
                status: {
                    connected,
                    monitorActive,
                    myJid,
                    myLid,
                    groupJid,
                    claimCooldownSec: getClaimCooldownRemainingSec(),
                    nextRollSec: getNextRollRemainingSec(),
                    haremQueueCount: haremQueue.length,
                },
                radar: {
                    stats: characterRegistryMgr.getStats(),
                    opportunities: characterRegistryMgr.getFreeWishlistOpportunities(wishlistMgr),
                },
            });
            return;
        }

        if (cmd === "getRadar") {
            reply({
                ok: true,
                stats: characterRegistryMgr.getStats(),
                characters: Array.from(characterRegistryMgr.characters.values()),
                opportunities: characterRegistryMgr.getFreeWishlistOpportunities(wishlistMgr),
                candidates: characterRegistryMgr.getIntocableCandidates(intocablesMgr),
            });
            return;
        }

        if (cmd === "saveWishlist") {
            wishlistMgr.save(req.characters || []);
            const evt = claimRegistry.logEvent(
                "wishlist",
                `Wishlist actualizada (${wishlistMgr.characters.length} personajes)`
            );
            broadcast({type: "wishlist_updated", wishlist: wishlistMgr.characters, event: evt});
            reply({ok: true});
            return;
        }

        if (cmd === "saveAnimeWishlist") {
            animeWishlistMgr.save(req.animes || []);
            const evt = claimRegistry.logEvent(
                "anime_wishlist",
                `Anime Wishlist actualizada (${animeWishlistMgr.animes.length} animes)`
            );
            broadcast({type: "anime_wishlist_updated", animes: animeWishlistMgr.animes, event: evt});
            reply({ok: true});
            return;
        }

        if (cmd === "saveIntocables") {
            intocablesMgr.save({animes: req.animes, personajes: req.personajes});
            const evt = claimRegistry.logEvent(
                "intocables",
                `Intocables actualizados (${intocablesMgr.personajes.length} pjs, ${intocablesMgr.animes.length} animes)`
            );
            broadcast({
                type: "intocables_updated",
                intocables: {animes: intocablesMgr.animes, personajes: intocablesMgr.personajes},
                event: evt,
            });
            reply({ok: true});
            return;
        }

        if (cmd === "decideTrade") {
            if (req.decision === "accept") {
                const res = await acceptPendingTrade("dashboard_web");
                reply(res);
            } else {
                const res = await rejectPendingTrade("dashboard_web", "Rechazado desde Dashboard Web");
                reply(res);
            }
            return;
        }

        if (cmd === "returnLend") {
            const u = claimRegistry.recordLendReturn(req.userJid || req.userNumber, req.count || 1);
            if (u) {
                const evt = claimRegistry.logEvent(
                    "lend_returned_manual",
                    `Devolución registrada desde Dashboard: +${req.count || 1} claim(s) para @${u.number}`
                );
                broadcast({type: "event_logged", event: evt});
                broadcast({type: "lending_updated", lending: claimRegistry.lending});
                reply({ok: true, user: u});
            } else {
                reply({ok: false, error: "No se pudo registrar la devolución"});
            }
            return;
        }

        if (cmd === "deleteLendUser") {
            const removed = claimRegistry.deleteLendingUser(req.userJid || req.userNumber);
            if (removed) {
                const evt = claimRegistry.logEvent(
                    "lend_user_deleted",
                    `Usuario eliminado del registro de préstamos: ${removed.name || removed.number}`
                );
                broadcast({type: "event_logged", event: evt});
                broadcast({type: "lending_updated", lending: claimRegistry.lending});
                reply({ok: true, removed});
            } else {
                reply({ok: false, error: "Usuario no encontrado en el registro de préstamos"});
            }
            return;
        }

        if (cmd === "clearLendHistory") {
            const count = claimRegistry.clearLendingHistory();
            const evt = claimRegistry.logEvent(
                "lend_history_cleared",
                `Historial de préstamos vaciado (${count} registros)`
            );
            broadcast({type: "event_logged", event: evt});
            broadcast({type: "lending_updated", lending: claimRegistry.lending});
            reply({ok: true, count});
            return;
        }

        if (cmd === "toggleMonitor") {
            monitorActive = !!req.active;
            const evt = claimRegistry.logEvent(
                "monitor",
                monitorActive ? "Monitor iniciado" : "Monitor pausado"
            );
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary(monitorActive ? "Monitoreando..." : "Detenido por usuario");
            reply({ok: true, monitorActive});
            return;
        }

        if (cmd === "saveConfig") {
            configMgr.update(req.config || {});
            const evt = claimRegistry.logEvent("config", "Configuración guardada en caliente");
            broadcast({type: "config_updated", config: configMgr.data, event: evt});
            reply({ok: true});
            return;
        }

        if (cmd === "saveSpecialAnimes") {
            specialCatalog.saveList(req.animes || []);
            const evt = claimRegistry.logEvent(
                "catalog",
                `Catálogo actualizado (${specialCatalog.rawList.length} animes)`
            );
            broadcast({
                type: "catalog_updated",
                specialAnimes: specialCatalog.rawList,
                event: evt,
            });
            reply({ok: true});
            return;
        }

        if (cmd === "unclaimChar") {
            claimRegistry.unclaimCharacter(req.name || "");
            broadcast({
                type: "claimed_updated",
                claimedCharacters: Array.from(claimRegistry.claimedCharacters),
            });
            reply({ok: true});
            return;
        }

        if (cmd === "clearClaimed") {
            claimRegistry.claimedCharacters.clear();
            claimRegistry.claimedMessageIds.clear();
            claimRegistry.inFlightLocks.clear();
            claimRegistry.save();
            broadcast({type: "claimed_updated", claimedCharacters: []});
            reply({ok: true});
            return;
        }

        if (cmd === "parseHarem") {
            const chars = parseHaremText(req.text || "", Number(req.minAfinidad || 0));
            reply({ok: true, chars});
            return;
        }

        if (cmd === "enqueueHarem") {
            const names = Array.isArray(req.names) ? req.names : [];
            haremExtraDelaySec = Math.max(0, Number(req.delaySec ?? 2));
            autoPausedByHarem = !!req.pauseAuto;
            haremSentCount = 0;
            const defaultCmd = configMgr.data.automation?.wimage_command || "#wimage";
            const wimageCmd = (req.commandPrefix === "#winfo" || req.commandPrefix === "#wimage") ? req.commandPrefix : defaultCmd;
            for (const n of names) {
                haremQueue.push(`${wimageCmd} ${n}`);
            }
            if (wimageCmd === "#winfo") {
                winfoQueueActive = true;
                lastWinfoSentAt = Date.now();
            }
            broadcastStateSummary(`En cola: ${haremQueue.length} comandos ${wimageCmd}`);
            reply({ok: true, queued: haremQueue.length});
            return;
        }

        if (cmd === "clearHaremQueue") {
            haremQueue = [];
            autoPausedByHarem = false;
            winfoQueueActive = false;
            lastWinfoSentAt = 0;
            broadcast({type: "harem_cleared"});
            broadcastStateSummary("🛑 Cola de Harem vaciada");
            reply({ok: true});
            return;
        }

        if (cmd === "manualCommand") {
            if (!connected || !groupJid) {
                reply({ok: false, error: "WhatsApp no está conectado o sin grupo"});
                return;
            }
            await throttledSend(groupJid, {text: req.text});

            if (req.text.trim().toLowerCase() === "#ginfo") {
                setPending("#ginfo");
                ginfoWindowUntil = Date.now() + 15000;
            }

            const evt = claimRegistry.logEvent("manual_cmd", `Enviado manual: ${req.text}`);
            broadcast({type: "event_logged", event: evt});
            reply({ok: true});
            return;
        }

        // Comandos legacy por si algún script externo consulta el WebSocket
        if (cmd === "status") {
            reply({ok: true, result: {connected, myJid, myLid, groupJid}});
            return;
        }
        if (cmd === "ping") {
            reply({ok: true, result: {pong: true}});
            return;
        }

        reply({ok: false, error: `Comando desconocido: ${cmd}`});
    } catch (err) {
        reply({ok: false, error: err.message});
    }
}

// ─────────────────────────────────────────────
// 12. CONEXIÓN BAILEYS
// ─────────────────────────────────────────────
async function startSock() {
    fs.mkdirSync(AUTH_DIR, {recursive: true});
    const {state, saveCreds} = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
        const res = await Promise.race([
            fetchLatestBaileysVersion(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
        ]);
        version = res.version;
    } catch {
        version = undefined;
    }

    sock = makeWASocket({
        version,
        logger,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        generateHighQualityLinkPreview: false,
        syncFullHistory: false,
    });

    sock.ev.on("connection.update", (update) => {
        const {connection, lastDisconnect, qr} = update;
        if (qr) {
            currentQr = qr;
            qrcode.generate(qr, {small: true});
            broadcast({type: "qr", qr});
            broadcastStateSummary("Escanea el código QR...");
        }
        if (connection === "open") {
            connected = true;
            currentQr = null;
            myJid = sock.user?.id || null;
            myLid = sock.user?.lid || null;
            broadcast({type: "qr", qr: null});
            broadcastStateSummary(`Conectado: ${myJid}`);
            resolveGroupJid();
        } else if (connection === "close") {
            connected = false;
            broadcastStateSummary("Desconectado de WhatsApp. Reconectando...");
            const reason = lastDisconnect?.error?.output?.statusCode;
            if (reason !== DisconnectReason.loggedOut) {
                setTimeout(startSock, 5000);
            } else {
                console.error("[sidecar] Sesión cerrada. Borra la carpeta auth y reinicia.");
            }
        }
    });

    sock.ev.on("creds.update", saveCreds);

    const ingestContacts = (contacts = []) => {
        for (const c of contacts) {
            const name = c?.name || c?.notify || c?.verifiedName;
            if (!name) continue;
            if (c.id) rememberContactName(c.id, name);
            if (c.lid) rememberContactName(c.lid, name);
        }
    };
    sock.ev.on("contacts.upsert", ingestContacts);
    sock.ev.on("contacts.update", ingestContacts);

    let offlineDrainTimer = null;
    let offlineSyncDone = false;
    let lastOfflineStanzaAt = Date.now();
    let offlineBatchAttempts = 0;
    const MAX_OFFLINE_BATCHES = 100;
    const bumpOfflineStanza = (node) => {
        if (node?.attrs?.offline !== undefined) {
            lastOfflineStanzaAt = Date.now();
        }
    };
    sock.ws.on("CB:message", bumpOfflineStanza);
    sock.ws.on("CB:receipt", bumpOfflineStanza);
    sock.ws.on("CB:notification", bumpOfflineStanza);

    sock.ws.on("CB:ib,,offline_preview", (node) => {
        const preview = node?.content?.find?.((c) => c.tag === "offline_preview");
        const total = parseInt(preview?.attrs?.count || "0", 10);
        if (!total || total <= 100) return;
        console.log(`[sidecar][offline] Pendientes en WhatsApp: ${total}. Drenando lotes para activar mensajes en vivo...`);
        offlineSyncDone = false;
        offlineBatchAttempts = 0;
        lastOfflineStanzaAt = Date.now();
        if (offlineDrainTimer) clearInterval(offlineDrainTimer);
        offlineDrainTimer = setInterval(async () => {
            if (offlineSyncDone || !connected || !sock || offlineBatchAttempts >= MAX_OFFLINE_BATCHES) {
                if (offlineBatchAttempts >= MAX_OFFLINE_BATCHES && !offlineSyncDone) {
                    console.warn(`[sidecar][offline] Límite de ${MAX_OFFLINE_BATCHES} lotes alcanzado; deteniendo drenador.`);
                }
                clearInterval(offlineDrainTimer);
                offlineDrainTimer = null;
                return;
            }
            if (Date.now() - lastOfflineStanzaAt >= 2000) {
                lastOfflineStanzaAt = Date.now();
                offlineBatchAttempts++;
                try {
                    await sock.sendNode({
                        tag: "ib",
                        attrs: {},
                        content: [{ tag: "offline_batch", attrs: { count: "300" } }],
                    });
                } catch (_) {}
            }
        }, 2500);
    });

    sock.ws.on("CB:ib,,offline", () => {
        offlineSyncDone = true;
        if (offlineDrainTimer) {
            clearInterval(offlineDrainTimer);
            offlineDrainTimer = null;
        }
        console.log("[sidecar][offline] ✅ Sincronización offline completada; escuchando mensajes en vivo.");
    });

    sock.ev.on("messages.upsert", async ({messages, type}) => {
        if (type !== "notify" && type !== "append") return;
        for (const m of messages) {
            try {
                if (!m.message) continue;
                const rJid = m.key.remoteJid || "";
                const isGroup = rJid.endsWith("@g.us");
                const isPrivate = rJid.endsWith("@s.whatsapp.net") || rJid.endsWith("@lid");
                if (!isGroup && !isPrivate) continue;

                // 1) Mensajes de grupo (@g.us)
                if (isGroup) {
                    // Filtrado temprano: si ya conocemos groupJid, descartar cualquier otro grupo antes de parsear
                    if (groupJid && rJid !== groupJid) continue;
                    // Si es 'append', solo nos interesa si lo enviamos nosotros mismos (#rw o #ginfo manual)
                    if (type === "append" && !m.key.fromMe) continue;
                    await processIncomingGroupMessage(m);
                    continue;
                }

                // 2) Mensajes privados (@s.whatsapp.net o @lid) - Comandos remotos del dueño
                const sender = jidNormalizedUser(m.key.participant || rJid);
                const myUser = myJid ? myJid.split("@")[0].split(":")[0] : "";
                const myLidUser = myLid ? myLid.split("@")[0].split(":")[0] : "";
                const isOwner = m.key.fromMe ||
                    (myUser && (sender.includes(myUser) || rJid.includes(myUser))) ||
                    (myLidUser && (sender.includes(myLidUser) || rJid.includes(myLidUser)));
                if (!isOwner) continue;

                const msgId = m.key.id;
                if (msgId && botSentMsgIds.has(msgId)) continue;
                const text = extractText(m.message);
                if (!text || !text.trim().startsWith(".")) continue;

                const quoted = extractQuoted(m.message);
                await handleOwnerCommand(
                    text.trim(),
                    async (replyMsg, mentions = []) => {
                        const opts = { text: replyMsg };
                        if (mentions && mentions.length > 0) opts.mentions = mentions;
                        const sent = await sock.sendMessage(rJid, opts, { quoted: m });
                        if (sent?.key?.id) recordBotSentId(sent.key.id);
                    },
                    true,
                    quoted,
                    m
                );
            } catch (e) {
                console.error("[sidecar] Error procesando mensaje:", e.message);
            }
        }
    });
}

async function resolveGroupJid() {
    try {
        const targetName = (configMgr.data.whatsapp.group_name || "Sword Art").toLowerCase();
        const groups = await sock.groupFetchAllParticipating();
        for (const [jid, info] of Object.entries(groups)) {
            if (info.subject && info.subject.toLowerCase().includes(targetName)) {
                groupJid = jid;
                console.log(`[sidecar] Grupo localizado: "${info.subject}" -> ${jid}`);
                broadcastStateSummary(`Grupo activo: ${info.subject}`);
                return;
            }
        }
    } catch (e) {
        console.warn("[sidecar] No se pudo listar grupos:", e.message);
    }
}

// ─────────────────────────────────────────────
// 13. ARRANQUE DEL SERVIDOR HTTP + WS
// ─────────────────────────────────────────────
if (require.main === module) {
    specialCatalog.watch(() => {
        broadcast({type: "catalog_updated", specialAnimes: specialCatalog.rawList});
    });

    const server = http.createServer((req, res) => {
        const reqPath = (req.url || "").split("?")[0];
        if (reqPath.startsWith("/roll-images/")) {
            const fileName = path.basename(reqPath.slice("/roll-images/".length));
            const fullPath = path.join(ROLL_IMAGES_DIR, fileName);
            if (fileName && fileName.endsWith(".jpg") && fullPath.startsWith(ROLL_IMAGES_DIR) && fs.existsSync(fullPath)) {
                res.writeHead(200, {"Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600"});
                fs.createReadStream(fullPath).pipe(res);
            } else {
                res.writeHead(404);
                res.end();
            }
            return;
        }
        if (req.url === "/" || req.url.startsWith("/index.html")) {
            if (fs.existsSync(DASHBOARD_HTML_PATH)) {
                res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"});
                res.end(fs.readFileSync(DASHBOARD_HTML_PATH, "utf8"));
            } else {
                res.writeHead(404, {"Content-Type": "text/plain; charset=utf-8"});
                res.end("Falta el archivo sidecar/dashboard.html");
            }
            return;
        }
        res.writeHead(404);
        res.end();
    });

    const wss = new WebSocketServer({server});
    wss.on("connection", (ws) => {
        clients.add(ws);
        ws.on("message", async (raw) => {
            try {
                const req = JSON.parse(raw.toString());
                await handleWsMessage(ws, req);
            } catch {
            }
        });
        ws.on("close", () => clients.delete(ws));
    });

    server.on("error", (err) => {
        if (err.code === "EADDRINUSE") {
            console.error(`[sidecar] El puerto ${PORT} está ocupado temporalmente. Reintentando en 2 segundos...`);
            setTimeout(() => {
                try { server.close(); } catch {}
                server.listen(PORT, "127.0.0.1");
            }, 2000);
        } else {
            console.error("[sidecar] Error en el servidor HTTP:", err.message);
        }
    });

    process.on("unhandledRejection", (reason) => {
        console.error("[sidecar] Unhandled Rejection detectada:", reason);
    });

    const flushPendingSavesSync = () => {
        try { claimRegistry.flushSync(); } catch (_) {}
        try { characterRegistryMgr.flushSync(); } catch (_) {}
    };

    process.on("beforeExit", flushPendingSavesSync);
    process.on("SIGINT", () => {
        flushPendingSavesSync();
        process.exit(0);
    });
    process.on("SIGTERM", () => {
        flushPendingSavesSync();
        process.exit(0);
    });

    server.listen(PORT, "127.0.0.1", () => {
        console.log(`\n=============================================================`);
        console.log(`🚀 BOT Y DASHBOARD WEB ACTIVOS EN: http://127.0.0.1:${PORT}`);
        console.log(`📂 Animes Especiales: ${SPECIAL_ANIMES_PATH}`);
        console.log(`=============================================================\n`);
    });

    startAutonomousLoops();
    startSock();
}

module.exports = {
    normalizeText,
    classifyGender,
    isRollStateClaimed,
    parseRollText,
    parseRwImageError,
    parseProtectionWaitSeconds,
    parseHaremText,
    parseCharacterList,
    parseValueToken,
    parseRangeArgs,
    parseTradeProposalFromText,
    parseWinfoResponse,
    formatTimeAgo,
    SpecialAnimeCatalog,
    IntocablesManager,
    intocablesMgr,
    WishlistManager,
    wishlistMgr,
    AnimeWishlistManager,
    animeWishlistMgr,
    configMgr,
    ClaimRegistry,
    claimRegistry,
    CharacterRegistryManager,
    characterRegistryMgr,
    evaluateClaimDecision,
    evaluateTradeProposal,
    economyEngine,
    runEconomyTick,
    sendRwCommand,
    canSendGinfo,
    getLastRwSentAt: () => lastRwSentAt,
    setLastRwSentAt: (val) => { lastRwSentAt = Number(val) || 0; },
    getGinfoBlockedUntil: () => ginfoBlockedUntil,
    setGinfoBlockedUntil: (val) => { ginfoBlockedUntil = Number(val) || 0; },
    getLastAnyGroupCmdSentAt: () => lastAnyGroupCmdSentAt,
    setLastAnyGroupCmdSentAt: (val) => { lastAnyGroupCmdSentAt = Number(val) || 0; },
    getEconomyBlockedUntil: () => economyBlockedUntil,
    setEconomyBlockedUntil: (val) => { economyBlockedUntil = Number(val) || 0; },
    getInFlightImmediateClaim: () => inFlightImmediateClaim,
    setInFlightImmediateClaim: (val) => { inFlightImmediateClaim = Boolean(val); },
    getRwImageErrorRetries: () => rwImageErrorRetries,
    resetRwImageErrorState: () => {
        rwImageErrorRetries = 0;
        if (rwImageErrorRetryTimer) {
            clearTimeout(rwImageErrorRetryTimer);
            rwImageErrorRetryTimer = null;
        }
    },
    visionAdapter,
    handleBotCommand,
    handleOwnerCommand,
    getHaremQueue: () => [...haremQueue],
    isWinfoActive,
    setWinfoActive,
    formatOwnerAnimeWishAlert,
    processAnimeWishlistAlert,
    rememberContactName,
    resolveContactName,
    resolveCanonicalUser,
    clearActiveLending: () => { clearTimeout(activeLendingTimer); activeLendingTimer = null; activeLending = null; },
    isRwRollResponse,
    notifyRadarOpportunities,
    processIncomingGroupMessage,
    activeAnimeWishlistClaims,
    getActiveAnimeWishlistClaim,
    clearAnimeWishlistClaims,
    setMockSock: (mock) => {
        sock = mock;
        connected = Boolean(mock);
        if (mock?.user?.id) myJid = mock.user.id;
        if (mock?.user?.lid) myLid = mock.user.lid;
        if (mock === null) {
            myJid = null;
            myLid = null;
        }
    },
    setMyJid: (jid) => { myJid = jid; },
    getMyJid: () => myJid,
    setGroupJid: (jid) => { groupJid = jid; },
    getGroupJid: () => groupJid,
    setMonitorActive: (val) => { monitorActive = Boolean(val); },
    processedTradeMsgIds,
};