const fs = require("fs");

const DEFAULT_CONFIG = {
    whatsapp: {
        group_name: "Sword Art",
        send_gap_ms: 1200,
        wimage_interval_sec: 3.5,
        wimage_jitter_sec: 0.4,
        bot_author_regex: "bot|roll|waifu",
        bot_content_regex: "nombre|personaje",
    },
    filters: {
        min_valor: 0,
        generos: [],
        estados: [],
        fuentes: [],
        nombre_regex: "",
    },
    cooldowns: {
        global_seconds: 0,
        per_character_seconds: 0,
    },
    automation: {
        enabled: true,
        dry_run: false,
        allow_roll_send: true,
        allow_claim: true,
        allow_claim_foreign: false,
        claim_events: true,
        roll_command: "#rw",
        claim_command: "#c",
        wimage_command: "#wimage",
        roll_interval_sec: 900,
        claim_cooldown_minutes: 30,
        skip_roll_if_claim_cooldown: true,
        female_min_valor: 10000,
        female_compare: ">=",
        male_min_valor: 15000,
        male_compare: ">=",
        lend_min_valor: 15000,
        wait_reply_timeout_sec: 25,
        claim_delay_sec: 2.0,
        anime_wishlist_claim_delay_sec: 31,
        owner_name: "マーヴィン",
        claim_success_regex: "se c[o0]?gi[o0ó] a|fue arrastrada a una cueva por|ha sido reclamad[oa] por",
        bot_error_regex: "error|no pudo|falló|fallo|intent|cooldown|espera|ya reclamado|protegid[oa]",
    },
    trade: {
        enabled: true,
        margin_percent: 15,
        auto_accept_favorites: true,
        auto_reject_intocables: true,
        notify_private_me: true,
        notify_dashboard: true,
        consult_timeout_sec: 60,
    },
    stealth: {
        enabled: true,
        min_delay_sec: 1.6,
        max_delay_sec: 3.4,
    },
    economy: {
        enabled: false,
        auto_daily: false,
        auto_work: false,
        auto_crime: false,
        auto_slut: false,
        auto_deposit: false,
        deposit_interval_min: 60,
        auto_buy_rw_reset: false,
        buy_rw_reset_interval_min: 240,
    },
    user_aliases: {},
};

