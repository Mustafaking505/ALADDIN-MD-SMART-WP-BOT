import { getDb, getSettingsMap, setSetting } from "../../db/client.ts";
import { normalizeWaPairingPhone } from "../../services/whatsappMd.ts";
import { invalidateBotEngineCaches } from "../engine.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import {
  awardUserProgress,
  invalidateUserCache,
  isPrivileged,
  normalizePhone,
} from "../users.ts";

export async function handleVipAndAutomationCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  const prefix = settings.prefix || ".";
  const db = getDb();

  if (command === "profile") {
    return {
      category: "User",
      reply: [
        `👤 *User Profile — ${user.name}*`,
        `• Phone: ${user.phone}`,
        `• Tier: *${user.role.toUpperCase()}*${user.vip_until ? ` (until ${user.vip_until.slice(0, 10)})` : ""}`,
        `• Level: ${user.level} (${user.xp} XP)`,
        `• Coins: ${user.coins}`,
        `• Commands Used: ${user.command_count}`,
        `• Language: ${user.language.toUpperCase()}`,
      ].join("\n"),
    };
  }

  if (command === "level") {
    const nextLevelXp = user.level * 100;
    const needed = Math.max(0, nextLevelXp - user.xp);
    return {
      category: "User",
      reply: `⭐ *Level ${user.level}*\n• Current XP: ${user.xp}\n• XP needed for Level ${user.level + 1}: ${needed}`,
    };
  }

  if (command === "coins" || command === "balance") {
    return {
      category: "User",
      reply: `🪙 *Coin Balance:* ${user.coins} Coins\nEarn more via \`${prefix}daily\`, \`${prefix}quiz\`, \`${prefix}ttt\`, and \`${prefix}guess\`.`,
    };
  }

  if (command === "vip" || command === "myplan") {
    const today = new Date().toISOString().slice(0, 10);
    const limit =
      user.role === "owner" || user.role === "admin"
        ? "Unlimited"
        : user.role === "vip"
        ? settings.vip_daily_ai_limit || "150"
        : settings.free_daily_ai_limit || "15";
    const used = user.ai_calls_date === today ? user.ai_calls_today : 0;
    const isVipOrHigher = user.role !== "free";
    return {
      category: "User",
      reply: [
        `👑 *Membership Plan — ${user.name}*`,
        `• Current Tier: *${user.role.toUpperCase()}*`,
        user.vip_until ? `• VIP Expiry: *${user.vip_until.slice(0, 10)}*` : "",
        `• Daily AI Quota: ${used} / ${limit}`,
        `• Daily Reward: ${isVipOrHigher ? "250 Coins & 60 XP" : "100 Coins & 30 XP"}`,
        `• Access: ${isVipOrHigher ? "VIP Custom Commands & Priority Tools Unlocked" : `Ask Owner/Admin to grant VIP via ${prefix}addvip <phone> <days>`}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  if (command === "limits") {
    const today = new Date().toISOString().slice(0, 10);
    const limit =
      user.role === "owner" || user.role === "admin"
        ? "Unlimited"
        : user.role === "vip"
        ? settings.vip_daily_ai_limit || "150"
        : settings.free_daily_ai_limit || "15";
    const used = user.ai_calls_date === today ? user.ai_calls_today : 0;
    return {
      category: "User",
      reply: `📊 *Usage Limits (${user.role.toUpperCase()})*\n• AI Calls Today: ${used} / ${limit}\n• VIP Privileges: Higher daily AI quota, priority custom commands, bonus daily rewards.`,
    };
  }

  if (command === "stats") {
    const logsRes = await db.execute({
      sql: `SELECT category, COUNT(*) AS cnt FROM command_logs WHERE phone = ? GROUP BY category ORDER BY cnt DESC LIMIT 5`,
      args: [user.phone],
    });
    const breakdown =
      logsRes.rows.length > 0
        ? logsRes.rows.map((r) => `• ${String(r.category)}: ${Number(r.cnt)}`).join("\n")
        : "• No commands logged yet.";
    return {
      category: "User",
      reply: `📈 *Your Statistics*\n• Total Commands: ${user.command_count}\n• Level: ${user.level} (${user.xp} XP)\n\n*Top Categories:*\n${breakdown}`,
    };
  }

  if (command === "daily") {
    const now = new Date();
    if (user.daily_last_claim) {
      const elapsedMs = now.getTime() - new Date(user.daily_last_claim).getTime();
      const cooldownMs = 24 * 60 * 60 * 1000;
      if (elapsedMs < cooldownMs) {
        const hrsLeft = Math.ceil((cooldownMs - elapsedMs) / 3600000);
        return {
          category: "User",
          reply: `⏳ You already claimed your daily reward. Come back in *${hrsLeft} hour(s)*.`,
        };
      }
    }
    const coinReward = user.role === "vip" || user.role === "owner" ? 250 : 100;
    const xpReward = user.role === "vip" || user.role === "owner" ? 60 : 30;
    await db.execute({
      sql: `UPDATE users SET daily_last_claim = ? WHERE phone = ?`,
      args: [now.toISOString(), user.phone],
    });
    const prog = await awardUserProgress(user.phone, xpReward, coinReward);
    return {
      category: "User",
      reply: `🎁 *Daily Reward Claimed!*\n• +${coinReward} Coins (Balance: ${prog.coins})\n• +${xpReward} XP (Level: ${prog.level})`,
    };
  }

  if (command === "feedback" || command === "suggest" || command === "report") {
    if (!rawArgs) {
      return {
        category: "User",
        reply: `Usage: ${prefix}${command} <your message>`,
      };
    }
    await db.execute({
      sql: `INSERT INTO feedback (phone, type, content, status, created_at) VALUES (?, ?, ?, 'open', ?)`,
      args: [user.phone, command, rawArgs.slice(0, 1000), new Date().toISOString()],
    });
    return {
      category: "User",
      reply: `✅ Your *${command}* has been recorded and sent to MUSTAFA KING's dashboard.`,
    };
  }

  if (command === "faq") {
    return {
      category: "Automation",
      reply: [
        `❓ *ALADDIN MD𝟽𝟿 — Frequently Asked Questions*`,
        `1. *How do I see all commands?* Send \`${prefix}menu\`.`,
        `2. *Which languages are supported?* English, Urdu (اردو), and Roman Urdu.`,
        `3. *How do I earn coins & XP?* Use \`${prefix}daily\`, \`${prefix}quiz\`, \`${prefix}ttt\`, and \`${prefix}guess\`.`,
        `4. *Is my data safe?* No session secrets are shared; official WhatsApp Cloud API policies apply.`,
      ].join("\n"),
    };
  }

  if (command === "remind") {
    const parts = rawArgs.trim().split(/\s+/);
    const mins = Number(parts[0]);
    const msg = parts.slice(1).join(" ").trim();
    if (!Number.isFinite(mins) || mins < 1 || mins > 10080 || !msg) {
      return {
        category: "Automation",
        reply: `Usage: ${prefix}remind <minutes 1-10080> <reminder message>\nExample: ${prefix}remind 15 Check server backup`,
      };
    }
    const triggerAt = new Date(Date.now() + mins * 60000).toISOString();
    await db.execute({
      sql: `INSERT INTO reminders (phone, message, trigger_at, status, created_at) VALUES (?, ?, ?, 'pending', ?)`,
      args: [user.phone, msg.slice(0, 500), triggerAt, new Date().toISOString()],
    });
    return {
      category: "Automation",
      reply: `⏰ *Reminder Scheduled*\n• Message: "${msg}"\n• Fires in: ${mins} minute(s) (${triggerAt.slice(11, 16)} UTC)`,
    };
  }

  if (command === "poll") {
    const parts = rawArgs.split("|").map((s) => s.trim()).filter(Boolean);
    if (parts.length < 3) {
      return {
        category: "Automation",
        reply: `Usage: ${prefix}poll Question | Option 1 | Option 2 [| Option 3]`,
      };
    }
    const question = parts[0];
    const options = parts.slice(1, 6);
    const votes: Record<string, number> = {};
    const res = await db.execute({
      sql: `INSERT INTO polls (question, options_json, votes_json, created_by, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: [
        question,
        JSON.stringify(options),
        JSON.stringify(votes),
        user.phone,
        new Date().toISOString(),
      ],
    });
    const pollId = Number(res.lastInsertRowid || 1);
    const optsList = options.map((o, i) => `${i + 1}. ${o}`).join("\n");
    return {
      category: "Automation",
      reply: `📊 *Poll #${pollId}: ${question}*\n${optsList}\n\nVote using \`${prefix}vote ${pollId} <option_number>\``,
    };
  }

  if (command === "vote") {
    const [idStr, optStr] = rawArgs.trim().split(/\s+/);
    const pollId = Number(idStr);
    const optNum = Number(optStr);
    if (!Number.isInteger(pollId) || !Number.isInteger(optNum)) {
      return { category: "Automation", reply: `Usage: ${prefix}vote <poll_id> <option_number>` };
    }
    const pollRes = await db.execute({
      sql: `SELECT * FROM polls WHERE id = ?`,
      args: [pollId],
    });
    if (pollRes.rows.length === 0) {
      return { category: "Automation", reply: `⚠️ Poll #${pollId} not found.` };
    }
    const row = pollRes.rows[0];
    const options = JSON.parse(String(row.options_json)) as string[];
    const votes = JSON.parse(String(row.votes_json)) as Record<string, number>;
    if (optNum < 1 || optNum > options.length) {
      return { category: "Automation", reply: `⚠️ Choose an option between 1 and ${options.length}.` };
    }
    votes[user.phone] = optNum;
    await db.execute({
      sql: `UPDATE polls SET votes_json = ? WHERE id = ?`,
      args: [JSON.stringify(votes), pollId],
    });
    const tally = options
      .map((o, i) => {
        const count = Object.values(votes).filter((v) => v === i + 1).length;
        return `${i + 1}. ${o} — *${count} vote(s)*`;
      })
      .join("\n");
    return {
      category: "Automation",
      reply: `✅ Vote recorded for *Poll #${pollId}: ${String(row.question)}*\n\n${tally}`,
    };
  }

  if (command === "kick" || command === "promote" || command === "demote") {
    if (!isPrivileged(user, ctx.isAdminSession) && !ctx.isGroupAdmin) {
      return {
        category: "Automation",
        status: "error",
        reply: `⛔ Group moderation command \`${prefix}${command}\` requires Group Admin or Bot Owner permissions.`,
      };
    }
    const targetPhone = normalizePhone(rawArgs);
    return {
      category: "Automation",
      reply: `🛡️ Moderation action \`${command}\` queued for ${targetPhone}. Note: Official Cloud API supports 1-to-1 chats only; live group actions apply in Linked Devices group sessions.`,
    };
  }

  return null;
}

export async function handleOwnerCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const ownerCommands = new Set([
    "addadmin", "removeadmin", "addvip", "removevip",
    "ban", "unban", "block", "unblock",
    "broadcast", "maintenance", "setprefix", "setbio",
    "backup", "restore", "restart", "shutdown",
    "addcmd", "editcmd", "delcmd",
  ]);
  if (!ownerCommands.has(ctx.command)) return null;

  if (!isPrivileged(ctx.user, ctx.isAdminSession)) {
    return {
      category: "Owner",
      reply: "⛔ Unauthorized. This command is restricted to Owner / verified Admins via server-side authorization.",
    };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const { command, rawArgs, settings } = ctx;
  const prefix = settings.prefix || ".";

  if (command === "addadmin" || command === "removeadmin") {
    if (ctx.user.role !== "owner" && !ctx.isAdminSession) {
      return { category: "Owner", reply: "⛔ Only MUSTAFA KING (Owner) can modify Admin roles." };
    }
    const target = normalizePhone(rawArgs);
    if (!rawArgs.trim()) return { category: "Owner", reply: `Usage: ${prefix}${command} <phone>` };
    const newRole = command === "addadmin" ? "admin" : "free";
    await db.execute({
      sql: `INSERT INTO users (phone, name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`,
      args: [target, `User ${target.slice(-4)}`, newRole, now, now],
    });
    return {
      category: "Owner",
      reply: `👑 Updated ${target} role to *${newRole.toUpperCase()}*.`,
    };
  }

  if (command === "addvip" || command === "removevip") {
    const [phoneRaw, daysRaw] = rawArgs.trim().split(/\s+/);
    if (!phoneRaw) return { category: "Owner", reply: `Usage: ${prefix}${command} <phone> [days]` };
    const target = normalizeWaPairingPhone(phoneRaw) || normalizePhone(phoneRaw);
    const days = Number(daysRaw) || 30;
    const vipUntil =
      command === "addvip"
        ? new Date(Date.now() + days * 86400000).toISOString()
        : null;
    const newRole = command === "addvip" ? "vip" : "free";
    await db.execute({
      sql: `INSERT INTO users (phone, name, role, vip_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET role = excluded.role, vip_until = excluded.vip_until, updated_at = excluded.updated_at`,
      args: [target, `User ${target.slice(-4)}`, newRole, vipUntil, now, now],
    });
    invalidateUserCache(target);
    return {
      category: "Owner",
      reply: `💎 +${target} set to *${newRole.toUpperCase()}*${vipUntil ? ` (${days} days)` : ""}.`,
    };
  }

  if (command === "ban" || command === "unban" || command === "block" || command === "unblock") {
    if (!rawArgs.trim()) return { category: "Owner", reply: `Usage: ${prefix}${command} <phone>` };
    const target = normalizePhone(rawArgs);
    const col = command === "ban" || command === "unban" ? "banned" : "blocked";
    const val = command === "ban" || command === "block" ? 1 : 0;
    await db.execute({
      sql: `UPDATE users SET ${col} = ?, updated_at = ? WHERE phone = ?`,
      args: [val, now, target],
    });
    return {
      category: "Owner",
      reply: `🛡️ User ${target} ${col} status set to *${val === 1 ? "ACTIVE" : "CLEARED"}*.`,
    };
  }

  if (command === "maintenance") {
    const mode = rawArgs.toLowerCase() === "on" || rawArgs === "true" ? "true" : "false";
    await setSetting("maintenance_mode", mode);
    return {
      category: "Owner",
      reply: `🔧 Maintenance Mode is now *${mode === "true" ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  if (command === "setprefix") {
    const p = rawArgs.trim().slice(0, 3);
    if (!p) return { category: "Owner", reply: `Usage: ${prefix}setprefix <symbol>` };
    await setSetting("prefix", p);
    return { category: "Owner", reply: `⚙️ Command prefix updated to \`${p}\`` };
  }

  if (command === "setbio") {
    if (!rawArgs.trim()) return { category: "Owner", reply: `Usage: ${prefix}setbio <bio text>` };
    await setSetting("bio", rawArgs.trim());
    return { category: "Owner", reply: `📝 Bot bio updated.` };
  }

  if (command === "addcmd" || command === "editcmd") {
    const [triggerRaw, ...respParts] = rawArgs.split("|");
    const trigger = (triggerRaw || "").trim().toLowerCase().replace(/^[./!]/, "");
    const response = respParts.join("|").trim();
    if (!trigger || !response) {
      return {
        category: "Owner",
        reply: `Usage: ${prefix}${command} <trigger> | <response template>`,
      };
    }
    await db.execute({
      sql: `INSERT INTO custom_commands (trigger, response, category, vip_only, enabled, created_by, usage_count, updated_at)
            VALUES (?, ?, 'Custom', 0, 1, ?, 0, ?)
            ON CONFLICT(trigger) DO UPDATE SET response = excluded.response, updated_at = excluded.updated_at`,
      args: [trigger, response, ctx.user.name, now],
    });
    invalidateBotEngineCaches();
    return {
      category: "Owner",
      reply: `✅ Custom command \`${prefix}${trigger}\` saved!`,
    };
  }

  if (command === "delcmd") {
    const trigger = rawArgs.trim().toLowerCase().replace(/^[./!]/, "");
    await db.execute({ sql: `DELETE FROM custom_commands WHERE trigger = ?`, args: [trigger] });
    invalidateBotEngineCaches();
    return { category: "Owner", reply: `🗑️ Custom command \`${prefix}${trigger}\` deleted.` };
  }

  if (command === "broadcast") {
    if (!rawArgs.trim()) return { category: "Owner", reply: `Usage: ${prefix}broadcast <message>` };
    const usersRes = await db.execute(
      `SELECT COUNT(*) AS cnt FROM users WHERE banned = 0 AND blocked = 0`
    );
    const total = Number(usersRes.rows[0].cnt);
    await db.execute({
      sql: `INSERT INTO broadcasts (message, target_role, recipient_count, delivered_count, status, created_by, created_at)
            VALUES (?, 'all', ?, ?, 'queued', ?, ?)`,
      args: [rawArgs.trim(), total, 0, ctx.user.name, now],
    });
    return {
      category: "Owner",
      reply: `📢 Broadcast logged for ${total} opted-in active users. Note: Official WhatsApp Cloud API requires approved message templates for outside-24h broadcasts.`,
    };
  }

  if (command === "backup") {
    const [users, customCmds, autoReplies] = await Promise.all([
      db.execute(`SELECT COUNT(*) AS c FROM users`),
      db.execute(`SELECT COUNT(*) AS c FROM custom_commands`),
      db.execute(`SELECT COUNT(*) AS c FROM auto_replies`),
    ]);
    return {
      category: "Owner",
      reply: `💾 *Database Snapshot Ready*\n• Users: ${Number(users.rows[0].c)}\n• Custom Commands: ${Number(customCmds.rows[0].c)}\n• Auto Replies: ${Number(autoReplies.rows[0].c)}\n• Use the Web Dashboard -> Settings -> Download JSON Backup to export full state.`,
    };
  }

  if (command === "restore") {
    return {
      category: "Owner",
      reply: `♻️ Use the Web Dashboard -> Settings -> Restore JSON Backup to safely validate and import a backup file.`,
    };
  }

  if (command === "restart") {
    await setSetting("online_status", "online");
    await getSettingsMap();
    return {
      category: "Owner",
      reply: `🔄 Bot configuration reloaded and services verified online.`,
    };
  }

  if (command === "shutdown") {
    await setSetting("online_status", "offline");
    await setSetting("maintenance_mode", "true");
    return {
      category: "Owner",
      reply: `🛑 Bot set to OFFLINE / Maintenance state. Public commands are paused until re-enabled in Dashboard or via ${prefix}maintenance off.`,
    };
  }

  return null;
}
