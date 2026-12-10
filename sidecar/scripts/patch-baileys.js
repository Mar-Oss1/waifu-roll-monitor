const fs = require("fs");
const path = require("path");

const targetFile = path.join(__dirname, "../node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js");
if (fs.existsSync(targetFile)) {
    let content = fs.readFileSync(targetFile, "utf8");
    if (content.includes("message.messageStubParameters.map((a) => JSON.parse(a))")) {
        console.log("[patch] Aplicando parche de seguridad a Baileys process-message.js contra SyntaxError en offline notifications...");
        const safeFn = `        const safeParseParticipant = (a) => {
            if (!a) return {};
            if (typeof a !== 'string') return a;
            try {
                const parsed = JSON.parse(a);
                return typeof parsed === 'object' && parsed !== null ? parsed : { phoneNumber: a };
            } catch {
                return { phoneNumber: a };
            }
        };
        const participantsIncludesMe = () => participants.find(jid => areJidsSameUser(meId, typeof jid === 'string' ? jid : (jid.phoneNumber || jid.id || jid.lid)));`;

        content = content.replace(
            "const participantsIncludesMe = () => participants.find(jid => areJidsSameUser(meId, jid.phoneNumber)); // ADD SUPPORT FOR LID",
            safeFn
        );
        content = content.replaceAll(
            "message.messageStubParameters.map((a) => JSON.parse(a))",
            "message.messageStubParameters?.map(safeParseParticipant)"
        );
        content = content.replace(
            "const participant = JSON.parse(message.messageStubParameters?.[0]);",
            "const participant = safeParseParticipant(message.messageStubParameters?.[0]);"
        );
        fs.writeFileSync(targetFile, content, "utf8");
        console.log("[patch] Baileys process-message.js parchado con éxito.");
    }
}