function migrateFromYamlIfNeeded(configYamlPath) {
    const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    let yamlAnimes = [];

    if (configYamlPath && fs.existsSync(configYamlPath)) {
        try {
            const content = fs.readFileSync(configYamlPath, "utf8");
            const getVal = (key) => {
                const m = new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, "m").exec(content);
                if (!m) return null;
                return m[1].replace(/#.*$/, "").trim().replace(/^["']|["']$/g, "");
            };
            const parseBool = (v, def) => (v === "true" ? true : v === "false" ? false : def);
            const parseNum = (v, def) => (v !== null && !isNaN(Number(v)) ? Number(v) : def);

            cfg.whatsapp.group_name = getVal("group_name") || cfg.whatsapp.group_name;
            cfg.whatsapp.wimage_interval_sec = parseNum(getVal("wimage_interval_sec"), 3.5);
            cfg.whatsapp.wimage_jitter_sec = parseNum(getVal("wimage_jitter_sec"), 0.4);
            cfg.filters.min_valor = parseNum(getVal("min_valor"), 0);
            cfg.cooldowns.global_seconds = parseNum(getVal("global_seconds"), 0);
            cfg.cooldowns.per_character_seconds = parseNum(getVal("per_character_seconds"), 0);

            cfg.automation.enabled = parseBool(getVal("enabled"), true);
            cfg.automation.dry_run = parseBool(getVal("dry_run"), false);
            cfg.automation.allow_roll_send = parseBool(getVal("allow_roll_send"), true);
            cfg.automation.allow_claim = parseBool(getVal("allow_claim"), true);
            cfg.automation.allow_claim_foreign = parseBool(getVal("allow_claim_foreign"), false);
            cfg.automation.roll_command = getVal("roll_command") || "#rw";
            cfg.automation.claim_command = getVal("claim_command") || "#c";
            cfg.automation.roll_interval_sec = parseNum(getVal("roll_interval_sec"), 900);
            cfg.automation.claim_cooldown_minutes = parseNum(getVal("claim_cooldown_minutes"), 30);
            cfg.automation.skip_roll_if_claim_cooldown = parseBool(
                getVal("skip_roll_if_claim_cooldown"),
                true
            );
            cfg.automation.female_min_valor = parseNum(getVal("female_min_valor"), 10000);
            cfg.automation.female_compare = getVal("female_compare") || ">=";
            cfg.automation.male_min_valor = parseNum(getVal("male_min_valor"), 15000);
            cfg.automation.male_compare = getVal("male_compare") || ">=";
            cfg.automation.lend_min_valor = parseNum(getVal("lend_min_valor"), 15000);
            cfg.automation.wait_reply_timeout_sec = parseNum(getVal("wait_reply_timeout_sec"), 25);
            cfg.automation.owner_name = getVal("owner_name") || "マーヴィン";

            let inAnimes = false;
            for (const line of content.split(/\r?\n/)) {
                if (/^\s*claim_animes\s*:/.test(line)) {
                    inAnimes = true;
                    continue;
                }
                if (inAnimes) {
                    const item = /^\s*-\s*["']?(.+?)["']?\s*$/.exec(line);
                    if (item) yamlAnimes.push(item[1]);
                    else if (/^\s*\w+\s*:/.test(line)) inAnimes = false;
                }
            }
        } catch (e) {
            console.warn("[sidecar][config] Error migrando config.yaml:", e.message);
        }
    }
    return {cfg, yamlAnimes};
}

class ConfigManager {
    constructor(configJsonPath, configYamlPath = null) {
        this.configJsonPath = configJsonPath;
        this.configYamlPath = configYamlPath;
        const {cfg: migrated, yamlAnimes} = migrateFromYamlIfNeeded(this.configYamlPath);
        this.yamlAnimesFallback = yamlAnimes;
        this.data = migrated;
        this.load();
    }

    load() {
        if (this.configJsonPath && fs.existsSync(this.configJsonPath)) {
            try {
                const raw = JSON.parse(fs.readFileSync(this.configJsonPath, "utf8"));
                this.data = {
                    whatsapp: {...DEFAULT_CONFIG.whatsapp, ...(raw.whatsapp || {})},
                    filters: {...DEFAULT_CONFIG.filters, ...(raw.filters || {})},
                    cooldowns: {...DEFAULT_CONFIG.cooldowns, ...(raw.cooldowns || {})},
                    automation: {...DEFAULT_CONFIG.automation, ...(raw.automation || {})},
                    trade: {...DEFAULT_CONFIG.trade, ...(raw.trade || {})},
                    stealth: {...DEFAULT_CONFIG.stealth, ...(raw.stealth || {})},
                    economy: {...DEFAULT_CONFIG.economy, ...(raw.economy || {})},
                    user_aliases: {...DEFAULT_CONFIG.user_aliases, ...(raw.user_aliases || {})},
                };
                // Asegurar que claim_success_regex incluya el patrón estándar del bot de juego aunque ya exista bot_config.json
                if (this.data.automation?.claim_success_regex) {
                    if (!/ha sido reclamad/i.test(this.data.automation.claim_success_regex)) {
                        this.data.automation.claim_success_regex += "|ha sido reclamad[oa] por";
                        this.save();
                    }
                } else {
                    this.data.automation.claim_success_regex = DEFAULT_CONFIG.automation.claim_success_regex;
                    this.save();
                }
                if (this.data.automation?.bot_error_regex) {
                    if (!/protegid/i.test(this.data.automation.bot_error_regex)) {
                        this.data.automation.bot_error_regex += "|protegid[oa]";
                        this.save();
                    }
                } else {
                    this.data.automation.bot_error_regex = DEFAULT_CONFIG.automation.bot_error_regex;
                    this.save();
                }
            } catch (e) {
                console.error("[sidecar][config] Error leyendo bot_config.json:", e.message);
            }
        } else {
            this.save();
        }
    }

    save() {
        if (!this.configJsonPath) return;
        fs.writeFileSync(this.configJsonPath, JSON.stringify(this.data, null, 2), "utf8");
    }

    update(newConfig) {
        this.data = {
            whatsapp: {...this.data.whatsapp, ...(newConfig.whatsapp || {})},
            filters: {...this.data.filters, ...(newConfig.filters || {})},
            cooldowns: {...this.data.cooldowns, ...(newConfig.cooldowns || {})},
            automation: {...this.data.automation, ...(newConfig.automation || {})},
            trade: {...this.data.trade, ...(newConfig.trade || {})},
            stealth: {...this.data.stealth, ...(newConfig.stealth || {})},
            economy: {...this.data.economy, ...(newConfig.economy || {})},
            user_aliases: newConfig.user_aliases !== undefined ? {...(newConfig.user_aliases || {})} : {...(this.data.user_aliases || {})},
        };
        this.save();
    }
}

module.exports = {
    DEFAULT_CONFIG,
    migrateFromYamlIfNeeded,
    ConfigManager,
};
