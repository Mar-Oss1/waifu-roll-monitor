const {
    normalizeText,
    isRollStateClaimed,
    formatTimeAgo,
    parseRangeArgs,
} = require("../utils/text.js");
const {
    parseRollText,
    parseCharacterList,
} = require("../parsers/rollParsers.js");
const {
    formatQueueMessage,
    formatQueueStopped,
    formatQueueStatus,
    formatNotice,
} = require("../utils/formatMessage.js");

function createBotCommands({
    configMgr,
    specialCatalog,
    intocablesMgr,
    wishlistMgr,
    animeWishlistMgr,
    claimRegistry,
    characterRegistryMgr,
    getSock = () => null,
    isConnected = () => false,
    getGroupJid = () => null,
    getMyJid = () => null,
    getMyLid = () => null,
    getHaremQueue = () => [],
    setHaremQueue = () => {},
    getHaremSentCount = () => 0,
    setHaremSentCount = () => {},
    getAutoPausedByHarem = () => false,
    setAutoPausedByHarem = () => {},
    getHaremExtraDelaySec = () => 3.5,
    setHaremExtraDelaySec = () => {},
    getWinfoQueueActive = () => false,
    setWinfoQueueActive = () => {},
    getPendingTradeProposal = () => null,
    setPendingTradeProposal = () => {},
    getActiveLending = () => null,
    setActiveLending = () => {},
    getLastSeenRoll = () => null,
    throttledSend,
    broadcast = () => {},
    broadcastStateSummary = () => {},
    acceptPendingTrade,
    rejectPendingTrade,
    notifyRadarOpportunities,
    parseTradeProposalFromText,
    extractText,
    extractCharacterFromQuoted,
    jidNormalizedUser,
    messageCache = new Map(),
    parsedRollCache = new Map(),
    activeAnimeWishlistClaims = new Map(),
    getClaimCooldownRemainingSec = () => 0,
    getNextRollRemainingSec = () => 0,
    executeManualTradeAction,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    setLastWinfoSentAt = () => {},
    resolveCanonicalUser = (jid, fb) => fb || String(jid || "").split("@")[0],
    setPendingLending = () => {},
    setPending = () => {},
} = {}) {
    async function handleBotCommand(cmdText, replyFn, isPrivate = false, quoted = null, m = null, context = {}) {
        const raw = (cmdText || "").trim();
        if (!raw.startsWith(".")) return false;
        const parts = raw.slice(1).trim().split(/\s+/);
        const mainCmd = parts[0]?.toLowerCase();
        if (!mainCmd) return false;
        const subCmd = parts[1]?.toLowerCase();
        const arg = parts.slice(2).join(" ").trim();
        const fullArg = parts.slice(1).join(" ").trim();

        const isOwner = Boolean(context?.isOwner);
        const sender = context?.sender || (m ? jidNormalizedUser(m.key?.participant || m.key?.remoteJid || "") : (getMyJid() || ""));
        const senderNum = context?.user?.number || (sender ? sender.split("@")[0].split(":")[0] : "usuario");
        const pushName = context?.pushName || context?.user?.name || m?.pushName || senderNum;
        const callerUser = context?.user || { jid: sender, number: senderNum, name: pushName };

        // ─────────────────────────────────────────────
        // 1. .wish / .wl / .ws / .deseo / .wishlist (PÚBLICO)
        // ─────────────────────────────────────────────
        const WISH_CMDS = new Set(["wish", "deseo", "wishlist", "wl", "ws"]);
        if (WISH_CMDS.has(mainCmd)) {
            const isAdd = ["add", "a", "+"].includes(subCmd);
            const isRemove = ["remove", "del", "rm", "r", "-"].includes(subCmd);
            const isList = ["list", "l", "ls"].includes(subCmd);

            if (isAdd) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const target = arg || charInfo?.nombre;
                if (target) {
                    const res = wishlistMgr.add(target, callerUser);
                    if (res.ok) {
                        broadcast({ type: "wishlist_updated", wishlist: wishlistMgr.characters });
                        const fuenteStr = (charInfo?.nombre === target && charInfo.fuente) ? ` (${charInfo.fuente})` : "";
                        if (res.isNewChar) {
                            await replyFn(
                                `🌟 *Wishlist:* Agregado *${target}*${fuenteStr} a los deseos por @${senderNum}. Total: ${wishlistMgr.items.length}`,
                                [sender]
                            );
                        } else {
                            await replyFn(
                                `🌟 *Wishlist:* @${senderNum} te has sumado a los deseos de *${target}*${fuenteStr}. Total interesados: ${res.entry.users.length}`,
                                [sender]
                            );
                        }
                    } else if (res.error === "ALREADY_IN_USER_WISHLIST") {
                        await replyFn(`⚠️ *Wishlist:* @${senderNum} ya tienes a *${target}* en tu lista de deseos.`, [sender]);
                    } else {
                        await replyFn(`⚠️ *Wishlist:* *${target}* ya estaba en la lista.`);
                    }
                } else {
                    await replyFn(`⚠️ *Wishlist:* Indica el nombre o responde a un roll con *.wish add* (atajo: *.wl a <nombre>*)`);
                }
                return true;
            }

            if (isRemove) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const target = arg || charInfo?.nombre;
                if (target) {
                    const res = wishlistMgr.remove(target, callerUser, isOwner);
                    if (res.ok) {
                        broadcast({ type: "wishlist_updated", wishlist: wishlistMgr.characters });
                        if (res.removedCompletely) {
                            const adminStr = isOwner ? " *(Admin)*" : "";
                            await replyFn(`🗑️ *Wishlist${adminStr}:* Removido *${res.charName}* de la Wishlist global. Total: ${wishlistMgr.items.length}`);
                        } else {
                            await replyFn(
                                `🗑️ *Wishlist:* @${senderNum} te has retirado de los deseos de *${res.charName}*. (Aún deseado por ${res.remainingUsers} usuario(s)).`,
                                [sender]
                            );
                        }
                    } else if (res.error === "NOT_YOUR_WISH") {
                        await replyFn(
                            `⚠️ *Wishlist:* @${senderNum} No puedes remover a *${res.entry.name}* porque no fuiste tú quien lo agregó a la lista.`,
                            [sender]
                        );
                    } else {
                        await replyFn(`⚠️ *Wishlist:* *${target}* no se encontró en la lista.`);
                    }
                } else {
                    await replyFn(`⚠️ *Wishlist:* Indica el nombre a remover o responde a un roll con *.wish remove* (atajo: *.wl r <nombre>*)`);
                }
                return true;
            }

            if (!subCmd && quoted) {
                const charInfo = extractCharacterFromQuoted(quoted);
                if (charInfo?.nombre) {
                    const res = wishlistMgr.add(charInfo.nombre, callerUser);
                    if (res.ok) {
                        broadcast({ type: "wishlist_updated", wishlist: wishlistMgr.characters });
                        const fuenteStr = charInfo.fuente ? ` (${charInfo.fuente})` : "";
                        if (res.isNewChar) {
                            await replyFn(
                                `🌟 *Wishlist:* Agregado *${charInfo.nombre}*${fuenteStr} a los deseos por @${senderNum}. Total: ${wishlistMgr.items.length}`,
                                [sender]
                            );
                        } else {
                            await replyFn(
                                `🌟 *Wishlist:* @${senderNum} te has sumado a los deseos de *${charInfo.nombre}*${fuenteStr}. Total interesados: ${res.entry.users.length}`,
                                [sender]
                            );
                        }
                    } else if (res.error === "ALREADY_IN_USER_WISHLIST") {
                        await replyFn(`⚠️ *Wishlist:* @${senderNum} ya tienes a *${charInfo.nombre}* en tu lista de deseos.`, [sender]);
                    } else {
                        await replyFn(`⚠️ *Wishlist:* *${charInfo.nombre}* ya estaba en tu lista.`);
                    }
                    return true;
                }
            }

            if (subCmd === "sync") {
                if (!isOwner) {
                    await replyFn(`⛔ @${senderNum} Solo el dueño puede ejecutar *.wl sync*.`, [sender]);
                    return true;
                }
                const targetArg = parts.slice(2).join(" ").trim().replace(/^@/, "");
                const targetCanon = targetArg ? resolveCanonicalUser(targetArg, targetArg) : null;
                const toSync = wishlistMgr.items.filter((item) => {
                    if (!targetCanon) return true;
                    return (item.users || []).some((u) => {
                        const uCanon = resolveCanonicalUser(u.jid || u.number, u.name);
                        return u.number === targetArg || normalizeText(uCanon) === normalizeText(targetCanon);
                    });
                });
                if (toSync.length === 0) {
                    await replyFn(`ℹ️ *Wishlist Sync:* No hay personajes en la WL${targetArg ? ` para ${targetCanon}` : ""}.`);
                    return true;
                }
                await replyFn(`🔄 *Wishlist Sync:* Auditando *${toSync.length}* personaje(s) (1 \`#winfo\` cada 6s)...`);
                (async () => {
                    for (let i = 0; i < toSync.length; i++) {
                        if (!isConnected() || !getGroupJid()) break;
                        await throttledSend(getGroupJid(), { text: `#winfo ${toSync[i].name}` });
                        if (i < toSync.length - 1) await new Promise((r) => setTimeout(r, 6000));
                    }
                })().catch(() => null);
                return true;
            }

            if (isList || !subCmd) {
                const items = wishlistMgr.items;
                if (items.length === 0) {
                    await replyFn(`🌟 *Wishlist:* La lista de deseos está vacía.\nUsa: *.wish add <nombre>* o cita un roll con *.wish add* (atajo: *.wl a <nombre>*)`);
                } else {
                    const allMentions = [];
                    const grouped = new Map();
                    for (const item of items) {
                        if (item.users && item.users.length > 0) {
                            const seenCanon = new Set();
                            for (const u of item.users) {
                                if (u.jid && !allMentions.includes(u.jid)) allMentions.push(u.jid);
                                const canon = resolveCanonicalUser(u.jid || u.number, u.name);
                                const key = normalizeText(canon) || u.number || u.name;
                                if (seenCanon.has(key)) continue;
                                seenCanon.add(key);
                                if (!grouped.has(key)) grouped.set(key, { label: canon, chars: [] });
                                grouped.get(key).chars.push(item.name);
                            }
                        } else {
                            const key = "__owner__";
                            if (!grouped.has(key)) grouped.set(key, { label: "Dueño / General", chars: [] });
                            grouped.get(key).chars.push(item.name);
                        }
                    }
                    const lines = Array.from(grouped.values()).map(
                        (g) => `👤 *${g.label}* (${g.chars.length}): ${g.chars.join(", ")}`
                    );
                    const text = `🌟 *WISHLIST GLOBAL (${items.length} personajes):*\n\n` + lines.join("\n\n");
                    await replyFn(text, allMentions);
                }
                return true;
            }
        }

        // ─────────────────────────────────────────────
        // 1A-BIS. .alias @cuenta Nombre (SOLO DUEÑO)
        // ─────────────────────────────────────────────
        if (mainCmd === "alias") {
            if (!isOwner) {
                await replyFn(`⛔ @${senderNum} Solo el dueño puede gestionar alias de usuarios.`, [sender]);
                return true;
            }
            const aliasArgs = parts.slice(1);
            const sub = (aliasArgs[0] || "").toLowerCase();
            configMgr.data.user_aliases = configMgr.data.user_aliases || {};
            if (!sub || sub === "list" || sub === "ver") {
                const entries = Object.entries(configMgr.data.user_aliases);
                if (entries.length === 0) {
                    await replyFn("ℹ️ No hay alias configurados. Usa: *.alias @cuenta Nombre*");
                } else {
                    const lines = entries.map(([k, v]) => `• \`${k}\` → *${v}*`);
                    await replyFn(`👥 *Alias de Usuarios (${entries.length}):*\n` + lines.join("\n"));
                }
                return true;
            }
            if ((sub === "del" || sub === "remove" || sub === "r") && aliasArgs[1]) {
                const key = aliasArgs[1].replace(/^@/, "").split("@")[0].split(":")[0];
                if (configMgr.data.user_aliases[key]) {
                    delete configMgr.data.user_aliases[key];
                    configMgr.save();
                    await replyFn(`🗑️ Alias eliminado para \`${key}\`.`);
                } else {
                    await replyFn(`⚠️ No se encontró alias para \`${key}\`.`);
                }
                return true;
            }
            if (aliasArgs.length >= 2) {
                const key = aliasArgs[0].replace(/^@/, "").split("@")[0].split(":")[0];
                const canonicalName = aliasArgs.slice(1).join(" ").trim();
                if (key && canonicalName) {
                    configMgr.data.user_aliases[key] = canonicalName;
                    configMgr.save();
                    await replyFn(`✅ Alias guardado: \`${key}\` → *${canonicalName}*`);
                    return true;
                }
            }
            await replyFn("⚠️ Uso: *.alias @cuenta Nombre* | *.alias list* | *.alias del @cuenta*");
            return true;
        }

        // ─────────────────────────────────────────────
        // 1B. .awish / .awl / .awishlist / .animewl / .animewish (PÚBLICO)
        // ─────────────────────────────────────────────
        const ANIME_WISH_CMDS = new Set(["awish", "awl", "awishlist", "animewl", "animewish"]);
        if (ANIME_WISH_CMDS.has(mainCmd)) {
            const isAdd = ["add", "a", "+"].includes(subCmd);
            const isRemove = ["remove", "del", "rm", "r", "-"].includes(subCmd);
            const isList = ["list", "l", "ls"].includes(subCmd);

            if (isAdd) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const target = arg || charInfo?.fuente;
                if (target) {
                    const res = animeWishlistMgr.add(target, callerUser);
                    if (res.ok) {
                        broadcast({ type: "anime_wishlist_updated", animes: animeWishlistMgr.animes });
                        if (res.isNewAnime) {
                            await replyFn(
                                `🎬 🌟 *Anime Wishlist:* Agregado anime *${target}* a los deseos por @${senderNum}. Total animes: ${animeWishlistMgr.items.length}`,
                                [sender]
                            );
                        } else {
                            await replyFn(
                                `🎬 🌟 *Anime Wishlist:* @${senderNum} te has sumado a los deseos del anime *${target}*. Total interesados: ${res.entry.users.length}`,
                                [sender]
                            );
                        }
                    } else if (res.error === "ALREADY_IN_USER_WISHLIST") {
                        await replyFn(`⚠️ *Anime Wishlist:* @${senderNum} ya tienes *${target}* en tus animes deseados.`, [sender]);
                    } else {
                        await replyFn(`⚠️ *Anime Wishlist:* *${target}* ya estaba en la lista.`);
                    }
                } else {
                    await replyFn(`⚠️ *Anime Wishlist:* Indica el nombre del anime o responde a un roll con *.awish add* (atajo: *.awl a <anime>* o *.awl + <anime>*)`);
                }
                return true;
            }

            if (isRemove) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const target = arg || charInfo?.fuente;
                if (target) {
                    const res = animeWishlistMgr.remove(target, callerUser, isOwner);
                    if (res.ok) {
                        broadcast({ type: "anime_wishlist_updated", animes: animeWishlistMgr.animes });
                        if (res.removedCompletely) {
                            const adminStr = isOwner ? " *(Admin)*" : "";
                            await replyFn(`🗑️ *Anime Wishlist${adminStr}:* Removido anime *${res.animeName}* de la Anime Wishlist global. Total: ${animeWishlistMgr.items.length}`);
                        } else {
                            await replyFn(
                                `🗑️ *Anime Wishlist:* @${senderNum} te has retirado de los deseos de *${res.animeName}*. (Aún deseado por ${res.remainingUsers} usuario(s)).`,
                                [sender]
                            );
                        }
                    } else if (res.error === "NOT_YOUR_WISH") {
                        await replyFn(
                            `⚠️ *Anime Wishlist:* @${senderNum} No puedes remover el anime *${res.entry.name}* porque no fuiste tú quien lo agregó a la lista.`,
                            [sender]
                        );
                    } else {
                        await replyFn(`⚠️ *Anime Wishlist:* *${target}* no se encontró en la lista de animes.`);
                    }
                } else {
                    await replyFn(`⚠️ *Anime Wishlist:* Indica el nombre del anime a remover o responde a un roll con *.awish remove* (atajo: *.awl r <anime>* o *.awl - <anime>*)`);
                }
                return true;
            }

            if (!subCmd && quoted) {
                const charInfo = extractCharacterFromQuoted(quoted);
                if (charInfo?.fuente) {
                    const res = animeWishlistMgr.add(charInfo.fuente, callerUser);
                    if (res.ok) {
                        broadcast({ type: "anime_wishlist_updated", animes: animeWishlistMgr.animes });
                        if (res.isNewAnime) {
                            await replyFn(
                                `🎬 🌟 *Anime Wishlist:* Agregado anime *${charInfo.fuente}* a los deseos por @${senderNum}. Total animes: ${animeWishlistMgr.items.length}`,
                                [sender]
                            );
                        } else {
                            await replyFn(
                                `🎬 🌟 *Anime Wishlist:* @${senderNum} te has sumado a los deseos del anime *${charInfo.fuente}*. Total interesados: ${res.entry.users.length}`,
                                [sender]
                            );
                        }
                    } else if (res.error === "ALREADY_IN_USER_WISHLIST") {
                        await replyFn(`⚠️ *Anime Wishlist:* @${senderNum} ya tienes *${charInfo.fuente}* en tu lista de animes deseados.`, [sender]);
                    } else {
                        await replyFn(`⚠️ *Anime Wishlist:* *${charInfo.fuente}* ya estaba en tu lista.`);
                    }
                    return true;
                }
            }

            if (isList || !subCmd) {
                const items = animeWishlistMgr.items;
                if (items.length === 0) {
                    await replyFn(`🎬 🌟 *Anime Wishlist:* La lista de animes deseados está vacía.\nUsa: *.awish add <anime>* o cita un roll con *.awl a* (atajo: *.awl + <anime>*)`);
                } else {
                    const allMentions = [];
                    const lines = items.map((item, idx) => {
                        let usersStr = "";
                        if (item.users && item.users.length > 0) {
                            const tags = item.users.map(u => {
                                if (u.jid && !allMentions.includes(u.jid)) allMentions.push(u.jid);
                                return `@${u.number || u.name}`;
                            });
                            usersStr = `\n   ↳ Deseado por: ${tags.join(", ")}`;
                        } else {
                            usersStr = `\n   ↳ Deseado por: _Dueño / General_`;
                        }
                        return `${idx + 1}. *${item.name}*${usersStr}`;
                    });
                    const text = `🎬 🌟 *Anime Wishlist Global (${items.length} animes):*\n\n` + lines.join("\n\n");
                    await replyFn(text, allMentions);
                }
                return true;
            }
        }

        // ─────────────────────────────────────────────
        // 2. .intocable / .intocables / .proteger / .i / .into (SOLO DUEÑO)
        // ─────────────────────────────────────────────
        const INTOCABLE_CMDS = new Set(["intocable", "intocables", "proteger", "i", "into"]);
        if (INTOCABLE_CMDS.has(mainCmd)) {
            if (!isOwner) {
                await replyFn(`⚠️ @${senderNum} Este comando está reservado únicamente para el dueño del bot.`, [sender]);
                return true;
            }

            const isAdd = ["add", "a", "+"].includes(subCmd);
            const isAnime = ["anime", "an"].includes(subCmd);
            const isRemove = ["remove", "del", "rm", "r", "-"].includes(subCmd);
            const isList = ["list", "l", "ls"].includes(subCmd);

            if (isAdd) {
                const charInfo = extractCharacterFromQuoted(quoted);

                // Opción 1: Proteger anime explícito citado (.i add anime o .i a an)
                if ((arg.toLowerCase() === "anime" || arg.toLowerCase() === "an" || arg.toLowerCase() === "serie") && charInfo?.fuente) {
                    const added = intocablesMgr.addAnime(charInfo.fuente);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    if (added) {
                        await replyFn(`🌸 *Anime intocable agregado:* *${charInfo.fuente}* protegido de trades.\nNingún personaje de este anime podrá salir en trade.`);
                    } else {
                        await replyFn(`⚠️ *Intocables:* El anime *${charInfo.fuente}* ya estaba protegido.`);
                    }
                    return true;
                }

                // Opción 2: Proteger anime por texto escrito (.i add anime <nombre> o .i a an <nombre>)
                if (arg.toLowerCase().startsWith("anime ") || arg.toLowerCase().startsWith("an ")) {
                    const animeName = arg.replace(/^(anime|an)\s+/i, "").trim();
                    const added = intocablesMgr.addAnime(animeName);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    await replyFn(added ? `🌸 *Anime intocable agregado:* *${animeName}* protegido de trades.` : `⚠️ *Intocables:* El anime *${animeName}* ya estaba en la lista.`);
                    return true;
                }

                // Opción 3: Proteger personaje (del mensaje citado o del argumento escrito)
                const targetName = (arg && arg.toLowerCase() !== "anime" && arg.toLowerCase() !== "an" && arg.toLowerCase() !== "serie") ? arg : charInfo?.nombre;
                if (targetName) {
                    const added = intocablesMgr.addPersonaje(targetName);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    const fuenteStr = (charInfo?.nombre === targetName && charInfo.fuente) ? ` (${charInfo.fuente})` : "";
                    if (added) {
                        await replyFn(`🔒 *Intocable agregado:* *${targetName}*${fuenteStr} protegido de trades.\nNUNCA saldrá en trades automáticos ni manuales.`);
                    } else {
                        await replyFn(`⚠️ *Intocables:* *${targetName}* ya estaba en tu lista de protegidos.`);
                    }
                } else {
                    await replyFn(`⚠️ *Intocables:* No se detectó ningún personaje.\n💡 Responde directamente a un mensaje de roll con *.i add* o escribe *.i add <nombre>*`);
                }
                return true;
            }

            if (isAnime) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const targetAnime = arg || charInfo?.fuente;
                if (targetAnime) {
                    const added = intocablesMgr.addAnime(targetAnime);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    await replyFn(added ? `🌸 *Anime intocable agregado:* *${targetAnime}* protegido de trades.` : `⚠️ *Intocables:* El anime *${targetAnime}* ya estaba en la lista.`);
                } else {
                    await replyFn(`⚠️ *Intocables:* Indica el anime o responde a un roll con *.i anime <nombre>*`);
                }
                return true;
            }

            if (isRemove) {
                const charInfo = extractCharacterFromQuoted(quoted);
                const target = arg || charInfo?.nombre;
                if (target) {
                    const cleanTarget = target.replace(/^(anime|an)\s+/i, "").trim();
                    const removed = intocablesMgr.removePersonaje(cleanTarget) ||
                                    intocablesMgr.removeAnime(cleanTarget) ||
                                    intocablesMgr.removePersonaje(target) ||
                                    intocablesMgr.removeAnime(target);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    await replyFn(removed ? `🔓 *Intocables:* Desprotegido *${cleanTarget || target}*.` : `⚠️ *Intocables:* *${cleanTarget || target}* no estaba en la lista.`);
                } else {
                    await replyFn(`⚠️ *Intocables:* Indica el nombre a desproteger o responde al mensaje con *.i remove*`);
                }
                return true;
            }

            // Si responde a un mensaje con solo .intocable o .i sin subcomando (atajo rápido)
            if (!subCmd && quoted) {
                const charInfo = extractCharacterFromQuoted(quoted);
                if (charInfo?.nombre) {
                    const added = intocablesMgr.addPersonaje(charInfo.nombre);
                    broadcast({ type: "intocables_updated", intocables: { animes: intocablesMgr.animes, personajes: intocablesMgr.personajes } });
                    const fuenteStr = charInfo.fuente ? ` (${charInfo.fuente})` : "";
                    if (added) {
                        await replyFn(`🔒 *Intocable agregado:* *${charInfo.nombre}*${fuenteStr} protegido de trades.\nNUNCA saldrá en trades automáticos ni manuales.`);
                    } else {
                        await replyFn(`⚠️ *Intocables:* *${charInfo.nombre}* ya estaba protegido.`);
                    }
                    return true;
                }
            }

            if (isList || !subCmd) {
                const pjs = intocablesMgr.personajes;
                const ans = intocablesMgr.animes;
                let text = `🔒 *INTOCABLES Y PROTEGIDOS DE TRADE:*\n\n` +
                           `👤 *Personajes (${pjs.length}):*\n` + (pjs.length ? pjs.map(p => `• ${p}`).join("\n") : "_Ninguno_") + `\n\n` +
                           `🌸 *Animes (${ans.length}):*\n` + (ans.length ? ans.map(a => `• ${a}`).join("\n") : "_Ninguno_");
                await replyFn(text);
                return true;
            }
        }

        // ─────────────────────────────────────────────
        // 3. .trade / .t (SOLO DUEÑO)
        // ─────────────────────────────────────────────
        const TRADE_CMDS = new Set(["trade", "t"]);
        if (TRADE_CMDS.has(mainCmd)) {
            if (!isOwner) {
                await replyFn(`⚠️ @${senderNum} Este comando está reservado únicamente para el dueño del bot.`, [sender]);
                return true;
            }

            if (["on", "enable", "1"].includes(subCmd)) {
                configMgr.data.trade = configMgr.data.trade || {};
                configMgr.data.trade.enabled = true;
                configMgr.save();
                const evt = claimRegistry.logEvent("trade_config", "Trade Engine ACTIVADO por el dueño");
                broadcast({ type: "event_logged", event: evt });
                broadcastStateSummary("Trade Engine: ACTIVADO");
                await replyFn(`⚡ *Trade Engine:* ACTIVADO`);
                return true;
            }
            if (["off", "disable", "0"].includes(subCmd)) {
                configMgr.data.trade = configMgr.data.trade || {};
                configMgr.data.trade.enabled = false;
                configMgr.save();
                const evt = claimRegistry.logEvent("trade_config", "Trade Engine DESACTIVADO por el dueño");
                broadcast({ type: "event_logged", event: evt });
                broadcastStateSummary("Trade Engine: DESACTIVADO");
                await replyFn(`🛑 *Trade Engine:* DESACTIVADO`);
                return true;
            }
            if (["ok", "si", "aceptar", "accept", "y"].includes(subCmd)) {
                let res = await acceptPendingTrade("whatsapp_owner");
                if (!res.ok && quoted?.text) {
                    const manualOwnerOpts = {
                        owner_name: configMgr.data.automation?.owner_name || "マーヴィン",
                        myUser: getMyJid() ? getMyJid().split("@")[0].split(":")[0] : "",
                        myLid: getMyLid() ? getMyLid().split("@")[0].split(":")[0] : "",
                        isOwner: true,
                    };
                    const parsed = parseTradeProposalFromText(quoted.text, manualOwnerOpts);
                    if (parsed) {
                        res = await executeManualTradeAction("accept", parsed, quoted, "whatsapp_owner_quote");
                    }
                }
                if (!res.ok) {
                    const evt = claimRegistry.logEvent("trade_error", `Error al aceptar trade: ${res.error}`);
                    broadcast({ type: "event_logged", event: evt });
                    await replyFn(`⚠️ *Error Trade:* ${res.error}`);
                } else {
                    await replyFn(`✅ *Trade Aceptado:* Entregaste *${res.proposal.pjRequested}* a cambio de *${res.proposal.pjOffered}*`);
                }
                return true;
            }
            if (["no", "rechazar", "cancel", "n"].includes(subCmd)) {
                let res = await rejectPendingTrade("whatsapp_owner", "Rechazado por el dueño vía WhatsApp");
                if (!res.ok && quoted?.text) {
                    const manualOwnerOpts = {
                        owner_name: configMgr.data.automation?.owner_name || "マーヴィン",
                        myUser: getMyJid() ? getMyJid().split("@")[0].split(":")[0] : "",
                        myLid: getMyLid() ? getMyLid().split("@")[0].split(":")[0] : "",
                        isOwner: true,
                    };
                    const parsed = parseTradeProposalFromText(quoted.text, manualOwnerOpts);
                    if (parsed) {
                        res = await executeManualTradeAction("reject", parsed, quoted, "whatsapp_owner_quote", "Rechazado por el dueño citando mensaje");
                    }
                }
                if (!res.ok) {
                    const evt = claimRegistry.logEvent("trade_error", `Error al rechazar trade: ${res.error}`);
                    broadcast({ type: "event_logged", event: evt });
                    await replyFn(`⚠️ *Error Trade:* ${res.error}`);
                } else {
                    await replyFn(`🚫 *Trade Rechazado:* Se rechazó la oferta de *${res.proposal.pjOffered}* por tu *${res.proposal.pjRequested}*`);
                }
                return true;
            }
            if (["status", "estado", "s"].includes(subCmd) || !subCmd) {
                const t = configMgr.data.trade || {};
                const p = getPendingTradeProposal();
                let text = `⚡ *ESTADO DEL TRADE ENGINE:*\n` +
                           `• Estado: ${t.enabled ? "✅ Activo" : "❌ Pausado (usa .t on)"}\n` +
                           `• Margen permitido: ±${t.margin_percent || 15}%\n` +
                           `• Auto-aceptar favoritos: ${t.auto_accept_favorites ? "Sí" : "No"}\n` +
                           `• Auto-rechazar intocables: ${t.auto_reject_intocables ? "Sí" : "No"}\n\n`;
                if (p) {
                    const rem = Math.max(0, Math.ceil((p.expiresAt - Date.now()) / 1000));
                    text += `⏳ *Trade Pendiente (${rem}s restantes):*\n` +
                            `• Ofrecen: ${p.pjOffered}\n` +
                            `• Piden: ${p.pjRequested}\n` +
                            `• Motivo: ${p.reason}\n` +
                            `Usa *.t ok* o *.t no*`;
                } else {
                    text += `_No hay trades pendientes en este momento._`;
                }
                await replyFn(text);
                return true;
            }
        }

        // ─────────────────────────────────────────────
        // 4. .status / .estado / .s / .st (PÚBLICO)
        // ─────────────────────────────────────────────
        const STATUS_CMDS = new Set(["status", "estado", "s", "st"]);
        if (STATUS_CMDS.has(mainCmd)) {
            const cSec = getClaimCooldownRemainingSec();
            const rSec = getNextRollRemainingSec();
            const radStats = characterRegistryMgr.getStats();
            const st = `🤖 *ESTADO GENERAL DEL BOT:*\n` +
                       `• WhatsApp: ${isConnected() ? "✅ Conectado" : "❌ Desconectado"}\n` +
                       `• Próximo #rw: ${Math.floor(rSec / 60)}m ${rSec % 60}s\n` +
                       `• Cooldown #c: ${Math.floor(cSec / 60)}m ${cSec % 60}s\n` +
                       `• Cola Harem: ${getHaremQueue().length} pendientes\n` +
                       `• Radar: ${radStats.total} registrados (${radStats.libres} libres, ${radStats.reclamados} con dueño)\n` +
                       `• Wishlist: ${wishlistMgr.items.length} personajes | ${animeWishlistMgr.items.length} animes\n` +
                       `• Intocables: ${intocablesMgr.personajes.length} personajes | ${intocablesMgr.animes.length} animes\n` +
                       `• Préstamos activos: ${claimRegistry.lending?.stats?.totalPrestamos || 0} hechos | ${claimRegistry.lending?.stats?.totalDevueltos || 0} devueltos`;
            await replyFn(st);
            return true;
        }

        // ─────────────────────────────────────────────
        // 5. .wimage / .harem / .w / .h (PÚBLICO) Y .winfo / .wi / .wf (PÚBLICO)
        // ─────────────────────────────────────────────
        const WIMAGE_CMDS = new Set(["harem", "wimage", "h", "w"]);
        const WINFO_CMDS = new Set(["winfo", "wi", "wf"]);
        if (WIMAGE_CMDS.has(mainCmd) || WINFO_CMDS.has(mainCmd)) {
            const isWinfo = WINFO_CMDS.has(mainCmd);
            const cmdPrefix = isWinfo ? "#winfo" : (configMgr.data.automation?.wimage_command || "#wimage");
            const cmdLabel = isWinfo ? "winfo" : "wimage";

            if (["stop", "cancel", "detener", "parar", "s", "x"].includes(subCmd)) {
                const prev = getHaremQueue().length;
                setHaremQueue([]);
                setAutoPausedByHarem(false);
                setWinfoQueueActive(false);
                setLastWinfoSentAt(0);
                broadcast({ type: "harem_cleared" });
                broadcastStateSummary(`🛑 Cola de ${cmdLabel} vaciada`);
                await replyFn(formatQueueStopped({ cmdLabel, canceledCount: prev }));
                return true;
            }

            if (["status", "estado", "st"].includes(subCmd)) {
                await replyFn(formatQueueStatus({
                    cmdLabel,
                    remaining: getHaremQueue().length,
                    sentCount: getHaremSentCount(),
                    intervalSec: configMgr.data.whatsapp.wimage_interval_sec || 3.5,
                    jitterSec: configMgr.data.whatsapp.wimage_jitter_sec || 0.4,
                }));
                return true;
            }

            if (getHaremQueue().length > 0) {
                await replyFn(formatNotice({
                    emoji: "⚠️",
                    title: "COLA EN CURSO",
                    lines: [
                        `Ya se están procesando personajes (\`${getHaremQueue().length}\` restantes).`,
                        "Usa `.w stop` o `.wi stop` si deseas cancelarla.",
                    ],
                }));
                return true;
            }

            // Obtener texto del mensaje citado (o del último mensaje del grupo en memoria)
            let haremText = quoted?.text || null;
            if (!haremText) {
                for (const [id, msgObj] of Array.from(messageCache.entries()).reverse()) {
                    const txt = extractText(msgObj.message);
                    if (txt && (txt.includes("(") || txt.includes("»") || txt.includes("["))) {
                        const parsed = parseCharacterList(txt);
                        if (parsed.length >= 2) {
                            haremText = txt;
                            break;
                        }
                    }
                }
            }

            if (!haremText) {
                await replyFn(formatNotice({
                    emoji: "⚠️",
                    title: `${cmdLabel.toUpperCase()} • SIN LISTA`,
                    lines: [
                        "No se detectó ninguna lista de harem o ficha de anime.",
                        "Responde al mensaje citándolo con `.w` o `.winfo` (ej: `.w 15k 19k`).",
                    ],
                }));
                return true;
            }

            // Registrar y actualizar personajes en el Radar
            const allCharsInSheet = parseCharacterList(haremText);
            const isAnime = /^\*?[^*]+?\*?\s*\(\s*\d+\s*(?:personajes|waifus)/i.test(haremText) ||
                            /(?:anime|serie)\s*[»:=]/i.test(haremText) ||
                            /[*_~`❀✿❖🌸✦★☆•»\-–—◆◇■□⚜👑🎗♦\s]*(?:nombre|serie|anime|fuente)\s*[»:=]/iu.test(haremText);
            const sourceKind = isWinfo ? "winfo" : (isAnime ? "anime" : "harem");
            const recorded = characterRegistryMgr.recordBatch(allCharsInSheet, sourceKind);
            notifyRadarOpportunities(recorded, getGroupJid()).catch(() => null);

            // Evaluar rango opcional [minValor] [maxValor]
            const range = parseRangeArgs(parts.slice(1));
            let characters = parseCharacterList(haremText, range);

            // Fallback: tarjeta individual de roll (#rw) donde parseCharacterList ya ignora metadatos como Valor/Evento
            if (characters.length === 0 && allCharsInSheet.length === 0) {
                const roll = parseRollText(haremText);
                if (roll?.nombre) {
                    const inMin = range.minVal === null || roll.valor >= range.minVal;
                    const inMax = range.maxVal === null || roll.valor <= range.maxVal;
                    if (inMin && inMax) {
                        characters = [{
                            nombre: roll.nombre,
                            valor: roll.valor,
                            afinidad: roll.valor,
                            estado: isRollStateClaimed(roll.estado) ? "reclamado" : "libre",
                            owner: null,
                            fuente: roll.fuente || null,
                        }];
                    }
                }
            }

            let rangeDesc = "";
            if (range.minVal !== null && range.maxVal !== null) {
                rangeDesc = ` con valor entre ${range.minVal.toLocaleString()} y ${range.maxVal.toLocaleString()}`;
            } else if (range.minVal !== null) {
                rangeDesc = ` con valor >= ${range.minVal.toLocaleString()}`;
            }

            if (characters.length === 0) {
                await replyFn(formatNotice({
                    emoji: "⚠️",
                    title: `${cmdLabel.toUpperCase()} • SIN RESULTADOS`,
                    lines: [`No se encontraron personajes válidos en el mensaje citado${rangeDesc}.`],
                }));
                return true;
            }

            await replyFn(formatQueueMessage({
                cmdAlias: isWinfo ? ".wi" : ".w",
                cmdPrefix,
                count: characters.length,
                rangeDesc,
            }));

            await sleep(3000);

            setHaremExtraDelaySec(configMgr.data.whatsapp?.wimage_interval_sec || 3.5);
            setHaremSentCount(0);
            setHaremQueue([]);
            for (const c of characters) {
                getHaremQueue().push(`${cmdPrefix} ${c.nombre}`);
            }
            setAutoPausedByHarem(true);
            if (isWinfo) {
                setWinfoQueueActive(true);
                setLastWinfoSentAt(Date.now());
            } else {
                setWinfoQueueActive(false);
            }
            broadcastStateSummary(`En cola: ${getHaremQueue().length} comandos ${cmdPrefix}`);
            broadcast({
                type: "harem_queued",
                cmdPrefix,
                total: getHaremQueue().length,
                characters,
            });

            return true;
        }

        // ─────────────────────────────────────────────
        // 5B. .radar / .rd / .rad (PÚBLICO)
        // ─────────────────────────────────────────────
        const RADAR_CMDS = new Set(["radar", "rd", "rad"]);
        if (RADAR_CMDS.has(mainCmd)) {
            const sub = parts[1] ? parts[1].toLowerCase() : "";

            // Si citaron un mensaje, intentar extraer personaje del mensaje citado
            let quotedChar = null;
            if (!parts[1] && quoted) {
                quotedChar = extractCharacterAndContextFromQuoted(quoted);
            }

            // Subcomando 1: .radar wl / .radar wishlist / .radar oportunidades
            if (sub === "wl" || sub === "wish" || sub === "wishlist" || sub === "oportunidades" || sub === "op") {
                const opps = characterRegistryMgr.getFreeWishlistOpportunities(wishlistMgr);
                if (opps.length === 0) {
                    await replyFn(
                        `📡 🌟 *RADAR DE WISHLIST:*\n` +
                        `_No hay waifus libres registradas actualmente que coincidan con la Wishlist global._\n` +
                        `💡 Al enviar fichas de anime o listas, el radar detectará oportunidades automáticamente.`
                    );
                    return true;
                }
                const lines = opps.slice(0, 10).map((opp, i) => {
                    const c = opp.character;
                    const userTags = opp.users.map(u => `@${u.number || u.jid.split("@")[0].split(":")[0]}`).join(" ");
                    const ago = formatTimeAgo(c.updatedAt);
                    return `${i + 1}. *${c.nombre}*${c.fuente ? ` (${c.fuente})` : ""} - ${c.valor > 0 ? c.valor.toLocaleString() + " pts" : "Valor N/D"}\n   ↳ Deseado por: ${userTags || "Dueño"} (${ago})`;
                });
                const mentions = [];
                for (const opp of opps) {
                    for (const u of opp.users) {
                        if (u.jid && !mentions.includes(u.jid)) mentions.push(u.jid);
                    }
                }
                let resp = `📡 🌟 *OPORTUNIDADES DE WISHLIST EN RADAR (${opps.length}):*\n\n` + lines.join("\n\n");
                if (opps.length > 10) resp += `\n\n_... y ${opps.length - 10} más en registro._`;
                resp += `\n\n⚠️ _Snapshot estimado según reportes observados._`;
                await replyFn(resp, mentions);
                return true;
            }

            // Subcomando 2: .radar libres [min] [max]
            if (sub === "libres" || sub === "libre" || sub === "free" || sub === "l") {
                const range = parseRangeArgs(parts.slice(2));
                let libres = Array.from(characterRegistryMgr.characters.values()).filter(c => c.estado === "libre");
                if (range.minVal !== null) {
                    libres = libres.filter(c => c.valor >= range.minVal);
                }
                if (range.maxVal !== null) {
                    libres = libres.filter(c => c.valor <= range.maxVal);
                }
                libres.sort((a, b) => (b.valor || 0) - (a.valor || 0));

                if (libres.length === 0) {
                    await replyFn(
                        `📡 *RADAR: PERSONAJES LIBRES*\n` +
                        `_No se encontraron personajes libres en el rango especificado._`
                    );
                    return true;
                }

                const headerRange = range.minVal !== null
                    ? ` [${range.minVal.toLocaleString()}${range.maxVal ? " - " + range.maxVal.toLocaleString() : "+"}]`
                    : "";
                const lines = libres.slice(0, 12).map((c, i) => {
                    const ago = formatTimeAgo(c.updatedAt);
                    return `${i + 1}. *${c.nombre}* - ${c.valor > 0 ? c.valor.toLocaleString() + " pts" : "N/D"}${c.fuente ? ` (${c.fuente})` : ""} [${ago}]`;
                });
                let resp = `📡 *RADAR: PERSONAJES LIBRES${headerRange} (${libres.length}):*\n\n` + lines.join("\n");
                if (libres.length > 12) resp += `\n\n_... y ${libres.length - 12} personajes más en radar._`;
                resp += `\n\n⚠️ _Snapshot estimado con fecha._`;
                await replyFn(resp);
                return true;
            }

            // Subcomando 3: .radar dueno <nombre> / .radar owner <nombre> / .radar jugador <nombre>
            if (sub === "dueno" || sub === "dueño" || sub === "owner" || sub === "jugador") {
                const targetOwner = parts.slice(2).join(" ").trim();
                if (!targetOwner) {
                    await replyFn(`💡 *Uso:* *.rd dueno <nombre o @usuario>* (ej: *.rd dueno Marvin*).`);
                    return true;
                }
                const cleanTarget = targetOwner.replace(/^@/, "").toLowerCase();
                const pjs = Array.from(characterRegistryMgr.characters.values()).filter(c =>
                    c.owner && normalizeText(c.owner).includes(cleanTarget)
                );
                if (pjs.length === 0) {
                    await replyFn(`📡 *RADAR:* No se encontraron personajes registrados pertenecientes a "*${targetOwner}*".`);
                    return true;
                }
                pjs.sort((a, b) => (b.valor || 0) - (a.valor || 0));
                const lines = pjs.slice(0, 12).map((c, i) => {
                    const ago = formatTimeAgo(c.updatedAt);
                    return `${i + 1}. *${c.nombre}* - ${c.valor > 0 ? c.valor.toLocaleString() + " pts" : "N/D"}${c.fuente ? ` (${c.fuente})` : ""} [${ago}]`;
                });
                let resp = `📡 *PERSONAJES DE @${targetOwner} EN RADAR (${pjs.length}):*\n\n` + lines.join("\n");
                if (pjs.length > 12) resp += `\n\n_... y ${pjs.length - 12} waifus más en registro._`;
                resp += `\n\n⚠️ _Estimación sujeta a trades posteriores no observados._`;
                await replyFn(resp);
                return true;
            }

            // Subcomando 4: .radar stats
            if (sub === "stats" || sub === "resumen" || sub === "st") {
                const stats = characterRegistryMgr.getStats();
                const opps = characterRegistryMgr.getFreeWishlistOpportunities(wishlistMgr);
                const candidates = characterRegistryMgr.getIntocableCandidates(intocablesMgr);
                const resp =
                    `📡 📊 *ESTADÍSTICAS DEL RADAR* 📊 📡\n\n` +
                    `• *Total personajes registrados:* ${stats.total}\n` +
                    `• *Estado:* ${stats.libres} libres | ${stats.reclamados} reclamados\n` +
                    `• *Dueños únicos mapeados:* ${stats.ownersCount} jugadores\n` +
                    `• *Animes / Fuentes:* ${stats.animesCount} títulos\n` +
                    `• *Oportunidades Wishlist libres:* ${opps.length} waifus\n` +
                    `• *Personajes protegidos/intocables vistos:* ${candidates.length}\n\n` +
                    `💡 Usa *.rd wl* para ver oportunidades o *.rd <personaje>* para buscar.`;
                await replyFn(resp);
                return true;
            }

            // Subcomando 5: .radar <nombre de personaje> (o citado)
            const charQuery = quotedChar?.nombre || (parts.length > 1 ? parts.slice(1).join(" ") : null);
            if (charQuery) {
                const found = characterRegistryMgr.get(charQuery) || characterRegistryMgr.find(charQuery)[0];
                if (!found) {
                    await replyFn(
                        `📡 *RADAR:* No se encontró a "*${charQuery}*" en el registro.\n` +
                        `💡 Aparecerá automáticamente cuando salga en un roll, lista de harem, ficha de anime o consulta #winfo.`
                    );
                    return true;
                }

                const ago = formatTimeAgo(found.updatedAt);
                const isProtected = intocablesMgr.isIntocable(found.nombre, found.fuente || "");
                const wishMatches = wishlistMgr.findMatches(found.nombreNorm);
                const wishUsers = wishMatches.flatMap(m => m.users || []);

                let resp =
                    `📡 🔍 *RADAR: FICHA DE PERSONAJE*\n\n` +
                    `• *Nombre:* *${found.nombre}*\n` +
                    `• *Anime:* ${found.fuente || "Desconocido"}\n` +
                    `• *Valor:* ${found.valor > 0 ? found.valor.toLocaleString() + " pts" : "No reportado"}\n` +
                    `• *Estado:* ${found.estado === "reclamado" ? `Reclamado${found.owner ? " por @" + found.owner : ""}` : "✅ Libre / Disponible"}\n` +
                    `• *Visto vía:* ${found.source} (${ago})\n`;

                if (wishUsers.length > 0) {
                    const userTags = wishUsers.map(u => `@${u.number || u.jid.split("@")[0].split(":")[0]}`).join(" ");
                    resp += `🌟 *¡En Wishlist!* Deseado por: ${userTags}\n`;
                }
                if (isProtected) {
                    resp += `🛡️ *Protección:* Forma parte de la lista de Intocables / Animes protegidos.\n`;
                }

                resp += `\n⚠️ _Snapshot estimado según último reporte; sujeto a claims o trades posteriores._`;
                const mentions = [];
                if (found.owner) {
                    const oClean = found.owner.replace(/\D/g, "");
                    if (oClean.length >= 7) mentions.push(`${oClean}@s.whatsapp.net`);
                }
                for (const u of wishUsers) {
                    if (u.jid && !mentions.includes(u.jid)) mentions.push(u.jid);
                }
                await replyFn(resp, mentions);
                return true;
            }

            // Subcomando por defecto: .radar (sin argumentos)
            const stats = characterRegistryMgr.getStats();
            const opps = characterRegistryMgr.getFreeWishlistOpportunities(wishlistMgr);
            const stText =
                `📡 *RADAR DE PERSONAJES Y DUEÑOS* 📡\n\n` +
                `• Registrados: *${stats.total}* personajes\n` +
                `• Estado: *${stats.libres}* libres | *${stats.reclamados}* reclamados\n` +
                `• Dueños mapeados: *${stats.ownersCount}* jugadores\n` +
                `• Oportunidades Wishlist: *${opps.length}* waifus libres\n\n` +
                `💡 *Comandos disponibles:*\n` +
                `• *.rd <personaje>* : Consulta ficha y estado de una waifu.\n` +
                `• *.rd wl* : Ver waifus libres que coinciden con la Wishlist.\n` +
                `• *.rd libres [min] [max]* : Filtrar personajes disponibles por valor.\n` +
                `• *.rd dueno <jugador>* : Ver personajes que posee un usuario.\n` +
                `• *.rd stats* : Ver balance y estadísticas generales.`;
            await replyFn(stText);
            return true;
        }

        // ─────────────────────────────────────────────
        // 6. .prestar / .p / .prest / .lend (PÚBLICO)
        // ─────────────────────────────────────────────
        const PRESTAR_CMDS = new Set(["prestar", "p", "prest", "lend"]);
        if (PRESTAR_CMDS.has(mainCmd)) {
            const targetGroup = getGroupJid() || (m?.key?.remoteJid?.endsWith("@g.us") ? m.key.remoteJid : null);
            if (isPrivate || (!targetGroup && !m && !quoted)) {
                await replyFn(`⚠️ El comando *.prestar* solo puede utilizarse dentro del grupo.`);
                return true;
            }

            // 1. Verificar cooldown de claim propio
            const cdRem = getClaimCooldownRemainingSec();
            if (cdRem > 0) {
                const minRem = Math.ceil(cdRem / 60);
                await replyFn(
                    `⚠️ @${senderNum} No puedo prestar claim en este momento. Mi cooldown de claim está activo (${minRem} min restantes).`,
                    [sender]
                );
                return true;
            }

            // 2. Verificar si ya hay un préstamo en espera del anti-robo
            if (getActiveLending()) {
                await replyFn(
                    `⚠️ @${senderNum} Ya hay un préstamo en proceso para *${getActiveLending().roll.nombre}*. Espera a que termine.`,
                    [sender]
                );
                return true;
            }

            // 3. Identificar el roll a claimear (citado o último roll visto)
            let targetRoll = null;
            let targetMsg = null;

            if (quoted?.id) {
                if (parsedRollCache.has(quoted.id)) targetRoll = parsedRollCache.get(quoted.id);
                if (messageCache.has(quoted.id)) targetMsg = messageCache.get(quoted.id);
                if (!targetRoll && quoted.text) {
                    targetRoll = parseRollText(quoted.text, quoted.id, quoted.sender);
                }
            }

            if (!targetRoll) {
                if (getLastSeenRoll() && (Date.now() - getLastSeenRoll().timestamp < 120_000)) {
                    targetRoll = getLastSeenRoll().roll;
                    targetMsg = getLastSeenRoll().msg;
                }
            }

            if (!targetRoll) {
                await replyFn(
                    `⚠️ @${senderNum} No detecté ningún roll reciente disponible para prestar. Por favor cita (responde) el mensaje del personaje con *.prestar* (o *.p*).`,
                    [sender]
                );
                return true;
            }

            // 4. Validar estado del personaje
            if (isRollStateClaimed(targetRoll.estado)) {
                await replyFn(
                    `⚠️ @${senderNum} El personaje *${targetRoll.nombre}* ya figura como reclamado (${targetRoll.estado}).`,
                    [sender]
                );
                return true;
            }

            const dup = claimRegistry.hasBeenClaimed(targetRoll.messageId, targetRoll.nombreNorm);
            if (dup.duplicate) {
                await replyFn(
                    `⚠️ @${senderNum} El personaje *${targetRoll.nombre}* ya fue reclamado previamente en el registro.`,
                    [sender]
                );
                return true;
            }

            // 5. Validar reglas de valor, WL del solicitante y anime especial
            const isSpecial = specialCatalog.isSpecial(targetRoll.fuente);
            const minLendValor = Number(configMgr.data.automation?.lend_min_valor ?? 15000);
            const reqCanon = resolveCanonicalUser(sender, pushName);
            const wlMatches = wishlistMgr.findMatches(targetRoll.nombreNorm || targetRoll.nombre);
            const isInUserWl = wlMatches.some((entry) =>
                (entry.users || []).some((u) => {
                    const uCanon = resolveCanonicalUser(u.jid || u.number, u.name);
                    return (
                        (u.jid && u.jid === sender) ||
                        (u.number && u.number === senderNum) ||
                        normalizeText(uCanon) === normalizeText(reqCanon)
                    );
                })
            );
            if (!isSpecial && !isInUserWl && targetRoll.valor < minLendValor) {
                await replyFn(
                    `⚠️ @${senderNum} *Préstamo Rechazado*: El personaje *${targetRoll.nombre}* (${targetRoll.fuente}) tiene un valor de *${targetRoll.valor}*.\nEl requisito para animes no especiales es de mínimo *${minLendValor.toLocaleString("en-US")}* (o estar en tu Wishlist).`,
                    [sender]
                );
                return true;
            }

            // 6. Mensaje automático de activación inmediata + envío directo de #c
            const specialBadge = isSpecial ? "\n🌸 *[Anime Especial - Sin límite de valor]*" : "";
            const actText =
                `🤖 ⚡ *¡PRÉSTAMO DE CLAIM ACTIVADO!*\n\n` +
                `👤 *Para:* @${senderNum}\n` +
                `🎯 *Personaje:* *${targetRoll.nombre}*\n` +
                `❖ *Anime:* ${targetRoll.fuente}${specialBadge}\n` +
                `✰ *Valor:* ${targetRoll.valor} | ⚥ *Género:* ${targetRoll.genero}\n\n` +
                `🚀 Enviando #c inmediato (si aún tiene protección, se reintentará automáticamente)...`;

            // Bloqueo inmediato síncrono para prevenir condiciones de carrera (rapid succession < 500ms)
            if (activeAnimeWishlistClaims.has(targetRoll.nombreNorm)) {
                const pendingWl = activeAnimeWishlistClaims.get(targetRoll.nombreNorm);
                if (pendingWl.timer) clearTimeout(pendingWl.timer);
                activeAnimeWishlistClaims.delete(targetRoll.nombreNorm);
                if (activeAnimeWishlistClaim === pendingWl) activeAnimeWishlistClaim = null;
            }
            claimRegistry.acquireLockAndMark(targetRoll.messageId, targetRoll.nombreNorm);

            const lendingObj = {
                requester: {
                    jid: sender,
                    name: reqCanon || pushName,
                    number: senderNum,
                },
                roll: targetRoll,
                msg: targetMsg || m,
                isSpecial,
                startedAt: Date.now(),
            };
            setActiveLending(lendingObj);

            const evt = claimRegistry.logEvent(
                "lend_activated",
                `Préstamo activado para @${senderNum} por ${targetRoll.nombre} (${targetRoll.valor} pts). Enviando #c inmediato.`
            );
            broadcast({type: "event_logged", event: evt});
            broadcastStateSummary(`Préstamo inmediato: ${targetRoll.nombre}`);

            await replyFn(actText, [sender]);

            try {
                if (isConnected() && getGroupJid() && getActiveLending()) {
                    const rollToClaim = getActiveLending().roll;
                    const quoteTarget = messageCache.get(rollToClaim.messageId) || getActiveLending().msg || {
                        key: {
                            remoteJid: getGroupJid(),
                            id: rollToClaim.messageId,
                            participant: rollToClaim.author || undefined,
                        },
                    };

                    const claimCmd = configMgr.data.automation.claim_command || "#c";
                    const sent = await throttledSend(getGroupJid(), {text: claimCmd}, {quoted: quoteTarget});
                    if (sent) {
                        setPending(claimCmd);
                        setPendingLending(lendingObj);
                        setActiveLending(null);
                        const sentEvt = claimRegistry.logEvent(
                            "lend_claim_sent",
                            `${claimCmd} enviado de inmediato para @${lendingObj.requester.number} (${rollToClaim.nombre})`
                        );
                        broadcast({type: "event_logged", event: sentEvt});
                        broadcastStateSummary(`Préstamo: ${claimCmd} enviado por ${rollToClaim.nombre}`);
                    } else {
                        claimRegistry.unclaimCharacter(rollToClaim.nombre, rollToClaim.messageId);
                        setActiveLending(null);
                    }
                }
            } catch (err) {
                console.error("[sidecar][lend] Error enviando claim de préstamo:", err.message);
                claimRegistry.unclaimCharacter(targetRoll.nombre, targetRoll.messageId);
                setActiveLending(null);
            }

            return true;
        }

        // ─────────────────────────────────────────────
        // 7. .deudas / .prestamos / .rankingprestamos / .d / .tb / .tabla / .r / .ranking (PÚBLICO)
        // ─────────────────────────────────────────────
        const DEUDAS_CMDS = new Set(["deudas", "prestamos", "rankingprestamos", "d", "tb", "tabla", "r", "ranking"]);
        if (DEUDAS_CMDS.has(mainCmd)) {
            const stats = claimRegistry.lending.stats || {};
            const users = Object.values(claimRegistry.lending.users || {});

            let msgText = `🤖 📋 *REGISTRO Y TABLA DE PRÉSTAMOS DE CLAIM*\n\n` +
                          `📈 *Estadísticas Globales:*\n` +
                          `• Total préstamos otorgados: *${stats.totalPrestamos || 0}*\n` +
                          `• Total préstamos devueltos: *${stats.totalDevueltos || 0}*\n` +
                          `• Total pendientes de cobro: *${Math.max(0, (stats.totalPrestamos || 0) - (stats.totalDevueltos || 0))}*\n\n` +
                          `👥 *Detalle por Usuario:*\n`;

            if (users.length === 0) {
                msgText += `_Aún no se ha registrado ningún préstamo._`;
            } else {
                const sorted = [...users].sort((a, b) => (b.deudaActual || 0) - (a.deudaActual || 0));
                sorted.forEach((u, i) => {
                    msgText += `${i + 1}. *${u.name || u.number}* (@${u.number})\n   ↳ Recibidos: ${u.prestamosHechos || 0} | Devueltos: ${u.prestamosDevueltos || 0} | *Debe: ${u.deudaActual || 0}*\n`;
                });
            }

            const mentions = users.map((u) => u.jid).filter(Boolean);
            await replyFn(msgText, mentions);
            return true;
        }

        // ─────────────────────────────────────────────
        // 8. .devolver / .pagar / .retornar / .dev / .pag (SOLO DUEÑO)
        // ─────────────────────────────────────────────
        const DEVOLVER_CMDS = new Set(["devolver", "pagar", "retornar", "dev", "pag"]);
        if (DEVOLVER_CMDS.has(mainCmd)) {
            if (!isOwner) {
                await replyFn(`⚠️ @${senderNum} Este comando está reservado únicamente para el dueño del bot.`, [sender]);
                return true;
            }

            const mentioned = m?.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            let targetUserJid = mentioned[0] || null;
            let count = 1;

            // Extraer argumentos omitiendo el comando inicial
            for (const p of parts.slice(1)) {
                const cleanP = p.replace(/^@/, "").trim();
                // Si parece número de teléfono (7-15 dígitos) y aún no tenemos usuario objetivo
                if (!targetUserJid && /^\+?\d{7,15}$/.test(cleanP)) {
                    targetUserJid = cleanP.includes("@") ? cleanP : `${cleanP}@s.whatsapp.net`;
                } else if (/^\d{1,5}$/.test(cleanP)) {
                    // Cantidad de claims a devolver (1-99999)
                    count = Math.max(1, parseInt(cleanP, 10));
                } else if (!targetUserJid && cleanP.length > 0) {
                    // Buscar por nombre de usuario registrado en lending.users
                    const matchedUser = Object.values(claimRegistry.lending.users || {}).find(
                        u => normalizeText(u.name) === normalizeText(cleanP) || u.number === cleanP
                    );
                    if (matchedUser) {
                        targetUserJid = matchedUser.jid || `${matchedUser.number}@s.whatsapp.net`;
                    }
                }
            }

            if (!targetUserJid && quoted?.sender) {
                targetUserJid = quoted.sender;
            }

            if (!targetUserJid) {
                await replyFn(
                    `⚠️ *Devolución:* Debes indicar el usuario a quien registrar la devolución.\n` +
                    `💡 Uso: *.devolver @usuario [cantidad]* (o cita un mensaje del usuario con *.dev [cantidad]*)`
                );
                return true;
            }

            const u = claimRegistry.recordLendReturn(targetUserJid, count);
            if (u) {
                const retEvt = claimRegistry.logEvent(
                    "lend_returned",
                    `Devolución registrada: +${count} claim(s) para @${u.number}`
                );
                broadcast({type: "event_logged", event: retEvt});
                broadcast({type: "lending_updated", lending: claimRegistry.lending});

                await replyFn(
                    `🤖 💰 *¡DEVOLUCIÓN DE CLAIM REGISTRADA!*\n\n` +
                    `👤 *Usuario:* @${u.number}\n` +
                    `📥 *Claims devueltos:* +${count}\n` +
                    `📊 *Historial de devueltos:* ${u.prestamosDevueltos}\n` +
                    `⚖️ *Saldo pendiente (deuda):* *${u.deudaActual} claim(s)*`,
                    [u.jid || targetUserJid]
                );
            } else {
                await replyFn(`⚠️ No se encontró registro de deuda para el usuario especificado.`);
            }
            return true;
        }

        // ─────────────────────────────────────────────
        // 9. .ayuda / .help / .menu / .cmd / .comandos (PÚBLICO)
        // ─────────────────────────────────────────────
        const AYUDA_CMDS = new Set(["ayuda", "help", "menu", "cmd", "comandos"]);
        if (AYUDA_CMDS.has(mainCmd)) {
            const helpText =
                `🤖 📋 *MENÚ DE COMANDOS DEL BOT* 📋 🤖\n` +
                `_Todos los comandos usan estrictamente el prefijo punto (.)_\n\n` +
                `👥 *COMANDOS PÚBLICOS (Para todos los miembros):*\n` +
                `• *.status* | Atajos: *.s*, *.st*, *.estado*\n` +
                `  ↳ Muestra el estado del bot, cooldowns y cola activa.\n` +
                `• *.prestar* | Atajos: *.p*, *.prest*, *.lend*\n` +
                `  ↳ Solicita préstamo de claim (#c) con 28s anti-robo. Cita el mensaje del roll o úsalo inmediatamente al salir. (Mín. 15,000 pts o anime especial).\n` +
                `• *.deudas* | Atajos: *.d*, *.tb*, *.tabla*, *.r*, *.ranking*, *.prestamos*\n` +
                `  ↳ Ranking y tabla de préstamos otorgados, devueltos y saldos pendientes.\n` +
                `• *.wish* | Atajos: *.wl*, *.ws*, *.deseo*, *.wishlist*\n` +
                `  ↳ *.wl* / *.wl list* : Ver la Wishlist global y quién desea cada waifu.\n` +
                `  ↳ *.wl a <nombre>* (*.wl +*, o cita un roll con *.wl*) : Añadir a tus deseos.\n` +
                `  ↳ *.wl r <nombre>* (*.wl -*) : Retirar tu deseo de esa waifu.\n` +
                `  ↳ _¡El bot te etiquetará en el grupo cuando salga tu waifu!_\n` +
                `• *.awish* | Atajos: *.awl*, *.awishlist*, *.animewl*, *.animewish*\n` +
                `  ↳ *.awl* / *.awl list* : Ver la Wishlist de animes deseados.\n` +
                `  ↳ *.awl a <anime>* (*.awl +*, o cita un roll con *.awl*) : Añadir anime a tus deseos.\n` +
                `  ↳ *.awl r <anime>* (*.awl -*) : Retirar tu deseo de ese anime.\n` +
                `  ↳ _¡El bot notificará al grupo y avisará en privado al dueño con datos para negociar!_\n` +
                `• *.harem* | Atajos: *.h*, *.w*, *.wimage*\n` +
                `  ↳ Procesa una lista de harem o ficha de anime citada enviando #wimage.\n` +
                `  ↳ *.w [min] [max]* : Filtra waifus por rango de valor (ej: *.w 15k 19k* o *.w 15k*).\n` +
                `  ↳ *.h stop* (*.h s*, *.h x*) : Detiene el procesamiento.\n` +
                `  ↳ *.h status* (*.h st*) : Consulta el avance de la cola.\n` +
                `• *.winfo* | Atajos: *.wi*, *.wf*\n` +
                `  ↳ Procesa una lista o ficha de anime citada enviando #winfo <personaje>.\n` +
                `  ↳ *.wi [min] [max]* : Filtra waifus por rango de valor (ej: *.wi 15k 19k* o *.wi 15k*).\n` +
                `  ↳ *.wi stop* (*.wi s*, *.wi x*) : Detiene el procesamiento.\n` +
                `  ↳ *.wi status* (*.wi st*) : Consulta el avance de la cola.\n` +
                `• *.radar* | Atajos: *.rd*, *.rad*\n` +
                `  ↳ Radar y registro de personajes, dueños y estados vistos en listas y rolls.\n` +
                `  ↳ *.rd <pj>* : Consulta estado y dueño reportado de una waifu.\n` +
                `  ↳ *.rd wl* : Consulta oportunidades libres que coinciden con la Wishlist.\n` +
                `  ↳ *.rd libres [min] [max]* : Filtra personajes disponibles en radar.\n` +
                `  ↳ *.rd dueno <jugador>* : Muestra personajes que posee un usuario.\n` +
                `• *.ayuda* | Atajos: *.help*, *.menu*, *.cmd*, *.comandos*\n` +
                `  ↳ Muestra este menú informativo de comandos.\n\n` +
                `👑 *COMANDOS DEL DUEÑO (Restringidos):*\n` +
                `• *.devolver* | Atajos: *.dev*, *.pagar*, *.pag*, *.retornar*\n` +
                `  ↳ Registra devolución de claim (ej: *.dev @usuario 1* o cita con *.dev*).\n` +
                `• *.intocable* | Atajos: *.i*, *.into*, *.proteger*\n` +
                `  ↳ *.i a <nombre>* (*.i +*, o cita roll con *.i*) : Proteger waifu de trades.\n` +
                `  ↳ *.i an <anime>* : Proteger anime completo de trades.\n` +
                `  ↳ *.i r <nombre>* (*.i -*) : Desproteger waifu o anime.\n` +
                `  ↳ *.i list* (*.i l*) : Ver lista completa de protegidos e intocables.\n` +
                `• *.trade* | Atajos: *.t*\n` +
                `  ↳ *.t ok* (*.t y*) : Aceptar propuesta pendiente (o cita el trade con *.t ok*).\n` +
                `  ↳ *.t no* (*.t n*) : Rechazar propuesta pendiente (o cita el trade con *.t no*).\n` +
                `  ↳ *.t status* (*.t s*) : Ver estado de trades pendientes.\n` +
                `  ↳ *.t on* / *.t off* (*.t 1* / *.t 0*) : Activar o pausar motor de trades.`;

            await replyFn(helpText);
            return true;
        }

        return false;
    }

    async function handleOwnerCommand(cmdText, replyFn, isPrivate = false, quoted = null, m = null) {
        const sender = m ? jidNormalizedUser(m.key?.participant || m.key?.remoteJid || "") : (getMyJid() || "");
        const senderNum = sender ? sender.split("@")[0].split(":")[0] : "owner";
        const callerUser = {
            jid: sender,
            number: senderNum,
            name: m?.pushName || senderNum || "Owner",
        };
        return await handleBotCommand(cmdText, replyFn, isPrivate, quoted, m, {
            isOwner: true,
            user: callerUser,
            sender,
            pushName: m?.pushName || "Owner",
        });
    }

    return {
        handleBotCommand,
        handleOwnerCommand,
    };
}

module.exports = {
    createBotCommands,
};
