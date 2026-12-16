# 👑 ALADDIN MD𝟽𝟿 — Public WhatsApp Bot & Control Console

**Owner:** MUSTAFA KING  
**Team:** 𝟳𝗧𝟵  
**Type:** Public Multi-Language WhatsApp Automation Bot (English · Urdu · Roman Urdu)  
**Theme:** Luxury Black, Gold & Purple (switchable in Owner Settings)  
**Stack:** Node.js 22 · Express · React 19 · Tailwind CSS · libSQL/SQLite (Local or Turso) · `@google/genai` · Official WhatsApp Business Cloud API + Linked Devices (Baileys Multi-Device)

---

## 1. Key Capabilities

- **Official WhatsApp Business Cloud API (`/api/whatsapp/webhook`)** with HMAC-SHA256 (`X-Hub-Signature-256`) signature verification + **Linked Devices Multi-Device (`Baileys`)** supporting both QR code and 8-digit Pairing Code.
- **Complete Luxury `.menu` & Custom Response Cards:** Categorized Unicode command directory with live server telemetry (`Bot Name`, `Owner`, `Team`, `Prefix`, `Language`, `Uptime`, `Users`, `Groups`, `Status`), Phonk audio (`ATLXS - PASSO BEM SOLTO (Slowed)`), dark shadow banner, and an interactive **🔔 VIEW OFFICIAL CHANNEL** CTA URL button (`nativeFlow` `cta_url` on Baileys, interactive `cta_url` on Cloud API, and direct CTA button in Web Console).
- **100+ Real Commands Across 12 Categories:**
  - **Music:** `.song`, `.play`, `.play2`, `.video`, `.audio`, `.ytmp3`, `.ytmp4`, `.lyrics`, `.radio`
  - **AI Tools:** `.ai`, `.gemini`, `.ask`, `.imagine`, `.logo`, `.remini`, `.enhance`, `.caption`, `.removebg`, `.translate`, `.summarize`, `.story`, `.code`, `.math`, `.tts`, `.stt`
  - **Image & File Tools:** `.toimg`, `.tourl`, `.topdf`, `.img2pdf`, `.pdfsplit`, `.pdfmerge`, `.pdf2img`, `.qr`, `.sticker`, `.resize`, `.imginfo`, `.compress`, `.audioconv`
  - **Internet & Social:** `.google`, `.wiki`, `.wikipedia`, `.weather`, `.news`, `.movie`, `.define`, `.time`, `.calculate`, `.calculator`, `.shorturl`, `.yt`, `.ytsearch`, `.tiktok`, `.ig`, `.instagram`, `.fb`, `.facebook`, `.pinterest`
  - **Islamic:** `.quran`, `.hadith`, `.prayer`, `.hijri`, `.islamicdate`, `.qibla`, `.dua`, `.tasbeeh`
  - **Fun & Games:** `.hack` (10-step live simulation), `.attack` (10-step anime battle + DB stats), `.joke`, `.quiz`, `.trivia`, `.truth`, `.dare`, `.riddle`, `.dice`, `.flip`, `.choose`, `.ship`, `.rank`, `.leaderboard`, `.ttt`, `.tictactoe`, `.guess`, `.numbergame`
  - **Group Moderation & Anti-Delete:** `.welcome`, `.goodbye`, `.antilink`, `.antispam`, `.antibadword`, `.antitag`, `.antibot`, `.mute`, `.unmute`, `.warn`, `.warnings`, `.clear`, `.groupinfo`, `.antidelete`, `.antiedit`, `.viewonce`
  - **User, VIP & Owner Panel:** `.vip`, `.myplan`, `.balance`, `.afk`, `.myinfo`, `.language`, `.menu`, `.ping`, `.alive`, `.runtime`, `.broadcast`, `.block`, `.unblock`, `.setprefix`, `.shutdown`, plus live JS sandbox custom commands (`node:vm`).

---

## 2. Anti-Delete, Anti-Edit & View-Once Privacy Policy

