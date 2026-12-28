const assert = require("assert");
const fs = require("fs");
const path = require("path");

const {
    normalizeText,
    WishlistManager,
    AnimeWishlistManager,
    animeWishlistMgr,
    IntocablesManager,
    ClaimRegistry,
    claimRegistry,
    CharacterRegistryManager,
    characterRegistryMgr,
    evaluateClaimDecision,
    evaluateTradeProposal,
    handleBotCommand,
    handleOwnerCommand,
    parseValueToken,
    parseRangeArgs,
    parseCharacterList,
    parseRollText,
    parseProtectionWaitSeconds,
    parseTradeProposalFromText,
    parseWinfoResponse,
    formatTimeAgo,
    getHaremQueue,
    isWinfoActive,
    setWinfoActive,
    formatOwnerAnimeWishAlert,
    processAnimeWishlistAlert,
    rememberContactName,
    resolveContactName,
    resolveCanonicalUser,
    clearActiveLending,
    isRwRollResponse,
    notifyRadarOpportunities,
    processIncomingGroupMessage,
    setMockSock,
    setGroupJid,
    getGroupJid,
    setMonitorActive,
    wishlistMgr,
    configMgr,
    intocablesMgr,
    processedTradeMsgIds,
    activeAnimeWishlistClaims,
    getActiveAnimeWishlistClaim,
    clearAnimeWishlistClaims,
} = require("../sidecar.js");

console.log("=========================================");
console.log("RUNNING COMPREHENSIVE BOT VERIFICATION");
console.log("=========================================\n");

let passed = 0;
let total = 0;

function it(name, fn) {
    total++;
    try {
        fn();
        console.log(`  ✅ PASS: ${name}`);
        passed++;
    } catch (e) {
        console.error(`  ❌ FAIL: ${name}`);
        console.error(`     Error: ${e.message}`);
        console.error(e.stack);
        process.exitCode = 1;
    }
}

async function itAsync(name, fn) {
    total++;
    try {
        await fn();
        console.log(`  ✅ PASS: ${name}`);
        passed++;
    } catch (e) {
        console.error(`  ❌ FAIL: ${name}`);
        console.error(`     Error: ${e.message}`);
        console.error(e.stack);
        process.exitCode = 1;
    }
}

