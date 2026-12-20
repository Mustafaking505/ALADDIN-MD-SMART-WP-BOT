👑 ALADDIN MD⁷⁹

Advanced Public WhatsApp Automation & Control Console

<p align="center">
  <img src="https://img.shields.io/badge/ALADDIN_MD-7.9.0-gold?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Node.js-22-green?style=for-the-badge&logo=node.js" />
  <img src="https://img.shields.io/badge/WhatsApp-Multi--Device-25D366?style=for-the-badge&logo=whatsapp" />
  <img src="https://img.shields.io/badge/Status-Active-success?style=for-the-badge" />
</p><p align="center">
  <b>PROVIDED BY MUSTAFA KING</b><br/>
  <b>TEAM 𝟳𝗧𝟵 🚩</b>
</p>---

👑 About ALADDIN MD⁷⁹

ALADDIN MD⁷⁹ is an advanced, multi-language WhatsApp automation platform built using Node.js, Express, React and modern web technologies.

Designed for powerful automation, AI assistance, media processing, group management and real-time bot monitoring.

✨ Main Highlights

- 100+ planned and implemented bot commands.
- WhatsApp Multi-Device integration.
- QR Code and 8-digit Pairing Code support.
- Official WhatsApp Business Cloud API integration.
- Interactive web control panel.
- AI-powered tools using Google Gemini.
- Automated reconnect and crash recovery.
- Multi-user and multi-group support.
- Persistent database using SQLite or Turso.
- Luxury Black, Gold and Purple interface.
- English, Urdu and Roman Urdu support.

---

🛠️ Technology Stack

Technology| Purpose
Node.js 22| Backend runtime
Express.js| API and server
React 19| Web dashboard
Tailwind CSS| UI styling
Baileys| WhatsApp Linked Devices
WhatsApp Cloud API| Official WhatsApp integration
SQLite / libSQL| Database
Turso| Cloud database
Google Gemini| AI integration
PM2| Process management

---

📱 WhatsApp Connection

Linked Devices

Supported connection methods:

1. QR Code authentication.
2. 8-digit Pairing Code.
3. Multi-Device session support.
4. Automatic reconnection.
5. Session persistence.

Session credentials are stored securely on the server.

Session directory:
"data/wa_session"

Never upload session credentials to GitHub.

Official WhatsApp Cloud API

Webhook endpoint:

"/api/whatsapp/webhook"

Features:

- Webhook verification.
- HMAC-SHA256 signature verification.
- Incoming message handling.
- Official Graph API integration.
- Business messaging support.

---

⚡ Command Directory

🎵 MUSIC & MEDIA

".song" ".play" ".play2" ".video" ".audio" ".ytmp3" ".ytmp4" ".lyrics" ".radio"

🤖 AI & INTELLIGENCE

".ai" ".gemini" ".ask" ".imagine" ".logo" ".remini" ".enhance" ".caption" ".removebg" ".translate" ".summarize" ".story" ".code" ".math" ".tts" ".stt"

📁 FILE & IMAGE TOOLS

".toimg" ".tourl" ".topdf" ".img2pdf" ".pdfsplit" ".pdfmerge" ".pdf2img" ".qr" ".sticker" ".resize" ".imginfo" ".compress" ".audioconv"

🌐 INTERNET & SOCIAL

".google" ".wiki" ".wikipedia" ".weather" ".news" ".movie" ".define" ".time" ".calculate" ".calculator" ".shorturl" ".yt" ".ytsearch" ".tiktok" ".ig" ".instagram" ".fb" ".facebook" ".pinterest"

🕌 ISLAMIC UTILITIES

".quran" ".hadith" ".prayer" ".hijri" ".islamicdate" ".qibla" ".dua" ".tasbeeh"

🎮 FUN & GAMES

".hack" ".attack" ".joke" ".quiz" ".trivia" ".truth" ".dare" ".riddle" ".dice" ".flip" ".choose" ".ship" ".rank" ".leaderboard" ".ttt" ".tictactoe" ".guess" ".numbergame"

🛡️ GROUP MANAGEMENT

".welcome" ".goodbye" ".antilink" ".antispam" ".antibadword" ".antitag" ".antibot" ".mute" ".unmute" ".warn" ".warnings" ".clear" ".groupinfo"

🔐 PRIVACY & MESSAGE MANAGEMENT

".antidelete" ".antiedit" ".viewonce"

👤 USER & VIP SYSTEM

".vip" ".myplan" ".balance" ".afk" ".myinfo" ".language"

⚙️ BOT SYSTEM

