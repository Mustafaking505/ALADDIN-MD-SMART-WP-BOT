import { fetchWithTimeout } from "../../config/env.ts";
import { getDb } from "../../db/client.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { awardUserProgress } from "../users.ts";

const TRUTHS = [
  "What is one skill you genuinely want to master this year?",
  "What is the funniest misunderstanding you have ever had in a group chat?",
  "If you could automate one annoying daily task forever, what would it be?",
  "Which habit has improved your productivity the most?",
];

const DARES = [
  "Send a positive compliment to the last person you messaged today.",
  "Speak only in Roman Urdu for the next 3 messages!",
  "Share the most interesting fact you know in one sentence.",
  "Challenge a friend to beat your score in .ttt or .guess!",
];

const RIDDLES = [
  { q: "I speak without a mouth and hear without ears. I have no body, but I come alive with wind. What am I?", a: "An echo" },
  { q: "The more of this there is, the less you see. What is it?", a: "Darkness" },
  { q: "I have cities, but no houses; mountains, but no trees; and water, but no fish. What am I?", a: "A map" },
  { q: "What has keys that open no locks?", a: "A keyboard (or piano)" },
];

function renderTttBoard(board: string[]): string {
  const cells = board.map((c, i) => (c === " " ? `${i + 1}` : c));
  return [
    `${cells[0]} | ${cells[1]} | ${cells[2]}`,
    `---------`,
    `${cells[3]} | ${cells[4]} | ${cells[5]}`,
    `---------`,
    `${cells[6]} | ${cells[7]} | ${cells[8]}`,
  ].join("\n");
}

function checkTttWinner(b: string[]): string | null {
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6],
  ];
  for (const [a, c, d] of lines) {
    if (b[a] !== " " && b[a] === b[c] && b[a] === b[d]) return b[a];
  }
  return b.includes(" ") ? null : "DRAW";
}