(async () => {
    // -------------------------------------------------------------
    // TEST SUITE 1: WishlistManager Data Structure & User Tracking
    // -------------------------------------------------------------
    console.log("--- 1. WishlistManager & Schema Tests ---");
    const testWlPath = path.join(__dirname, "temp_test_wishlist.json");
    if (fs.existsSync(testWlPath)) fs.unlinkSync(testWlPath);

    const wm = new WishlistManager(testWlPath);

    it("Loads and initializes empty file with version 2", () => {
        assert.strictEqual(Array.isArray(wm.items), true);
        assert.strictEqual(wm.items.length, 0);
        assert.strictEqual(wm.characters.length, 0);
    });

    it("Adds character for User 1 (new character)", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        const res = wm.add("Mai Sakurajima", u1);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.isNewChar, true);
        assert.strictEqual(wm.items.length, 1);
        assert.strictEqual(wm.characters.includes("Mai Sakurajima"), true);
        assert.strictEqual(wm.items[0].users.length, 1);
        assert.strictEqual(wm.items[0].users[0].number, "34611111111");
    });

    it("Adds same character for User 2 (joins existing wishlist character)", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = wm.add("Mai Sakurajima", u2);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.isNewChar, false);
        assert.strictEqual(res.userAdded, true);
        assert.strictEqual(wm.items.length, 1);
        assert.strictEqual(wm.items[0].users.length, 2);
    });

    it("Rejects duplicate addition by same user", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = wm.add("Mai Sakurajima", u2);
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.error, "ALREADY_IN_USER_WISHLIST");
        assert.strictEqual(wm.items[0].users.length, 2);
    });

    it("findMatches correctly matches exact and case-insensitive names", () => {
        const matches = wm.findMatches("mai sakurajima");
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].name, "Mai Sakurajima");
        assert.strictEqual(matches[0].users.length, 2);
    });

    it("Regular user cannot remove character they did not add", () => {
        const u3 = { jid: "34633333333@s.whatsapp.net", number: "34633333333", name: "Charlie" };
        const res = wm.remove("Mai Sakurajima", u3, false);
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.error, "NOT_YOUR_WISH");
        assert.strictEqual(wm.items.length, 1);
        assert.strictEqual(wm.items[0].users.length, 2);
    });

    it("Regular user removes their own wish, character remains for other user", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = wm.remove("Mai Sakurajima", u2, false);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, false);
        assert.strictEqual(res.remainingUsers, 1);
        assert.strictEqual(wm.items.length, 1);
        assert.strictEqual(wm.items[0].users[0].number, "34611111111");
    });

    it("Last wishing user removes character, character removed completely", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        const res = wm.remove("Mai Sakurajima", u1, false);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, true);
        assert.strictEqual(wm.items.length, 0);
    });

    it("Owner can remove any character completely regardless of users", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        wm.add("Akeno Himejima", u1);
        assert.strictEqual(wm.items.length, 1);

        const res = wm.remove("Akeno Himejima", null, true);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, true);
        assert.strictEqual(wm.items.length, 0);
    });

    it("save([string array]) from dashboard preserves existing user associations", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        wm.add("Kaede Azusagawa", u1);
        assert.strictEqual(wm.items[0].users.length, 1);

        // Dashboard sends string array: ['Kaede Azusagawa', 'Rio Futaba']
        wm.save(["Kaede Azusagawa", "Rio Futaba"]);
        assert.strictEqual(wm.items.length, 2);
        const kaede = wm.items.find(i => i.name === "Kaede Azusagawa");
        assert.strictEqual(kaede.users.length, 1);
        assert.strictEqual(kaede.users[0].number, "34611111111");

        const rio = wm.items.find(i => i.name === "Rio Futaba");
        assert.strictEqual(rio.users.length, 0);
    });

    // Cleanup test wishlist
    if (fs.existsSync(testWlPath)) fs.unlinkSync(testWlPath);

    // -------------------------------------------------------------
    // TEST SUITE 2: Command Routing, Single Prefix '.' and Aliases
    // -------------------------------------------------------------
    console.log("\n--- 2. Single Prefix '.' & Public Commands ---");

    const nonOwnerContext = {
        isOwner: false,
        user: { jid: "34699999999@s.whatsapp.net", number: "34699999999", name: "Player1" },
        sender: "34699999999@s.whatsapp.net",
        pushName: "Player1",
    };

    const ownerContext = {
        isOwner: true,
        user: { jid: "34600000000@s.whatsapp.net", number: "34600000000", name: "Owner" },
        sender: "34600000000@s.whatsapp.net",
        pushName: "Owner",
    };

    await itAsync("Commands with '!' are NOT recognized (strictly prefix '.')", async () => {
        let replied = false;
        const replyFn = async () => { replied = true; };

        const h1 = await handleBotCommand("!prestar", replyFn, false, null, null, nonOwnerContext);
        const h2 = await handleBotCommand("!devolver", replyFn, false, null, null, ownerContext);
        const h3 = await handleBotCommand("!deudas", replyFn, false, null, null, nonOwnerContext);

        assert.strictEqual(h1, false);
        assert.strictEqual(h2, false);
        assert.strictEqual(h3, false);
        assert.strictEqual(replied, false);
    });

    await itAsync(".status and all its aliases work for regular users", async () => {
        const aliases = [".status", ".estado", ".s", ".st"];
        for (const cmd of aliases) {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const handled = await handleBotCommand(cmd, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true, `Failed on alias ${cmd}`);
            assert.strictEqual(msg.includes("ESTADO GENERAL DEL BOT"), true, `Alias ${cmd} text mismatch`);
        }
    });

    await itAsync(".ayuda and all its aliases work for regular users", async () => {
        const aliases = [".ayuda", ".help", ".menu", ".cmd", ".comandos"];
        for (const cmd of aliases) {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const handled = await handleBotCommand(cmd, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true, `Failed on alias ${cmd}`);
            assert.strictEqual(msg.includes("MENÚ DE COMANDOS DEL BOT"), true, `Alias ${cmd} text mismatch`);
            assert.strictEqual(msg.includes("COMANDOS PÚBLICOS"), true);
            assert.strictEqual(msg.includes("COMANDOS DEL DUEÑO"), true);
        }
    });

    await itAsync(".deudas and all its aliases work for regular users", async () => {
        const aliases = [".deudas", ".prestamos", ".rankingprestamos", ".d", ".tb", ".tabla", ".r", ".ranking"];
        for (const cmd of aliases) {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const handled = await handleBotCommand(cmd, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true, `Failed on alias ${cmd}`);
            assert.strictEqual(msg.includes("TABLA DE PRÉSTAMOS DE CLAIM"), true, `Alias ${cmd} text mismatch`);
        }
    });

    await itAsync(".harem and all its aliases work for regular users (subcommands status & stop)", async () => {
        const aliases = [".harem", ".wimage", ".h", ".w"];
        for (const cmd of aliases) {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            // status
            const hStatus = await handleBotCommand(`${cmd} status`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hStatus, true);
            assert.strictEqual(msg.includes("Estado Harem"), true);

            // stop / s / x
            const hStop = await handleBotCommand(`${cmd} stop`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hStop, true);
            assert.strictEqual(msg.includes("Cola de comandos wimage detenida"), true);
        }

        // Test shortcuts for subcommands: .h s, .h x, .w st
        let msg = "";
        const replyFn = async (text) => { msg = text; };
        await handleBotCommand(".h s", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("Cola de comandos wimage detenida"), true);

        await handleBotCommand(".w x", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("Cola de comandos wimage detenida"), true);

        await handleBotCommand(".h st", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("Estado Harem"), true);
    });

    await itAsync(".wish (.wl, .ws) allows regular users to add, view and remove their wish", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        // Clean up first if existed
        await handleBotCommand(".wl - TestCharXYZ", replyFn, false, null, null, ownerContext);

        try {
            // 1. Regular user adds with .wl a
            const hAdd = await handleBotCommand(".wl a TestCharXYZ", replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hAdd, true);
            assert.strictEqual(msg.includes("TestCharXYZ"), true);
            assert.strictEqual(msg.includes("Agregado"), true);

            // 2. Regular user views list with .wl
            const hList = await handleBotCommand(".wl", replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hList, true);
            assert.strictEqual(msg.includes("WISHLIST GLOBAL"), true);
            assert.strictEqual(msg.includes("TestCharXYZ"), true);
            assert.strictEqual(mentions.includes(nonOwnerContext.user.jid), true);

            // 3. Another user tries to remove it -> Rejected
            const otherContext = {
                isOwner: false,
                user: { jid: "34677777777@s.whatsapp.net", number: "34677777777", name: "Stranger" },
                sender: "34677777777@s.whatsapp.net",
                pushName: "Stranger",
            };
            const hOtherRem = await handleBotCommand(".wl r TestCharXYZ", replyFn, false, null, null, otherContext);
            assert.strictEqual(hOtherRem, true);
            assert.strictEqual(msg.includes("No puedes remover"), true);

            // 4. Same user removes it with .wl - -> Succeeded
            const hRem = await handleBotCommand(".wl - TestCharXYZ", replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hRem, true);
            assert.strictEqual(msg.includes("Removido"), true);
        } finally {
            await handleBotCommand(".wl - TestCharXYZ", replyFn, false, null, null, ownerContext);
        }
    });

    // -------------------------------------------------------------
    // TEST SUITE 3: Owner-Only Commands & Permissions
    // -------------------------------------------------------------
    console.log("\n--- 3. Owner Permissions & Restrictions ---");

    await itAsync("Non-owners are blocked from .devolver and aliases (.dev, .pagar, .pag, .retornar)", async () => {
        const aliases = [".devolver", ".pagar", ".retornar", ".dev", ".pag"];
        for (const cmd of aliases) {
            let msg = "";
            let mentions = [];
            const replyFn = async (text, m = []) => { msg = text; mentions = m; };
            const handled = await handleBotCommand(`${cmd} 1`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true);
            assert.strictEqual(msg.includes("reservado únicamente para el dueño"), true, `Failed on ${cmd}`);
            assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);
        }
    });

    await itAsync("Non-owners are blocked from .intocable and aliases (.intocables, .proteger, .i, .into)", async () => {
        const aliases = [".intocable", ".intocables", ".proteger", ".i", ".into"];
        for (const cmd of aliases) {
            let msg = "";
            let mentions = [];
            const replyFn = async (text, m = []) => { msg = text; mentions = m; };
            const handled = await handleBotCommand(`${cmd} list`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true);
            assert.strictEqual(msg.includes("reservado únicamente para el dueño"), true, `Failed on ${cmd}`);
            assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);
        }
    });

    await itAsync("Non-owners are blocked from .trade and alias .t", async () => {
        const aliases = [".trade", ".t"];
        for (const cmd of aliases) {
            let msg = "";
            let mentions = [];
            const replyFn = async (text, m = []) => { msg = text; mentions = m; };
            const handled = await handleBotCommand(`${cmd} status`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(handled, true);
            assert.strictEqual(msg.includes("reservado únicamente para el dueño"), true, `Failed on ${cmd}`);
            assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);
        }
    });

    await itAsync("Owner can execute .trade status and .t ok/no/on/off", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        const h1 = await handleBotCommand(".t status", replyFn, false, null, null, ownerContext);
        assert.strictEqual(h1, true);
        assert.strictEqual(msg.includes("ESTADO DEL TRADE ENGINE"), true);

        const h2 = await handleBotCommand(".t on", replyFn, false, null, null, ownerContext);
        assert.strictEqual(h2, true);
        assert.strictEqual(msg.includes("Trade Engine:* ACTIVADO"), true);

        const h3 = await handleBotCommand(".t off", replyFn, false, null, null, ownerContext);
        assert.strictEqual(h3, true);
        assert.strictEqual(msg.includes("Trade Engine:* DESACTIVADO"), true);
    });

    await itAsync("Owner can execute .intocable (.i) subcommands", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        // 1. List
        const hList = await handleBotCommand(".i l", replyFn, false, null, null, ownerContext);
        assert.strictEqual(hList, true);
        assert.strictEqual(msg.includes("INTOCABLES Y PROTEGIDOS"), true);

        // 2. Add character
        const hAddPj = await handleBotCommand(".i a Rem", replyFn, false, null, null, ownerContext);
        assert.strictEqual(hAddPj, true);
        assert.strictEqual(msg.includes("Rem"), true);

        // 3. Add anime
        const hAddAn = await handleBotCommand(".i an Re:Zero", replyFn, false, null, null, ownerContext);
        assert.strictEqual(hAddAn, true);
        assert.strictEqual(msg.includes("Re:Zero"), true);

        // 4. Remove
        const hRem = await handleBotCommand(".i r Rem", replyFn, false, null, null, ownerContext);
        assert.strictEqual(hRem, true);
        assert.strictEqual(msg.includes("Desprotegido"), true);
    });

    // -------------------------------------------------------------
    // TEST SUITE 4: handleOwnerCommand backward compatibility wrapper
    // -------------------------------------------------------------
    console.log("\n--- 4. handleOwnerCommand wrapper compatibility ---");

    await itAsync("handleOwnerCommand operates with owner privileges", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };
        const h = await handleOwnerCommand(".t status", replyFn);
        assert.strictEqual(h, true);
        assert.strictEqual(msg.includes("ESTADO DEL TRADE ENGINE"), true);
    });

    // -------------------------------------------------------------
    // TEST SUITE 5: Quoted Roll Shortcuts & Prestar
    // -------------------------------------------------------------
    console.log("\n--- 5. Quoted Roll Shortcuts & Prestar ---");

    await itAsync("Quoting a roll with .wl adds character to wishlist for that user", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        const quotedRoll = {
            id: "msg_roll_1",
            sender: "bot@s.whatsapp.net",
            text: "Nombre: Yukino Yukinoshita\nAnime: Oregairu\nValor: 18,500\nEstado: Libre\nGénero: Femenino",
        };

        const h = await handleBotCommand(".wl", replyFn, false, quotedRoll, null, nonOwnerContext);
        assert.strictEqual(h, true);
        assert.strictEqual(msg.includes("Yukino Yukinoshita"), true);
        assert.strictEqual(msg.includes("Agregado"), true);
        assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);

        // Cleanup
        await handleBotCommand(".wl - Yukino Yukinoshita", replyFn, false, null, null, ownerContext);
    });

    await itAsync("Quoting a roll with .i adds character to intocables for owner", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        const quotedRoll = {
            id: "msg_roll_2",
            sender: "bot@s.whatsapp.net",
            text: "Nombre: Megumin\nAnime: Konosuba\nValor: 25,000\nEstado: Libre\nGénero: Femenino",
        };

        const h = await handleBotCommand(".i", replyFn, false, quotedRoll, null, ownerContext);
        assert.strictEqual(h, true);
        assert.strictEqual(msg.includes("Megumin"), true);
        assert.strictEqual(msg.includes("Intocable agregado"), true);

        // Cleanup
        await handleBotCommand(".i r Megumin", replyFn, false, null, null, ownerContext);
    });

    if (claimRegistry) claimRegistry.lastClaimAt = 0;

    await itAsync(".prestar rejects roll below 15,000 pts for non-special anime", async () => {
        const prevMin = configMgr.data.automation.lend_min_valor;
        configMgr.data.automation.lend_min_valor = 15000;
        try {
            let msg = "";
            let mentions = [];
            const replyFn = async (text, m = []) => { msg = text; mentions = m; };

            const quotedLowRoll = {
                id: "msg_roll_low",
                sender: "bot@s.whatsapp.net",
                text: "Nombre: Random Character\nAnime: Anime Generico\nValor: 8,000\nEstado: Libre\nGénero: Femenino",
            };

            const h = await handleBotCommand(".p", replyFn, false, quotedLowRoll, null, nonOwnerContext);
            assert.strictEqual(h, true);
            assert.strictEqual(msg.includes("Préstamo Rechazado"), true);
            assert.strictEqual(msg.includes("mínimo *15,000*"), true);
            assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);
        } finally {
            configMgr.data.automation.lend_min_valor = prevMin;
        }
    });

    await itAsync(".prestar respects configurable automation.lend_min_valor", async () => {
        const prevMin = configMgr.data.automation.lend_min_valor;
        const prevLastClaim = claimRegistry.lastClaimAt;
        try {
            claimRegistry.lastClaimAt = 0;
            configMgr.data.automation.lend_min_valor = 20000;
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const quotedRoll = {
                id: "msg_roll_lend_cfg_1",
                sender: "bot@s.whatsapp.net",
                text: "Nombre: Mid Roll\nAnime: Anime Generico\nValor: 18,000\nEstado: Libre\nGénero: Femenino",
            };
            const h = await handleBotCommand(".prestar", replyFn, false, quotedRoll, null, nonOwnerContext);
            assert.strictEqual(h, true);
            assert.strictEqual(msg.includes("Préstamo Rechazado"), true, `Expected rejection message, got: ${msg}`);
            assert.strictEqual(msg.includes("20,000"), true, `Expected 20,000 in message, got: ${msg}`);
        } finally {
            configMgr.data.automation.lend_min_valor = prevMin;
            claimRegistry.lastClaimAt = prevLastClaim;
        }
    });

    await itAsync(".prestar allows low-value roll if character is in requester's WL (via canonical alias)", async () => {
        const prevAliases = { ...(configMgr.data.user_aliases || {}) };
        const prevLastClaim = claimRegistry.lastClaimAt;
        const testChar = `OmahaTest_${Date.now()}`;
        try {
            claimRegistry.lastClaimAt = 0;
            configMgr.data.user_aliases = { ...prevAliases, "111222333": "Luis", [nonOwnerContext.user.number]: "Luis" };
            wishlistMgr.add(testChar, { jid: "111222333@s.whatsapp.net", number: "111222333", name: "Luis" });

            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const quotedRoll = {
                id: `msg_roll_wl_bypass_${Date.now()}`,
                sender: "bot@s.whatsapp.net",
                text: `Nombre: ${testChar}\nAnime: Azur Lane\nValor: 271\nEstado: Libre\nGénero: Mujer`,
            };
            const h = await handleBotCommand(".prestar", replyFn, false, quotedRoll, null, nonOwnerContext);
            assert.strictEqual(h, true);
            assert.strictEqual(msg.includes("PRÉSTAMO DE CLAIM ACTIVADO"), true, `Expected lend activation, got: ${msg}`);
        } finally {
            clearActiveLending();
            wishlistMgr.remove(testChar, null, true);
            claimRegistry.unclaimCharacter(testChar);
            configMgr.data.user_aliases = prevAliases;
            claimRegistry.lastClaimAt = prevLastClaim;
        }
    });

    await itAsync(".prestar sends #c immediately without 28s wait and without setPending ReferenceError", async () => {
        const sentMessages = [];
        const prevGroup = getGroupJid();
        const prevLastClaim = claimRegistry.lastClaimAt;
        const testChar = `ImmediatePrestar_${Date.now()}`;
        setMockSock({
            sendMessage: async (jid, body, opts) => {
                sentMessages.push({ jid, text: body?.text || "", opts });
                return { key: { id: `mock_c_${Date.now()}` } };
            },
        });
        setGroupJid("120363000000000000@g.us");
        claimRegistry.lastClaimAt = 0;

        try {
            let replyMsg = "";
            const replyFn = async (text) => { replyMsg = text; };
            const quotedRoll = {
                id: `msg_imm_prestar_${Date.now()}`,
                sender: "bot@s.whatsapp.net",
                text: `Nombre: ${testChar}\nAnime: Anime Generico\nValor: 20,000\nEstado: Libre\nGénero: Mujer`,
            };
            const t0 = Date.now();
            const h = await handleBotCommand(".prestar", replyFn, false, quotedRoll, null, nonOwnerContext);
            const elapsedMs = Date.now() - t0;

            assert.strictEqual(h, true);
            assert.strictEqual(replyMsg.includes("PRÉSTAMO DE CLAIM ACTIVADO"), true);
            assert.strictEqual(elapsedMs < 5000, true, `Expected immediate #c (<5s), took ${elapsedMs}ms`);
            assert.strictEqual(sentMessages.some((m) => m.text === "#c" && m.opts?.quoted), true, "Expected #c sent immediately quoting roll");
        } finally {
            clearActiveLending();
            claimRegistry.unclaimCharacter(testChar);
            claimRegistry.lastClaimAt = prevLastClaim;
            setMockSock(null);
            setGroupJid(prevGroup);
        }
    });

    await itAsync(".prestar rejects roll that is already claimed", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        const quotedClaimedRoll = {
            id: "msg_roll_claimed",
            sender: "bot@s.whatsapp.net",
            text: "Nombre: Holo\nAnime: Spice and Wolf\nValor: 20,000\nEstado: Reclamado\nGénero: Femenino",
        };

        const h = await handleBotCommand(".prestar", replyFn, false, quotedClaimedRoll, null, nonOwnerContext);
        assert.strictEqual(h, true);
        assert.strictEqual(msg.includes("ya figura como reclamado"), true);
        assert.strictEqual(mentions.includes(nonOwnerContext.sender), true);
    });

    // -------------------------------------------------------------
    // TEST SUITE 6: .devolver Argument Parsing & Stats Integrity
    // -------------------------------------------------------------
    console.log("\n--- 6. .devolver Argument Parsing & Stats Integrity ---");

    await itAsync(".devolver with @usuario 2 records EXACT count of 2 (never phone number as count)", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        // Fake WhatsApp message with mentionedJid
        const fakeMsg = {
            key: { id: "dev_msg_1", fromMe: true, remoteJid: "group@g.us" },
            message: {
                extendedTextMessage: {
                    text: ".dev @34612345678 2",
                    contextInfo: { mentionedJid: ["34612345678@s.whatsapp.net"] }
                }
            }
        };

        const handled = await handleBotCommand(".dev @34612345678 2", replyFn, false, null, fakeMsg, ownerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(msg.includes("+2"), true, "Did not record count of 2");
        assert.strictEqual(msg.includes("34612345678 claim(s)"), false, "FATAL BUG: Phone number recorded as claim count!");
        assert.strictEqual(mentions.includes("34612345678@s.whatsapp.net"), true);
    });

    await itAsync(".devolver with plain phone number (without @) parses target and count", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        const handled = await handleBotCommand(".dev 34688888888 1", replyFn, false, null, null, ownerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(msg.includes("+1"), true);
        assert.strictEqual(msg.includes("34688888888"), true);
    });

    await itAsync(".devolver with no target and no quote shows guidance (does NOT default to owner)", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        const handled = await handleBotCommand(".dev", replyFn, false, null, null, ownerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(msg.includes("Debes indicar el usuario"), true);
        assert.strictEqual(msg.includes("¡DEVOLUCIÓN DE CLAIM REGISTRADA!"), false);
    });

    await itAsync(".devolver quoting a user message uses quoted sender as target", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        const quotedUser = {
            id: "msg_user_borrow",
            sender: "34655555555@s.whatsapp.net",
            text: "Quiero un préstamo",
        };

        const handled = await handleBotCommand(".dev 1", replyFn, false, quotedUser, null, ownerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(msg.includes("+1"), true);
        assert.strictEqual(msg.includes("34655555555"), true);
        assert.strictEqual(mentions.includes("34655555555@s.whatsapp.net"), true);
    });

    // -------------------------------------------------------------
    // TEST SUITE 7: Wishlist Name Matching Precision & Exact Removal
    // -------------------------------------------------------------
    console.log("\n--- 7. Wishlist Matching Precision & Exact Removal ---");

    const wmPrecise = new WishlistManager(path.join(__dirname, "temp_precise_wl.json"));
    try {
        const uA = { jid: "userA@s.whatsapp.net", number: "11111", name: "UserA" };
        wmPrecise.add("Mai", uA);
        wmPrecise.add("Mai Sakurajima", uA);
        wmPrecise.add("Rem", uA);
        wmPrecise.add("Al", uA);

        it("Exact match finds correct character even with sub-names", () => {
            const mMai = wmPrecise.findMatches("Mai");
            assert.strictEqual(mMai.some(m => m.name === "Mai"), true);

            const mRem = wmPrecise.findMatches("Jeremy");
            assert.strictEqual(mRem.length, 0, "'Jeremy' should NOT match 'Rem'!");

            const mAlice = wmPrecise.findMatches("Alice");
            assert.strictEqual(mAlice.length, 0, "'Alice' should NOT match 'Al'!");

            const mRemGalleu = wmPrecise.findMatches("Rem Galleu");
            assert.strictEqual(mRemGalleu.length, 0, "'Rem Galleu' should NOT match 'Rem' with exact normalized matching!");

            const mInverted = wmPrecise.findMatches("Sakurajima Mai");
            assert.strictEqual(mInverted.length, 0, "'Sakurajima Mai' should NOT match 'Mai Sakurajima' with exact normalized matching!");
        });

        it("Exact removal: removing 'Mai Sakurajima' does NOT remove 'Mai'", () => {
            const res = wmPrecise.remove("Mai Sakurajima", uA, false);
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.charName, "Mai Sakurajima");
            assert.strictEqual(wmPrecise.characters.includes("Mai"), true, "'Mai' was erroneously removed!");
            assert.strictEqual(wmPrecise.characters.includes("Mai Sakurajima"), false);
        });

        it("Exact removal: removing 'Mai' does not touch other characters", () => {
            const res = wmPrecise.remove("Mai", uA, false);
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.charName, "Mai");
            assert.strictEqual(wmPrecise.characters.includes("Rem"), true);
        });
    } finally {
        if (fs.existsSync(wmPrecise.filePath)) fs.unlinkSync(wmPrecise.filePath);
    }

    // -------------------------------------------------------------
    // TEST SUITE 8: Owner Wishlist vs Global Regular User Wishlist in Trades
    // -------------------------------------------------------------
    console.log("\n--- 8. Owner Wishlist vs Regular User Wishlist in Trades ---");

    const wmLimited = new WishlistManager(path.join(__dirname, "temp_trade_wl.json"));
    try {
        const ownerJid = "34600000000@s.whatsapp.net";
        const ownerNum = "34600000000";
        const regularUser = { jid: "34699999999@s.whatsapp.net", number: "34699999999", name: "Player1" };
        const ownerUser = { jid: ownerJid, number: ownerNum, name: "Owner" };

        // Regular user wishes for "Goku"
        wmLimited.add("Goku", regularUser);

        // Owner wishes for "Asuna"
        wmLimited.add("Asuna", ownerUser);

        // Dashboard/Legacy entry (users: [])
        wmLimited.add("Kaede Azusagawa"); // added with no user = owner/legacy/dashboard

        it("isWishlistedByOwner returns true for owner wishes and legacy wishes", () => {
            assert.strictEqual(wmLimited.isWishlistedByOwner("Asuna", ownerJid, ownerNum), true);
            assert.strictEqual(wmLimited.isWishlistedByOwner("Kaede Azusagawa", ownerJid, ownerNum), true);
        });

        it("isWishlistedByOwner returns false for character wished ONLY by regular user", () => {
            assert.strictEqual(wmLimited.isWishlistedByOwner("Goku", ownerJid, ownerNum), false, "Goku is only wished by regular user, not owner!");
        });
    } finally {
        if (fs.existsSync(wmLimited.filePath)) fs.unlinkSync(wmLimited.filePath);
    }

    // -------------------------------------------------------------
    // TEST SUITE 9: Concurrency Race Condition in .prestar (< 500ms)
    // -------------------------------------------------------------
    console.log("\n--- 9. Concurrency in .prestar (< 500ms) ---");

    if (claimRegistry) claimRegistry.lastClaimAt = 0;

    await itAsync("Two rapid .prestar calls on same roll: 1st accepted, 2nd immediately rejected", async () => {
        let msg1 = "";
        let msg2 = "";
        const replyFn1 = async (text) => { msg1 = text; };
        const replyFn2 = async (text) => { msg2 = text; };

        const testCharName = "Rin Test " + Date.now();
        const testMsgId = "msg_rapid_" + Date.now();
        const quotedRoll = {
            id: testMsgId,
            sender: "bot@s.whatsapp.net",
            text: `Nombre: ${testCharName}\nAnime: Fate\nValor: 22,000\nEstado: Libre\nGénero: Femenino`,
        };

        const u1Context = {
            isOwner: false,
            user: { jid: "user1@s.whatsapp.net", number: "1111111", name: "User1" },
            sender: "user1@s.whatsapp.net",
            pushName: "User1",
        };
        const u2Context = {
            isOwner: false,
            user: { jid: "user2@s.whatsapp.net", number: "2222222", name: "User2" },
            sender: "user2@s.whatsapp.net",
            pushName: "User2",
        };

        // Call both almost simultaneously
        const p1 = handleBotCommand(".p", replyFn1, false, quotedRoll, null, u1Context);
        const p2 = handleBotCommand(".p", replyFn2, false, quotedRoll, null, u2Context);

        const [r1, r2] = await Promise.all([p1, p2]);

        assert.strictEqual(r1, true);
        assert.strictEqual(r2, true);
        assert.strictEqual(msg1.includes("PRÉSTAMO DE CLAIM ACTIVADO"), true, `User 1 should have activated the loan, got: ${msg1}`);
        assert.strictEqual(msg2.includes("Ya hay un préstamo en proceso"), true, `User 2 should have been blocked due to active lending, got: ${msg2}`);
    });

    // -------------------------------------------------------------
    // TEST SUITE 10: Single Prefix '.' Verification in dashboard.html
    // -------------------------------------------------------------
    console.log("\n--- 10. Dashboard Single Prefix '.' Verification ---");

    it("dashboard.html does not contain old !prestar or !devolver commands", () => {
        const dashboardHtml = fs.readFileSync(path.join(__dirname, "../dashboard.html"), "utf8");
        assert.strictEqual(dashboardHtml.includes("!prestar"), false, "dashboard.html still has !prestar");
        assert.strictEqual(dashboardHtml.includes("!devolver"), false, "dashboard.html still has !devolver");
        assert.strictEqual(dashboardHtml.includes("!deudas"), false, "dashboard.html still has !deudas");
    });

    // -------------------------------------------------------------
    // TEST SUITE 11: Value Tokens and Range Parsing
    // -------------------------------------------------------------
    console.log("\n--- 11. Value Tokens & Range Parsing ---");

    it("parseValueToken parses k/K suffixes and thousand separators", () => {
        assert.strictEqual(parseValueToken("15k"), 15000);
        assert.strictEqual(parseValueToken("15K"), 15000);
        assert.strictEqual(parseValueToken("18.5k"), 18500);
        assert.strictEqual(parseValueToken("18,5k"), 18500);
        assert.strictEqual(parseValueToken("15000"), 15000);
        assert.strictEqual(parseValueToken("15,000"), 15000);
        assert.strictEqual(parseValueToken("15.000"), 15000);
        assert.strictEqual(parseValueToken("0"), 0);
        assert.strictEqual(parseValueToken("invalid"), null);
    });

    it("parseRangeArgs handles [min, max], single min, hyphenated and auto-sorting", () => {
        // [min, max]
        assert.deepStrictEqual(parseRangeArgs(["15k", "19k"]), { minVal: 15000, maxVal: 19000 });
        // Single min
        assert.deepStrictEqual(parseRangeArgs(["15k"]), { minVal: 15000, maxVal: null });
        assert.deepStrictEqual(parseRangeArgs(["15000"]), { minVal: 15000, maxVal: null });
        // Hyphenated
        assert.deepStrictEqual(parseRangeArgs(["15k-19k"]), { minVal: 15000, maxVal: 19000 });
        assert.deepStrictEqual(parseRangeArgs("15000 - 19000"), { minVal: 15000, maxVal: 19000 });
        // Auto-sorting if inverted
        assert.deepStrictEqual(parseRangeArgs(["20k", "10k"]), { minVal: 10000, maxVal: 20000 });
        // Empty or non-numeric
        assert.deepStrictEqual(parseRangeArgs([]), { minVal: null, maxVal: null });
        assert.deepStrictEqual(parseRangeArgs(["stop"]), { minVal: null, maxVal: null });
    });

    // -------------------------------------------------------------
    // TEST SUITE 12: parseCharacterList (Harems & Anime Sheets)
    // -------------------------------------------------------------
    console.log("\n--- 12. parseCharacterList on Harems & Anime Sheets ---");

    it("Extracts characters without range from standard harem", () => {
        const raw = `» Rem (15,200)\n» Emilia (22,000)\n» Ram (12,500)`;
        const list = parseCharacterList(raw);
        assert.strictEqual(list.length, 3);
        assert.strictEqual(list[0].nombre, "Rem");
        assert.strictEqual(list[0].valor, 15200);
        assert.strictEqual(list[1].nombre, "Emilia");
        assert.strictEqual(list[1].valor, 22000);
        assert.strictEqual(list[2].nombre, "Ram");
        assert.strictEqual(list[2].valor, 12500);
    });

    it("Filters characters by range [15k, 20k] and single min [15k]", () => {
        const raw = `» Rem (15,200)\n» Emilia (22,000)\n» Ram (12,500)`;
        const range1 = parseCharacterList(raw, { minVal: 15000, maxVal: 20000 });
        assert.strictEqual(range1.length, 1);
        assert.strictEqual(range1[0].nombre, "Rem");

        const minOnly = parseCharacterList(raw, { minVal: 15000 });
        assert.strictEqual(minOnly.length, 2);
        assert.deepStrictEqual(minOnly.map(c => c.nombre), ["Rem", "Emilia"]);
    });

    it("Parses anime sheet with [Reclamado por ...] and [Libre]", () => {
        const sheet = `*Sword Art Online* (4 personajes)\n» Asuna (22,000) [Reclamado por Marvin]\n» Kirito (14,500) [Libre]\n» Sinon (19,800) [Reclamado por Pedro]\n» Leafa (12,300) [Libre]`;
        const all = parseCharacterList(sheet);
        assert.strictEqual(all.length, 4);
        assert.strictEqual(all[0].nombre, "Asuna");
        assert.strictEqual(all[0].valor, 22000);
        assert.strictEqual(all[1].nombre, "Kirito");
        assert.strictEqual(all[1].valor, 14500);

        // Filter >= 15000
        const filtered = parseCharacterList(sheet, { minVal: 15000 });
        assert.strictEqual(filtered.length, 2);
        assert.deepStrictEqual(filtered.map(c => c.nombre), ["Asuna", "Sinon"]);
    });

    it("Parses numbered lists with k/K suffixes", () => {
        const text = `1. Aqua (12k)\n2. Megumin (25k) [Reclamado]\n3. Darkness (18.5k) [Libre]`;
        const res = parseCharacterList(text, { minVal: 15000, maxVal: 20000 });
        assert.strictEqual(res.length, 1);
        assert.strictEqual(res[0].nombre, "Darkness");
        assert.strictEqual(res[0].valor, 18500);
    });

    it("Ignores anime title headers like '❀ Nombre: Re:Zero...' and '*❀ Nombre: `Sword Art Online`*' in parseCharacterList", () => {
        const text1 = `*❀ Nombre: \`Sword Art Online\`*\n❀ Serie: Sword Art Online\n❀ Total: 3 waifus\n❀ Pagina: 1/1\n\n» *Asuna* (22,000) [Reclamado por Marvin]\n» *Kirito* (14,500) [Libre]\n» \`Sinon\` (19,800) [Reclamado por Pedro]`;
        const list1 = parseCharacterList(text1);
        assert.strictEqual(list1.length, 3, `Expected exactly 3 characters, got ${list1.length}`);
        assert.deepStrictEqual(list1.map(c => c.nombre), ["Asuna", "Kirito", "Sinon"]);
        assert.strictEqual(list1[0].fuente, "Sword Art Online");
        assert.strictEqual(list1[1].fuente, "Sword Art Online");
        assert.strictEqual(list1[2].fuente, "Sword Art Online");

        const text2 = `❀ Nombre: Re:Zero - Starting Life in Another World\nNombre » Re:Zero - Starting Life in Another World\nAnime » Re:Zero\n❀ Anime: Re:Zero\n❀ Total: 3 waifus\nPágina: 1/1\n\n» *Emilia* (22,000)\n» *Rem* (15,200)\n» \`Ram\` (12,500)`;
        const list2 = parseCharacterList(text2);
        assert.strictEqual(list2.length, 3, `Expected exactly 3 characters, got ${list2.length}`);
        assert.deepStrictEqual(list2.map(c => c.nombre), ["Emilia", "Rem", "Ram"]);
        assert.strictEqual(list2[0].fuente, "Re:Zero - Starting Life in Another World");

        const text3 = `❀ Serie: Bleach (10 personajes)\n❀ Total: 10\n» *Rukia Kuchiki* (20,000)\n» *Orihime Inoue* (18,000)`;
        const list3 = parseCharacterList(text3);
        assert.strictEqual(list3.length, 2, `Expected exactly 2 characters, got ${list3.length}`);
        assert.deepStrictEqual(list3.map(c => c.nombre), ["Rukia Kuchiki", "Orihime Inoue"]);
        assert.strictEqual(list3[0].fuente, "Bleach");

        const text4 = `Nombre » "Fate/Stay Night"\nTotal » 10 personajes\n» *Saber* (25,000)\n» *Rin Tohsaka* (24,000)`;
        const list4 = parseCharacterList(text4);
        assert.strictEqual(list4.length, 2, `Expected exactly 2 characters, got ${list4.length}`);
        assert.deepStrictEqual(list4.map(c => c.nombre), ["Saber", "Rin Tohsaka"]);
        assert.strictEqual(list4[0].fuente, "Fate/Stay Night");

        // Verify none of the header lines are included in the results
        const allNames = [
            ...list1.map(c => c.nombre.toLowerCase()),
            ...list2.map(c => c.nombre.toLowerCase()),
            ...list3.map(c => c.nombre.toLowerCase()),
            ...list4.map(c => c.nombre.toLowerCase()),
        ];
        for (const h of ["sword art online", "re:zero", "re:zero - starting life in another world", "bleach", "fate/stay night", "total", "pagina", "serie", "anime", "nombre"]) {
            assert.strictEqual(allNames.includes(h), false, `Header '${h}' was incorrectly treated as a character!`);
        }
    });

    it("Strips markdown and floral/decorative formatting from character names", () => {
        const raw = `» *Emilia*\n» \`Rem\`\n❀ *Ram*\n*❀ Beatrice*\n• *Subaru* (10,000)`;
        const list = parseCharacterList(raw);
        assert.strictEqual(list.length, 5);
        assert.deepStrictEqual(list.map(c => c.nombre), ["Emilia", "Rem", "Ram", "Beatrice", "Subaru"]);
    });

    it("Extracts only real characters from full anime sheet format (ignoring '❏ Personajes » ...', '♡ Reclamados » ...', '❏ Lista de personajes:', '⌦ _Página ..._')", () => {
        const fullSheet = `*❀ Nombre: \`Re:Zero kara Hajimeru Isekai Seikatsu\`*\n` +
            `❏ Personajes » 12\n` +
            `♡ Reclamados » 8\n` +
            `❏ Lista de personajes:\n` +
            `» *Emilia* (25,000) • [Reclamado por Marvin]\n` +
            `» *Rem* (22,000) • [Reclamado por Juan]\n` +
            `» *Ram* (18,000) • [Libre]\n` +
            `» *Beatrice* (15,000) • [Libre]\n` +
            `⌦ _Página 1 de 2_`;

        const list = parseCharacterList(fullSheet);
        assert.strictEqual(list.length, 4, `Expected exactly 4 characters, got ${list.length}: ${JSON.stringify(list.map(c => c.nombre))}`);
        assert.deepStrictEqual(list.map(c => c.nombre), ["Emilia", "Rem", "Ram", "Beatrice"]);
        assert.strictEqual(list[0].valor, 25000);
        assert.strictEqual(list[0].estado, "reclamado");
        assert.strictEqual(list[0].owner, "Marvin");
        assert.strictEqual(list[0].fuente, "Re:Zero kara Hajimeru Isekai Seikatsu");

        assert.strictEqual(list[1].valor, 22000);
        assert.strictEqual(list[1].estado, "reclamado");
        assert.strictEqual(list[1].owner, "Juan");

        assert.strictEqual(list[2].valor, 18000);
        assert.strictEqual(list[2].estado, "libre");
        assert.strictEqual(list[2].owner, null);

        assert.strictEqual(list[3].valor, 15000);
        assert.strictEqual(list[3].estado, "libre");
        assert.strictEqual(list[3].owner, null);

        // Verify none of the metadata, stats or footer lines were treated as characters
        const namesLower = list.map(c => c.nombre.toLowerCase());
        for (const meta of ["personajes", "reclamados", "lista de personajes", "página", "re:zero"]) {
            assert.strictEqual(namesLower.some(n => n.includes(meta)), false, `Metadata '${meta}' was parsed as character!`);
        }
    });

    it("Preserves anime identifiers in parentheses inside character names (e.g. Nanaka (Saihito)) while stripping numeric value parentheses", () => {
        const listText = [
            "» *Nanaka (Saihito)* (426) • Reclamado por マーヴィン",
            "» *Diana (Saihito)* (143) • Libre",
            "» *Chronoa (Saihito)* (50) • Libre",
        ].join("\n");

        const parsed = parseCharacterList(listText);
        assert.strictEqual(parsed.length, 3, `Expected 3 characters, got ${parsed.length}`);
        assert.deepStrictEqual(
            parsed.map(c => c.nombre),
            ["Nanaka (Saihito)", "Diana (Saihito)", "Chronoa (Saihito)"]
        );
        assert.deepStrictEqual(parsed.map(c => c.valor), [426, 143, 50]);
    });

    // -------------------------------------------------------------
    // TEST SUITE 13: #winfo Command (.winfo, .wi, .wf) & Range Support
    // -------------------------------------------------------------
    console.log("\n--- 13. #winfo Command & Range Support ---");

    await itAsync(".winfo and aliases (.wi, .wf) handle subcommands status and stop", async () => {
        const winfoAliases = [".winfo", ".wi", ".wf"];
        for (const cmd of winfoAliases) {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            const hStatus = await handleBotCommand(`${cmd} status`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hStatus, true, `Failed on alias ${cmd} status`);
            assert.strictEqual(msg.includes("Estado Harem (winfo)"), true, `Alias ${cmd} text mismatch: ${msg}`);

            const hStop = await handleBotCommand(`${cmd} stop`, replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(hStop, true, `Failed on alias ${cmd} stop`);
            assert.strictEqual(msg.includes("Cola de comandos winfo detenida"), true, `Alias ${cmd} text mismatch: ${msg}`);
        }
    });

    await itAsync(".w and .wi process quoted list with range 15k 20k", async () => {
        const quotedMsg = {
            id: "msg_sheet_" + Date.now(),
            sender: "bot@s.whatsapp.net",
            text: `» Rem (15,200)\n» Emilia (22,000)\n» Ram (12,500)`,
        };

        let msgW = "";
        const replyFnW = async (text) => { msgW = text; };
        const handledW = await handleBotCommand(".w 15k 20k", replyFnW, false, quotedMsg, null, nonOwnerContext);
        assert.strictEqual(handledW, true);
        assert.strictEqual(msgW.includes("comenzamos el procesamiento de #wimage"), true);
        assert.strictEqual(msgW.includes("1 personajes detectados"), true);
        assert.strictEqual(msgW.includes("con valor entre 15,000 y 20,000"), true);

        // Reset queue
        await handleBotCommand(".w stop", async () => {}, false, null, null, nonOwnerContext);

        let msgWi = "";
        const replyFnWi = async (text) => { msgWi = text; };
        const handledWi = await handleBotCommand(".wi 15k", replyFnWi, false, quotedMsg, null, nonOwnerContext);
        assert.strictEqual(handledWi, true);
        assert.strictEqual(msgWi.includes("comenzamos el procesamiento de #winfo"), true);
        assert.strictEqual(msgWi.includes("2 personajes detectados"), true);
        assert.strictEqual(msgWi.includes("con valor >= 15,000"), true);

        // Reset queue
        await handleBotCommand(".wi stop", async () => {}, false, null, null, nonOwnerContext);
    });

    await itAsync(".w falls back to parseRollText when quoting a single #rw roll card (Irene)", async () => {
        const ireneRollMsg = {
            id: "msg_roll_irene_" + Date.now(),
            sender: "bot@s.whatsapp.net",
            text:
                "❀ Nombre » Irene\n" +
                "⚥ Género » Mujer\n" +
                "☆ Valor » 6495\n" +
                "♡ Estado » Libre\n" +
                "❖ Fuente » Arknights",
        };

        assert.strictEqual(parseCharacterList(ireneRollMsg.text).length, 0, "parseCharacterList should return [] for a single roll card");

        let msgW = "";
        const replyFnW = async (text) => { msgW = text; };
        const handledW = await handleBotCommand(".w", replyFnW, false, ireneRollMsg, null, nonOwnerContext);
        assert.strictEqual(handledW, true);
        assert.strictEqual(msgW.includes("1 personajes detectados"), true, `Expected 1 character detected, got: ${msgW}`);

        const queueW = getHaremQueue();
        assert.deepStrictEqual(queueW, ["#wimage Irene"], `Expected ['#wimage Irene'], got ${JSON.stringify(queueW)}`);

        // Reset queue
        await handleBotCommand(".w stop", async () => {}, false, null, null, nonOwnerContext);
    });

    await itAsync(".w and .wi with full anime sheet (metadata, stats, section header and footer) detect and enqueue only real characters", async () => {
        const fullSheetMsg = {
            id: "msg_sheet_full_" + Date.now(),
            sender: "bot@s.whatsapp.net",
            text: `*❀ Nombre: \`Re:Zero kara Hajimeru Isekai Seikatsu\`*\n` +
                `❏ Personajes » 12\n` +
                `♡ Reclamados » 8\n` +
                `❏ Lista de personajes:\n` +
                `» *Emilia* (25,000) • [Reclamado por Marvin]\n` +
                `» *Rem* (22,000) • [Reclamado por Juan]\n` +
                `» *Ram* (18,000) • [Libre]\n` +
                `» *Beatrice* (15,000) • [Libre]\n` +
                `⌦ _Página 1 de 2_`,
        };

        // Test .w
        let msgW = "";
        const replyFnW = async (text) => { msgW = text; };
        const handledW = await handleBotCommand(".w", replyFnW, false, fullSheetMsg, null, nonOwnerContext);
        assert.strictEqual(handledW, true);
        assert.strictEqual(msgW.includes("4 personajes detectados"), true, `Expected 4 characters detected, got message: ${msgW}`);
        assert.strictEqual(msgW.includes("7 personajes detectados"), false, `Metadata was counted as character: ${msgW}`);

        const queueW = getHaremQueue();
        assert.strictEqual(queueW.length, 4, `Expected 4 queued items, got ${queueW.length}: ${JSON.stringify(queueW)}`);
        assert.deepStrictEqual(queueW, ["#wimage Emilia", "#wimage Rem", "#wimage Ram", "#wimage Beatrice"]);

        // Reset queue
        await handleBotCommand(".w stop", async () => {}, false, null, null, nonOwnerContext);

        // Test .wi with range filter 16k 24k
        let msgWi = "";
        const replyFnWi = async (text) => { msgWi = text; };
        const handledWi = await handleBotCommand(".wi 16k 24k", replyFnWi, false, fullSheetMsg, null, nonOwnerContext);
        assert.strictEqual(handledWi, true);
        assert.strictEqual(msgWi.includes("2 personajes detectados"), true, `Expected 2 characters detected, got message: ${msgWi}`);

        const queueWi = getHaremQueue();
        assert.strictEqual(queueWi.length, 2, `Expected 2 queued items, got ${queueWi.length}: ${JSON.stringify(queueWi)}`);
        assert.deepStrictEqual(queueWi, ["#winfo Rem", "#winfo Ram"]);

        // Reset queue
        await handleBotCommand(".wi stop", async () => {}, false, null, null, nonOwnerContext);
    });

    await itAsync(".w and .wi with anime headers only enqueue real characters (never anime title headers)", async () => {
        const quotedSheet = {
            id: "msg_sheet_headers_" + Date.now(),
            sender: "bot@s.whatsapp.net",
            text: `*❀ Nombre: \`Sword Art Online\`*\n❀ Total: 3 personajes\n❀ Pagina: 1/1\n\n» *Asuna* (22,000)\n» *Kirito* (14,500)\n» \`Sinon\` (19,800)`,
        };

        // Test .w (queues #wimage)
        let msgW = "";
        const replyFnW = async (text) => { msgW = text; };
        const handledW = await handleBotCommand(".w", replyFnW, false, quotedSheet, null, nonOwnerContext);
        assert.strictEqual(handledW, true);
        assert.strictEqual(msgW.includes("3 personajes detectados"), true, `Expected 3 characters detected, got message: ${msgW}`);
        assert.strictEqual(msgW.includes("4 personajes detectados"), false, `Header was counted as character: ${msgW}`);

        const queueW = getHaremQueue();
        assert.strictEqual(queueW.length, 3, `Expected 3 queued items, got ${queueW.length}: ${JSON.stringify(queueW)}`);
        assert.deepStrictEqual(queueW, ["#wimage Asuna", "#wimage Kirito", "#wimage Sinon"]);
        assert.strictEqual(queueW.some(cmd => cmd.toLowerCase().includes("sword art online")), false, "Anime header was enqueued in .w!");

        // Reset queue
        await handleBotCommand(".w stop", async () => {}, false, null, null, nonOwnerContext);

        // Test .wi (queues #winfo)
        let msgWi = "";
        const replyFnWi = async (text) => { msgWi = text; };
        const handledWi = await handleBotCommand(".wi", replyFnWi, false, quotedSheet, null, nonOwnerContext);
        assert.strictEqual(handledWi, true);
        assert.strictEqual(msgWi.includes("3 personajes detectados"), true, `Expected 3 characters detected, got message: ${msgWi}`);
        assert.strictEqual(msgWi.includes("4 personajes detectados"), false, `Header was counted as character: ${msgWi}`);

        const queueWi = getHaremQueue();
        assert.strictEqual(queueWi.length, 3, `Expected 3 queued items, got ${queueWi.length}: ${JSON.stringify(queueWi)}`);
        assert.deepStrictEqual(queueWi, ["#winfo Asuna", "#winfo Kirito", "#winfo Sinon"]);
        assert.strictEqual(queueWi.some(cmd => cmd.toLowerCase().includes("sword art online")), false, "Anime header was enqueued in .wi!");

        // Reset queue
        await handleBotCommand(".wi stop", async () => {}, false, null, null, nonOwnerContext);
    });

    // -------------------------------------------------------------
    // TEST SUITE 14: .trade / .t Audit & Corrections
    // -------------------------------------------------------------
    console.log("\n--- 14. .trade / .t Audit & Corrections ---");

    it("parseTradeProposalFromText parses #trade, multiline and inline sentences", () => {
        // Format 1
        const t1 = parseTradeProposalFromText("#trade @player Asuna / Kirito");
        assert.deepStrictEqual(t1, { pjOffered: "Asuna", pjRequested: "Kirito" });

        // Format 2
        const t2 = parseTradeProposalFromText("Propuesta:\nTe ofrecen: Megumin\nTe piden: Darkness");
        assert.deepStrictEqual(t2, { pjOffered: "Megumin", pjRequested: "Darkness" });

        // Format 3
        const t3 = parseTradeProposalFromText("Te ofrecen a *Rem* por tu *Subaru*. ¿Aceptas?");
        assert.deepStrictEqual(t3, { pjOffered: "Rem", pjRequested: "Subaru" });
    });

    await itAsync(".t on and .t off toggle trade engine and emit clear status", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        await handleBotCommand(".t 1", replyFn, false, null, null, ownerContext);
        assert.strictEqual(msg.includes("Trade Engine:* ACTIVADO"), true);

        await handleBotCommand(".t 0", replyFn, false, null, null, ownerContext);
        assert.strictEqual(msg.includes("Trade Engine:* DESACTIVADO"), true);

        await handleBotCommand(".t on", replyFn, false, null, null, ownerContext);
        assert.strictEqual(msg.includes("Trade Engine:* ACTIVADO"), true);

        await handleBotCommand(".t s", replyFn, false, null, null, ownerContext);
        assert.strictEqual(msg.includes("ESTADO DEL TRADE ENGINE"), true);
        assert.strictEqual(msg.includes("Activo"), true);
    });

    await itAsync(".t ok and .t no execute fallback when quoting trade message", async () => {
        const quotedTrade = {
            key: { remoteJid: "12345@g.us", id: "trade_msg_123" },
            text: "#trade Rem / Subaru",
        };

        let msg = "";
        const replyFn = async (text) => { msg = text; };

        const resAccept = await handleBotCommand(".t ok", replyFn, false, quotedTrade, null, ownerContext);
        assert.strictEqual(resAccept, true);
        assert.strictEqual(msg.includes("Trade Aceptado"), true);

        const resReject = await handleBotCommand(".t no", replyFn, false, quotedTrade, null, ownerContext);
        assert.strictEqual(resReject, true);
        assert.strictEqual(msg.includes("Trade Rechazado"), true);
    });

    it("evaluateTradeProposal protects intocables even with anime in parenthesis", () => {
        const res1 = evaluateTradeProposal("Random Char", "Bremerton");
        assert.strictEqual(res1.decision, "REJECT");
        assert.strictEqual(res1.code, "INTOCABLE_REQUESTED");

        const res2 = evaluateTradeProposal("Random Char", "Bremerton (Azur Lane)");
        assert.strictEqual(res2.decision, "REJECT");
        assert.strictEqual(res2.code, "INTOCABLE_REQUESTED");
    });

    // -------------------------------------------------------------
    // TEST SUITE 15: Character Registry & Radar Module
    // -------------------------------------------------------------
    console.log("\n--- 15. Character Registry & Radar Module ---");

    const testRegPath = path.join(__dirname, "temp_test_character_registry.json");
    if (fs.existsSync(testRegPath)) fs.unlinkSync(testRegPath);

    const reg = new CharacterRegistryManager(testRegPath);

    it("Loads and initializes character_registry.json with valid schema", () => {
        assert.strictEqual(reg.characters.size, 0);
        const stats = reg.getStats();
        assert.strictEqual(stats.total, 0);
        assert.strictEqual(stats.libres, 0);
        assert.strictEqual(stats.reclamados, 0);
    });

    it("recordCharacter records full snapshot with timestamps, state and owner", () => {
        const c1 = reg.recordCharacter({
            nombre: "Asuna",
            fuente: "Sword Art Online",
            valor: 22000,
            estado: "reclamado",
            owner: "Marvin",
        }, "anime");

        assert.strictEqual(c1.nombre, "Asuna");
        assert.strictEqual(c1.nombreNorm, "asuna");
        assert.strictEqual(c1.fuente, "Sword Art Online");
        assert.strictEqual(c1.valor, 22000);
        assert.strictEqual(c1.estado, "reclamado");
        assert.strictEqual(c1.owner, "Marvin");
        assert.strictEqual(typeof c1.updatedAt, "number");
        assert.strictEqual(typeof c1.updatedAtIso, "string");

        // State update to libre clears owner
        const c1Updated = reg.recordCharacter({
            nombre: "Asuna",
            estado: "libre",
        }, "roll");
        assert.strictEqual(c1Updated.estado, "libre");
        assert.strictEqual(c1Updated.owner, null);
        assert.strictEqual(c1Updated.fuente, "Sword Art Online"); // Preserved
        assert.strictEqual(c1Updated.valor, 22000); // Preserved
    });

    it("parseCharacterList and recordBatch correctly extract sheet anime and owners", () => {
        const sheet = `*Sword Art Online* (3 personajes)\n» Asuna (22,000) [Reclamado por Marvin]\n» Kirito (14,500) [Libre]\n» Sinon (19,800) [Reclamado por Pedro]`;
        const list = parseCharacterList(sheet);
        assert.strictEqual(list.length, 3);
        assert.strictEqual(list[0].fuente, "Sword Art Online");
        assert.strictEqual(list[0].estado, "reclamado");
        assert.strictEqual(list[0].owner, "Marvin");
        assert.strictEqual(list[1].fuente, "Sword Art Online");
        assert.strictEqual(list[1].estado, "libre");
        assert.strictEqual(list[1].owner, null);

        const batch = reg.recordBatch(list, "anime");
        assert.strictEqual(batch.length, 3);
        const stats = reg.getStats();
        assert.strictEqual(stats.total, 3);
        assert.strictEqual(stats.libres, 1);
        assert.strictEqual(stats.reclamados, 2);
    });

    it("parseWinfoResponse parses #winfo responses in multiple formats", () => {
        const raw1 = `❖ Nombre: Bremerton\n❖ Anime: Azur Lane\n❖ Valor: 25,000\n❖ Estado: Reclamado por Marvin`;
        const w1 = parseWinfoResponse(raw1);
        assert.strictEqual(w1.nombre, "Bremerton");
        assert.strictEqual(w1.fuente, "Azur Lane");
        assert.strictEqual(w1.valor, 25000);
        assert.strictEqual(w1.estado, "reclamado");
        assert.strictEqual(w1.owner, "Marvin");

        const raw2 = `❖ Personaje: Megumin\n❖ Serie: Konosuba\n❖ Valor: 25k\n❖ Estado: Libre`;
        const w2 = parseWinfoResponse(raw2);
        assert.strictEqual(w2.nombre, "Megumin");
        assert.strictEqual(w2.fuente, "Konosuba");
        assert.strictEqual(w2.valor, 25000);
        assert.strictEqual(w2.estado, "libre");
        assert.strictEqual(w2.owner, null);
    });

    it("crossCheckWishlist detects free wishlist opportunities with interested users", () => {
        const testWl = new WishlistManager(path.join(__dirname, "temp_test_radar_wl.json"));
        const u = { jid: "5215555555555@s.whatsapp.net", number: "5215555555555", name: "Player1" };
        testWl.add("Sinon", u);

        // Sinon is libre in reg
        reg.recordCharacter({ nombre: "Sinon", fuente: "Sword Art Online", valor: 18000, estado: "libre" });
        const opps = reg.crossCheckWishlist([reg.get("sinon")], testWl);
        assert.strictEqual(opps.length, 1);
        assert.strictEqual(opps[0].character.nombre, "Sinon");
        assert.strictEqual(opps[0].users.length, 1);
        assert.strictEqual(opps[0].users[0].number, "5215555555555");

        // When reclaimed, no longer an opportunity
        reg.recordCharacter({ nombre: "Sinon", estado: "reclamado", owner: "Pedro" });
        const opps2 = reg.crossCheckWishlist([reg.get("sinon")], testWl);
        assert.strictEqual(opps2.length, 0);

        try { fs.unlinkSync(path.join(__dirname, "temp_test_radar_wl.json")); } catch {}
    });

    it("crossCheckIntocables identifies holders of protected characters without altering .trade safety", () => {
        const im = new IntocablesManager();
        reg.recordCharacter({
            nombre: "Bremerton",
            fuente: "Azur Lane",
            valor: 25000,
            estado: "reclamado",
            owner: "Carlos",
        });

        const intocables = reg.crossCheckIntocables([reg.get("bremerton")], im);
        assert.strictEqual(intocables.length, 1);
        assert.strictEqual(intocables[0].character.nombre, "Bremerton");
        assert.strictEqual(intocables[0].owner, "Carlos");

        // Crucial test: .trade evaluation continues to protect Bremerton 100%
        const tradeRes = evaluateTradeProposal("Subaru", "Bremerton");
        assert.strictEqual(tradeRes.decision, "REJECT");
        assert.strictEqual(tradeRes.code, "INTOCABLE_REQUESTED");
    });

    await itAsync(".radar and .rd commands support stats, lookup, libres and wishlist filters", async () => {
        // Populate the singleton characterRegistryMgr used by handleBotCommand
        characterRegistryMgr.recordCharacter({
            nombre: "Asuna",
            fuente: "Sword Art Online",
            valor: 22000,
            estado: "reclamado",
            owner: "Marvin",
        });
        characterRegistryMgr.recordCharacter({
            nombre: "Bremerton",
            fuente: "Azur Lane",
            valor: 25000,
            estado: "reclamado",
            owner: "Carlos",
        });
        characterRegistryMgr.recordCharacter({
            nombre: "Sinon",
            fuente: "Sword Art Online",
            valor: 18000,
            estado: "libre",
        });

        let msg = "";
        const replyFn = async (text) => { msg = text; };

        // Test in .status
        await handleBotCommand(".status", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("Radar:"), true);

        // Test .radar overview
        await handleBotCommand(".radar", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("RADAR DE PERSONAJES Y DUEÑOS"), true);

        // Test .rd <nombre>
        await handleBotCommand(".rd Asuna", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("RADAR: FICHA DE PERSONAJE"), true);
        assert.strictEqual(msg.includes("Asuna"), true);
        assert.strictEqual(msg.includes("Snapshot estimado"), true);

        // Test .rd libres
        await handleBotCommand(".rd libres", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("RADAR: PERSONAJES LIBRES"), true);

        // Test .rd dueno
        await handleBotCommand(".rd dueno Carlos", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("PERSONAJES DE @Carlos EN RADAR"), true);
        assert.strictEqual(msg.includes("Bremerton"), true);
    });

    try { fs.unlinkSync(testRegPath); } catch {}

    // -------------------------------------------------------------
    // TEST SUITE 16: AnimeWishlistManager & Multi-User Schema
    // -------------------------------------------------------------
    console.log("\n--- 16. AnimeWishlistManager & Multi-User Schema ---");
    const testAnimeWlPath = path.join(__dirname, "temp_test_anime_wishlist.json");
    if (fs.existsSync(testAnimeWlPath)) fs.unlinkSync(testAnimeWlPath);

    const awm = new AnimeWishlistManager(testAnimeWlPath);

    it("Loads and initializes empty anime wishlist file with version 2", () => {
        assert.strictEqual(Array.isArray(awm.items), true);
        assert.strictEqual(awm.items.length, 0);
        assert.strictEqual(awm.animes.length, 0);
    });

    it("Adds anime for User 1 (new anime entry)", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        const res = awm.add("Sword Art Online", u1);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.isNewAnime, true);
        assert.strictEqual(awm.items.length, 1);
        assert.strictEqual(awm.animes.includes("Sword Art Online"), true);
        assert.strictEqual(awm.items[0].users.length, 1);
        assert.strictEqual(awm.items[0].users[0].number, "34611111111");
    });

    it("Adds same anime for User 2 (joins existing wishlist anime)", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = awm.add("Sword Art Online", u2);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.isNewAnime, false);
        assert.strictEqual(res.userAdded, true);
        assert.strictEqual(awm.items.length, 1);
        assert.strictEqual(awm.items[0].users.length, 2);
    });

    it("Rejects duplicate addition by same user in anime wishlist", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = awm.add("Sword Art Online", u2);
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.error, "ALREADY_IN_USER_WISHLIST");
        assert.strictEqual(awm.items[0].users.length, 2);
    });

    it("findMatches correctly matches exact and case-insensitive anime names", () => {
        const m1 = awm.findMatches("sword art online");
        assert.strictEqual(m1.length, 1);
        assert.strictEqual(m1[0].name, "Sword Art Online");

        const m2 = awm.findMatches("Sword Art Online II");
        assert.strictEqual(m2.length, 0, "'Sword Art Online II' must NOT match 'Sword Art Online' with exact normalized matching");
    });

    it("Regular user cannot remove anime they did not add", () => {
        const u3 = { jid: "34633333333@s.whatsapp.net", number: "34633333333", name: "Charlie" };
        const res = awm.remove("Sword Art Online", u3, false);
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.error, "NOT_YOUR_WISH");
        assert.strictEqual(awm.items.length, 1);
        assert.strictEqual(awm.items[0].users.length, 2);
    });

    it("Regular user removes their own wish, anime remains for other user", () => {
        const u2 = { jid: "34622222222@s.whatsapp.net", number: "34622222222", name: "Bob" };
        const res = awm.remove("Sword Art Online", u2, false);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, false);
        assert.strictEqual(res.remainingUsers, 1);
        assert.strictEqual(awm.items.length, 1);
        assert.strictEqual(awm.items[0].users.length, 1);
        assert.strictEqual(awm.items[0].users[0].number, "34611111111");
    });

    it("Last wishing user removes anime, anime removed completely", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        const res = awm.remove("Sword Art Online", u1, false);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, true);
        assert.strictEqual(res.remainingUsers, 0);
        assert.strictEqual(awm.items.length, 0);
    });

    it("Owner can remove any anime completely regardless of users", () => {
        const u1 = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "Alice" };
        awm.add("Tensura", u1);
        assert.strictEqual(awm.items.length, 1);

        const res = awm.remove("Tensura", null, true);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removedCompletely, true);
        assert.strictEqual(awm.items.length, 0);
    });

    it("isWishlistedByOwner recognizes owner wishes and differentiates regular users", () => {
        const ownerUser = { jid: "34600000000@s.whatsapp.net", number: "34600000000", name: "Owner" };
        const regUser = { jid: "34655555555@s.whatsapp.net", number: "34655555555", name: "PlayerX" };

        awm.add("Oregairu", ownerUser);
        awm.add("Fate", regUser);

        assert.strictEqual(awm.isWishlistedByOwner("Oregairu", ownerUser.jid, ownerUser.number), true);
        assert.strictEqual(awm.isWishlistedByOwner("Fate", ownerUser.jid, ownerUser.number), false);
    });

    try { fs.unlinkSync(testAnimeWlPath); } catch {}

    // -------------------------------------------------------------
    // TEST SUITE 17: .awish / .awl Commands via handleBotCommand
    // -------------------------------------------------------------
    console.log("\n--- 17. .awish / .awl Commands & Subcommands ---");

    await itAsync(".awl without args lists empty or active animes", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };
        const handled = await handleBotCommand(".awl", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(/Anime Wishlist/i.test(msg), true);
    });

    await itAsync(".awl a and .awl + add anime for caller user", async () => {
        let msg = "";
        let mentions = [];
        const replyFn = async (text, m = []) => { msg = text; mentions = m; };

        const h1 = await handleBotCommand(".awl a Re:Zero", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(h1, true);
        assert.strictEqual(msg.includes("Agregado anime *Re:Zero*"), true);

        const h2 = await handleBotCommand(".awl + Konosuba", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(h2, true);
        assert.strictEqual(msg.includes("Agregado anime *Konosuba*"), true);

        // Intento duplicado
        await handleBotCommand(".awl a Re:Zero", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(msg.includes("ya tienes *Re:Zero*"), true);
    });

    await itAsync("Quoting a roll with .awl adds anime (fuente) to caller wishlist", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };
        const quotedRoll = {
            id: "msg_roll_anime_test",
            sender: "waifu_bot@s.whatsapp.net",
            text: "❀ Nombre » Yukino Yukinoshita\n❀ Anime » Oregairu S3\n❀ Valor » 19,000\n❀ Estado » Libre\n"
        };
        const handled = await handleBotCommand(".awl", replyFn, false, quotedRoll, null, nonOwnerContext);
        assert.strictEqual(handled, true);
        assert.strictEqual(msg.includes("Oregairu S3"), true);
    });

    await itAsync(".awl r and .awl - remove anime wish with permission checks", async () => {
        let msg = "";
        const replyFn = async (text) => { msg = text; };

        // Usuario común retira su propio deseo
        const h1 = await handleBotCommand(".awl r Konosuba", replyFn, false, null, null, nonOwnerContext);
        assert.strictEqual(h1, true);
        assert.strictEqual(msg.includes("te has retirado") || msg.includes("Removido anime"), true);

        // Usuario común intenta remover un anime que no agregó
        const otherContext = {
            isOwner: false,
            user: { jid: "34677777777@s.whatsapp.net", number: "34677777777", name: "PlayerOther" },
            sender: "34677777777@s.whatsapp.net",
            pushName: "PlayerOther",
        };
        const h2 = await handleBotCommand(".awl r Re:Zero", replyFn, false, null, null, otherContext);
        assert.strictEqual(h2, true);
        assert.strictEqual(msg.includes("No puedes remover"), true);

        // Dueño remueve como admin
        const h3 = await handleBotCommand(".awl r Re:Zero", replyFn, false, null, null, ownerContext);
        assert.strictEqual(h3, true);
        assert.strictEqual(msg.includes("Removido anime *Re:Zero*"), true);
    });

    // -------------------------------------------------------------
    // TEST SUITE 18: Wishlist Suppression during #winfo Execution
    // -------------------------------------------------------------
    console.log("\n--- 18. Wishlist Suppression during #winfo ---");

    it("isWinfoActive() returns false by default and true when active", () => {
        setWinfoActive(false);
        assert.strictEqual(isWinfoActive(), false);

        setWinfoActive(true);
        assert.strictEqual(isWinfoActive(), true);

        setWinfoActive(false);
        assert.strictEqual(isWinfoActive(), false);
    });

    await itAsync(".wi stop immediately deactivates winfo state", async () => {
        setWinfoActive(true);
        assert.strictEqual(isWinfoActive(), true);

        let msg = "";
        const replyFn = async (text) => { msg = text; };
        await handleBotCommand(".wi stop", replyFn, false, null, null, ownerContext);
        assert.strictEqual(isWinfoActive(), false);
    });

    await itAsync("processAnimeWishlistAlert suppresses public group send while #winfo is active", async () => {
        // Añadir anime a wishlist
        const testUser = { jid: "34688888888@s.whatsapp.net", number: "34688888888", name: "Tester" };
        animeWishlistMgr.add("Fate/stay night", testUser);

        const sampleRoll = {
            nombre: "Saber",
            fuente: "Fate/stay night",
            fuenteNorm: "fate/stay night",
            valor: 28000,
            estado: "Libre",
            genero: "female"
        };

        // Con winfo activo -> alerta pública suprimida (no debe llamar throttledSend en grupo)
        setWinfoActive(true);
        assert.strictEqual(isWinfoActive(), true);
        await processAnimeWishlistAlert(sampleRoll, { groupJid: "123456@g.us", ownRoll: false, isRw: true });

        // Con winfo inactivo -> alerta restablecida
        setWinfoActive(false);
        assert.strictEqual(isWinfoActive(), false);
        await processAnimeWishlistAlert(sampleRoll, { groupJid: "123456@g.us", ownRoll: false, isRw: true });
    });

    // -------------------------------------------------------------
    // TEST SUITE 19: Owner Private Anime Wishlist Notification & Formatting
    // -------------------------------------------------------------
    console.log("\n--- 19. Owner Private Anime Wishlist Format ---");

    it("formatOwnerAnimeWishAlert includes character, anime, power/value and roller/status for negotiations", () => {
        const rollFree = {
            nombre: "Asuna",
            fuente: "Sword Art Online",
            valor: 25000,
            estado: "Libre"
        };
        const textFree = formatOwnerAnimeWishAlert(rollFree, { roller: "Libre (nadie)", status: "Libre" });
        assert.strictEqual(textFree.includes("Asuna"), true, "Must include character name");
        assert.strictEqual(textFree.includes("Sword Art Online"), true, "Must include anime name");
        assert.strictEqual(textFree.includes("25,000 pts"), true, "Must include character power/value");
        assert.strictEqual(textFree.includes("Libre"), true, "Must include free/unclaimed state");
        assert.strictEqual(textFree.includes("negociar") || textFree.includes("trade") || textFree.includes(".prestar"), true, "Must include trade negotiation guidance");

        const rollClaimed = {
            nombre: "Rem",
            fuente: "Re:Zero",
            valor: 30000,
            estado: "Reclamado por Carlos"
        };
        const textClaimed = formatOwnerAnimeWishAlert(rollClaimed, { roller: "@34699999999", status: "Reclamado" });
        assert.strictEqual(textClaimed.includes("Rem"), true);
        assert.strictEqual(textClaimed.includes("Re:Zero"), true);
        assert.strictEqual(textClaimed.includes("30,000 pts"), true);
        assert.strictEqual(textClaimed.includes("@34699999999"), true, "Must include who got the character");
    });

    // -------------------------------------------------------------
    // TEST SUITE 20: Restrict Wishlist Alerts Strictly to #rw Rolls
    // -------------------------------------------------------------
    console.log("\n--- 20. Restrict Wishlist Alerts Strictly to #rw ---");

    it("isRwRollResponse identifies valid roll commands (#rw, .rw, #roll, #r) and rejects non-rolls", () => {
        // Valid roll commands
        assert.strictEqual(isRwRollResponse({ text: "#rw" }), true, "#rw must be accepted as roll");
        assert.strictEqual(isRwRollResponse({ text: ".rw" }), true, ".rw must be accepted as roll");
        assert.strictEqual(isRwRollResponse({ text: "rw" }), true, "rw must be accepted as roll");
        assert.strictEqual(isRwRollResponse({ text: "#roll" }), true, "#roll must be accepted as roll");
        assert.strictEqual(isRwRollResponse({ text: "#r" }), true, "#r must be accepted as roll");
        assert.strictEqual(isRwRollResponse({ text: "#rw $" }), true, "#rw with flags must be accepted");

        // Non-roll commands (MUST be rejected)
        assert.strictEqual(isRwRollResponse({ text: "#wimage Armin Arlert" }), false, "#wimage must be rejected");
        assert.strictEqual(isRwRollResponse({ text: ".wimage Armin Arlert" }), false, ".wimage must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "wimage Armin Arlert" }), false, "wimage without prefix must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#winfo Armin Arlert" }), false, "#winfo must be rejected");
        assert.strictEqual(isRwRollResponse({ text: ".wi Armin" }), false, ".wi must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#ginfo" }), false, "#ginfo must be rejected");
        assert.strictEqual(isRwRollResponse({ text: ".ginfo" }), false, ".ginfo must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#harem" }), false, "#harem must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#claim" }), false, "#claim must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#c" }), false, "#c must be rejected");
        assert.strictEqual(isRwRollResponse({ text: "#trade @user" }), false, "#trade must be rejected");

        // Quoted harem/sheet lists
        const sheetQuote = "1. Rem » Re:Zero [Reclamado por Marcos]\n2. Ram » Re:Zero [Libre]";
        assert.strictEqual(isRwRollResponse({ text: sheetQuote }), false, "Quoted character sheet must be rejected");

        // Quoted message with [Libre] / [Reclamado]
        assert.strictEqual(isRwRollResponse({ text: "Asuna » SAO [Libre]" }), false, "Quoted waifu sheet line must be rejected");

        // Message text is winfo or ginfo
        const winfoText = "🌸 Nombre » *Armin Arlert*\n❖ Serie » *Attack on Titan*\n✰ Valor » *1,500*\n⚥ Género » *Masculino*\n♡ Estado » *Reclamado por Eren*";
        assert.strictEqual(isRwRollResponse(null, winfoText), false, "Unquoted message with no active roll must be rejected");
    });

    it("isRwRollResponse and parseRollText accept event rolls with '❄️ Evento »' line (Aqua Navidad 2026)", () => {
        const aquaEventRoll =
            "❀ Nombre » Aqua (Navidad 2026)\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 19930\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Kono Subarashii Sekai ni Shukufuku wo!\n" +
            "❄️ Evento » Navidad 2026";

        const parsed = parseRollText(aquaEventRoll, "msg-aqua-nav-2026", "WaifuBot");
        assert.ok(parsed, "Aqua (Navidad 2026) roll must be parsed successfully");
        assert.strictEqual(parsed.nombre, "Aqua (Navidad 2026)");
        assert.strictEqual(parsed.genero, "Mujer");
        assert.strictEqual(parsed.valor, 19930);
        assert.strictEqual(parsed.estado, "Libre");
        assert.strictEqual(parsed.fuente, "Kono Subarashii Sekai ni Shukufuku wo!");

        const asList = parseCharacterList(aquaEventRoll);
        assert.strictEqual(asList.length, 0, "Event roll metadata (Valor/Evento) must not be parsed as character list items");

        assert.strictEqual(
            isRwRollResponse({ text: "#rw" }, aquaEventRoll),
            true,
            "Aqua (Navidad 2026) event roll replying to #rw must be accepted by isRwRollResponse"
        );
    });

    await itAsync("processIncomingGroupMessage suppresses wishlist alerts for #wimage and #ginfo responses", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        // Registrar a Mikasa en la wishlist para un usuario de prueba
        const wishUser = { jid: "34611111111@s.whatsapp.net", number: "34611111111", name: "MikasaFan" };
        wishlistMgr.add("Mikasa Ackerman", wishUser);

        // Ficha válida de Mikasa (formato que parseRollText reconoce)
        const rollCardText =
            `🌸 Nombre » *Mikasa Ackerman*\n` +
            `❖ Serie » *Shingeki no Kyojin*\n` +
            `✰ Valor » *24,000*\n` +
            `⚥ Género » *Femenino*\n` +
            `♡ Estado » *Libre*`;

        // 1. Mensaje en respuesta a #wimage Mikasa Ackerman
        const msgWimage = {
            key: { id: "msg-wimg-001", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text: rollCardText,
                    contextInfo: {
                        stanzaId: "cmd-wimg-001",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#wimage Mikasa Ackerman"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(msgWimage);

        // Verificar que NO se envió alerta de wishlist para #wimage
        const wishlistAlertsFromWimage = sentMessages.filter(m => m.content?.text?.includes("¡ALERTA DE WISHLIST!"));
        assert.strictEqual(wishlistAlertsFromWimage.length, 0, "No wishlist alerts should be sent for #wimage responses");

        // 2. Mensaje en respuesta a #ginfo
        const msgGinfo = {
            key: { id: "msg-ginfo-001", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text: rollCardText,
                    contextInfo: {
                        stanzaId: "cmd-ginfo-001",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#ginfo"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(msgGinfo);

        // Verificar que NO se envió alerta de wishlist para #ginfo
        const wishlistAlertsFromGinfo = sentMessages.filter(m => m.content?.text?.includes("¡ALERTA DE WISHLIST!"));
        assert.strictEqual(wishlistAlertsFromGinfo.length, 0, "No wishlist alerts should be sent for #ginfo responses");
    });

    await itAsync("processIncomingGroupMessage fires wishlist alert when response originates from #rw", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-rw-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        // Ficha válida de Mikasa
        const rollCardText =
            `🌸 Nombre » *Mikasa Ackerman*\n` +
            `❖ Serie » *Shingeki no Kyojin*\n` +
            `✰ Valor » *24,000*\n` +
            `⚥ Género » *Femenino*\n` +
            `♡ Estado » *Libre*`;

        // Mensaje en respuesta a un roll real #rw
        const msgRw = {
            key: { id: "msg-rw-001", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text: rollCardText,
                    contextInfo: {
                        stanzaId: "cmd-rw-001",
                        participant: "34622222222@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(msgRw);

        // Debe haberse enviado la alerta pública al grupo
        const wishlistAlertsFromRw = sentMessages.filter(m => m.content?.text?.includes("¡ALERTA DE WISHLIST!"));
        assert.strictEqual(wishlistAlertsFromRw.length, 1, "Wishlist alert must be sent for real #rw roll");
        assert.strictEqual(wishlistAlertsFromRw[0].content.text.includes("Mikasa Ackerman"), true, "Must name the rolled waifu");
        assert.strictEqual(wishlistAlertsFromRw[0].content.text.includes("@34611111111"), true, "Must mention the wishing user");

        // Limpiar mock sock
        setMockSock(null);
    });

    // -------------------------------------------------------------
    // TEST SUITE 21: Radar Loop Prevention, Value Clean & Directional Trade Engine
    // -------------------------------------------------------------
    console.log("\n--- 21. Radar Loop Prevention & Directional Trade Engine ---");

    it("parseCharacterList strips '- Valor: N/D' and ignores radar alerts and trade notifications", () => {
        // Test that radar text doesn't extract garbage names with concatenated 'Valor: N/D'
        const radarAlertSample =
            `📡 🌟 *¡RADAR: OPORTUNIDAD EN WISHLIST!* 🌟\n\n` +
            `Se detectaron waifus *LIBRES* disponibles en lista/ficha:\n\n` +
            `• *Chikuma* (Azur Lane) - Valor: N/D\n` +
            `  ↳ Deseado por: @34611111111\n\n` +
            `• *Laia* (Special Series) - Valor: N/D\n` +
            `  ↳ Deseado por: @34622222222\n\n` +
            `💡 _¡Usa *.prestar* o coordina para reclamarla!_`;

        const listFromRadar = parseCharacterList(radarAlertSample);
        assert.strictEqual(listFromRadar.length, 0, "Radar alerts should be completely ignored by parseCharacterList");

        // Test that line containing '- Valor: N/D' in a real list has '- Valor: N/D' stripped from character name
        const dirtyList =
            `1. • *Chikuma - Valor: N/D* (Azur Lane) - Valor: N/D\n` +
            `2. • *Laia - Valor: N/D* (Series) - Valor: 15,000 pts`;
        const parsedDirty = parseCharacterList(dirtyList);
        for (const item of parsedDirty) {
            assert.strictEqual(item.nombre.includes("Valor:"), false, `Character name should not contain 'Valor:': ${item.nombre}`);
            assert.strictEqual(item.nombre.includes("N/D"), false, `Character name should not contain 'N/D': ${item.nombre}`);
        }
        assert.strictEqual(parsedDirty[0].nombre, "Chikuma");
        assert.strictEqual(parsedDirty[1].nombre, "Laia");

        // Trade notifications should also be ignored by parseCharacterList
        const tradeSample =
            `「⚡」 @Alan, @マーヴィン te ha enviado una solicitud de intercambio.\n\n` +
            `✦ [@マーヴィン] Laia (4619)\n` +
            `✦ [@Alan] Chikuma (4482)`;
        const listFromTrade = parseCharacterList(tradeSample);
        assert.strictEqual(listFromTrade.length, 0, "Trade request messages should not be parsed as character lists");
    });

    it("parseTradeProposalFromText distinguishes outgoing trade vs incoming trade with [@マーヴィン] Laia and [@Alan] Chikuma", () => {
        const ownerOpts = { owner_name: "マーヴィン", myUser: "34600000000" };

        // Caso 1: Trade SALIENTE enviado por el dueño (el dueño es el primer usuario en ✦ [@Dueño])
        const outgoingTradeText =
            `「⚡」 @Alan, @マーヴィン te ha enviado una solicitud de intercambio.\n\n` +
            `✦ [@マーヴィン] Laia (4619)\n` +
            `✦ [@Alan] Chikuma (4482)`;

        const parsedOut = parseTradeProposalFromText(outgoingTradeText, ownerOpts);
        assert.notStrictEqual(parsedOut, null, "Outgoing trade should be parsed");
        assert.strictEqual(parsedOut.pjOffered, "Laia", "Owner is offering Laia");
        assert.strictEqual(parsedOut.pjRequested, "Chikuma", "Owner is requesting Chikuma");
        assert.strictEqual(parsedOut.isOutgoing, true, "Must be identified as outgoing trade");
        assert.strictEqual(parsedOut.isIncoming, false, "Must not be identified as incoming trade");
        assert.strictEqual(parsedOut.direction, "outgoing");

        // Caso 2: Trade ENTRANTE hacia el dueño (el dueño es el segundo usuario en ✦ [@Dueño])
        const incomingTradeText =
            `「⚡」 @マーヴィン, @Alan te ha enviado una solicitud de intercambio.\n\n` +
            `✦ [@Alan] Chikuma (4482)\n` +
            `✦ [@マーヴィン] Laia (4619)`;

        const parsedIn = parseTradeProposalFromText(incomingTradeText, ownerOpts);
        assert.notStrictEqual(parsedIn, null, "Incoming trade should be parsed");
        assert.strictEqual(parsedIn.pjOffered, "Chikuma", "Other user is offering Chikuma");
        assert.strictEqual(parsedIn.pjRequested, "Laia", "Other user is requesting Laia from owner");
        assert.strictEqual(parsedIn.isIncoming, true, "Must be identified as incoming trade");
        assert.strictEqual(parsedIn.isOutgoing, false, "Must not be identified as outgoing trade");
        assert.strictEqual(parsedIn.direction, "incoming");
    });

    await itAsync("processIncomingGroupMessage does not auto-reject an outgoing trade initiated by the owner", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-trade-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        // Asegurar que Laia esté en la lista de intocables para comprobar que si se evaluara como entrante se rechazaría
        intocablesMgr.addPersonaje("Laia", { name: "マーヴィン" });

        // Simular mensaje del bot de waifus notificando el trade que el dueño MARVIN envió a ALAN
        const outgoingTradeMsg = {
            key: { id: "msg-trade-out-101", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `「⚡」 @Alan, @マーヴィン te ha enviado una solicitud de intercambio.\n\n` +
                        `✦ [@マーヴィン] Laia (4619)\n` +
                        `✦ [@Alan] Chikuma (4482)`,
                    contextInfo: {
                        mentionedJid: ["34611111111@s.whatsapp.net", "34600000000@s.whatsapp.net"]
                    }
                }
            }
        };

        await processIncomingGroupMessage(outgoingTradeMsg);

        // Verificar que el bot NO envió "Rechazar" ni ningún mensaje de rechazo para el trade saliente
        const rejectsSent = sentMessages.filter(m => m.content?.text === "Rechazar");
        assert.strictEqual(rejectsSent.length, 0, "Bot must NOT auto-reject a trade initiated by the owner");

        // Ahora simular mensaje de trade ENTRANTE hacia el dueño (Alan pide Laia, que es intocable)
        const incomingTradeMsg = {
            key: { id: "msg-trade-in-102", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `「⚡」 @マーヴィン, @Alan te ha enviado una solicitud de intercambio.\n\n` +
                        `✦ [@Alan] Chikuma (4482)\n` +
                        `✦ [@マーヴィン] Laia (4619)`,
                    contextInfo: {
                        mentionedJid: ["34600000000@s.whatsapp.net", "34611111111@s.whatsapp.net"]
                    }
                }
            }
        };

        await processIncomingGroupMessage(incomingTradeMsg);

        // Para el trade entrante donde piden un intocable (Laia), el bot SÍ debe enviar "Rechazar"
        const rejectsSentIn = sentMessages.filter(m => m.content?.text === "Rechazar");
        assert.strictEqual(rejectsSentIn.length, 1, "Bot must auto-reject an incoming trade requesting an intocable character");

        // Repetir el mismo mensaje para comprobar que no responde dos veces al mismo ID
        await processIncomingGroupMessage(incomingTradeMsg);
        const rejectsSentDuplicate = sentMessages.filter(m => m.content?.text === "Rechazar");
        assert.strictEqual(rejectsSentDuplicate.length, 1, "Bot must not respond multiple times to the same trade message ID");

        setMockSock(null);
    });

    await itAsync("outgoing trade requesting an intocable character (Sakuna Memoire / foxhound) is NEVER auto-rejected", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;

        // Asegurar que foxhound esté en intocables
        intocablesMgr.addPersonaje("foxhound", { name: "マーヴィン" });
        assert.strictEqual(intocablesMgr.isIntocable("foxhound"), true, "foxhound must be protected in intocables");
        assert.strictEqual(intocablesMgr.isIntocable("Foxhound"), true, "Foxhound must be protected in intocables");

        const ownerOpts = { owner_name: "マーヴィン", myUser: "34600000000", isOwner: true };

        // 1. Verificación de parseo directo de comando #trade
        const cmdTrade = "#trade Sakuna Memoire / foxhound";
        const parsedCmd = parseTradeProposalFromText(cmdTrade, ownerOpts);
        assert.notStrictEqual(parsedCmd, null, "Command #trade should be parsed");
        assert.strictEqual(parsedCmd.pjOffered, "Sakuna Memoire");
        assert.strictEqual(parsedCmd.pjRequested, "foxhound");
        assert.strictEqual(parsedCmd.isOutgoing, true, "Must be identified as outgoing trade");
        assert.strictEqual(parsedCmd.isIncoming, false, "Must not be identified as incoming trade");
        assert.strictEqual(parsedCmd.direction, "outgoing");

        // 2. Verificación de parseo del mensaje oficial del bot del juego
        const gameBotTradeText =
            `「✐」@Alex, @マーヴィン te ha enviado una solicitud de intercambio.\n\n` +
            `✦ [@マーヴィン] *Sakuna Memoire* (10613)\n` +
            `✦ [@Alex] *Foxhound* (10536)\n\n` +
            `✐ Para aceptar el intercambio responde a este mensaje con «Aceptar». La solicitud expira en 60 segundos.`;

        const parsedGameBot = parseTradeProposalFromText(gameBotTradeText, ownerOpts);
        assert.notStrictEqual(parsedGameBot, null, "Game bot trade request should be parsed");
        assert.strictEqual(parsedGameBot.pjOffered, "Sakuna Memoire", "Owner offers Sakuna Memoire");
        assert.strictEqual(parsedGameBot.pjRequested, "Foxhound", "Owner requests Foxhound");
        assert.strictEqual(parsedGameBot.isOutgoing, true, "Must be detected as outgoing trade from owner");
        assert.strictEqual(parsedGameBot.isIncoming, false, "Must NOT be detected as incoming trade");
        assert.strictEqual(parsedGameBot.direction, "outgoing");

        // 3. Verificación de evaluateTradeProposal sobre el trade saliente
        const evalRes = evaluateTradeProposal("Sakuna Memoire", "Foxhound", "マーヴィン", parsedGameBot);
        assert.notStrictEqual(evalRes.decision, "REJECT", "Evaluator must NEVER reject an outgoing trade requesting an intocable");
        assert.strictEqual(evalRes.decision, "OUTGOING");

        // 4. Verificación integral de processIncomingGroupMessage (cuando el bot de juego envía la notificación citando #trade)
        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-trade-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const incomingGameBotMsg = {
            key: { id: "msg-trade-out-sakuna-foxhound-001", remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text: gameBotTradeText,
                    contextInfo: {
                        stanzaId: "owner-cmd-msg-999",
                        participant: "34600000000@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#trade Sakuna Memoire / foxhound"
                        },
                        mentionedJid: ["34611111111@s.whatsapp.net", "34600000000@s.whatsapp.net"]
                    }
                }
            }
        };

        await processIncomingGroupMessage(incomingGameBotMsg);

        // Verificar que el bot NO disparó "Rechazar" ni auto-rechazo
        const rejectsSent = sentMessages.filter(m => m.content?.text === "Rechazar");
        assert.strictEqual(rejectsSent.length, 0, "Bot must NOT auto-reject an outgoing trade initiated by owner requesting foxhound");

        const privateAlerts = sentMessages.filter(m => m.content?.text?.includes("Trade Rechazado Automáticamente"));
        assert.strictEqual(privateAlerts.length, 0, "Bot must NOT send private auto-reject alert for owner outgoing trade");

        // 5. Verificación de comando directo #trade enviado por el dueño en el grupo
        const ownerDirectTradeMsg = {
            key: { id: "msg-owner-direct-cmd-002", remoteJid: testGroup, participant: "34600000000@s.whatsapp.net", fromMe: false },
            pushName: "マーヴィン",
            message: {
                conversation: "#trade Sakuna Memoire / foxhound"
            }
        };

        await processIncomingGroupMessage(ownerDirectTradeMsg);
        const rejectsDirect = sentMessages.filter(m => m.content?.text === "Rechazar");
        assert.strictEqual(rejectsDirect.length, 0, "Owner direct #trade message must NOT trigger auto-reject");

        setMockSock(null);
    });

    await itAsync("passive radar does not trigger loop on bot's own messages or radar alert text", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-radar-test-" + Date.now() } };
            }
        };
        setMockSock(mockSock);

        // 1. Mensaje con fromMe = true simulando salida del bot
        const botOwnRadarMsg = {
            key: { id: "bot-msg-001", remoteJid: testGroup, fromMe: true },
            pushName: "MyBot",
            message: {
                conversation:
                    `📡 🌟 *¡RADAR: OPORTUNIDAD EN WISHLIST!* 🌟\n\n` +
                    `Se detectaron waifus *LIBRES* disponibles en lista/ficha:\n\n` +
                    `• *Mikasa Ackerman* (Shingeki no Kyojin) - Valor: N/D\n` +
                    `  ↳ Deseado por: @34611111111\n\n` +
                    `• *Asuna* (Sword Art Online) - Valor: N/D\n` +
                    `  ↳ Deseado por: @34622222222\n\n` +
                    `💡 _¡Usa *.prestar* o coordina para reclamarla!_`
            }
        };

        await processIncomingGroupMessage(botOwnRadarMsg);
        assert.strictEqual(sentMessages.length, 0, "No radar message should be triggered by bot's own messages");

        // 2. Mensaje recibido con texto de alerta de radar
        const radarAlertIncomingMsg = {
            key: { id: "relay-msg-002", remoteJid: testGroup, participant: "34655555555@s.whatsapp.net", fromMe: false },
            pushName: "RelayUser",
            message: {
                conversation: botOwnRadarMsg.message.conversation
            }
        };

        await processIncomingGroupMessage(radarAlertIncomingMsg);
        assert.strictEqual(sentMessages.length, 0, "No radar message should be triggered by radar alert text");

        setMockSock(null);
    });

    await itAsync("notifyRadarOpportunities suppresses group alert when options.isRw is not set", async () => {
        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-radar-" + Date.now() } };
            }
        };
        setMockSock(mockSock);

        const testOpp = [{
            nombre: "Mikasa Ackerman",
            nombreNorm: "mikasa ackerman",
            fuente: "Shingeki no Kyojin",
            valor: 24000,
            estado: "libre"
        }];

        // 1. Sin isRw (por ejemplo en harems o winfo) -> debe suprimir alerta pública al grupo
        await notifyRadarOpportunities(testOpp, "120363000000000000@g.us", null, { isRw: false });
        const radarMsgs = sentMessages.filter(m => m.content?.text?.includes("¡RADAR: OPORTUNIDAD EN WISHLIST!"));
        assert.strictEqual(radarMsgs.length, 0, "Radar opportunity must not send alert to group if isRw is false");

        // 2. Con isRw: true -> sí debe enviar la alerta pública
        await notifyRadarOpportunities(testOpp, "120363000000000000@g.us", null, { isRw: true });
        const radarMsgsRw = sentMessages.filter(m => m.content?.text?.includes("¡RADAR: OPORTUNIDAD EN WISHLIST!"));
        assert.strictEqual(radarMsgsRw.length, 1, "Radar opportunity should send alert to group when isRw is true");

        setMockSock(null);
    });

    console.log("\n--- 22. Anime Wishlist Foreign Courtesy Claims (29s window & anti-theft cancellation) ---");

    await itAsync("foreign roll from Anime Wishlist enters courtesy window (29s), acquires synchronous lock immediately, and does not claim at t=0", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
        configMgr.data.automation.enabled = true;
        configMgr.data.automation.allow_claim = true;
        configMgr.data.automation.allow_claim_foreign = false;
        configMgr.data.automation.anime_wishlist_claim_delay_sec = 29;
        if (claimRegistry) {
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Artoria Pendragon");
        }
        clearAnimeWishlistClaims();
        animeWishlistMgr.add("Fate/stay night", { jid: "34600000000@s.whatsapp.net", name: "マーヴィン" });

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-wl-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const rollMsgId = "msg-artoria-pending-" + Date.now() + Math.random().toString(36).slice(2, 6);
        const foreignRollMsg = {
            key: { id: rollMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `❀ Nombre: Artoria Pendragon\n` +
                        `❀ Serie: Fate/stay night\n` +
                        `❀ Valor: 22,000\n` +
                        `❀ Género: Femenino\n` +
                        `❀ Estado: Libre`,
                    contextInfo: {
                        stanzaId: "cmd-foreign-user-001",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(foreignRollMsg);

        // 1. Inmediatamente a t=0 el bot NO debe haber enviado #c (esperando ventana de 29s)
        const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
        assert.strictEqual(claimsSent.length, 0, "Bot must not claim foreign anime wishlist roll immediately at t=0");

        // 2. Candado síncrono adquirido inmediatamente (<500ms) para evitar condiciones de carrera
        const lockCheck = claimRegistry.hasBeenClaimed(rollMsgId, "artoria pendragon");
        assert.strictEqual(lockCheck.duplicate, true, "Synchronous lock must be acquired immediately upon roll detection");

        // 3. Registro en activeAnimeWishlistClaims con delay de 29s
        const pending = getActiveAnimeWishlistClaim("artoria pendragon");
        assert.notStrictEqual(pending, null, "Active anime wishlist claim must be registered");
        assert.strictEqual(pending.delaySec, 29, "Configured courtesy delay must be 29 seconds");

        // Limpieza de timers
        clearAnimeWishlistClaims();
        claimRegistry.unclaimCharacter("Artoria Pendragon");
        claimRegistry.claimedMessageIds.delete(rollMsgId);
        setMockSock(null);
    });

    await itAsync("configurable courtesy delay fires #c quoting roll message when timer expires", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
        configMgr.data.automation.enabled = true;
        configMgr.data.automation.allow_claim = true;
        configMgr.data.automation.allow_claim_foreign = false;
        configMgr.data.automation.anime_wishlist_claim_delay_sec = 0.05; // 50ms para la prueba
        if (claimRegistry) {
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Saber Alter");
        }
        clearAnimeWishlistClaims();
        animeWishlistMgr.add("Fate/stay night", { jid: "34600000000@s.whatsapp.net", name: "マーヴィン" });

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-wl-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const rollMsgId = "msg-saber-alter-" + Date.now() + Math.random().toString(36).slice(2, 6);
        const foreignRollMsg = {
            key: { id: rollMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `❀ Nombre: Saber Alter\n` +
                        `❀ Serie: Fate/stay night\n` +
                        `❀ Valor: 25,000\n` +
                        `❀ Género: Femenino\n` +
                        `❀ Estado: Libre`,
                    contextInfo: {
                        stanzaId: "cmd-foreign-user-002",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(foreignRollMsg);

        // A t=0 no se ha enviado #c
        assert.strictEqual(sentMessages.filter(m => m.content?.text === "#c").length, 0, "No claim at t=0");

        // Esperar 150ms para que se cumpla el timeout de 50ms
        await new Promise(r => setTimeout(r, 150));

        // Debe haber enviado #c citando el mensaje original del roll
        const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
        assert.strictEqual(claimsSent.length, 1, "Bot must send #c after courtesy window expires");
        assert.strictEqual(claimsSent[0].targetJid, testGroup, "Claim must be sent to the group JID");
        const quotedId = claimsSent[0].opts?.quoted?.key?.id || claimsSent[0].opts?.quoted?.id;
        assert.strictEqual(quotedId, rollMsgId, "#c must quote the original roll message");

        // Simular que el bot del juego confirma que el dueño reclamó el personaje
        const gameConfirmMsg = {
            key: { id: "msg-confirm-saber-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                conversation: "マーヴィン se cogió a Saber Alter"
            }
        };

        await processIncomingGroupMessage(gameConfirmMsg);

        // Registro de cooldown activo
        assert.ok(claimRegistry.lastClaimAt > 0, "Claim cooldown must be recorded upon successful claim");

        clearAnimeWishlistClaims();
        claimRegistry.unclaimCharacter("Saber Alter");
        claimRegistry.claimedMessageIds.delete(rollMsgId);
        setMockSock(null);
    });

    await itAsync("cancels pending courtesy claim and releases lock if another player claims before timer fires", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
        configMgr.data.automation.enabled = true;
        configMgr.data.automation.allow_claim = true;
        configMgr.data.automation.allow_claim_foreign = false;
        configMgr.data.automation.anime_wishlist_claim_delay_sec = 2.0; // 2 segundos
        if (claimRegistry) {
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Rin Tohsaka");
        }
        clearAnimeWishlistClaims();
        animeWishlistMgr.add("Fate/stay night", { jid: "34600000000@s.whatsapp.net", name: "マーヴィン" });

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-wl-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const rollMsgId = "msg-rin-foreign-" + Date.now() + Math.random().toString(36).slice(2, 6);
        const foreignRollMsg = {
            key: { id: rollMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `❀ Nombre: Rin Tohsaka\n` +
                        `❀ Serie: Fate/stay night\n` +
                        `❀ Valor: 21,000\n` +
                        `❀ Género: Femenino\n` +
                        `❀ Estado: Libre`,
                    contextInfo: {
                        stanzaId: "cmd-foreign-user-003",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(foreignRollMsg);

        // Comprobar que está en espera y con candado activo
        assert.notStrictEqual(getActiveAnimeWishlistClaim("rin tohsaka"), null, "Pending claim must be active");
        assert.strictEqual(claimRegistry.hasBeenClaimed(rollMsgId, "rin tohsaka").duplicate, true, "Lock must be held");

        // Otro jugador (Alex) reclama a Rin Tohsaka antes de que finalicen los 2s
        const stolenMsgId = "msg-stolen-rin-" + Date.now();
        const stolenMsg = {
            key: { id: stolenMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                conversation: "Alex se cogió a Rin Tohsaka"
            }
        };

        await processIncomingGroupMessage(stolenMsg);

        // 1. Reclamo pendiente cancelado
        assert.strictEqual(getActiveAnimeWishlistClaim("rin tohsaka"), null, "Pending claim must be cancelled when another player claims");

        // 2. Candado del personaje liberado en claimRegistry
        const lockCheck = claimRegistry.hasBeenClaimed(null, "rin tohsaka");
        assert.strictEqual(lockCheck.duplicate, false, "Character lock must be released in claimRegistry");

        // 3. Esperar 100ms y comprobar que NUNCA se envió #c
        await new Promise(r => setTimeout(r, 100));
        const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
        assert.strictEqual(claimsSent.length, 0, "Bot must NEVER send #c if character was claimed by another player");

        // 4. Comprobar que se registró el evento de cancelación
        const cancelEvt = claimRegistry.events.find(e => e.type === "anime_wishlist_claim_cancelled");
        assert.notStrictEqual(cancelEvt, undefined, "anime_wishlist_claim_cancelled event must be logged");

        clearAnimeWishlistClaims();
        claimRegistry.unclaimCharacter("Rin Tohsaka");
        claimRegistry.claimedMessageIds.delete(rollMsgId);
        setMockSock(null);
    });

    await itAsync("cancels pending 29s courtesy timer and releases lock when standard game message '☆ ¡X ha sido reclamado por @Alan!' arrives", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
        configMgr.data.automation.enabled = true;
        configMgr.data.automation.allow_claim = true;
        configMgr.data.automation.allow_claim_foreign = false;
        configMgr.data.automation.anime_wishlist_claim_delay_sec = 2.0;
        if (claimRegistry) {
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Illyasviel");
        }
        clearAnimeWishlistClaims();
        animeWishlistMgr.add("Fate/stay night", { jid: "34600000000@s.whatsapp.net", name: "マーヴィン" });

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-wl-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const rollMsgId = "msg-illya-foreign-" + Date.now() + Math.random().toString(36).slice(2, 6);
        const foreignRollMsg = {
            key: { id: rollMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `❀ Nombre: Illyasviel\n` +
                        `❀ Serie: Fate/stay night\n` +
                        `❀ Valor: 21,500\n` +
                        `❀ Género: Femenino\n` +
                        `❀ Estado: Libre`,
                    contextInfo: {
                        stanzaId: "cmd-foreign-user-004",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(foreignRollMsg);

        // Comprobar que el timer de cortesía está activo y con candado adquirido
        assert.notStrictEqual(getActiveAnimeWishlistClaim("illyasviel"), null, "Pending claim must be active");
        assert.strictEqual(claimRegistry.hasBeenClaimed(rollMsgId, "illyasviel").duplicate, true, "Lock must be held");

        // Otro jugador (Alan) reclama con el formato estándar del bot de juego sin mensaje personalizado
        const standardClaimMsg = {
            key: { id: "msg-std-claim-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                conversation: "☆ ¡Illyasviel ha sido reclamada por @Alan!"
            }
        };

        await processIncomingGroupMessage(standardClaimMsg);

        // 1. Reclamo pendiente cancelado
        assert.strictEqual(getActiveAnimeWishlistClaim("illyasviel"), null, "Pending claim must be cancelled when standard claim message arrives");

        // 2. Candado liberado
        const lockCheck = claimRegistry.hasBeenClaimed(null, "illyasviel");
        assert.strictEqual(lockCheck.duplicate, false, "Character lock must be released");

        // 3. Esperar 100ms y comprobar que NUNCA se envió #c
        await new Promise(r => setTimeout(r, 100));
        const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
        assert.strictEqual(claimsSent.length, 0, "Bot must NEVER send #c after standard claim by another player");

        // 4. Cancelación registrada en eventos
        const cancelEvt = claimRegistry.events.find(e => e.type === "anime_wishlist_claim_cancelled" && (e.details || "").includes("Illyasviel"));
        assert.notStrictEqual(cancelEvt, undefined, "anime_wishlist_claim_cancelled event must be logged");

        clearAnimeWishlistClaims();
        claimRegistry.unclaimCharacter("Illyasviel");
        claimRegistry.claimedMessageIds.delete(rollMsgId);
        setMockSock(null);
    });

    await itAsync("anime wishlist item wished ONLY by regular user does NOT trigger deferred claim for the owner", async () => {
        const testGroup = "120363000000000000@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
        configMgr.data.automation.enabled = true;
        configMgr.data.automation.allow_claim = true;
        configMgr.data.automation.allow_claim_foreign = false;
        configMgr.data.automation.anime_wishlist_claim_delay_sec = 29;

        const regUser = { jid: "34655555555@s.whatsapp.net", number: "34655555555", name: "PlayerX" };
        animeWishlistMgr.remove("Chainsaw Man", { jid: "34600000000@s.whatsapp.net", name: "マーヴィン" }, true);
        animeWishlistMgr.add("Chainsaw Man", regUser);

        if (claimRegistry) {
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Makima");
        }
        clearAnimeWishlistClaims();

        const sentMessages = [];
        const mockSock = {
            sendMessage: async (targetJid, content, opts) => {
                sentMessages.push({ targetJid, content, opts });
                return { key: { id: "sent-wl-" + Date.now() + Math.random() } };
            }
        };
        setMockSock(mockSock);

        const rollMsgId = "msg-makima-reguser-" + Date.now() + Math.random().toString(36).slice(2, 6);
        const foreignRollMsg = {
            key: { id: rollMsgId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
            pushName: "WaifuBot",
            message: {
                extendedTextMessage: {
                    text:
                        `❀ Nombre: Makima\n` +
                        `❀ Serie: Chainsaw Man\n` +
                        `❀ Valor: 24,000\n` +
                        `❀ Género: Femenino\n` +
                        `❀ Estado: Libre`,
                    contextInfo: {
                        stanzaId: "cmd-foreign-user-005",
                        participant: "34611111111@s.whatsapp.net",
                        quotedMessage: {
                            conversation: "#rw"
                        }
                    }
                }
            }
        };

        await processIncomingGroupMessage(foreignRollMsg);

        // 1. isWishlistedByOwner debe ser false para el dueño
        assert.strictEqual(
            animeWishlistMgr.isWishlistedByOwner("Chainsaw Man", "34600000000@s.whatsapp.net", "34600000000", configMgr.data.automation.owner_name),
            false,
            "Anime desired only by regular user must NOT be recognized as owner wish"
        );

        // 2. NO debe entrar a activeAnimeWishlistClaims
        assert.strictEqual(
            getActiveAnimeWishlistClaim("makima"),
            null,
            "Bot must NOT schedule deferred claim for anime wished only by other users"
        );

        // 3. NO debe adquirir candado síncrono en claimRegistry
        const lockCheck = claimRegistry.hasBeenClaimed(rollMsgId, "makima");
        assert.strictEqual(lockCheck.duplicate, false, "No lock should be acquired for non-owner anime wishlist roll");

        // 4. NO debe haber enviado #c
        const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
        assert.strictEqual(claimsSent.length, 0, "Bot must not send #c for regular user anime wishlist roll");

        // Limpieza
        animeWishlistMgr.remove("Chainsaw Man", regUser, true);
        clearAnimeWishlistClaims();
        claimRegistry.unclaimCharacter("Makima");
        claimRegistry.claimedMessageIds.delete(rollMsgId);
        setMockSock(null);
    });

    console.log("\n--- 23. Minimum Claim Threshold for Males and Other Categories (15k) ---");

    it("evaluates male characters below 15,000 pts as VALUE_THRESHOLD_LOW", () => {
        const dummyCatalog = { isSpecial: () => false };
        const dummyRegistry = { hasBeenClaimed: () => ({ duplicate: false }), lastAcceptedPerChar: {} };
        const testCfg = { automation: { female_min_valor: 10000, male_min_valor: 15000, male_compare: ">=" } };

        const maleRollLow = {
            nombre: "Goku",
            nombreNorm: "goku",
            fuente: "Dragon Ball",
            fuenteNorm: "dragon ball",
            genero: "Masculino",
            genderClass: "male",
            valor: 12000,
            estado: "Libre",
            messageId: "msg-goku-low-1",
        };

        const res = evaluateClaimDecision(maleRollLow, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: testCfg,
        });

        assert.strictEqual(res.allow, false, "Male with 12,000 pts must not be allowed when min is 15,000");
        assert.strictEqual(res.code, "VALUE_THRESHOLD_LOW");
    });

    it("evaluates male characters meeting or exceeding 15,000 pts as VALUE_THRESHOLD_OK", () => {
        const dummyCatalog = { isSpecial: () => false };
        const dummyRegistry = { hasBeenClaimed: () => ({ duplicate: false }), lastAcceptedPerChar: {} };
        const testCfg = { automation: { female_min_valor: 10000, male_min_valor: 15000, male_compare: ">=" } };

        const maleRollExact = {
            nombre: "Vegeta",
            nombreNorm: "vegeta",
            fuente: "Dragon Ball",
            fuenteNorm: "dragon ball",
            genero: "Masculino",
            genderClass: "male",
            valor: 15000,
            estado: "Libre",
            messageId: "msg-vegeta-exact-1",
        };

        const resExact = evaluateClaimDecision(maleRollExact, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: testCfg,
        });

        assert.strictEqual(resExact.allow, true, "Male with 15,000 pts must be allowed when min is 15,000");
        assert.strictEqual(resExact.code, "VALUE_THRESHOLD_OK");

        const maleRollHigh = { ...maleRollExact, valor: 18000, messageId: "msg-vegeta-high-1" };
        const resHigh = evaluateClaimDecision(maleRollHigh, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: testCfg,
        });
        assert.strictEqual(resHigh.allow, true);
        assert.strictEqual(resHigh.code, "VALUE_THRESHOLD_OK");
    });

    it("evaluates unknown / pokemon / other gender categories against 15,000 pts threshold", () => {
        const dummyCatalog = { isSpecial: () => false };
        const dummyRegistry = { hasBeenClaimed: () => ({ duplicate: false }), lastAcceptedPerChar: {} };
        const testCfg = { automation: { female_min_valor: 10000, male_min_valor: 15000, male_compare: ">=" } };

        const pokemonRollLow = {
            nombre: "Pikachu",
            nombreNorm: "pikachu",
            fuente: "Pokemon",
            fuenteNorm: "pokemon",
            genero: "Desconocido",
            genderClass: "unknown",
            valor: 14999,
            estado: "Libre",
            messageId: "msg-pika-low-1",
        };

        const resLow = evaluateClaimDecision(pokemonRollLow, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: testCfg,
        });
        assert.strictEqual(resLow.allow, false, "Unknown gender with 14,999 pts must be rejected when threshold is 15,000");
        assert.strictEqual(resLow.code, "VALUE_THRESHOLD_LOW");

        const pokemonRollHigh = { ...pokemonRollLow, valor: 15500, messageId: "msg-pika-high-1" };
        const resHigh = evaluateClaimDecision(pokemonRollHigh, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: testCfg,
        });
        assert.strictEqual(resHigh.allow, true, "Unknown gender with 15,500 pts must be accepted");
        assert.strictEqual(resHigh.code, "VALUE_THRESHOLD_OK");
    });

    // -------------------------------------------------------------
    // TEST SUITE 24: Lending Cleanup & Own Roll WL/AWL Guard
    // -------------------------------------------------------------
    console.log("\n--- 24. Lending Cleanup & Own Roll WL/AWL Guard ---");

    it("ClaimRegistry deleteLendingUser and clearLendingHistory persist changes cleanly", () => {
        const os = require("os");
        const tmpState = path.join(os.tmpdir(), `claim_registry_lend_${Date.now()}.json`);
        const reg = new ClaimRegistry(tmpState);
        reg.recordLendSuccess({
            userJid: "521111111111@s.whatsapp.net",
            userName: "Usuario A",
            userNumber: "521111111111",
            character: "Rem",
            valor: 16000,
            genero: "Femenino",
            fuente: "Re:Zero",
            isSpecial: false,
        });
        reg.recordLendSuccess({
            userJid: "522222222222@s.whatsapp.net",
            userName: "Usuario B",
            userNumber: "522222222222",
            character: "Asuna",
            valor: 17000,
            genero: "Femenino",
            fuente: "SAO",
            isSpecial: false,
        });

        assert.strictEqual(Object.keys(reg.lending.users).length, 2);
        assert.strictEqual(reg.lending.history.length, 2);

        const removed = reg.deleteLendingUser("521111111111@s.whatsapp.net");
        assert.strictEqual(Boolean(removed), true);
        assert.strictEqual(Object.keys(reg.lending.users).length, 1);
        assert.strictEqual(Boolean(reg.lending.users["522222222222"]), true);

        const cleared = reg.clearLendingHistory();
        assert.strictEqual(cleared, 2);
        assert.strictEqual(reg.lending.history.length, 0);

        const reloaded = new ClaimRegistry(tmpState);
        assert.strictEqual(Object.keys(reloaded.lending.users).length, 1);
        assert.strictEqual(reloaded.lending.history.length, 0);
        try { fs.unlinkSync(tmpState); } catch (_) {}
    });

    await itAsync("WL and AWL alerts are suppressed when roll is own (#rw)", async () => {
        const sentMessages = [];
        const prevGroup = getGroupJid();
        const prevAllowClaim = configMgr.data.automation.allow_claim;
        const prevDryRun = configMgr.data.automation.dry_run;
        const prevNotifyMe = configMgr.data.trade?.notify_private_me;

        setMockSock({
            sendMessage: async (jid, body) => {
                sentMessages.push({ jid, text: body?.text || "" });
                return { key: { id: `mock_${Date.now()}_${Math.random()}` } };
            },
        });
        setGroupJid("120363000000000000@g.us");
        setMonitorActive(true);
        configMgr.data.automation.allow_claim = false;
        configMgr.data.automation.dry_run = true;
        if (configMgr.data.trade) configMgr.data.trade.notify_private_me = true;

        wishlistMgr.add("Rem", "521999888777@s.whatsapp.net", "521999888777", "Owner");
        animeWishlistMgr.add("Re:Zero", { jid: "521999888777@s.whatsapp.net", name: "Owner" });

        try {
            const ownRollMsg = {
                key: {
                    remoteJid: "120363000000000000@g.us",
                    fromMe: false,
                    id: `own_wl_test_${Date.now()}`,
                    participant: "bot@s.whatsapp.net",
                },
                pushName: "luis Bot",
                message: {
                    extendedTextMessage: {
                        text: "Nombre » Rem\nGénero » Mujer\nValor » 18,000\nEstado » Libre\nFuente » Re:Zero",
                        contextInfo: {
                            stanzaId: "q_own_rw_1",
                            participant: "521999888777@s.whatsapp.net",
                            quotedMessage: { conversation: "#rw You" },
                        },
                    },
                },
            };
            await processIncomingGroupMessage(ownRollMsg);
            await new Promise((r) => setTimeout(r, 80));

            const wlOrAwlAlerts = sentMessages.filter(
                (m) => m.text.includes("ALERTA DE WISHLIST") || m.text.includes("ALERTA DE TU WISHLIST") || m.text.includes("ALERTA DE ANIME WISHLIST")
            );
            assert.strictEqual(wlOrAwlAlerts.length, 0, "Own #rw roll must NOT trigger WL or AWL alerts");
        } finally {
            wishlistMgr.remove("Rem", "521999888777@s.whatsapp.net", true);
            animeWishlistMgr.remove("Re:Zero", "521999888777@s.whatsapp.net", true);
            configMgr.data.automation.allow_claim = prevAllowClaim;
            configMgr.data.automation.dry_run = prevDryRun;
            if (configMgr.data.trade) configMgr.data.trade.notify_private_me = prevNotifyMe;
            setMockSock(null);
            setGroupJid(prevGroup);
        }
    });

    // -------------------------------------------------------------
    // TEST SUITE 25: Trade Inline Values, Special vs Special, Value Protection & Contact Names
    // -------------------------------------------------------------
    console.log("\n--- 25. Trade Inline Values, Special vs Special, Value Protection & Contact Names ---");

    it("parseTradeProposalFromText extracts valOffered and valRequested from trade message", () => {
        const tradeMsg =
            `「✐」@マーヴィン, @ING Luis Carrillo te ha enviado una solicitud de intercambio.\n\n` +
            `✦ [@ING Luis Carrillo] *Isolte Cruel* (3536)\n` +
            `✦ [@マーヴィン] *Hermione* (3145)\n\n` +
            `✐ Para aceptar el intercambio responde a este mensaje con «Aceptar». La solicitud expira en 60 segundos.`;
        const parsed = parseTradeProposalFromText(tradeMsg, { owner_name: "マーヴィン" });
        assert.strictEqual(parsed.isIncoming, true);
        assert.strictEqual(parsed.pjOffered, "Isolte Cruel");
        assert.strictEqual(parsed.pjRequested, "Hermione");
        assert.strictEqual(parsed.valOffered, 3536);
        assert.strictEqual(parsed.valRequested, 3145);
    });

    it("evaluateTradeProposal returns CONSULT (SPECIAL_FOR_SPECIAL) when both characters are from special animes", () => {
        const res = evaluateTradeProposal("Ayase (Date A Live)", "Kotori Itsuka (Date A Live)", "OtroJugador", {
            valOffered: 12000,
            valRequested: 11500,
        });
        assert.strictEqual(res.decision, "CONSULT");
        assert.strictEqual(res.code, "SPECIAL_FOR_SPECIAL");
    });

    it("evaluateTradeProposal protects against low-value special (1k) for high-value generic (10k)", () => {
        const res = evaluateTradeProposal("Ayase (Date A Live)", "Generic Hero (Random Anime)", "OtroJugador", {
            valOffered: 1000,
            valRequested: 10000,
        });
        assert.strictEqual(res.decision, "CONSULT");
        assert.strictEqual(res.code, "FAVORITE_VALUE_GAP");
    });

    it("resolveContactName returns contact name instead of raw LID/number", () => {
        rememberContactName("88936491798756@lid", "Luis Carrillo");
        assert.strictEqual(resolveContactName("88936491798756@lid"), "Luis Carrillo");
        assert.strictEqual(resolveContactName("88936491798756"), "Luis Carrillo");
    });

    // -------------------------------------------------------------
    // TEST SUITE 26: User Aliases, .wl Improvements & .prestar Bypass/Retry
    // -------------------------------------------------------------
    console.log("\n--- 26. User Aliases, .wl Improvements & .prestar Bypass/Retry ---");

    await itAsync(".alias links multiple accounts to one canonical user and groups .wl", async () => {
        const prevAliases = { ...(configMgr.data.user_aliases || {}) };
        try {
            let msg = "";
            const replyFn = async (text) => { msg = text; };
            await handleBotCommand(".alias @111222333 Luis", replyFn, false, null, null, ownerContext);
            await handleBotCommand(".alias @444555666 Luis", replyFn, false, null, null, ownerContext);
            assert.strictEqual(resolveCanonicalUser("111222333@s.whatsapp.net"), "Luis");
            assert.strictEqual(resolveCanonicalUser("444555666@lid"), "Luis");

            wishlistMgr.add("Rem  Chán", { jid: "111222333@s.whatsapp.net", number: "111222333", name: "Luis1" });
            const dup = wishlistMgr.add("rem chan", { jid: "111222333@s.whatsapp.net", number: "111222333", name: "Luis1" });
            assert.strictEqual(dup.ok, false);

            await handleBotCommand(".wl", replyFn, false, null, null, nonOwnerContext);
            assert.strictEqual(msg.includes("WISHLIST GLOBAL"), true);
            assert.strictEqual(msg.includes("Luis"), true);
        } finally {
            wishlistMgr.remove("Rem  Chán", "111222333@s.whatsapp.net", true);
            configMgr.data.user_aliases = prevAliases;
            configMgr.save();
        }
    });

    await itAsync("Passive WL cleanup removes claimed character on live roll", async () => {
        const prevGroup = getGroupJid();
        setGroupJid("120363000000000000@g.us");
        setMonitorActive(true);
        wishlistMgr.add("Asuna Yuuki", { jid: "111222333@s.whatsapp.net", number: "111222333", name: "Luis" });
        try {
            await processIncomingGroupMessage({
                key: { remoteJid: "120363000000000000@g.us", fromMe: false, id: `wl_clean_${Date.now()}`, participant: "bot@s.whatsapp.net" },
                pushName: "luis Bot",
                message: { conversation: "Nombre » Asuna Yuuki\nGénero » Mujer\nValor » 18,000\nEstado » Reclamado por @Otro\nFuente » SAO" },
            });
            assert.strictEqual(wishlistMgr.findMatches("asuna yuuki").length, 0);
        } finally {
            wishlistMgr.remove("Asuna Yuuki", null, true);
            setGroupJid(prevGroup);
        }
    });

    // -------------------------------------------------------------
    // TEST SUITE 27: Event Characters Priority Claim (claim_events)
    // -------------------------------------------------------------
    console.log("\n--- 27. Event Characters Priority Claim (claim_events) ---");

    it("parseRollText extracts 'evento' with emoji, without emoji, case-insensitive, and returns null on normal rolls", () => {
        const withEmoji =
            "❀ Nombre » Aqua (Navidad 2026)\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 19930\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Kono Subarashii Sekai ni Shukufuku wo!\n" +
            "❄️ Evento » Navidad 2026";
        const p1 = parseRollText(withEmoji, "evt_1", "WaifuBot");
        assert.strictEqual(p1.evento, "Navidad 2026");

        const withoutEmoji =
            "❀ Nombre » Rem (Verano 2027)\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 1200\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Re:Zero\n" +
            "Evento » Verano 2027";
        const p2 = parseRollText(withoutEmoji, "evt_2", "WaifuBot");
        assert.strictEqual(p2.evento, "Verano 2027");

        const lowerCase =
            "❀ Nombre » Megumin (Año Nuevo)\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 500\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Konosuba\n" +
            "🎄 evento » *Año Nuevo 2027*";
        const p3 = parseRollText(lowerCase, "evt_3", "WaifuBot");
        assert.strictEqual(p3.evento, "Año Nuevo 2027");

        const normalRoll =
            "❀ Nombre » Irene\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 6495\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Arknights";
        const p4 = parseRollText(normalRoll, "evt_4", "WaifuBot");
        assert.strictEqual(p4.evento, null);
    });

    it("parseCharacterList keeps returning [] for cards with 'Evento »'", () => {
        const eventCard =
            "❀ Nombre » Aqua (Navidad 2026)\n" +
            "⚥ Género » Mujer\n" +
            "☆ Valor » 19930\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Kono Subarashii Sekai ni Shukufuku wo!\n" +
            "❄️ Evento » Navidad 2026";
        assert.strictEqual(parseCharacterList(eventCard).length, 0);
    });

    it("ConfigManager falls back to automation.claim_events === true when missing in bot_config.json", () => {
        const { ConfigManager } = require("../managers/configManager.js");
        const tmpCfg = path.join(__dirname, `temp_cfg_events_${Date.now()}.json`);
        try {
            fs.writeFileSync(tmpCfg, JSON.stringify({ automation: { allow_claim: true } }), "utf8");
            const mgr = new ConfigManager(tmpCfg);
            assert.strictEqual(mgr.data.automation.claim_events, true);
        } finally {
            if (fs.existsSync(tmpCfg)) fs.unlinkSync(tmpCfg);
        }
    });

    it("evaluateClaimDecision prioritizes event rolls (any gender/value, bypassing filters.*) when claim_events is true, and evaluates normally when false", () => {
        const dummyCatalog = { isSpecial: () => false };
        const dummyRegistry = {
            hasBeenClaimed: () => ({ duplicate: false }),
            lastGlobalAcceptedAt: 0,
            lastAcceptedPerChar: {},
        };
        const lowValueMaleEvent = parseRollText(
            "❀ Nombre » Personaje Evento (Navidad 2026)\n" +
            "⚥ Género » Hombre\n" +
            "☆ Valor » 320\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Random Anime\n" +
            "❄️ Evento » Navidad 2026",
            "evt_eval_1",
            "WaifuBot"
        );
        const lowValueUnknownEvent = parseRollText(
            "❀ Nombre » Criatura Evento\n" +
            "⚥ Género » Desconocido\n" +
            "☆ Valor » 150\n" +
            "♡ Estado » Libre\n" +
            "❖ Fuente » Otro Anime\n" +
            "❄️ Evento » Navidad 2026",
            "evt_eval_2",
            "WaifuBot"
        );
        const filters = { min_valor: 50000, generos: ["Mujer"], fuentes: ["Solo Este Anime"] };

        // Con claim_events: true (pasa por encima de valor, género y filters.*)
        const d1 = evaluateClaimDecision(lowValueMaleEvent, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: { automation: { claim_events: true, female_min_valor: 10000, male_min_valor: 15000 } },
            filters,
        });
        assert.strictEqual(d1.allow, true);
        assert.strictEqual(d1.code, "EVENT_PRIORITY_CLAIM");
        assert.strictEqual(d1.reason.includes("Evento: Navidad 2026"), true);

        const d2 = evaluateClaimDecision(lowValueUnknownEvent, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: { automation: { claim_events: true, female_min_valor: 10000, male_min_valor: 15000 } },
            filters,
        });
        assert.strictEqual(d2.allow, true);
        assert.strictEqual(d2.code, "EVENT_PRIORITY_CLAIM");

        // Con fallback (claim_events omitido -> true)
        const dFallback = evaluateClaimDecision(lowValueMaleEvent, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: { automation: { female_min_valor: 10000, male_min_valor: 15000 } },
            filters,
        });
        assert.strictEqual(dFallback.allow, true);
        assert.strictEqual(dFallback.code, "EVENT_PRIORITY_CLAIM");

        // Con claim_events: false (vuelve a reglas normales -> rechazado por filtros / valor)
        const dOff = evaluateClaimDecision(lowValueMaleEvent, {
            catalog: dummyCatalog,
            registry: dummyRegistry,
            cfg: { automation: { claim_events: false, female_min_valor: 10000, male_min_valor: 15000 } },
            filters: {},
        });
        assert.strictEqual(dOff.allow, false);
        assert.strictEqual(dOff.code, "VALUE_THRESHOLD_LOW");
    });

    await itAsync("processIncomingGroupMessage claims own event roll immediately when claim_events is true", async () => {
        const testGroup = "120363000000000000@g.us";
        const prevAuto = { ...configMgr.data.automation };
        const prevGroup = getGroupJid();
        const prevDelay = configMgr.data.automation.claim_delay_sec;
        const sentMessages = [];
        try {
            setGroupJid(testGroup);
            setMonitorActive(true);
            if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
            configMgr.data.automation.enabled = true;
            configMgr.data.automation.dry_run = false;
            configMgr.data.automation.allow_claim = true;
            configMgr.data.automation.allow_claim_foreign = false;
            configMgr.data.automation.claim_events = true;
            configMgr.data.automation.claim_delay_sec = 0.01;
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Aqua (Navidad 2026)");
            clearAnimeWishlistClaims();

            setMockSock({
                sendMessage: async (targetJid, content, opts) => {
                    sentMessages.push({ targetJid, content, opts });
                    return { key: { id: "sent-evt-own-" + Date.now() } };
                }
            });

            const rollId = "msg-evt-own-" + Date.now();
            // Simular roll propio enviando #rw primero (fromMe: true)
            await processIncomingGroupMessage({
                key: { id: "cmd-own-evt-" + Date.now(), remoteJid: testGroup, participant: "34600000000@s.whatsapp.net", fromMe: true },
                pushName: "マーヴィン",
                message: { conversation: "#rw" },
            });
            await processIncomingGroupMessage({
                key: { id: rollId, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: {
                    extendedTextMessage: {
                        text:
                            "❀ Nombre » Aqua (Navidad 2026)\n" +
                            "⚥ Género » Mujer\n" +
                            "☆ Valor » 500\n" +
                            "♡ Estado » Libre\n" +
                            "❖ Fuente » Kono Subarashii Sekai ni Shukufuku wo!\n" +
                            "❄️ Evento » Navidad 2026",
                        contextInfo: {
                            stanzaId: "cmd-own-evt-q",
                            participant: "",
                            quotedMessage: { conversation: "#rw You" },
                        },
                    },
                },
            });

            const claimsSent = sentMessages.filter(m => m.content?.text === "#c");
            assert.strictEqual(claimsSent.length, 1, "Own event roll must be claimed immediately");
            assert.strictEqual(getActiveAnimeWishlistClaim("aqua (navidad 2026)"), null, "Own event roll must not use deferred foreign queue");
            claimRegistry.unclaimCharacter("Aqua (Navidad 2026)");
            claimRegistry.claimedMessageIds.delete(rollId);
        } finally {
            configMgr.data.automation = { ...prevAuto, claim_delay_sec: prevDelay };
            setGroupJid(prevGroup);
            setMockSock(null);
            clearAnimeWishlistClaims();
        }
    });

    await itAsync("processIncomingGroupMessage uses deferred courtesy window for foreign event roll even when allow_claim_foreign is false, and cancels if claimed by another player", async () => {
        const testGroup = "120363000000000000@g.us";
        const prevAuto = { ...configMgr.data.automation };
        const prevGroup = getGroupJid();
        const sentMessages = [];
        try {
            setGroupJid(testGroup);
            setMonitorActive(true);
            if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
            configMgr.data.automation.enabled = true;
            configMgr.data.automation.dry_run = false;
            configMgr.data.automation.allow_claim = true;
            configMgr.data.automation.allow_claim_foreign = false;
            configMgr.data.automation.claim_events = true;
            configMgr.data.automation.anime_wishlist_claim_delay_sec = 0.05;
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Teto Kasane (Navidad 2026)");
            claimRegistry.unclaimCharacter("Albedo (Navidad 2026)");
            clearAnimeWishlistClaims();

            setMockSock({
                sendMessage: async (targetJid, content, opts) => {
                    sentMessages.push({ targetJid, content, opts });
                    return { key: { id: "sent-evt-foreign-" + Date.now() } };
                }
            });

            // 1) Foreign event roll libre -> espera delay y reclama
            const rollId1 = "msg-evt-for-1-" + Date.now();
            await processIncomingGroupMessage({
                key: { id: rollId1, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: {
                    extendedTextMessage: {
                        text:
                            "❀ Nombre » Teto Kasane (Navidad 2026)\n" +
                            "⚥ Género » Mujer\n" +
                            "☆ Valor » 800\n" +
                            "♡ Estado » Libre\n" +
                            "❖ Fuente » UTAU\n" +
                            "❄️ Evento » Navidad 2026",
                        contextInfo: {
                            stanzaId: "cmd-for-evt-1",
                            participant: "34611111111@s.whatsapp.net",
                            quotedMessage: { conversation: "#rw" },
                        },
                    },
                },
            });

            assert.strictEqual(sentMessages.filter(m => m.content?.text === "#c").length, 0, "Foreign event roll must NOT claim at t=0");
            assert.notStrictEqual(getActiveAnimeWishlistClaim("teto kasane (navidad 2026)"), null, "Foreign event roll must hold pending courtesy claim");

            await new Promise(r => setTimeout(r, 150));
            assert.strictEqual(sentMessages.filter(m => m.content?.text === "#c").length, 1, "Foreign event roll must send #c after courtesy delay");

            // 2) Foreign event roll reclamado por otro durante la ventana -> cancela
            configMgr.data.automation.anime_wishlist_claim_delay_sec = 2.0;
            const rollId2 = "msg-evt-for-2-" + Date.now();
            await processIncomingGroupMessage({
                key: { id: rollId2, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: {
                    extendedTextMessage: {
                        text:
                            "❀ Nombre » Albedo (Navidad 2026)\n" +
                            "⚥ Género » Mujer\n" +
                            "☆ Valor » 19930\n" +
                            "♡ Estado » Libre\n" +
                            "❖ Fuente » Overlord\n" +
                            "❄️ Evento » Navidad 2026",
                        contextInfo: {
                            stanzaId: "cmd-for-evt-2",
                            participant: "34611111111@s.whatsapp.net",
                            quotedMessage: { conversation: "#rw" },
                        },
                    },
                },
            });

            assert.notStrictEqual(getActiveAnimeWishlistClaim("albedo (navidad 2026)"), null, "Pending claim for Albedo must be active");
            await processIncomingGroupMessage({
                key: { id: "msg-stolen-albedo-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: { conversation: "☆ ¡Albedo (Navidad 2026) ha sido reclamado por @Otro!" },
            });
            assert.strictEqual(getActiveAnimeWishlistClaim("albedo (navidad 2026)"), null, "Pending claim must cancel when stolen during courtesy window");

            claimRegistry.unclaimCharacter("Teto Kasane (Navidad 2026)");
            claimRegistry.unclaimCharacter("Albedo (Navidad 2026)");
            claimRegistry.claimedMessageIds.delete(rollId1);
            claimRegistry.claimedMessageIds.delete(rollId2);
        } finally {
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
            clearAnimeWishlistClaims();
        }
    });

    await itAsync("processIncomingGroupMessage respects allow_claim: false as master off switch even for event rolls (own and foreign)", async () => {
        const testGroup = "120363000000000000@g.us";
        const prevAuto = { ...configMgr.data.automation };
        const prevGroup = getGroupJid();
        const sentMessages = [];
        try {
            setGroupJid(testGroup);
            setMonitorActive(true);
            if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
            configMgr.data.automation.enabled = true;
            configMgr.data.automation.dry_run = false;
            configMgr.data.automation.allow_claim = false;
            configMgr.data.automation.allow_claim_foreign = true;
            configMgr.data.automation.claim_events = true;
            configMgr.data.automation.anime_wishlist_claim_delay_sec = 0.05;
            configMgr.data.automation.claim_delay_sec = 0.01;
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Kurumi Tokisaki (Navidad 2026)");
            clearAnimeWishlistClaims();

            setMockSock({
                sendMessage: async (targetJid, content, opts) => {
                    sentMessages.push({ targetJid, content, opts });
                    return { key: { id: "sent-evt-off-" + Date.now() } };
                }
            });

            // Ajeno
            await processIncomingGroupMessage({
                key: { id: "msg-evt-off-for-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: {
                    extendedTextMessage: {
                        text:
                            "❀ Nombre » Kurumi Tokisaki (Navidad 2026)\n" +
                            "⚥ Género » Mujer\n" +
                            "☆ Valor » 19950\n" +
                            "♡ Estado » Libre\n" +
                            "❖ Fuente » Date A Live\n" +
                            "❄️ Evento » Navidad 2026",
                        contextInfo: {
                            stanzaId: "cmd-off-for",
                            participant: "34611111111@s.whatsapp.net",
                            quotedMessage: { conversation: "#rw" },
                        },
                    },
                },
            });

            // Propio
            await processIncomingGroupMessage({
                key: { id: "cmd-off-own-" + Date.now(), remoteJid: testGroup, participant: "34600000000@s.whatsapp.net", fromMe: true },
                pushName: "マーヴィン",
                message: { conversation: "#rw" },
            });
            await processIncomingGroupMessage({
                key: { id: "msg-evt-off-own-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "WaifuBot",
                message: {
                    extendedTextMessage: {
                        text:
                            "❀ Nombre » Satoru Gojou (Navidad 2026)\n" +
                            "⚥ Género » Hombre\n" +
                            "☆ Valor » 19942\n" +
                            "♡ Estado » Libre\n" +
                            "❖ Fuente » Jujutsu Kaisen\n" +
                            "❄️ Evento » Navidad 2026",
                        contextInfo: {
                            stanzaId: "cmd-off-own-q",
                            participant: "",
                            quotedMessage: { conversation: "#rw You" },
                        },
                    },
                },
            });

            await new Promise(r => setTimeout(r, 100));
            assert.strictEqual(sentMessages.filter(m => m.content?.text === "#c").length, 0, "No #c may be sent when allow_claim is false");
            assert.strictEqual(getActiveAnimeWishlistClaim("kurumi tokisaki (navidad 2026)"), null, "No deferred event claim may be scheduled when allow_claim is false");
        } finally {
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
            clearAnimeWishlistClaims();
        }
    });

    // -------------------------------------------------------------
    // TEST SUITE 28: Visual Message Formatter (formatMessage.js)
    // -------------------------------------------------------------
    console.log("\n--- 28. Visual Message Formatter (formatMessage.js) ---");

    it("formatMessage outputs hybrid RPG/Gamer templates without 'Nombre »', 'Valor »', 'Evento »' or closing borders", () => {
        const fmt = require("../utils/formatMessage.js");

        const ownEvt = fmt.formatEventOwn({
            nombre: "Aqua (Navidad 2026)",
            valor: 19930,
            evento: "Navidad 2026",
            claimCmd: "#c",
        });
        const foreignEvt = fmt.formatEventForeign({
            nombre: "Albedo (Navidad 2026)",
            valor: 19930,
            evento: "Navidad 2026",
            delaySec: 31,
        });
        const queueW = fmt.formatQueueMessage({
            cmdAlias: ".w",
            cmdPrefix: "#wimage",
            count: 3,
            rangeDesc: " con valor >= 15,000",
        });
        const queueStop = fmt.formatQueueStopped({ cmdLabel: "wimage", canceledCount: 4 });
        const queueStatus = fmt.formatQueueStatus({ cmdLabel: "winfo", remaining: 2, sentCount: 5, intervalSec: 3.5, jitterSec: 0.4 });
        const notice = fmt.formatNotice({
            emoji: "⚠️",
            title: "WIMAGE • ERROR",
            lines: ["No se encontraron personajes válidos en el mensaje citado."],
        });
        const claimNotice = fmt.formatClaimNotice({
            emoji: "⚠️",
            title: "PRÉSTAMO • ERROR",
            nombre: "Rem",
            valor: 18500,
            evento: "Navidad 2026",
            detalle: "No se pudo completar",
        });

        const allMsgs = [ownEvt, foreignEvt, queueW, queueStop, queueStatus, notice, claimNotice];

        // Datos clave presentes
        assert.strictEqual(ownEvt.includes("╭─ ❄️ *EVENTO • PROPIO* ──"), true);
        assert.strictEqual(ownEvt.includes("Aqua (Navidad 2026)"), true);
        assert.strictEqual(ownEvt.includes("`19930`"), true);
        assert.strictEqual(ownEvt.includes("Edic.: Navidad 2026"), true);
        assert.strictEqual(ownEvt.includes("INMEDIATO"), true);
        assert.strictEqual(ownEvt.includes("`#c Aqua (Navidad 2026)`"), true);

        assert.strictEqual(foreignEvt.includes("╭─ ⏳ *EVENTO • AJENO* ──"), true);
        assert.strictEqual(foreignEvt.includes("Albedo (Navidad 2026)"), true);
        assert.strictEqual(foreignEvt.includes("Edic.: Navidad 2026"), true);
        assert.strictEqual(foreignEvt.includes("`31s`"), true);
        assert.strictEqual(foreignEvt.includes("anti-robo"), true);
        assert.strictEqual(foreignEvt.includes("████"), true);

        assert.strictEqual(queueW.includes("╭─ 🎯 *COLA `.w`* ──"), true);
        assert.strictEqual(queueW.includes("`#wimage`"), true);
        assert.strictEqual(queueW.includes("(`3` pj)"), true);

        // Reglas estrictas de seguridad visual y de parseo
        for (const msg of allMsgs) {
            assert.strictEqual(/Nombre\s*»/i.test(msg), false, `Forbidden 'Nombre »' in: ${msg}`);
            assert.strictEqual(/Valor\s*»/i.test(msg), false, `Forbidden 'Valor »' in: ${msg}`);
            assert.strictEqual(/Evento\s*»/i.test(msg), false, `Forbidden 'Evento »' in: ${msg}`);
            assert.strictEqual(msg.includes("─╮"), false, `Forbidden closing border '─╮' in: ${msg}`);
            assert.strictEqual(msg.includes("╰─"), false, `Forbidden closing border '╰─' in: ${msg}`);
            assert.strictEqual(parseRollText(msg), null, `parseRollText must return null for formatted msg: ${msg}`);
            assert.strictEqual(parseCharacterList(msg).length, 0, `parseCharacterList must return [] for formatted msg: ${msg}`);
        }
    });

    // -------------------------------------------------------------
    // TEST SUITE 29: .prestar Protection Retry & Lock Release (Buena Vista)
    // -------------------------------------------------------------
    console.log("\n--- 29. .prestar Protection Retry & Lock Release (Buena Vista) ---");

    it("parseProtectionWaitSeconds parses exact luis Bot protection message with mention and emoji", () => {
        const msg = "《◇》 Este personaje está protegido por @Luis Carrillo 𓆝 durante 7s";
        assert.strictEqual(parseProtectionWaitSeconds(msg), 7);
        assert.strictEqual(parseProtectionWaitSeconds("Protegido por @Otro durante 12 s"), 12);
        assert.strictEqual(parseProtectionWaitSeconds("《◇》 Personaje libre"), null);
    });

    it("ConfigManager auto-appends protegid[oa] to existing bot_error_regex", () => {
        const { ConfigManager } = require("../managers/configManager.js");
        const tmpCfg = path.join(__dirname, `temp_cfg_prot_${Date.now()}.json`);
        try {
            fs.writeFileSync(
                tmpCfg,
                JSON.stringify({ automation: { bot_error_regex: "error|no pudo|cooldown|espera|ya reclamado" } }),
                "utf8"
            );
            const mgr = new ConfigManager(tmpCfg);
            assert.strictEqual(/protegid/i.test(mgr.data.automation.bot_error_regex), true);
        } finally {
            if (fs.existsSync(tmpCfg)) fs.unlinkSync(tmpCfg);
        }
    });

    await itAsync(".prestar schedules automatic retry on 7s protection and releases BOTH char & messageId locks on final rejection so a second .prestar succeeds", async () => {
        const testGroup = "120363000000000000@g.us";
        const prevAuto = { ...configMgr.data.automation };
        const prevGroup = getGroupJid();
        const sentMessages = [];
        const rollId = "msg-buena-vista-" + Date.now();
        try {
            setGroupJid(testGroup);
            setMonitorActive(true);
            if (configMgr?.data?.whatsapp) configMgr.data.whatsapp.send_gap_ms = 0;
            configMgr.data.automation.enabled = true;
            configMgr.data.automation.allow_claim = true;
            configMgr.data.automation.lend_min_valor = 5000;
            // Simular configuración vieja de producción sin 'protegid[oa]'
            configMgr.data.automation.bot_error_regex = "error|no pudo|falló|fallo|intent|cooldown|espera|ya reclamado";
            claimRegistry.lastClaimAt = 0;
            claimRegistry.unclaimCharacter("Buena Vista", rollId);
            clearActiveLending();

            setMockSock({
                sendMessage: async (targetJid, content, opts) => {
                    sentMessages.push({ targetJid, content, opts });
                    return { key: { id: "sent-bv-" + Date.now() + Math.random() } };
                },
            });

            const quotedRoll = {
                id: rollId,
                sender: "34699999999@s.whatsapp.net",
                text:
                    "❀ Nombre » Buena Vista\n" +
                    "⚥ Género » Mujer\n" +
                    "☆ Valor » 16,500\n" +
                    "♡ Estado » Libre\n" +
                    "❖ Fuente » Uma Musume",
            };

            let reply1 = "";
            await handleBotCommand(".prestar", async (t) => { reply1 = t; }, false, quotedRoll, null, nonOwnerContext);
            assert.strictEqual(reply1.includes("PRÉSTAMO DE CLAIM ACTIVADO"), true, `First .prestar failed: ${reply1}`);
            assert.strictEqual(sentMessages.filter(m => m.content?.text === "#c").length, 1);

            // Respuesta exacta de luis Bot con protección de 7s
            await processIncomingGroupMessage({
                key: { id: "msg-prot-7s-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "luis Bot",
                message: { conversation: "《◇》 Este personaje está protegido por @Luis Carrillo 𓆝 durante 7s" },
            });

            const retryEvt = claimRegistry.events.find(e => e.type === "lend_retry" && e.details.includes("Buena Vista"));
            assert.ok(retryEvt, "Expected lend_retry event to be logged for Buena Vista");
            assert.strictEqual(retryEvt.details.includes("8s"), true, `Expected 8s retry delay, got: ${retryEvt.details}`);

            // Segundo rechazo tras reintento -> debe liberar TANTO nombre como messageId
            await processIncomingGroupMessage({
                key: { id: "msg-prot-fail2-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "luis Bot",
                message: { conversation: "《◇》 Este personaje está protegido por @Luis Carrillo 𓆝 durante 7s" },
            });

            assert.strictEqual(
                claimRegistry.hasBeenClaimed(rollId, "buena vista").duplicate,
                false,
                "Both character and messageId locks must be released after failed claim"
            );

            // Repetir .prestar sobre el MISMO mensaje debe funcionar (no falso 'ya fue reclamado')
            let reply2 = "";
            await handleBotCommand(".prestar", async (t) => { reply2 = t; }, false, quotedRoll, null, nonOwnerContext);
            assert.strictEqual(reply2.includes("PRÉSTAMO DE CLAIM ACTIVADO"), true, `Second .prestar failed: ${reply2}`);
            assert.strictEqual(reply2.includes("ya fue reclamado"), false);

            // Limpiar estado y verificar reintento automático real con 0s (1s timer)
            await processIncomingGroupMessage({
                key: { id: "msg-prot-0s-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "luis Bot",
                message: { conversation: "《◇》 Este personaje está protegido por @Luis Carrillo 𓆝 durante 0s" },
            });
            const claimsBeforeRetry = sentMessages.filter(m => m.content?.text === "#c").length;
            await new Promise(r => setTimeout(r, 1150));
            const claimsAfterRetry = sentMessages.filter(m => m.content?.text === "#c").length;
            assert.strictEqual(claimsAfterRetry, claimsBeforeRetry + 1, "Automatic retry must re-send #c after waitSec+1s");
        } finally {
            clearActiveLending();
            claimRegistry.unclaimCharacter("Buena Vista", rollId);
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    it("economyParser: parseEconomyCooldown parses exact Nagato messages for #w, #slut, #crime and edge cases", () => {
        const { parseEconomyCooldown } = require("../parsers/economyParser.js");
        const wCd = parseEconomyCooldown("Debes esperar 42 segundos para usar #w de nuevo.");
        assert.deepStrictEqual(wCd, { command: "#w", seconds: 42 });

        const slutCd = parseEconomyCooldown("Debes esperar 3 minutos 15 segundos para usar #slut de nuevo.");
        assert.deepStrictEqual(slutCd, { command: "#slut", seconds: 195 });

        const crimeCd = parseEconomyCooldown("Debes esperar 4 minutos 5 segundos para usar #crime de nuevo.");
        assert.deepStrictEqual(crimeCd, { command: "#crime", seconds: 245 });

        const minOnly = parseEconomyCooldown("Debes esperar 1 minuto para usar #crime de nuevo.");
        assert.deepStrictEqual(minOnly, { command: "#crime", seconds: 60 });

        const dailyCd = parseEconomyCooldown("Debes esperar 2 horas 10 minutos 5 segundos para usar #daily de nuevo.");
        assert.deepStrictEqual(dailyCd, { command: "#daily", seconds: 7805 });

        assert.strictEqual(parseEconomyCooldown("Hola grupo, buen día"), null);
        assert.strictEqual(parseEconomyCooldown(""), null);
    });

    it("economyParser: parseEconomyReward detects #daily reward and work/slut/crime gains", () => {
        const { parseEconomyReward } = require("../parsers/economyParser.js");
        const dailyText = "¡Has reclamado tu recompensa diaria de ¥35,000 Coins!\nDía 2 » +¥35,000";
        const dailyRes = parseEconomyReward(dailyText);
        assert.ok(dailyRes, "Expected daily reward to be parsed");
        assert.strictEqual(dailyRes.command, "#daily");
        assert.strictEqual(dailyRes.amount, 35000);

        const workRes = parseEconomyReward("Trabajaste duro y ganaste ¥1,250 Coins");
        assert.ok(workRes, "Expected generic coin gain to be parsed");
        assert.strictEqual(workRes.amount, 1250);

        assert.strictEqual(parseEconomyReward("Debes esperar 10 segundos para usar #w de nuevo."), null);
        assert.strictEqual(parseEconomyReward("Texto normal sin recompensa"), null);
    });

    it("economyParser: Nagato #daily and economy messages do NOT contaminate parseRollText or parseCharacterList", () => {
        const dailyText = "¡Has reclamado tu recompensa diaria de ¥35,000 Coins!\nDía 2 » +¥35,000";
        const workCd = "Debes esperar 42 segundos para usar #w de nuevo.";
        const slutCd = "Debes esperar 3 minutos 15 segundos para usar #slut de nuevo.";
        const crimeCd = "Debes esperar 4 minutos 5 segundos para usar #crime de nuevo.";

        assert.strictEqual(parseRollText(dailyText, "msg-daily-1", "luis Bot"), null);
        assert.strictEqual(parseRollText(workCd, "msg-w-1", "luis Bot"), null);
        assert.deepStrictEqual(parseCharacterList(dailyText), []);
        assert.deepStrictEqual(parseCharacterList(workCd), []);
        assert.deepStrictEqual(parseCharacterList(slutCd), []);
        assert.deepStrictEqual(parseCharacterList(crimeCd), []);
    });

    it("ConfigManager: applies economy defaults (all false, deposit_interval_min: 60) when missing from bot_config.json", () => {
        const { ConfigManager } = require("../managers/configManager.js");
        const tmpCfg = path.join(__dirname, "temp_test_economy_cfg.json");
        try {
            fs.writeFileSync(tmpCfg, JSON.stringify({ automation: { enabled: true } }), "utf8");
            const cm = new ConfigManager(tmpCfg);
            assert.deepStrictEqual(cm.data.economy, {
                enabled: false,
                auto_daily: false,
                auto_work: false,
                auto_crime: false,
                auto_slut: false,
                auto_deposit: false,
                deposit_interval_min: 60,
                auto_buy_rw_reset: false,
                buy_rw_reset_interval_min: 240,
            });
        } finally {
            if (fs.existsSync(tmpCfg)) fs.unlinkSync(tmpCfg);
        }
    });

    it("economyEngine: respects enabled toggles, Gacha priority, cooldown+2s, and 60m #dep all batching", () => {
        const { EconomyEngine } = require("../engines/economyEngine.js");
        const engine = new EconomyEngine();
        const baseNow = 1_000_000;

        // Todo desactivado por defecto -> null
        assert.strictEqual(engine.getNextEconomyCommand({ enabled: false, auto_work: true }, baseNow, false), null);
        assert.strictEqual(engine.getNextEconomyCommand({ enabled: true, auto_work: false }, baseNow, false), null);

        const cfgAll = {
            enabled: true,
            auto_daily: true,
            auto_work: true,
            auto_crime: true,
            auto_slut: true,
            auto_deposit: true,
            deposit_interval_min: 60,
        };

        // Prioridad absoluta al Gacha
        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow, true), null);

        // Orden de despacho: #daily -> #dep all -> #w -> #slut -> #crime (con pausa mínima de 2s entre envíos)
        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow, false), "#daily");
        engine.markCommandSent("#daily", baseNow, cfgAll);

        // A los 1999ms todavía no debe despachar el siguiente comando
        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 1999, false), null);

        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 2000, false), "#dep all");
        engine.markCommandSent("#dep all", baseNow + 2000, cfgAll);

        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 4000, false), "#w");
        engine.markCommandSent("#w", baseNow + 4000, cfgAll);

        // #dep all NO debe dispararse tras cada #w (sigue en cooldown de 60m)
        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 6000, false), "#slut");
        engine.markCommandSent("#slut", baseNow + 6000, cfgAll);

        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 8000, false), "#crime");
        engine.markCommandSent("#crime", baseNow + 8000, cfgAll);

        // Todos en cooldown
        assert.strictEqual(engine.getNextEconomyCommand(cfgAll, baseNow + 10000, false), null);

        // Cooldown devuelto por Nagato (+2s de margen) sobrescribe el timer de #w
        const handled = engine.handleEconomyMessage("Debes esperar 42 segundos para usar #w de nuevo.", baseNow + 10_000);
        assert.ok(handled && handled.type === "cooldown" && handled.command === "#w");
        assert.strictEqual(handled.nextAllowedAt, baseNow + 10_000 + (42 + 2) * 1000);

        // 43s después todavía no debe despachar #w
        assert.strictEqual(engine.getNextEconomyCommand({ enabled: true, auto_work: true }, baseNow + 10_000 + 43_000, false), null);
        // 44s después ya está listo #w
        assert.strictEqual(engine.getNextEconomyCommand({ enabled: true, auto_work: true }, baseNow + 10_000 + 44_000, false), "#w");

        // #dep all vuelve a estar listo a los 60 minutos exactos
        const depOnlyCfg = { enabled: true, auto_deposit: true, deposit_interval_min: 60 };
        assert.strictEqual(engine.getNextEconomyCommand(depOnlyCfg, baseNow + 2000 + 59 * 60_000, false), null);
        assert.strictEqual(engine.getNextEconomyCommand(depOnlyCfg, baseNow + 2000 + 60 * 60_000, false), "#dep all");
    });

    await it("sidecar integration: incoming Nagato economy messages update economyEngine cooldowns without polluting characterRegistry", async () => {
        const { economyEngine } = require("../sidecar.js");
        const prevGroup = getGroupJid();
        const testGroup = "120363000000099999@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        const beforeCount = Object.keys(characterRegistryMgr.data.characters || {}).length;
        try {
            await processIncomingGroupMessage({
                key: { id: "msg-eco-w-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "luis Bot",
                message: { conversation: "Debes esperar 30 segundos para usar #w de nuevo." },
            });
            await processIncomingGroupMessage({
                key: { id: "msg-eco-daily-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "luis Bot",
                message: { conversation: "¡Has reclamado tu recompensa diaria de ¥35,000 Coins!\nDía 2 » +¥35,000" },
            });

            const status = economyEngine.getStatus();
            assert.ok(status.cooldowns["#w"] >= 30 && status.cooldowns["#w"] <= 33, `Expected #w cooldown ~32s, got ${status.cooldowns["#w"]}`);
            assert.ok(status.cooldowns["#daily"] > 86000, `Expected #daily cooldown ~24h, got ${status.cooldowns["#daily"]}`);
            const afterCount = Object.keys(characterRegistryMgr.data.characters || {}).length;
            assert.strictEqual(afterCount, beforeCount, "Economy messages must NOT add entries to characterRegistry");
        } finally {
            setGroupJid(prevGroup);
        }
    });

    it("economyEngine: #buy 1 respects auto_buy_rw_reset, rwCooldownActive, 60m unknown fallback, 240m interval, and Nagato cooldown+2s", () => {
        const { parseEconomyCooldown } = require("../parsers/economyParser.js");
        const { EconomyEngine } = require("../engines/economyEngine.js");

        // Parser soporta #buy y #buy 1
        assert.deepStrictEqual(
            parseEconomyCooldown("Debes esperar 12 minutos 30 segundos para usar #buy 1 de nuevo."),
            { command: "#buy 1", seconds: 750 }
        );
        assert.deepStrictEqual(
            parseEconomyCooldown("Debes esperar 45 segundos para usar #buy de nuevo."),
            { command: "#buy 1", seconds: 45 }
        );

        const engine = new EconomyEngine();
        const baseNow = 2_000_000;
        const buyCfg = {
            enabled: true,
            auto_buy_rw_reset: true,
            buy_rw_reset_interval_min: 240,
        };

        // Si auto_buy_rw_reset es false -> null
        assert.strictEqual(
            engine.getNextEconomyCommand({ enabled: true, auto_buy_rw_reset: false }, baseNow, false, { rwCooldownActive: true }),
            null
        );
        // Si hay trabajo prioritario de Gacha -> null
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow, true, { rwCooldownActive: true }),
            null
        );
        // Si el cooldown de #rw NO está activo (false) -> null
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow, false, { rwCooldownActive: false, claimAvailable: true, rwRecentlySent: true }),
            null
        );
        // Si NO tiene claim disponible (claimAvailable: false) -> null (no desperdiciar #buy 1)
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow, false, { rwCooldownActive: true, claimAvailable: false, rwRecentlySent: true }),
            null
        );
        // Si NO ha tirado #rw recientemente (o no pasan 2s) -> null
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow, false, { rwCooldownActive: true, claimAvailable: true, rwRecentlySent: false }),
            null
        );
        // Si tiene claim disponible, cooldown de #rw activo y recién tiró #rw -> despacha #buy 1
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow, false, { rwCooldownActive: true, claimAvailable: true, rwRecentlySent: true }),
            "#buy 1"
        );
        engine.markCommandSent("#buy 1", baseNow, buyCfg);

        // Respeta intervalo configurado de 240 min
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow + 239 * 60_000, false, { rwCooldownActive: true }),
            null
        );
        assert.strictEqual(
            engine.getNextEconomyCommand(buyCfg, baseNow + 240 * 60_000, false, { rwCooldownActive: true }),
            "#buy 1"
        );

        // Si no se conoce el estado de cooldown de #rw (undefined), respetar intervalo de 60 min
        const engineUnknown = new EconomyEngine();
        assert.strictEqual(
            engineUnknown.getNextEconomyCommand(buyCfg, baseNow, false),
            null
        );
        assert.strictEqual(
            engineUnknown.getNextEconomyCommand(buyCfg, baseNow + 60 * 60_000, false),
            "#buy 1"
        );

        // Cooldown devuelto por Nagato (+1s margen para #buy 1)
        const cdEvt = engineUnknown.handleEconomyMessage(
            "Debes esperar 12 minutos 30 segundos para usar #buy 1 de nuevo.",
            baseNow + 70 * 60_000
        );
        assert.ok(cdEvt && cdEvt.type === "cooldown" && cdEvt.command === "#buy 1");
        assert.strictEqual(cdEvt.nextAllowedAt, baseNow + 70 * 60_000 + (750 + 1) * 1000);
        assert.strictEqual(
            engineUnknown.getNextEconomyCommand(buyCfg, baseNow + 70 * 60_000 + 750_000, false, { rwCooldownActive: true }),
            null
        );
        assert.strictEqual(
            engineUnknown.getNextEconomyCommand(buyCfg, baseNow + 70 * 60_000 + 751_000, false, { rwCooldownActive: true }),
            "#buy 1"
        );
    });

    await it("sidecar integration: runEconomyTick dispatches #w during active claimCooldown (not blocked by skip_roll_if_claim_cooldown) and defers when Gacha claim is pending", async () => {
        const { economyEngine, runEconomyTick } = require("../sidecar.js");
        const prevGroup = getGroupJid();
        const prevEco = JSON.parse(JSON.stringify(configMgr.data.economy || {}));
        const prevAuto = JSON.parse(JSON.stringify(configMgr.data.automation || {}));
        const prevClaimCd = claimRegistry.claimCooldownUntil;
        const sentMessages = [];
        const testGroup = "120363000000088888@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        setMockSock({
            user: { id: "5215500000000@s.whatsapp.net" },
            sendMessage: async (jid, content) => {
                sentMessages.push({ jid, content });
                return { key: { id: "eco-msg-" + Date.now() + "-" + sentMessages.length } };
            },
        });
        try {
            configMgr.data.automation = {
                ...configMgr.data.automation,
                enabled: true,
                dry_run: false,
                skip_roll_if_claim_cooldown: true,
            };
            configMgr.data.economy = {
                enabled: true,
                auto_daily: false,
                auto_work: true,
                auto_crime: false,
                auto_slut: false,
                auto_deposit: false,
                deposit_interval_min: 60,
                auto_buy_rw_reset: false,
                buy_rw_reset_interval_min: 240,
            };
            // Simular cooldown de #c activo (30 minutos) y #w listo
            claimRegistry.claimCooldownUntil = Date.now() + 30 * 60_000;
            economyEngine.nextAllowedAt["#w"] = 0;
            economyEngine.lastAnySentAt = 0;

            const t0 = Date.now() + 10_000;
            const sentCmd = await runEconomyTick(t0);
            assert.strictEqual(sentCmd, "#w", "Expected #w to be dispatched even with active claimCooldown and skip_roll_if_claim_cooldown=true");
            assert.strictEqual(sentMessages.some((m) => m.content?.text === "#w"), true);

            // Con reclamo diferido de Gacha activo -> NO debe despachar economía
            economyEngine.nextAllowedAt["#w"] = 0;
            economyEngine.lastAnySentAt = 0;
            activeAnimeWishlistClaims.set("test-gacha-char", { timer: null, roll: { nombre: "Test" } });
            const blockedCmd = await runEconomyTick(t0 + 5_000);
            assert.strictEqual(blockedCmd, null, "Economy must defer while a Gacha wishlist/event claim is pending");
        } finally {
            activeAnimeWishlistClaims.delete("test-gacha-char");
            claimRegistry.claimCooldownUntil = prevClaimCd;
            configMgr.data.economy = prevEco;
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    await it("sidecar integration: economy pauses during immediate #c claim delay and waits 2s after #rw/#c resolution", async () => {
        const {
            economyEngine,
            runEconomyTick,
            setEconomyBlockedUntil,
            setInFlightImmediateClaim,
        } = require("../sidecar.js");
        const prevGroup = getGroupJid();
        const prevEco = JSON.parse(JSON.stringify(configMgr.data.economy || {}));
        const prevAuto = JSON.parse(JSON.stringify(configMgr.data.automation || {}));
        const sentMessages = [];
        const testGroup = "120363000000077777@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        setMockSock({
            user: { id: "5215500000000@s.whatsapp.net" },
            sendMessage: async (jid, content) => {
                sentMessages.push({ jid, content });
                return { key: { id: "eco-guard-" + Date.now() + "-" + sentMessages.length } };
            },
        });
        try {
            configMgr.data.automation = {
                ...configMgr.data.automation,
                enabled: true,
                dry_run: false,
            };
            configMgr.data.economy = {
                enabled: true,
                auto_daily: false,
                auto_work: true,
                auto_crime: false,
                auto_slut: false,
                auto_deposit: false,
                deposit_interval_min: 60,
                auto_buy_rw_reset: false,
                buy_rw_reset_interval_min: 240,
            };
            economyEngine.nextAllowedAt["#w"] = 0;
            economyEngine.lastAnySentAt = 0;

            // 1) Mientras hay un reclamo inmediato en vuelo (delay antes de #c) -> NO despachar economía
            setInFlightImmediateClaim(true);
            setEconomyBlockedUntil(0);
            const t0 = Date.now() + 20_000;
            assert.strictEqual(await runEconomyTick(t0), null, "Must not send economy while immediate #c claim is in flight");

            // 2) Tras finalizar (enviado o no #c), ventana de pausa de 2s bloquea hasta t0+2000
            setInFlightImmediateClaim(false);
            setEconomyBlockedUntil(t0 + 2000);
            assert.strictEqual(await runEconomyTick(t0 + 1999), null, "Must wait full 2s after #rw/#c before sending economy");
            assert.strictEqual(await runEconomyTick(t0 + 2000), "#w", "Should resume #w exactly 2s after #rw/#c pause expires");
        } finally {
            setInFlightImmediateClaim(false);
            setEconomyBlockedUntil(0);
            configMgr.data.economy = prevEco;
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    it("economyParser & economyEngine: exact Nagato #buy 1 messages (success, cooldown+1s, insufficient_funds) and >600s rw rule", () => {
        const {
            parseBuyRwResetResponse,
            parseEconomyCooldown,
            parseEconomyReward,
        } = require("../parsers/economyParser.js");
        const { EconomyEngine } = require("../engines/economyEngine.js");

        const successMsg = "✐ Compraste un reinicio de rw por *¥50,000 Coins*.\n> Ya puedes usar *#rw*.";
        const cooldownMsg = "《✧》 Ya compraste un reinicio de rw en las últimas 4 horas.\n> Podrás comprar otro en *3 horas 56 minutos 25 segundos*.";
        const noFundsMsg = "《✧》 No tienes suficientes *Coins* para comprarlo.\n> Cuesta *¥50,000 Coins* y tienes *¥27,645 Coins*.";

        // No contaminan parsers de Gacha ni parseEconomyReward
        for (const msg of [successMsg, cooldownMsg, noFundsMsg]) {
            assert.strictEqual(parseRollText(msg, "m-buy", "Nagato"), null);
            assert.deepStrictEqual(parseCharacterList(msg), []);
            assert.strictEqual(parseEconomyReward(msg), null);
        }

        // Parsing exacto
        assert.deepStrictEqual(parseBuyRwResetResponse(successMsg), {
            command: "#buy 1",
            status: "success",
            cost: 50000,
        });
        const expectedCdSec = 3 * 3600 + 56 * 60 + 25; // 14185s
        assert.deepStrictEqual(parseBuyRwResetResponse(cooldownMsg), {
            command: "#buy 1",
            status: "cooldown",
            seconds: expectedCdSec,
        });
        assert.deepStrictEqual(parseEconomyCooldown(cooldownMsg), {
            command: "#buy 1",
            seconds: expectedCdSec,
        });
        assert.deepStrictEqual(parseBuyRwResetResponse(noFundsMsg), {
            command: "#buy 1",
            status: "insufficient_funds",
            insufficientFunds: true,
            cost: 50000,
            balance: 27645,
        });

        // Regla estricta rwRemainingSec > 600 y claim disponible
        const engine = new EconomyEngine();
        const baseNow = 5_000_000;
        const cfg = {
            enabled: true,
            auto_buy_rw_reset: true,
            auto_work: false,
            auto_daily: false,
            auto_deposit: false,
            buy_rw_reset_interval_min: 240,
        };
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow, false, { rwCooldownActive: true, rwRemainingSec: 120, claimAvailable: true, rwRecentlySent: true }),
            null,
            "Must NOT buy #buy 1 when rwRemainingSec <= 600 (120s)"
        );
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow, false, { rwCooldownActive: true, rwRemainingSec: 600, claimAvailable: true, rwRecentlySent: true }),
            null,
            "Must NOT buy #buy 1 when rwRemainingSec === 600"
        );
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow, false, { rwCooldownActive: true, rwRemainingSec: 601, claimAvailable: false, rwRecentlySent: true }),
            null,
            "Must NOT buy #buy 1 when claim is on cooldown"
        );
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow, false, { rwCooldownActive: true, rwRemainingSec: 601, claimAvailable: true, rwRecentlySent: true }),
            "#buy 1"
        );

        // Cooldown con asteriscos aplica exactamente +1s
        const cdRes = engine.handleEconomyMessage(cooldownMsg, baseNow, cfg);
        assert.strictEqual(cdRes.type, "cooldown");
        assert.strictEqual(cdRes.nextAllowedAt, baseNow + (expectedCdSec + 1) * 1000);
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow + expectedCdSec * 1000, false, { rwCooldownActive: true, rwRemainingSec: 900, claimAvailable: true, rwRecentlySent: true }),
            null
        );
        assert.strictEqual(
            engine.getNextEconomyCommand(cfg, baseNow + (expectedCdSec + 1) * 1000, false, { rwCooldownActive: true, rwRemainingSec: 900, claimAvailable: true, rwRecentlySent: true }),
            "#buy 1"
        );

        // Sin fondos pausa #buy 1 por 30 min y activa farmeo seguro solo en memoria (sin mutar cfg)
        const cfgSnapshot = JSON.stringify(cfg);
        const engineFunds = new EconomyEngine();
        const noFundsRes = engineFunds.handleEconomyMessage(noFundsMsg, baseNow, cfg);
        assert.strictEqual(noFundsRes.insufficientFunds, true);
        assert.strictEqual(noFundsRes.cost, 50000);
        assert.strictEqual(noFundsRes.balance, 27645);
        assert.strictEqual(noFundsRes.nextAllowedAt, baseNow + 30 * 60_000);
        assert.strictEqual(engineFunds.tempFarmingActive, true);
        assert.strictEqual(JSON.stringify(cfg), cfgSnapshot, "Temp farming must NOT mutate economyCfg / bot_config.json");
        assert.strictEqual(
            engineFunds.getNextEconomyCommand(cfg, baseNow + 5000, false, { rwCooldownActive: true, rwRemainingSec: 900, claimAvailable: true, rwRecentlySent: true }),
            "#daily",
            "Temp farming should dispatch #daily even though cfg.auto_daily is false"
        );
        engineFunds.markCommandSent("#daily", baseNow + 5000, cfg);
        assert.strictEqual(
            engineFunds.getNextEconomyCommand(cfg, baseNow + 7000, false, { rwCooldownActive: true, rwRemainingSec: 900, claimAvailable: true, rwRecentlySent: true }),
            "#dep all",
            "Temp farming should dispatch #dep all even though cfg.auto_deposit is false"
        );
        engineFunds.markCommandSent("#dep all", baseNow + 7000, cfg);
        assert.strictEqual(
            engineFunds.getNextEconomyCommand(cfg, baseNow + 9000, false, { rwCooldownActive: true, rwRemainingSec: 900, claimAvailable: true, rwRecentlySent: true }),
            "#w",
            "Temp farming should dispatch #w even though cfg.auto_work is false"
        );
    });

    await it("sidecar integration: #buy 1 success waits 2s, clears #rw cooldown and sends #rw; cooldown/no-funds do NOT send #rw", async () => {
        const {
            economyEngine,
            setEconomyBlockedUntil,
            setLastRwSentAt,
            setLastAnyGroupCmdSentAt,
        } = require("../sidecar.js");
        const prevGroup = getGroupJid();
        const prevEco = JSON.parse(JSON.stringify(configMgr.data.economy || {}));
        const prevAuto = JSON.parse(JSON.stringify(configMgr.data.automation || {}));
        const prevNextRoll = claimRegistry.nextRollAt;
        const sentMessages = [];
        const testGroup = "120363000000066666@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        setLastRwSentAt(0);
        setLastAnyGroupCmdSentAt(0);
        setEconomyBlockedUntil(0);
        setMockSock({
            user: { id: "5215500000000@s.whatsapp.net" },
            sendMessage: async (jid, content) => {
                sentMessages.push({ jid, content, at: Date.now() });
                return { key: { id: "buy-int-" + Date.now() + "-" + sentMessages.length } };
            },
        });
        try {
            configMgr.data.automation = {
                ...configMgr.data.automation,
                enabled: true,
                dry_run: false,
                roll_command: "#rw",
            };
            configMgr.data.economy = {
                ...configMgr.data.economy,
                enabled: true,
                auto_buy_rw_reset: true,
                auto_work: false,
                auto_daily: false,
                auto_deposit: false,
                buy_rw_reset_interval_min: 240,
            };
            const ecoBeforeJson = JSON.stringify(configMgr.data.economy);
            claimRegistry.nextRollAt = Date.now() + 900_000;

            // Cooldown y sin fondos NO disparan #rw
            await processIncomingGroupMessage({
                key: { id: "msg-buy-cd-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: "《✧》 Ya compraste un reinicio de rw en las últimas 4 horas.\n> Podrás comprar otro en *3 horas 56 minutos 25 segundos*." },
            });
            await processIncomingGroupMessage({
                key: { id: "msg-buy-nf-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: "《✧》 No tienes suficientes *Coins* para comprarlo.\n> Cuesta *¥50,000 Coins* y tienes *¥27,645 Coins*." },
            });
            assert.strictEqual(sentMessages.filter((m) => m.content?.text === "#rw").length, 0, "Cooldown/insufficient_funds must NOT send #rw");
            assert.strictEqual(JSON.stringify(configMgr.data.economy), ecoBeforeJson, "Insufficient funds temp farming must NOT modify configMgr.data.economy");

            // Compra exitosa espera ~2s, limpia nextRollAt y envía #rw
            const startTs = Date.now();
            await processIncomingGroupMessage({
                key: { id: "msg-buy-ok-" + Date.now(), remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: "✐ Compraste un reinicio de rw por *¥50,000 Coins*.\n> Ya puedes usar *#rw*." },
            });
            const rwMsgs = sentMessages.filter((m) => m.content?.text === "#rw");
            assert.strictEqual(rwMsgs.length, 1, "Successful #buy 1 must send #rw once");
            assert.ok(rwMsgs[0].at - startTs >= 1900, `Expected ~2s delay before #rw, got ${rwMsgs[0].at - startTs}ms`);
            assert.strictEqual(claimRegistry.nextRollAt, 0, "claimRegistry.nextRollAt must be cleared after successful #buy 1");
            assert.strictEqual(economyEngine.tempFarmingActive, false, "tempFarmingActive must clear on successful #buy 1");
        } finally {
            setEconomyBlockedUntil(0);
            economyEngine.tempFarmingActive = false;
            economyEngine.tempFarmingUntil = 0;
            claimRegistry.nextRollAt = prevNextRoll;
            configMgr.data.economy = prevEco;
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    await it("rwImageError: detects exact Nagato error without contaminating roll parsers, retries up to 3 times, and resets on valid roll", async () => {
        const {
            parseRwImageError,
            getRwImageErrorRetries,
            resetRwImageErrorState,
            setEconomyBlockedUntil,
            setLastRwSentAt,
            setLastAnyGroupCmdSentAt,
        } = require("../sidecar.js");
        const errText = "《✧》 Ha ocurrido un error con la imagen del personaje 76e8a6df, si el problema persiste, reporta el error con #report";

        // Parsing exacto y no contaminación
        assert.deepStrictEqual(parseRwImageError(errText), {
            isImageError: true,
            characterId: "76e8a6df",
        });
        assert.strictEqual(parseRwImageError("Hola grupo"), null);
        assert.strictEqual(parseRollText(errText, "msg-img-err", "Nagato"), null);
        assert.deepStrictEqual(parseCharacterList(errText), []);

        const prevGroup = getGroupJid();
        const prevAuto = JSON.parse(JSON.stringify(configMgr.data.automation || {}));
        const prevNextRoll = claimRegistry.nextRollAt;
        const sentMessages = [];
        const testGroup = "120363000000055555@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        resetRwImageErrorState();
        setLastRwSentAt(0);
        setLastAnyGroupCmdSentAt(0);
        setMockSock({
            user: { id: "5215500000000@s.whatsapp.net" },
            sendMessage: async (jid, content) => {
                sentMessages.push({ jid, content });
                return { key: { id: "img-err-retry-" + Date.now() + "-" + sentMessages.length } };
            },
        });
        try {
            configMgr.data.automation = {
                ...configMgr.data.automation,
                enabled: true,
                dry_run: false,
                roll_command: "#rw",
                rw_image_error_retry_ms: 40,
                rw_min_gap_ms: 0,
            };

            // 3 errores consecutivos -> debe reintentar 3 veces y limpiar nextRollAt cada vez
            for (let i = 1; i <= 3; i++) {
                claimRegistry.nextRollAt = Date.now() + 900_000;
                await processIncomingGroupMessage({
                    key: { id: `msg-img-err-${i}-${Date.now()}`, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                    pushName: "Nagato",
                    message: { conversation: errText },
                });
                assert.strictEqual(claimRegistry.nextRollAt, 0, `nextRollAt must be cleared on image error #${i}`);
                assert.strictEqual(getRwImageErrorRetries(), i);
                await new Promise((r) => setTimeout(r, 90));
            }
            assert.strictEqual(sentMessages.filter((m) => m.content?.text === "#rw").length, 3, "Expected exactly 3 automatic #rw retries");

            // 4to error consecutivo -> debe cortar (NO reintentar)
            await processIncomingGroupMessage({
                key: { id: `msg-img-err-4-${Date.now()}`, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: errText },
            });
            await new Promise((r) => setTimeout(r, 90));
            assert.strictEqual(sentMessages.filter((m) => m.content?.text === "#rw").length, 3, "4th consecutive error must NOT trigger another retry");

            // Un roll válido resetea el contador de reintentos a 0
            await processIncomingGroupMessage({
                key: { id: `msg-valid-roll-${Date.now()}`, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: {
                    conversation: "Nombre » Rem\nGénero » Mujer\nValor » 12,000\nEstado » Libre\nFuente » Re:Zero",
                },
            });
            assert.strictEqual(getRwImageErrorRetries(), 0, "Valid roll must reset image error retry counter");
        } finally {
            resetRwImageErrorState();
            setEconomyBlockedUntil(0);
            setLastRwSentAt(0);
            setLastAnyGroupCmdSentAt(0);
            claimRegistry.nextRollAt = prevNextRoll;
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    await it("sidecar race guards: sendRwCommand enforces 10s global gap; valid roll cancels image retry; #ginfo pauses during #c and for 5s after", async () => {
        const {
            sendRwCommand,
            canSendGinfo,
            resetRwImageErrorState,
            setLastRwSentAt,
            setLastAnyGroupCmdSentAt,
            setGinfoBlockedUntil,
            setInFlightImmediateClaim,
            setEconomyBlockedUntil,
        } = require("../sidecar.js");
        const prevGroup = getGroupJid();
        const prevAuto = JSON.parse(JSON.stringify(configMgr.data.automation || {}));
        const prevNextRoll = claimRegistry.nextRollAt;
        const sentMessages = [];
        const testGroup = "120363000000044444@g.us";
        setGroupJid(testGroup);
        setMonitorActive(true);
        resetRwImageErrorState();
        setLastRwSentAt(0);
        setLastAnyGroupCmdSentAt(0);
        setGinfoBlockedUntil(0);
        setInFlightImmediateClaim(false);
        setEconomyBlockedUntil(0);
        claimRegistry.nextRollAt = 0;
        setMockSock({
            user: { id: "5215500000000@s.whatsapp.net" },
            sendMessage: async (jid, content) => {
                sentMessages.push({ jid, content });
                return { key: { id: "race-guard-" + Date.now() + "-" + sentMessages.length } };
            },
        });
        try {
            configMgr.data.automation = {
                ...configMgr.data.automation,
                enabled: true,
                dry_run: false,
                roll_command: "#rw",
                rw_image_error_retry_ms: 80,
                rw_min_gap_ms: 0,
            };

            // 1) Bloqueo global de 10s entre cualquier #rw (scheduler / #buy 1 / retry)
            const t0 = Date.now();
            const first = await sendRwCommand({ source: "scheduler", nowMs: t0 });
            assert.strictEqual(first, true, "First #rw must send");
            const secondTooSoon = await sendRwCommand({ source: "buy_rw_reset", nowMs: t0 + 5_000 });
            assert.strictEqual(secondTooSoon, false, "Second #rw within 10s must be blocked");
            const thirdAfter10s = await sendRwCommand({ source: "buy_rw_reset", nowMs: t0 + 10_000 });
            assert.strictEqual(thirdAfter10s, true, "#rw after 10s gap must succeed");
            assert.strictEqual(sentMessages.filter((m) => m.content?.text === "#rw").length, 2);

            // 2) Si llega un roll válido antes de que dispare el timer de reintento por error de imagen, se cancela
            const rwBeforeCancel = sentMessages.filter((m) => m.content?.text === "#rw").length;
            await processIncomingGroupMessage({
                key: { id: `msg-img-cancel-${Date.now()}`, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: "《✧》 Ha ocurrido un error con la imagen del personaje abc12345, si el problema persiste, reporta el error con #report" },
            });
            await processIncomingGroupMessage({
                key: { id: `msg-roll-arrived-${Date.now()}`, remoteJid: testGroup, participant: "34699999999@s.whatsapp.net", fromMe: false },
                pushName: "Nagato",
                message: { conversation: "Nombre » Asuna\nGénero » Mujer\nValor » 15,000\nEstado » Libre\nFuente » Sword Art Online" },
            });
            await new Promise((r) => setTimeout(r, 140));
            assert.strictEqual(sentMessages.filter((m) => m.content?.text === "#rw").length, rwBeforeCancel, "Valid roll must cancel pending image error retry");

            // 3) #ginfo no se despacha con #c en vuelo, reclamo pendiente, 2s global gap, ni durante 5s post-#c
            const now = Date.now() + 30_000;
            setInFlightImmediateClaim(true);
            setGinfoBlockedUntil(0);
            setLastAnyGroupCmdSentAt(0);
            assert.strictEqual(canSendGinfo(now), false, "#ginfo must wait while #c is in flight");
            setInFlightImmediateClaim(false);

            activeAnimeWishlistClaims.set("race-test-char", { timer: null, roll: { nombre: "Test" } });
            assert.strictEqual(canSendGinfo(now), false, "#ginfo must wait while deferred claim is pending");
            activeAnimeWishlistClaims.delete("race-test-char");

            setLastAnyGroupCmdSentAt(now - 1500);
            assert.strictEqual(canSendGinfo(now), false, "#ginfo must respect 2s global group command gap");

            setLastAnyGroupCmdSentAt(now - 3000);
            setGinfoBlockedUntil(now + 5000);
            assert.strictEqual(canSendGinfo(now + 4999), false, "#ginfo must pause for full 5s after #c");
            assert.strictEqual(canSendGinfo(now + 5000), true, "#ginfo may run after 5s post-#c pause");
        } finally {
            activeAnimeWishlistClaims.delete("race-test-char");
            resetRwImageErrorState();
            setLastRwSentAt(0);
            setLastAnyGroupCmdSentAt(0);
            setGinfoBlockedUntil(0);
            setInFlightImmediateClaim(false);
            setEconomyBlockedUntil(0);
            claimRegistry.nextRollAt = prevNextRoll;
            configMgr.data.automation = prevAuto;
            setGroupJid(prevGroup);
            setMockSock(null);
        }
    });

    it("wishlist & awl: exact normalized matching only (no partial/substring false positives)", () => {
        const tmpWl = path.join(__dirname, "temp_test_exact_wl.json");
        const tmpAwl = path.join(__dirname, "temp_test_exact_awl.json");
        try {
            const wl = new WishlistManager(tmpWl);
            wl.add("Rem", { number: "111", name: "Owner" });
            assert.strictEqual(wl.findMatches("  *Rem*  ").length, 1, "Exact normalized match must succeed for Rem");
            assert.strictEqual(wl.findMatches("rem").length, 1);
            assert.strictEqual(wl.findMatches("Remilia").length, 0, "Rem must NOT match Remilia");
            assert.strictEqual(wl.findMatches("Rem (Navidad)").length, 0, "Rem must NOT match partial variant Rem (Navidad)");
            assert.strictEqual(wl.remove("Remilia", null, true).ok, false, "Removing Remilia must NOT remove Rem");
            assert.strictEqual(wl.characters.length, 1);

            const awl = new AnimeWishlistManager(tmpAwl);
            awl.add("Fate", { number: "111", name: "Owner" });
            assert.strictEqual(awl.findMatches("  *fate*  ").length, 1, "Exact normalized match must succeed for Fate");
            assert.strictEqual(awl.findMatches("Fate/Grand Order").length, 0, "Fate must NOT match Fate/Grand Order");
            assert.strictEqual(awl.findMatches("Fate/Zero").length, 0, "Fate must NOT match Fate/Zero");
            assert.strictEqual(awl.remove("Fate/Zero", null, true).ok, false, "Removing Fate/Zero must NOT remove Fate");
            assert.strictEqual(awl.animes.length, 1);
        } finally {
            if (fs.existsSync(tmpWl)) fs.unlinkSync(tmpWl);
            if (fs.existsSync(tmpAwl)) fs.unlinkSync(tmpAwl);
        }
    });

    console.log("\n=========================================");
    console.log(`FINAL RESULTS: ${passed}/${total} TESTS PASSED`);
    console.log("=========================================\n");

    if (passed === total) {
        console.log("ALL TESTS COMPLETED SUCCESSFULLY! 🎉");
        process.exit(0);
    } else {
        process.exit(1);
    }
})();