".menu" ".ping" ".alive" ".runtime" ".broadcast" ".block" ".unblock" ".setprefix" ".shutdown"

---

🔒 Privacy & Security

Anti-Delete

- Detect supported revoked messages.
- Bounded message retention.
- Configurable retention period.
- Automatic hourly cleanup.
- Owner-controlled settings.

Default retention: 24 hours.

Supported retained content is limited to regular messages and eligible non-view-once media up to 5 MB.

Anti-Edit

Detect supported message edits and apply configured notification behavior.

View-Once Protection

ALADDIN MD respects WhatsApp View-Once privacy restrictions.

- Does not decrypt View-Once media.
- Does not save or copy View-Once content.
- Provides transparent receipt-only notices.
- Supports ".viewonce on", ".viewonce off", ".viewonce status".

---

🌍 Web Control Console

The web dashboard provides:

- Owner authentication.
- WhatsApp connection management.
- QR and pairing interface.
- Live bot status.
- Runtime monitoring.
- CPU and RAM monitoring.
- User and group statistics.
- Command management.
- Groups & Privacy settings.
- Database status.
- API configuration.
- Server logs.
- Theme customization.

---

🔑 Environment Configuration

Create a ".env" file using ".env.example".

NODE_ENV=production

PORT=3000

GEMINI_API_KEY=your_gemini_api_key

ADMIN_PASSCODE=your_secure_admin_passcode

OWNER_PHONE=923000000000

DATABASE_URL=file:./data/aladdin.db

TURSO_DATABASE_URL=
TURSO_AUTH_TOKEN=

WHATSAPP_VERIFY_TOKEN=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_APP_SECRET=

OMDB_API_KEY=
YOUTUBE_API_KEY=
OPENWEATHER_API_KEY=
REMOVEBG_API_KEY=

Keep all API keys and authentication credentials private.

---

🚀 Installation

Requirements

- Node.js 22
- npm
- Git
- Internet connection

Clone Repository

git clone YOUR_GITHUB_REPOSITORY_URL

cd aladdin-md

Install Dependencies

npm install

Configure Environment

cp .env.example .env

Add your API credentials and configuration.

Development Mode

npm run dev

Production Build

npm run build

Start Production Server

npm start

Type Checking

npm run lint

---

☁️ Deployment & Hosting

Supported deployment environments:

- Railway
- Render
- Oracle Cloud Infrastructure
- Google Cloud Run (subject to persistent connection requirements)
- Linux VPS
- Self-managed Linux servers

Render Deployment

Build Command:

npm install && npm run build

Start Command:

npm start

Add your environment variables in the hosting dashboard.

Important: Render Free services may sleep after inactivity. Persistent bot connections require a suitable always-on hosting environment.

Persistent Hosting

For continuous WhatsApp Linked Device operation, use a persistent Node.js process with process supervision, durable session storage and automatic reconnect handling.

---

🗄️ Database

Supported database configurations:

- Local SQLite.
- libSQL.
- Turso cloud database.

Database responsibilities:

- User information.
- Group configuration.
- VIP plans.
- Bot settings.
- Command preferences.
- Message retention metadata.
- Statistics.

---

🔄 Reliability & Recovery

Recommended production reliability features:

- Process crash recovery.
- Controlled reconnect attempts.
- Exponential backoff.
- Session integrity checks.
- Health monitoring.
- Graceful shutdown.
- Database backup.
- Error logging.

Avoid unlimited restart loops and duplicate WhatsApp connections.

---

⚠️ Important Usage Notice

ALADDIN MD supports Baileys-based WhatsApp Linked Devices and the official WhatsApp Business Cloud API.

Baileys is an unofficial WhatsApp Web integration. Its use may carry account restrictions and terms-of-service risks.

Use responsible automation, respect user privacy and avoid unsolicited bulk messaging.

Never bypass View-Once privacy protections.

---

📜 License

All rights reserved to the project owner unless a separate open-source license is added.

Third-party libraries remain subject to their respective licenses.

---

👑 Project Credits

PROJECT: ALADDIN MD⁷⁹

OWNER: MUSTAFA KING

TEAM: 𝟳𝗧𝟵 🚩

VERSION: 7.9.0

PLATFORM: WhatsApp Automation & Web Control Console

<p align="center">
  <b>POWERED BY 𝟳𝗧𝟵</b><br/>
  <b>BUILT FOR AUTOMATION. DESIGNED FOR CONTROL.</b>
</p>---

<p align="center">
  👑 ALADDIN MD⁷⁹ — MUSTAFA KING
</p>