export async function handleFunCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  const prefix = settings.prefix || ".";
  const db = getDb();

  if (command === "joke") {
    try {
      const res = await fetchWithTimeout(
        "https://v2.jokeapi.dev/joke/Programming,Misc?safe-mode&type=twopart,single",
        { timeoutMs: 6000 }
      );
      const data = (await res.json()) as {
        type?: string;
        joke?: string;
        setup?: string;
        delivery?: string;
      };
      const text =
        data.type === "single"
          ? data.joke
          : `${data.setup}\n\n_${data.delivery}_`;
      return {
        category: "Fun",
        reply: `😄 *Joke*\n${text || "Why do programmers prefer dark mode? Because light attracts bugs."}`,
      };
    } catch {
      return {
        category: "Fun",
        reply: `😄 *Joke*\nWhy do programmers prefer dark mode? Because light attracts bugs.`,
      };
    }
  }

  if (command === "quiz" || command === "trivia") {
    const arg = rawArgs.trim().toUpperCase();
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'quiz'`,
      args: [user.phone],
    });

    if (["A", "B", "C", "D"].includes(arg) && existing.rows.length > 0) {
      const state = JSON.parse(String(existing.rows[0].state_json)) as {
        question: string;
        options: string[];
        correctLetter: string;
        correctAnswer: string;
      };
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      if (arg === state.correctLetter) {
        await awardUserProgress(user.phone, 25, 30);
        return {
          category: "Fun",
          reply: `✅ *Correct!* The answer is *${state.correctAnswer}*.\n🎁 Earned *+25 XP* and *+30 Coins*!`,
        };
      }
      return {
        category: "Fun",
        reply: `❌ Incorrect. You chose ${arg}, but the correct answer was *${state.correctLetter}) ${state.correctAnswer}*.`,
      };
    }

    const BUILTIN_TRIVIA: Array<{
      category: string;
      question: string;
      correct: string;
      incorrect: string[];
    }> = [
      { category: "Science", question: "What planet in our solar system has the most moons?", correct: "Saturn", incorrect: ["Jupiter", "Uranus", "Neptune"] },
      { category: "Technology", question: "What does HTTP stand for?", correct: "HyperText Transfer Protocol", incorrect: ["High Transmission Text Path", "Host Terminal Transport Protocol", "Hyperlink Text Tracking Program"] },
      { category: "Geography", question: "Which is the largest desert in the world by area?", correct: "Antarctica", incorrect: ["Sahara", "Gobi", "Arabian"] },
      { category: "History", question: "In what year was Pakistan founded?", correct: "1947", incorrect: ["1945", "1950", "1948"] },
      { category: "Computing", question: "Who created the Linux kernel in 1991?", correct: "Linus Torvalds", incorrect: ["Dennis Ritchie", "Ken Thompson", "Tim Berners-Lee"] },
      { category: "Space", question: "What is the closest star to Earth after the Sun?", correct: "Proxima Centauri", incorrect: ["Sirius", "Betelgeuse", "Vega"] },
      { category: "Chemistry", question: "What is the chemical symbol for Gold?", correct: "Au", incorrect: ["Ag", "Gd", "Go"] },
      { category: "World", question: "Which country has the city of Istanbul?", correct: "Turkey", incorrect: ["Greece", "Egypt", "Jordan"] },
      { category: "Physics", question: "What is the approximate speed of light in vacuum?", correct: "300,000 km/s", incorrect: ["150,000 km/s", "1,000,000 km/s", "30,000 km/s"] },
      { category: "Computing", question: "Which data structure operates on FIFO (First In, First Out)?", correct: "Queue", incorrect: ["Stack", "Binary Tree", "Heap"] },
      { category: "Science", question: "How many bones are in an adult human body?", correct: "206", incorrect: ["212", "196", "224"] },
      { category: "Islamic History", question: "Which city is home to Masjid al-Nabawi?", correct: "Madinah", incorrect: ["Makkah", "Jerusalem", "Damascus"] },
      { category: "Geography", question: "Which river is the longest in Pakistan?", correct: "Indus River", incorrect: ["Jhelum River", "Chenab River", "Ravi River"] },
      { category: "Tech", question: "What company originally developed TypeScript?", correct: "Microsoft", incorrect: ["Google", "Meta", "Apple"] },
      { category: "General", question: "Which ocean is the deepest on Earth?", correct: "Pacific Ocean", incorrect: ["Atlantic Ocean", "Indian Ocean", "Southern Ocean"] },
    ];

    let category = "General";
    let questionText = "";
    let correct = "";
    let incorrect: string[] = [];

    try {
      const res = await fetchWithTimeout(
        "https://opentdb.com/api.php?amount=1&type=multiple&encode=url3986",
        { timeoutMs: 3200 }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{
            category: string;
            question: string;
            correct_answer: string;
            incorrect_answers: string[];
          }>;
        };
        const q = data.results?.[0];
        if (q?.question && q?.correct_answer) {
          category = decodeURIComponent(q.category);
          questionText = decodeURIComponent(q.question);
          correct = decodeURIComponent(q.correct_answer);
          incorrect = q.incorrect_answers.map((x) => decodeURIComponent(x));
        }
      }
    } catch {
      // Fall through to second trivia API
    }

    if (!questionText) {
      try {
        const res2 = await fetchWithTimeout(
          "https://the-trivia-api.com/v2/questions?limit=1",
          { timeoutMs: 3200 }
        );
        if (res2.ok) {
          const items = (await res2.json()) as Array<{
            category?: string;
            question?: { text?: string };
            correctAnswer?: string;
            incorrectAnswers?: string[];
          }>;
          const q2 = items?.[0];
          if (q2?.question?.text && q2?.correctAnswer && Array.isArray(q2.incorrectAnswers)) {
            category = (q2.category || "General").replace(/_/g, " ");
            questionText = q2.question.text;
            correct = q2.correctAnswer;
            incorrect = q2.incorrectAnswers.slice(0, 3);
          }
        }
      } catch {
        // Fall through to curated built-in bank
      }
    }

    if (!questionText) {
      const fallback = BUILTIN_TRIVIA[Math.floor(Math.random() * BUILTIN_TRIVIA.length)];
      category = fallback.category;
      questionText = fallback.question;
      correct = fallback.correct;
      incorrect = fallback.incorrect;
    }

    const all = [correct, ...incorrect].sort(() => Math.random() - 0.5);
    const letters = ["A", "B", "C", "D"];
    const correctLetter = letters[all.indexOf(correct)];

    await db.execute({
      sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'quiz', ?, ?)
            ON CONFLICT(phone) DO UPDATE SET game_type = 'quiz', state_json = excluded.state_json, updated_at = excluded.updated_at`,
      args: [
        user.phone,
        JSON.stringify({
          question: questionText,
          options: all,
          correctLetter,
          correctAnswer: correct,
        }),
        new Date().toISOString(),
      ],
    });

    const optsText = all.map((o, idx) => `${letters[idx]}) ${o}`).join("\n");
    return {
      category: "Fun",
      reply: `🧠 *Trivia Quiz (${category})*\n\n${questionText}\n\n${optsText}\n\n_Reply with \`${prefix}quiz A\` (or B/C/D) to answer!_`,
    };
  }

  if (command === "truth") {
    const pick = TRUTHS[Math.floor(Math.random() * TRUTHS.length)];
    return { category: "Fun", reply: `💬 *Truth:* ${pick}` };
  }

  if (command === "dare") {
    const pick = DARES[Math.floor(Math.random() * DARES.length)];
    return { category: "Fun", reply: `🔥 *Dare:* ${pick}` };
  }

  if (command === "riddle") {
    const pick = RIDDLES[Math.floor(Math.random() * RIDDLES.length)];
    return {
      category: "Fun",
      reply: `🧩 *Riddle:*\n${pick.q}\n\n_Answer:_ ||${pick.a}||`,
    };
  }

  if (command === "dice") {
    const roll = Math.floor(Math.random() * 6) + 1;
    return { category: "Fun", reply: `🎲 You rolled a *${roll}*!` };
  }

  if (command === "flip") {
    const side = Math.random() < 0.5 ? "Heads" : "Tails";
    return { category: "Fun", reply: `🪙 Coin Flip: *${side}*!` };
  }

  if (command === "choose") {
    const opts = rawArgs.split(/[|,]/).map((s) => s.trim()).filter(Boolean);
    if (opts.length < 2) {
      return {
        category: "Fun",
        reply: `Usage: ${prefix}choose option1 | option2 | option3`,
      };
    }
    const chosen = opts[Math.floor(Math.random() * opts.length)];
    return { category: "Fun", reply: `🎯 I choose: *${chosen}*` };
  }

  if (command === "ship") {
    const parts = rawArgs.split(/[|&+]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) {
      return {
        category: "Fun",
        reply: `Usage: ${prefix}ship Name1 | Name2`,
      };
    }
    const seed = `${parts[0].toLowerCase()}:${parts[1].toLowerCase()}`;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 101;
    return {
      category: "Fun",
      reply: `💫 *Compatibility Match*\n${parts[0]} × ${parts[1]} = *${hash}%*`,
    };
  }

  if (command === "rank") {
    const rankRes = await db.execute({
      sql: `SELECT COUNT(*) + 1 AS pos FROM users WHERE xp > ?`,
      args: [user.xp],
    });
    const pos = Number(rankRes.rows[0].pos);
    return {
      category: "Fun",
      reply: `🏆 *Rank Card — ${user.name}*\n• Global Rank: #${pos}\n• Role: ${user.role.toUpperCase()}\n• Level: ${user.level}\n• XP: ${user.xp}\n• Coins: ${user.coins}`,
    };
  }

  if (command === "leaderboard" || command === "lb") {
    const res = await db.execute(
      `SELECT name, role, level, xp, coins FROM users ORDER BY xp DESC LIMIT 10`
    );
    const rows = res.rows.map(
      (r, i) =>
        `${i + 1}. *${String(r.name)}* [${String(r.role).toUpperCase()}] — Lvl ${Number(
          r.level
        )} · ${Number(r.xp)} XP · ${Number(r.coins)} Coins`
    );
    return {
      category: "Fun",
      reply: `🏅 *ALADDIN MD𝟽𝟿 Top Leaderboard*\n\n${rows.join("\n")}`,
    };
  }

  if (command === "ttt" || command === "tictactoe") {
    const arg = rawArgs.trim().toLowerCase();
    let board = Array(9).fill(" ") as string[];
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'ttt'`,
      args: [user.phone],
    });

    if (arg === "new" || arg === "" || existing.rows.length === 0) {
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'ttt', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'ttt', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [user.phone, JSON.stringify({ board }), new Date().toISOString()],
      });
      return {
        category: "Fun",
        reply: `⭕❌ *Tic Tac Toe Started!*\nYou are *X*, Bot is *O*.\n\n\`\`\`\n${renderTttBoard(
          board
        )}\n\`\`\`\nSend \`${prefix}ttt <1-9>\` to make your move.`,
      };
    }

    board = (JSON.parse(String(existing.rows[0].state_json)) as { board: string[] }).board;
    const pos = Number(arg) - 1;
    if (!Number.isInteger(pos) || pos < 0 || pos > 8 || board[pos] !== " ") {
      return {
        category: "Fun",
        reply: `⚠️ Invalid move. Pick an empty cell (1–9):\n\`\`\`\n${renderTttBoard(board)}\n\`\`\``,
      };
    }

    board[pos] = "X";
    let winner = checkTttWinner(board);
    if (!winner) {
      const empties = board.map((v, i) => (v === " " ? i : -1)).filter((i) => i !== -1);
      const botMove = empties[Math.floor(Math.random() * empties.length)];
      if (botMove !== undefined) board[botMove] = "O";
      winner = checkTttWinner(board);
    }

    if (winner) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      if (winner === "X") {
        await awardUserProgress(user.phone, 35, 50);
        return {
          category: "Fun",
          reply: `🎉 *You Won Tic Tac Toe!*\n\`\`\`\n${renderTttBoard(board)}\n\`\`\`\nReward: *+35 XP* & *+50 Coins*!`,
        };
      }
      if (winner === "O") {
        return {
          category: "Fun",
          reply: `🤖 *ALADDIN MD𝟽𝟿 Wins!*\n\`\`\`\n${renderTttBoard(board)}\n\`\`\`\nPlay again with \`${prefix}ttt new\`.`,
        };
      }
      return {
        category: "Fun",
        reply: `🤝 *Draw Game!*\n\`\`\`\n${renderTttBoard(board)}\n\`\`\`\nPlay again with \`${prefix}ttt new\`.`,
      };
    }

    await db.execute({
      sql: `UPDATE games SET state_json = ?, updated_at = ? WHERE phone = ?`,
      args: [JSON.stringify({ board }), new Date().toISOString(), user.phone],
    });
    return {
      category: "Fun",
      reply: `⭕❌ *Your Turn (X)*\n\`\`\`\n${renderTttBoard(board)}\n\`\`\`\nSend \`${prefix}ttt <1-9>\`.`,
    };
  }

  if (command === "guess" || command === "numbergame") {
    const arg = rawArgs.trim().toLowerCase();
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'guess'`,
      args: [user.phone],
    });

    if (arg === "new" || arg === "" || existing.rows.length === 0) {
      const target = Math.floor(Math.random() * 100) + 1;
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'guess', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'guess', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [user.phone, JSON.stringify({ target, attempts: 0 }), new Date().toISOString()],
      });
      return {
        category: "Fun",
        reply: `🔢 *Number Guessing Game!*\nI picked a secret number between *1 and 100*.\nSend \`${prefix}guess <number>\` to try!`,
      };
    }

    const num = Number(arg);
    if (!Number.isInteger(num) || num < 1 || num > 100) {
      return {
        category: "Fun",
        reply: `⚠️ Enter an integer between 1 and 100 (e.g. \`${prefix}guess 42\`).`,
      };
    }

    const state = JSON.parse(String(existing.rows[0].state_json)) as {
      target: number;
      attempts: number;
    };
    const attempts = state.attempts + 1;

    if (num === state.target) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      const reward = Math.max(15, 60 - attempts * 5);
      await awardUserProgress(user.phone, 25, reward);
      return {
        category: "Fun",
        reply: `🎯 *Bullseye!* The number was *${state.target}* (solved in ${attempts} attempts).\n🎁 Earned *+25 XP* & *+${reward} Coins*!`,
      };
    }

    await db.execute({
      sql: `UPDATE games SET state_json = ?, updated_at = ? WHERE phone = ?`,
      args: [JSON.stringify({ target: state.target, attempts }), new Date().toISOString(), user.phone],
    });

    const hint = num < state.target ? "📈 Higher!" : "📉 Lower!";
    return {
      category: "Fun",
      reply: `${hint} (Attempt #${attempts}) — try \`${prefix}guess <number>\`.`,
    };
  }

  if (command === "hangman") {
    const arg = rawArgs.trim().toLowerCase();
    const HANGMAN_WORDS = [
      "aladdin", "obsidian", "quantum", "pakistan", "lahore",
      "eclipse", "samurai", "phantom", "thunder", "kingdom",
      "emerald", "cyberpunk", "keyboard", "paradise", "diamond",
      "warrior", "gravity", "phoenix", "algorithm", "dragon",
    ];
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'hangman'`,
      args: [user.phone],
    });

    const formatBoard = (word: string, guessed: string[], wrong: number) => {
      const masked = word
        .split("")
        .map((c) => (guessed.includes(c) ? c.toUpperCase() : "_"))
        .join(" ");
      const hearts = "❤️".repeat(Math.max(0, 6 - wrong)) + "🖤".repeat(wrong);
      return `Word: *${masked}*\nLives: ${hearts} (${6 - wrong}/6)\nGuessed: ${
        guessed.length > 0 ? guessed.join(", ").toUpperCase() : "None"
      }`;
    };

    if (arg === "new" || arg === "" || existing.rows.length === 0) {
      const word = HANGMAN_WORDS[Math.floor(Math.random() * HANGMAN_WORDS.length)];
      const state = { word, guessed: [] as string[], wrong: 0 };
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'hangman', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'hangman', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [user.phone, JSON.stringify(state), new Date().toISOString()],
      });
      return {
        category: "Fun",
        reply: `🪢 *Hangman Started!*\n${formatBoard(word, [], 0)}\n\nSend \`${prefix}hangman <letter>\` (or full word) to guess!`,
      };
    }

    const state = JSON.parse(String(existing.rows[0].state_json)) as {
      word: string;
      guessed: string[];
      wrong: number;
    };

    if (!/^[a-z]+$/.test(arg)) {
      return {
        category: "Fun",
        reply: `⚠️ Guess a single letter A–Z or full word (e.g. \`${prefix}hangman a\`).`,
      };
    }

    if (arg.length > 1) {
      if (arg === state.word) {
        await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
        await awardUserProgress(user.phone, 35, 45);
        return {
          category: "Fun",
          reply: `🎉 *Hangman Won!* The word was *${state.word.toUpperCase()}*!\n🎁 Earned *+35 XP* & *+45 Coins*!`,
        };
      }
      state.wrong += 1;
    } else {
      if (state.guessed.includes(arg)) {
        return {
          category: "Fun",
          reply: `⚠️ You already tried *${arg.toUpperCase()}*.\n${formatBoard(state.word, state.guessed, state.wrong)}`,
        };
      }
      state.guessed.push(arg);
      if (!state.word.includes(arg)) {
        state.wrong += 1;
      }
    }

    const allFound = state.word.split("").every((c) => state.guessed.includes(c));
    if (allFound) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      await awardUserProgress(user.phone, 35, 45);
      return {
        category: "Fun",
        reply: `🎉 *Hangman Won!* The word was *${state.word.toUpperCase()}*!\n🎁 Earned *+35 XP* & *+45 Coins*!`,
      };
    }

    if (state.wrong >= 6) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      return {
        category: "Fun",
        reply: `💀 *Game Over!* Out of lives. The secret word was *${state.word.toUpperCase()}*.\nStart again with \`${prefix}hangman new\`.`,
      };
    }

    await db.execute({
      sql: `UPDATE games SET state_json = ?, updated_at = ? WHERE phone = ?`,
      args: [JSON.stringify(state), new Date().toISOString(), user.phone],
    });
    return {
      category: "Fun",
      reply: `🪢 *Hangman*\n${formatBoard(state.word, state.guessed, state.wrong)}`,
    };
  }

  if (command === "wordle") {
    const arg = rawArgs.trim().toLowerCase();
    const WORDLE_WORDS = [
      "ghost", "blade", "flame", "crown", "storm",
      "light", "night", "royal", "pulse", "nexus",
      "alpha", "power", "magic", "cyber", "flash",
      "pride", "quest", "brave", "tiger", "steel",
    ];
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'wordle'`,
      args: [user.phone],
    });

    if (arg === "new" || arg === "" || existing.rows.length === 0) {
      const target = WORDLE_WORDS[Math.floor(Math.random() * WORDLE_WORDS.length)];
      const state = { target, history: [] as string[] };
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'wordle', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'wordle', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [user.phone, JSON.stringify(state), new Date().toISOString()],
      });
      return {
        category: "Fun",
        reply: `🟩🟨⬛ *5-Letter Wordle Started!*\nYou have *6 attempts* to guess the secret 5-letter word.\nSend \`${prefix}wordle <word>\` (e.g. \`${prefix}wordle flame\`).`,
      };
    }

    if (!/^[a-z]{5}$/.test(arg)) {
      return {
        category: "Fun",
        reply: `⚠️ Enter a valid *5-letter* English word (e.g. \`${prefix}wordle royal\`).`,
      };
    }

    const state = JSON.parse(String(existing.rows[0].state_json)) as {
      target: string;
      history: string[];
    };

    const scoreGuess = (guess: string, target: string) => {
      const res = Array(5).fill("⬛");
      const remaining: Record<string, number> = {};
      for (let i = 0; i < 5; i++) {
        if (guess[i] === target[i]) {
          res[i] = "🟩";
        } else {
          remaining[target[i]] = (remaining[target[i]] || 0) + 1;
        }
      }
      for (let i = 0; i < 5; i++) {
        if (res[i] === "🟩") continue;
        if (remaining[guess[i]] > 0) {
          res[i] = "🟨";
          remaining[guess[i]] -= 1;
        }
      }
      return `${res.join("")}  *${guess.toUpperCase()}*`;
    };

    state.history.push(scoreGuess(arg, state.target));
    const board = state.history.join("\n");

    if (arg === state.target) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      await awardUserProgress(user.phone, 40, 55);
      return {
        category: "Fun",
        reply: `🎉 *Wordle Solved in ${state.history.length}/6!*\n\n${board}\n\n🎁 Earned *+40 XP* & *+55 Coins*!`,
      };
    }

    if (state.history.length >= 6) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      return {
        category: "Fun",
        reply: `❌ *Wordle Over!* The word was *${state.target.toUpperCase()}*.\n\n${board}\n\nPlay again with \`${prefix}wordle new\`.`,
      };
    }

    await db.execute({
      sql: `UPDATE games SET state_json = ?, updated_at = ? WHERE phone = ?`,
      args: [JSON.stringify(state), new Date().toISOString(), user.phone],
    });
    return {
      category: "Fun",
      reply: `🟩🟨⬛ *Wordle (${state.history.length}/6)*\n\n${board}\n\nSend \`${prefix}wordle <5-letter word>\`.`,
    };
  }

  if (command === "scramble") {
    const arg = rawArgs.trim().toLowerCase();
    const SCRAMBLE_BANK = [
      { word: "karachi", hint: "City of Lights" },
      { word: "whatsapp", hint: "Messaging App" },
      { word: "aladdin", hint: "This Bot's Name" },
      { word: "phoenix", hint: "Mythical Fire Bird" },
      { word: "bitcoin", hint: "Top Cryptocurrency" },
      { word: "ramadan", hint: "Blessed Islamic Month" },
      { word: "galaxy", hint: "Billions of Stars" },
      { word: "diamond", hint: "Precious Gem" },
      { word: "keyboard", hint: "Typing Device" },
      { word: "thunder", hint: "Storm Sound" },
    ];
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'scramble'`,
      args: [user.phone],
    });

    if (arg === "new" || arg === "" || existing.rows.length === 0) {
      const pick = SCRAMBLE_BANK[Math.floor(Math.random() * SCRAMBLE_BANK.length)];
      let scrambled = pick.word.split("").sort(() => Math.random() - 0.5).join("");
      if (scrambled === pick.word) {
        scrambled = pick.word.split("").reverse().join("");
      }
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'scramble', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'scramble', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [
          user.phone,
          JSON.stringify({ word: pick.word, scrambled, hint: pick.hint }),
          new Date().toISOString(),
        ],
      });
      return {
        category: "Fun",
        reply: `🔤 *Word Scramble Challenge!*\n• Scrambled: *${scrambled.toUpperCase()}*\n• Hint: _${pick.hint}_\n\nReply with \`${prefix}scramble <answer>\`!`,
      };
    }

    const state = JSON.parse(String(existing.rows[0].state_json)) as {
      word: string;
      scrambled: string;
      hint: string;
    };
    if (arg === state.word) {
      await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
      await awardUserProgress(user.phone, 25, 35);
      return {
        category: "Fun",
        reply: `✅ *Correct!* The unscrambled word was *${state.word.toUpperCase()}*!\n🎁 Earned *+25 XP* & *+35 Coins*!`,
      };
    }
    return {
      category: "Fun",
      reply: `❌ Not quite! Scrambled: *${state.scrambled.toUpperCase()}* (Hint: _${state.hint}_).\nTry again with \`${prefix}scramble <word>\` or \`${prefix}scramble new\`.`,
    };
  }

  if (command === "mathquiz") {
    const arg = rawArgs.trim();
    const existing = await db.execute({
      sql: `SELECT state_json FROM games WHERE phone = ? AND game_type = 'mathquiz'`,
      args: [user.phone],
    });

    if (arg.toLowerCase() === "new" || arg === "" || existing.rows.length === 0) {
      const a = Math.floor(Math.random() * 18) + 6;
      const b = Math.floor(Math.random() * 12) + 3;
      const c = Math.floor(Math.random() * 25) + 5;
      const expr = `(${a} × ${b}) + ${c}`;
      const answer = a * b + c;
      await db.execute({
        sql: `INSERT INTO games (phone, game_type, state_json, updated_at) VALUES (?, 'mathquiz', ?, ?)
              ON CONFLICT(phone) DO UPDATE SET game_type = 'mathquiz', state_json = excluded.state_json, updated_at = excluded.updated_at`,
        args: [user.phone, JSON.stringify({ expr, answer }), new Date().toISOString()],
      });
      return {
        category: "Fun",
        reply: `⚡ *Speed Math Quiz!*\nSolve: *${expr} = ?*\n\nSend \`${prefix}mathquiz <number>\` to win coins!`,
      };
    }

    const state = JSON.parse(String(existing.rows[0].state_json)) as {
      expr: string;
      answer: number;
    };
    const guess = Number(arg);
    if (!Number.isFinite(guess)) {
      return {
        category: "Fun",
        reply: `⚠️ Enter a numeric answer (e.g. \`${prefix}mathquiz 42\`) to solve *${state.expr}*!`,
      };
    }

    await db.execute({ sql: `DELETE FROM games WHERE phone = ?`, args: [user.phone] });
    if (guess === state.answer) {
      await awardUserProgress(user.phone, 20, 25);
      return {
        category: "Fun",
        reply: `🎯 *Genius!* ${state.expr} = *${state.answer}*!\n🎁 Earned *+20 XP* & *+25 Coins*!`,
      };
    }
    return {
      category: "Fun",
      reply: `❌ Wrong! ${state.expr} = *${state.answer}* (you answered ${guess}).\nTry another with \`${prefix}mathquiz new\`.`,
    };
  }

  if (command === "rps") {
    const choice = rawArgs.trim().toLowerCase();
    const valid = ["rock", "paper", "scissors"];
    if (!valid.includes(choice)) {
      return {
        category: "Fun",
        reply: `Usage: ${prefix}rps <rock|paper|scissors>\nExample: ${prefix}rps rock`,
      };
    }
    const botChoice = valid[Math.floor(Math.random() * 3)];
    const icons: Record<string, string> = {
      rock: "🪨 Rock",
      paper: "📄 Paper",
      scissors: "✂️ Scissors",
    };

    if (choice === botChoice) {
      await awardUserProgress(user.phone, 5, 5);
      return {
        category: "Fun",
        reply: `🤝 *Draw!* Both picked ${icons[choice]}.\n+5 XP & +5 Coins!`,
      };
    }

    const userWins =
      (choice === "rock" && botChoice === "scissors") ||
      (choice === "paper" && botChoice === "rock") ||
      (choice === "scissors" && botChoice === "paper");

    if (userWins) {
      await awardUserProgress(user.phone, 15, 20);
      return {
        category: "Fun",
        reply: `🏆 *You Win!*\nYou: ${icons[choice]}  vs  Bot: ${icons[botChoice]}\n🎁 Earned *+15 XP* & *+20 Coins*!`,
      };
    }

    return {
      category: "Fun",
      reply: `🤖 *ALADDIN MD𝟽𝟿 Wins!*\nYou: ${icons[choice]}  vs  Bot: ${icons[botChoice]}\nTry again with \`${prefix}rps <rock|paper|scissors>\`!`,
    };
  }

  if (command === "slots" || command === "slot") {
    const symbols = ["🍒", "🍋", "🔔", "💎", "7️⃣", "⚡"];
    const r1 = symbols[Math.floor(Math.random() * symbols.length)];
    const r2 = symbols[Math.floor(Math.random() * symbols.length)];
    const r3 = symbols[Math.floor(Math.random() * symbols.length)];
    const display = `╔═══════════════╗\n║  ${r1}  │  ${r2}  │  ${r3}  ║\n╚═══════════════╝`;

    if (r1 === r2 && r2 === r3) {
      await awardUserProgress(user.phone, 60, 100);
      return {
        category: "Fun",
        reply: `🎰 *ROYAL JACKPOT!* 🎰\n${display}\n🔥 Triple Match! Earned *+60 XP* & *+100 Coins*!`,
      };
    }
    if (r1 === r2 || r2 === r3 || r1 === r3) {
      await awardUserProgress(user.phone, 20, 25);
      return {
        category: "Fun",
        reply: `🎰 *Double Match!* 🎰\n${display}\n✨ Nice spin! Earned *+20 XP* & *+25 Coins*!`,
      };
    }
    return {
      category: "Fun",
      reply: `🎰 *Slot Machine* 🎰\n${display}\nBetter luck next spin! Run \`${prefix}slots\` again.`,
    };
  }

  if (command === "fact") {
    const FALLBACK_FACTS = [
      "Honey never spoils—archaeologists have found 3,000-year-old edible honey in Egyptian tombs.",
      "Octopuses have three hearts and blue copper-based blood.",
      "A day on Venus is longer than a year on Venus.",
    ];
    try {
      const res = await fetchWithTimeout(
        "https://uselessfacts.jsph.pl/api/v2/facts/random?language=en",
        { timeoutMs: 6000 }
      );
      if (res.ok) {
        const data = (await res.json()) as { text?: string };
        if (data.text) {
          return { category: "Fun", reply: `💡 *Random Fact*\n${data.text}` };
        }
      }
    } catch {
      // Fallback below
    }
    const pick = FALLBACK_FACTS[Math.floor(Math.random() * FALLBACK_FACTS.length)];
    return { category: "Fun", reply: `💡 *Random Fact*\n${pick}` };
  }

  if (command === "quote") {
    const FALLBACK_QUOTES = [
      { q: "Discipline is choosing between what you want now and what you want most.", a: "Abraham Lincoln" },
      { q: "Success is the sum of small efforts repeated day in and day out.", a: "Robert Collier" },
      { q: "Start where you are. Use what you have. Do what you can.", a: "Arthur Ashe" },
    ];
    try {
      const res = await fetchWithTimeout("https://zenquotes.io/api/random", {
        timeoutMs: 6000,
      });
      if (res.ok) {
        const arr = (await res.json()) as Array<{ q?: string; a?: string }>;
        if (arr[0]?.q) {
          return {
            category: "Fun",
            reply: `✨ *"${arr[0].q}"*\n— _${arr[0].a || "Unknown"}_`,
          };
        }
      }
    } catch {
      // Fallback below
    }
    const pick = FALLBACK_QUOTES[Math.floor(Math.random() * FALLBACK_QUOTES.length)];
    return { category: "Fun", reply: `✨ *"${pick.q}"*\n— _${pick.a}_` };
  }

  if (command === "advice") {
    try {
      const res = await fetchWithTimeout("https://api.adviceslip.com/advice", {
        timeoutMs: 6000,
      });
      if (res.ok) {
        const data = (await res.json()) as { slip?: { advice?: string } };
        if (data.slip?.advice) {
          return { category: "Fun", reply: `🧭 *Daily Advice*\n${data.slip.advice}` };
        }
      }
    } catch {
      // Fallback below
    }
    return {
      category: "Fun",
      reply: `🧭 *Daily Advice*\nAlways keep backups before upgrading production servers, and stay consistent.`,
    };
  }

  if (command === "roast") {
    const target = rawArgs.trim() || user.name;
    const ROASTS = [
      `${target}, tumhara Wi-Fi aur tumhara reply time dono 2G pe chal rahe hain! 😂`,
      `${target}, itni der mein to NASA rocket launch kar leta jitni der tum type karne mein lagate ho.`,
      `${target}, agar laziness Olympic sport hoti to tum gold medal bhi kisi aur se uthwate! 🏆`,
      `${target}, battery 1% pe ho ya tumhara dimaag—dono bina charger ke band ho jate hain.`,
    ];
    const pick = ROASTS[Math.floor(Math.random() * ROASTS.length)];
    return { category: "Fun", reply: `🔥 *Friendly Roast*\n${pick}` };
  }

  if (command === "compliment") {
    const target = rawArgs.trim() || user.name;
    const COMPLIMENTS = [
      `${target}, tumhari vibe bilkul royal hai—jahan jaate ho mahfil chamak jaati hai! 👑`,
      `${target}, Allah tumhein hamesha kamyabi aur khushiyan ata farmaye. Keep shining! ✨`,
      `${target}, tumhara focus aur energy genuinely inspiring hai. 🔥`,
    ];
    const pick = COMPLIMENTS[Math.floor(Math.random() * COMPLIMENTS.length)];
    return { category: "Fun", reply: `👑 *Royal Compliment*\n${pick}` };
  }

  if (command === "hack") {
    const target = rawArgs.trim() || "Target Node";
    const delayMs = ctx.stepDelayMs ?? 1000;
    const steps = [
      "1. 🔄 ɪɴɪᴛɪᴀʟɪᴢɪɴɢ sʏsᴛᴇᴍ...",
      "2. 🔄 ᴄᴏɴɴᴇᴄᴛɪɴɢ ᴛᴏ sᴇʀᴠᴇʀ...",
      "3. 🔄 ʟᴏᴀᴅɪɴɢ ᴅᴀᴛᴀ...",
      "4. 🔄 sᴄᴀɴɴɪɴɢ ɴᴇᴛᴡᴏʀᴋ...",
      "5. 🔄 ᴄʜᴇᴄᴋɪɴɢ sᴇᴄᴜʀɪᴛʏ...",
      "6. 🔄 ᴇɴᴄʀʏᴘᴛɪɴɢ ᴅᴀᴛᴀ...",
      "7. 🔄 ᴘʀᴏᴄᴇssɪɴɢ ʀᴇǫᴜᴇsᴛ...",
      "8. 🔄 ᴠᴇʀɪғʏɪɴɢ sʏsᴛᴇᴍ...",
      "9. 🔄 ᴄᴏᴍᴘʟᴇᴛɪɴɢ sɪᴍᴜʟᴀᴛɪᴏɴ...",
      "10. ✅ sɪᴍᴜʟᴀᴛɪᴏɴ ᴄᴏᴍᴘʟᴇᴛᴇ!",
    ];

    for (const msg of steps) {
      if (ctx.sendStep) {
        await ctx.sendStep(msg);
      }
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    const fakeNodeId = `SIM-${Math.floor(1000 + Math.random() * 9000)}`;
    const latency = Math.floor(12 + Math.random() * 38);
    return {
      category: "Fun",
      reply: [
        `👾 *ALADDIN MD𝟽𝟿 — VISUAL CYBER SIMULATION*`,
        `• Target Label: *${target}*`,
        `• Simulation Node: \`${fakeNodeId}\` (${latency}ms)`,
        `• Firewall Check: Simulated Sandbox Passed`,
        `• Result: Visual terminal sequence completed cleanly.`,
        ``,
        `⚠️ _Note: This is a fictional entertainment & visual simulation only. No real system, device, or account was accessed._`,
      ].join("\n"),
      meta: { sequentialStepsSent: steps.length, simulatedOnly: true },
    };
  }

  if (command === "attack") {
    if (rawArgs.trim().toLowerCase() === "stats") {
      const statsRes = await db.execute({
        sql: `SELECT * FROM battle_stats WHERE phone = ?`,
        args: [user.phone],
      });
      if (statsRes.rows.length === 0) {
        return {
          category: "Fun",
          reply: `⚔️ *Anime Battle Record — ${user.name}*\nNo battles fought yet! Send \`${prefix}attack\` to enter the arena.`,
        };
      }
      const st = statsRes.rows[0];
      return {
        category: "Fun",
        reply: [
          `⚔️ *Anime Battle Record — ${user.name}*`,
          `• Last Hero: *${String(st.last_hero || "Warrior")}*`,
          `• Total Battles: ${Number(st.total_battles)}`,
          `• Wins: *${Number(st.wins)}* | Losses: ${Number(st.losses)} | Draws: ${Number(st.draws)}`,
          `• Peak Power Level: *${Number(st.best_power)}*`,
          `• Total Battle XP: ${Number(st.total_xp_earned)} XP | Coins: ${Number(st.total_coins_earned)}`,
        ].join("\n"),
      };
    }

    const delayMs = ctx.stepDelayMs ?? 1000;
    const steps = [
      "1. 🔥 ɪɴɪᴛɪᴀʟɪᴢɪɴɢ ʙᴀᴛᴛʟᴇ...",
      "2. ⚡ ᴄʜᴏᴏsɪɴɢ ʜᴇʀᴏ...",
      "3. 🌀 ʟᴏᴀᴅɪɴɢ ᴘᴏᴡᴇʀ...",
      "4. 🔥 ᴄʜᴀʀɢɪɴɢ ᴇɴᴇʀɢʏ...",
      "5. ⚔️ ᴘʀᴇᴘᴀʀɪɴɢ ᴀᴛᴛᴀᴄᴋ...",
      "6. 💥 ʙᴀᴛᴛʟᴇ sᴛᴀʀᴛɪɴɢ...",
      "7. 🛡️ ᴄʜᴇᴄᴋɪɴɢ ᴅᴇғᴇɴsᴇ...",
      "8. ⚡ ᴜɴʟᴇᴀsʜɪɴɢ sᴘᴇᴄɪᴀʟ ᴍᴏᴠᴇ...",
      "9. 🔥 ᴄᴀʟᴄᴜʟᴀᴛɪɴɢ ᴘᴏᴡᴇʀ...",
      "10. 🏆 ғɪɴᴀʟɪᴢɪɴɢ ʙᴀᴛᴛʟᴇ...",
    ];

    for (const msg of steps) {
      if (ctx.sendStep) {
        await ctx.sendStep(msg);
      }
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    const HEROES = [
      { name: "Gojo Satoru", move: "Hollow Purple" },
      { name: "Sung Jin-Woo", move: "Shadow Monarch's Domain" },
      { name: "Naruto Uzumaki", move: "Baryon Rasenshuriken" },
      { name: "Monkey D. Luffy", move: "Gear 5 Bajrang Gun" },
      { name: "Ichigo Kurosaki", move: "Final Getsuga Tensho" },
      { name: "Son Goku", move: "Ultra Instinct Kamehameha" },
    ];
    const ENEMIES = ["Void Phantom", "Shadow Titan", "Crimson Oni", "Abyssal Dragon"];

    const hero = HEROES[Math.floor(Math.random() * HEROES.length)];
    const opponent = rawArgs.trim() || ENEMIES[Math.floor(Math.random() * ENEMIES.length)];
    const heroPower = Math.floor(4500 + Math.random() * 5500 + user.level * 35);
    const enemyPower = Math.floor(4200 + Math.random() * 5400);

    const outcome: "VICTORY" | "DEFEAT" | "DRAW" =
      heroPower > enemyPower ? "VICTORY" : heroPower < enemyPower ? "DEFEAT" : "DRAW";
    const xpReward = outcome === "VICTORY" ? 50 : outcome === "DRAW" ? 25 : 15;
    const coinReward = outcome === "VICTORY" ? 80 : outcome === "DRAW" ? 30 : 10;

    await awardUserProgress(user.phone, xpReward, coinReward);
    const now = new Date().toISOString();
    await db.execute({
      sql: `INSERT INTO battle_stats (phone, wins, losses, draws, total_battles, best_power, total_xp_earned, total_coins_earned, last_hero, updated_at)
            VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET
              wins = battle_stats.wins + excluded.wins,
              losses = battle_stats.losses + excluded.losses,
              draws = battle_stats.draws + excluded.draws,
              total_battles = battle_stats.total_battles + 1,
              best_power = MAX(battle_stats.best_power, excluded.best_power),
              total_xp_earned = battle_stats.total_xp_earned + excluded.total_xp_earned,
              total_coins_earned = battle_stats.total_coins_earned + excluded.total_coins_earned,
              last_hero = excluded.last_hero,
              updated_at = excluded.updated_at`,
      args: [
        user.phone,
        outcome === "VICTORY" ? 1 : 0,
        outcome === "DEFEAT" ? 1 : 0,
        outcome === "DRAW" ? 1 : 0,
        heroPower,
        xpReward,
        coinReward,
        hero.name,
        now,
      ],
    });

    const statsRow = await db.execute({
      sql: `SELECT wins, losses, total_battles, best_power FROM battle_stats WHERE phone = ?`,
      args: [user.phone],
    });
    const rec = statsRow.rows[0];

    return {
      category: "Fun",
      reply: [
        `⚔️ *ANIME BATTLE ARENA — ${outcome}!*`,
        `• Fighter: *${user.name}*`,
        `• Chosen Hero: *${hero.name}*`,
        `• Special Move: _${hero.move}_`,
        `• Opponent: *${opponent}*`,
        `• Your Power: *${heroPower}* vs Enemy Power: *${enemyPower}*`,
        `• Outcome: ${outcome === "VICTORY" ? "🏆 *VICTORY!*" : outcome === "DRAW" ? "🤝 *DRAW!*" : "🛡️ *DEFEAT!*"}`,
        `• Reward: *+${xpReward} XP* & *+${coinReward} Coins*`,
        `• Career Record: ${Number(rec?.wins || 0)}W / ${Number(rec?.losses || 0)}L (${Number(rec?.total_battles || 1)} battles · Peak ${Number(rec?.best_power || heroPower)})`,
        ``,
        `_Check your saved arena stats anytime with \`${prefix}attack stats\`._`,
      ].join("\n"),
      meta: { sequentialStepsSent: steps.length, outcome, hero: hero.name, heroPower },
    };
  }

  return null;
}