- **View-Once Locks Respected:** View-once messages/media (`viewOnceMessage` / `viewOnceMessageV2`) are never decrypted, saved, or copied to bypass privacy locks. Use `.viewonce on|off|status` to toggle transparent receipt-only notices (Baileys Linked Devices only; Meta Cloud API blocks View-Once envelopes).
- **Anti-Delete Detection & Bounded Retention:** Listens to both Baileys `messages.update` (`WAMessageStubType.REVOKE`) and `messages.upsert` (`protocolMessage` across `notify` and `append`), matching `@lid` / PN alternate JIDs. Regular text and small non-view-once media (`image`, `video`, `audio`, `sticker`, `document` `<= 5 MB`) are retained only for `message_retention_hours` (default `24h`) and purged hourly.
- **Owner Controls:** Use `.antidelete <on|off|gc on|gc off|pm on|pm off|status|clear>`, `.antiedit <on|off>`, or `.viewonce <status|on|off>`, or open **Groups & Privacy** in the Owner Dashboard.

---

## 3. WhatsApp Connection Modes & Account Policy

### A. Linked Devices Mode (Baileys Multi-Device — QR Code & 8-Digit Pairing Code)
- Open **Connect WhatsApp** in the Owner Control Panel, sign in as Owner, and either **scan the QR code** or enter your phone number to generate an **8-digit Pairing Code** (`WhatsApp → Linked Devices → Link with phone number instead`).
- Supports personal chats, WhatsApp groups, native audio tracks, stickers, images, and PDFs.
- Session credentials remain strictly on the server in `data/wa_session` (gitignored).
- **Account Risk Warning:** Unofficial WhatsApp Web libraries (`Baileys`) automate personal accounts and violate WhatsApp Terms of Service. Heavy spamming or unsolicited broadcasts can lead to temporary or permanent account restrictions—use a secondary/test number and avoid mass unsolicited messaging.

### B. Official WhatsApp Business Cloud API (Recommended for Commercial / Ban-Safe Bots)
- Runs over Meta's official Graph API v21.0 webhooks (`/api/whatsapp/webhook`) with HMAC-SHA256 verification.
- Requires a Meta Developer App and a dedicated business phone number (cannot connect directly to a personal WhatsApp Messenger app session or third-party personal groups).

---

## 4. Environment Variables & External APIs

Copy `.env.example` to `.env` for local runs, or add variables in your host's Secrets panel.

| Variable | Required? | Purpose |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Required for AI tools | Powers `.ai`, `.gemini`, `.tts`, `.stt`, etc. **Note:** `.imagine` and `.logo` require a billing-enabled Gemini API key. |
| `ADMIN_PASSCODE` | Recommended | Owner dashboard passcode (if unset on first run, claim via Dashboard First-Run Setup). |
| `OWNER_PHONE` | Optional | Digits-only owner phone number (default `923000000000`). |
| `DATABASE_URL` / `TURSO_DATABASE_URL` | Optional | Defaults to `file:./data/aladdin.db`. Set `libsql://...` + `TURSO_AUTH_TOKEN` for Turso persistent cloud storage. |
| `WHATSAPP_*` | Only for Cloud API | `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`. |
| `OMDB_API_KEY` | Optional | Enhanced IMDb metadata for `.movie` (falls back to iTunes Movie Search). |
| `YOUTUBE_API_KEY` | Optional | Keyword search for `.yt` / `.ytsearch` (oEmbed works without a key). |
| `OPENWEATHER_API_KEY` | Optional | Optional weather key (Open-Meteo works free without a key). |
| `REMOVEBG_API_KEY` | Optional | Cloud background removal (falls back to built-in Jimp edge alpha keying). |

---

## 5. Free Hosting Without a Credit Card (Render + Turso)

1. Push this repository to GitHub or GitLab.
2. Create a free **Turso** database (`https://turso.tech/`, no card required, 5 GB free) and copy `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`.
3. On **Render**, create a **Web Service** (`Runtime: Node`, `Build Command: npm install && npm run build`, `Start Command: npm start`) and set `NODE_ENV=production`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `GEMINI_API_KEY`, `ADMIN_PASSCODE`, and optional `WHATSAPP_*`.
4. Note: Render's free tier sleeps after 15 minutes of inactivity and resets local disks on redeploy (Turso keeps all database state persistent).

---

## 6. Local Commands & Testing

```bash
npm install
npm run dev      # Starts Express + Vite dev server on port 3000
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Builds frontend into dist/
npm start        # Runs production Node.js server (node server.ts)
```

Verify commands directly in the web **Bot Console** or on WhatsApp after pairing via **Connect WhatsApp**.
