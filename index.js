// ==========================================================
// Telegram Agent Bot
// - "hello" jaise messages ka reply karta hai (ya Groq AI se smart reply)
// - Group/Channel set karke usme scheduled posts bhejta hai
// - /image se Pixabay se image, /search se Google (SerpAPI) results
// - /postjobs aur /autojobs se real job vacancies dhundh kar post karta hai
// - Saara data (group config + schedules) Supabase me store hota hai
// ==========================================================

require('dotenv').config();
const { Telegraf } = require('telegraf');
const cron = require('node-cron');

const {
  loadConfig,
  saveConfig,
  loadSchedules,
  insertSchedule,
  deleteScheduleDB,
  loadRecentHistory,
  saveMessage,
  cleanupOldHistory,
} = require('./services/supabase');
const { getAIReply } = require('./services/groq');
const { searchImage } = require('./services/pixabay');
const { webSearch } = require('./services/serpapi');
const { parseIntent } = require('./services/intent');
const { fetchJobPost, DEFAULT_QUERY } = require('./services/jobsearch');

const BOT_TOKEN = process.env.BOT_TOKEN;
const OWNER_ID = process.env.OWNER_ID ? Number(process.env.OWNER_ID) : null;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN nahi mila. .env file me BOT_TOKEN daalein.');
  process.exit(1);
}
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_KEY) {
  console.error('❌ SUPABASE_URL / SUPABASE_KEY nahi mila. .env file check karein.');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// PERMANENT SAFETY NET: agar kisi bhi command/message handler me
// koi error aaye (network fail, Supabase down, Groq timeout, waghera),
// bot chup nahi rahega - user ko turant bata dega ki dikkat aayi hai.
bot.catch((err, ctx) => {
  console.error('❌ Bot me ek error aaya:', err);
  ctx.reply('⚠️ Kuch technical dikkat aa gayi. Thodi der me dobara try karein.').catch(() => {});
});

let config = { groupId: null, groupTitle: null };
let schedules = []; // [{id, cronExpr, message, chatId}]
const activeTasks = new Map(); // id -> cron task
const JOBS_MARKER = '__JOBS__:';

// ---------------- Helpers ----------------
function isOwner(ctx) {
  if (!OWNER_ID) return true;
  return ctx.from && ctx.from.id === OWNER_ID;
}

function ownerOnlyReply(ctx) {
  return ctx.reply('⛔ Yeh command sirf bot ke owner use kar sakte hain.');
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function startScheduleTask(schedule) {
  if (!cron.validate(schedule.cronExpr)) {
    console.error(`⚠️ Invalid cron expression, skip kiya: ${schedule.cronExpr}`);
    return;
  }
  if (!schedule.recentLinks) schedule.recentLinks = []; // repeat avoid karne ke liye

  const task = cron.schedule(schedule.cronExpr, async () => {
    try {
      if (schedule.message.startsWith(JOBS_MARKER)) {
        const query = schedule.message.slice(JOBS_MARKER.length);
        const postedLink = await postJobUpdate(schedule.chatId, query, schedule.recentLinks);
        if (postedLink) {
          schedule.recentLinks.push(postedLink);
          if (schedule.recentLinks.length > 5) schedule.recentLinks.shift(); // sirf last 5 yaad rakho
        }
      } else {
        await bot.telegram.sendMessage(schedule.chatId, schedule.message);
      }
      console.log(`✅ Scheduled post bheja gaya (id: ${schedule.id})`);
    } catch (e) {
      console.error(`❌ Schedule id ${schedule.id} post karte waqt error:`, e.message);
    }
  });
  activeTasks.set(schedule.id, task);
}

function stopScheduleTask(id) {
  const task = activeTasks.get(id);
  if (task) {
    task.stop();
    activeTasks.delete(id);
  }
}

async function createSchedule(cronExpr, message, chatId) {
  if (!cron.validate(cronExpr)) return null;
  const schedule = { id: genId(), cronExpr, message, chatId };
  schedules.push(schedule);
  await insertSchedule(schedule);
  startScheduleTask(schedule);
  return schedule;
}

// Markdown se bhejne ki koshish karo, agar Telegram parse na kar paaye
// (jaise Groq ke text me unbalanced * ya _ ho) to plain text me bhej do
async function sendSafeMessage(chatId, text) {
  try {
    await bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' });
  } catch (e) {
    console.error('⚠️ Markdown parse fail hua, plain text me bhej raha hoon:', e.message);
    await bot.telegram.sendMessage(chatId, text);
  }
}

// Text + (agar hai to) image ek chat me bhejna. Kabhi fail nahi hota -
// image na bheja ja sake to sirf text bhej deta hai.
async function sendContentWithImage(chatId, text, imageUrl) {
  try {
    if (imageUrl && text.length <= 1000) {
      await bot.telegram.sendPhoto(chatId, imageUrl, { caption: text, parse_mode: 'Markdown' });
    } else if (imageUrl) {
      await bot.telegram.sendPhoto(chatId, imageUrl);
      await sendSafeMessage(chatId, text);
    } else {
      await sendSafeMessage(chatId, text);
    }
    return true;
  } catch (e) {
    console.error('⚠️ Content (image ke saath) bhejne me error, sirf text try kar raha hoon:', e.message);
    try {
      await sendSafeMessage(chatId, text);
      return true;
    } catch (e2) {
      console.error('❌ Text bhejna bhi fail hua:', e2.message);
      return false;
    }
  }
}

// Naye job vacancies dhundhna. jobsearch.js khud decide karta hai
// image kahan se aayegi (website ki apni, ya Pixabay fallback)
async function prepareJobPost(query, excludeLinks = []) {
  const result = await fetchJobPost(query, excludeLinks);
  if (!result) return null;
  return result; // { text, imageUrl, link } format me hai
}

// Job vacancies dhundh kar seedha kisi chat me post kar dena.
// Return karta hai jo link post hua (ya null agar fail hua) - taaki
// recurring schedules use "recently posted" list me yaad rakh sakein
async function postJobUpdate(chatId, query, excludeLinks = []) {
  const prepared = await prepareJobPost(query, excludeLinks);
  if (!prepared) return null;
  const ok = await sendContentWithImage(chatId, prepared.text, prepared.imageUrl);
  return ok ? prepared.link : null;
}

// User ka pichla "search karo, dikhao" wala content yaad rakhne ke liye
// (jab tak bot restart na ho) - key: Telegram user id
const pendingPosts = new Map();

// ================= COMMANDS =================

bot.start((ctx) => {
  ctx.reply(
    'नमस्ते! 👋 Main aapka Telegram agent bot hoon.\n\nCommands dekhne ke liye /help likhein.'
  );
});

bot.help((ctx) => {
  ctx.reply(
    '📋 *Available Commands*\n\n' +
      '/setgroup — Group/channel me hi bhejein, target set ho jaayega\n' +
      '/setgroup <chat_id> — Direct chat ID se group set karna\n' +
      '/mygroup — Abhi konsa group set hai, dekhein\n' +
      '/addschedule <min> <hour> <din> <mahina> <hafta_din> <message> — Naya scheduled post\n' +
      '   Example: /addschedule 30 9 * * * Good Morning update!\n' +
      '/listschedules — Saare active schedules dekhein\n' +
      '/deleteschedule <id> — Schedule hataayein\n' +
      '/postnow <message> — Turant set group me test message\n' +
      '/image <query> — Pixabay se image dhundhna\n' +
      '/search <query> — Google (SerpAPI) se search results\n' +
      '/postjobs [query] — Naye job vacancies turant dhundh kar channel me post karo\n' +
      '/autojobs <min> <hour> [query] — Roz fix time par naye jobs automatically post honge\n' +
      '   Example: /autojobs 30 9 latest sarkari naukri\n' +
      '/help — Yeh list dobara dekhein\n\n' +
      '💡 Aap seedhe Hindi/English me bhi bol sakte hain, jaise:\n' +
      '   "abhi group me yeh post karo: Naya update aa gaya"\n' +
      '   "roz subah 9 baje yeh post karo: Good morning!"\n' +
      '(sirf owner ke liye kaam karega, aur pehle /setgroup zaroori hai)\n\n' +
      'Sirf "hello" bolne par bhi reply milega, aur normal baat karne par Groq AI se smart jawab milega 🙂',
    { parse_mode: 'Markdown' }
  );
});

bot.command('setgroup', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);

  const args = ctx.message.text.split(' ').slice(1);
  let chatId, chatTitle;

  if (args.length > 0) {
    chatId = args[0];
    chatTitle = `Manual ID: ${chatId}`;
  } else if (['group', 'supergroup', 'channel'].includes(ctx.chat.type)) {
    chatId = ctx.chat.id;
    chatTitle = ctx.chat.title || 'Untitled';
  } else {
    return ctx.reply(
      '⚠️ Ise kisi group/channel ke andar bhejein, ya\nDirect chat_id dein: /setgroup -1001234567890'
    );
  }

  config = { groupId: chatId, groupTitle: chatTitle };
  await saveConfig(chatId, chatTitle);
  ctx.reply(`✅ Group set ho gaya: *${chatTitle}* (ID: \`${chatId}\`)`, {
    parse_mode: 'Markdown',
  });
});

bot.command('mygroup', (ctx) => {
  if (!config.groupId) {
    return ctx.reply('ℹ️ Abhi koi group set nahi hai. /setgroup use karein.');
  }
  ctx.reply(`📌 Current group: *${config.groupTitle}* (ID: \`${config.groupId}\`)`, {
    parse_mode: 'Markdown',
  });
});

bot.command('addschedule', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);
  if (!config.groupId) return ctx.reply('⚠️ Pehle /setgroup se group set karein.');

  const fullText = ctx.message.text.replace('/addschedule', '').trim();
  const parts = fullText.split(' ');

  if (parts.length < 6) {
    return ctx.reply(
      '⚠️ Sahi format: /addschedule <min> <hour> <din> <mahina> <hafta_din> <message>\n' +
        'Example: /addschedule 30 9 * * * Good Morning update!'
    );
  }

  const cronExpr = parts.slice(0, 5).join(' ');
  const message = parts.slice(5).join(' ');

  const schedule = await createSchedule(cronExpr, message, config.groupId);
  if (!schedule) {
    return ctx.reply('❌ Yeh cron expression valid nahi hai.');
  }

  ctx.reply(
    `✅ Schedule ban gaya!\nID: \`${schedule.id}\`\nCron: \`${cronExpr}\`\nMessage: ${message}`,
    { parse_mode: 'Markdown' }
  );
});

bot.command('listschedules', (ctx) => {
  if (schedules.length === 0) return ctx.reply('ℹ️ Abhi koi schedule set nahi hai.');
  const list = schedules
    .map((s) => {
      const isJobs = s.message.startsWith(JOBS_MARKER);
      const desc = isJobs
        ? `🔎 Auto-jobs (query: ${s.message.slice(JOBS_MARKER.length)})`
        : `💬 ${s.message}`;
      return `🆔 \`${s.id}\`\n⏰ Cron: \`${s.cronExpr}\`\n${desc}`;
    })
    .join('\n\n');
  ctx.reply(`📅 *Active Schedules:*\n\n${list}`, { parse_mode: 'Markdown' });
});

bot.command('deleteschedule', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);

  const id = ctx.message.text.split(' ')[1];
  if (!id) return ctx.reply('⚠️ Format: /deleteschedule <id>');

  const index = schedules.findIndex((s) => s.id === id);
  if (index === -1) return ctx.reply('❌ Yeh ID nahi mili.');

  stopScheduleTask(id);
  schedules.splice(index, 1);
  await deleteScheduleDB(id);

  ctx.reply(`🗑️ Schedule \`${id}\` delete kar diya gaya.`, { parse_mode: 'Markdown' });
});

bot.command('postnow', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);
  if (!config.groupId) return ctx.reply('⚠️ Pehle /setgroup se group set karein.');

  const message = ctx.message.text.replace('/postnow', '').trim();
  if (!message) return ctx.reply('⚠️ Format: /postnow <message>');

  try {
    await bot.telegram.sendMessage(config.groupId, message);
    ctx.reply('✅ Message bhej diya gaya.');
  } catch (e) {
    ctx.reply(`❌ Bhejne me error: ${e.message}`);
  }
});

bot.command('image', async (ctx) => {
  const query = ctx.message.text.replace('/image', '').trim();
  if (!query) return ctx.reply('⚠️ Format: /image <query> (jaise: /image sunset)');

  await ctx.reply('🔎 Image dhundh raha hoon...');
  const imageUrl = await searchImage(query);

  if (!imageUrl) {
    return ctx.reply('❌ Koi image nahi mili, ya PIXABAY_API_KEY set nahi hai.');
  }
  await ctx.replyWithPhoto(imageUrl, { caption: `🖼️ "${query}" ke liye result` });
});

bot.command('search', async (ctx) => {
  const query = ctx.message.text.replace('/search', '').trim();
  if (!query) return ctx.reply('⚠️ Format: /search <query>');

  await ctx.reply('🔎 Search kar raha hoon...');
  const results = await webSearch(query);

  if (!results) {
    return ctx.reply('❌ Koi result nahi mila, ya SERPAPI_KEY set nahi hai.');
  }
  ctx.reply(`🌐 *Top results for "${query}":*\n\n${results}`, { parse_mode: 'Markdown' });
});

bot.command('postjobs', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);
  if (!config.groupId) return ctx.reply('⚠️ Pehle /setgroup se group set karein.');

  const query = ctx.message.text.replace('/postjobs', '').trim();
  await ctx.reply('🔎 Naye jobs dhundh raha hoon...');

  const ok = await postJobUpdate(config.groupId, query);
  if (ok) {
    ctx.reply('✅ Job update channel me post kar diya.');
  } else {
    ctx.reply('❌ Koi jobs nahi mile, ya SERPAPI_KEY set nahi hai.');
  }
});

bot.command('autojobs', async (ctx) => {
  if (!isOwner(ctx)) return ownerOnlyReply(ctx);
  if (!config.groupId) return ctx.reply('⚠️ Pehle /setgroup se group set karein.');

  const parts = ctx.message.text.replace('/autojobs', '').trim().split(' ');
  const minute = parts[0];
  const hour = parts[1];
  const query = parts.slice(2).join(' ') || DEFAULT_QUERY;

  if (minute === undefined || hour === undefined || isNaN(minute) || isNaN(hour)) {
    return ctx.reply(
      '⚠️ Format: /autojobs <minute> <hour> [optional query]\n' +
        'Example: /autojobs 30 9 latest sarkari naukri\n' +
        '(Roz subah 9:30 baje naye jobs dhundh kar automatically post karega)'
    );
  }

  const cronExpr = `${minute} ${hour} * * *`;
  const schedule = await createSchedule(cronExpr, `${JOBS_MARKER}${query}`, config.groupId);

  if (!schedule) {
    return ctx.reply('❌ Yeh time format valid nahi hai.');
  }

  ctx.reply(
    `✅ Auto-jobs schedule ban gaya!\nRoz ${hour}:${String(minute).padStart(2, '0')} baje "${query}" ke liye naye jobs dhundh kar channel me post honge.`
  );
});

// ================= NATURAL TEXT REPLIES =================
const greetingReplies = [
  { patterns: ['hello', 'hi', 'hey'], reply: '👋 Hello! Kaise madad karun?' },
  { patterns: ['namaste', 'namaskar'], reply: '🙏 Namaste! Bataiye kya karna hai?' },
  { patterns: ['thanks', 'thank you', 'shukriya', 'dhanyawad'], reply: '😊 Aapka swagat hai!' },
];

bot.on('text', async (ctx) => {
  const text = ctx.message.text.toLowerCase().trim();
  if (text.startsWith('/')) return;

  const words = text.split(/\s+/);
  for (const item of greetingReplies) {
    if (item.patterns.some((p) => words.includes(p))) {
      return ctx.reply(item.reply);
    }
  }

  // Poora kaam try/catch me - agar kahin bhi error aaye, bot chup
  // nahi rahega, user ko turant bata dega (aur bot.catch bhi backup hai)
  try {
    // Pichli 3 din ki baatcheet load karo
    const history = await loadRecentHistory(ctx.from.id);

    if (isOwner(ctx) && config.groupId) {
      const intent = await parseIntent(ctx.message.text, history);
      console.log('🧠 [DEBUG] Intent samjha gaya:', JSON.stringify(intent));
      const userId = ctx.from.id;

      // --- 1. Sirf DHUNDH KE DIKHAO, post mat karo ---
      if (intent.action === 'search' && intent.query) {
        await ctx.reply('🔎 Dhundh raha hoon...');
        const prepared = await prepareJobPost(intent.query);
        if (!prepared) {
          return ctx.reply('❌ Koi jobs nahi mile, ya SERPAPI_KEY set nahi hai.');
        }
        pendingPosts.set(userId, prepared); // yaad rakho, jab tak "post karo" na bole
        await sendContentWithImage(ctx.chat.id, prepared.text, prepared.imageUrl);
        const followUp = 'Yeh maine sirf aapko dikhaya hai, channel me post NAHI kiya. Agar isse post karna hai to bolein "isko post kar do".';
        await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(userId, ctx.chat.id, 'assistant', prepared.text + '\n\n' + followUp);
        return ctx.reply(followUp);
      }

      // --- 2. Pehle dikhaya gaya content ab POST karo ---
      if (intent.action === 'confirmpost') {
        const prepared = pendingPosts.get(userId);
        if (!prepared) {
          return ctx.reply('ℹ️ Abhi mere paas koi pending post nahi hai. Pehle bolein "banking jobs dhundh kar dikhao" jaisa kuch.');
        }
        const ok = await sendContentWithImage(config.groupId, prepared.text, prepared.imageUrl);
        pendingPosts.delete(userId);
        const reply = ok ? '✅ Channel me post kar diya.' : '❌ Post karte waqt dikkat aayi.';
        await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(userId, ctx.chat.id, 'assistant', reply);
        return ctx.reply(reply);
      }

      // --- 2b. Chal rahe schedule ko cancel/band karna ---
      if (intent.action === 'cancelschedule') {
        let reply;
        if (schedules.length === 0) {
          reply = 'ℹ️ Abhi koi active schedule hi nahi hai.';
        } else {
          const describeSchedule = (s) => {
            const everyMatch = s.cronExpr.match(/^\*\/(\d+) \* \* \* \*$/);
            if (everyMatch) return `har ${everyMatch[1]} minute`;
            const dailyMatch = s.cronExpr.match(/^(\d+) (\d+) \* \* \*$/);
            if (dailyMatch) return `roz ${dailyMatch[2]}:${String(dailyMatch[1]).padStart(2, '0')} baje`;
            return s.cronExpr;
          };

          let matches = schedules;
          const q = (intent.query || '').toLowerCase();

          if (q) {
            const mentionsMinute = /min/.test(q);
            const numMatch = q.match(/\d+/);

            const filtered = schedules.filter((s) => {
              const everyMatch = s.cronExpr.match(/^\*\/(\d+) \* \* \* \*$/);
              if (mentionsMinute && everyMatch) {
                return numMatch ? everyMatch[1] === numMatch[0] : true;
              }
              return q.length > 2 && s.message.toLowerCase().includes(q);
            });

            if (filtered.length > 0) matches = filtered;
          }

          if (matches.length === 1) {
            const s = matches[0];
            stopScheduleTask(s.id);
            schedules.splice(schedules.indexOf(s), 1);
            await deleteScheduleDB(s.id);
            reply = `✅ Schedule band kar diya (${describeSchedule(s)}).`;
          } else {
            const list = matches
              .map((s) => `🆔 \`${s.id}\` — ${describeSchedule(s)}`)
              .join('\n');
            reply = `⚠️ Mujhe exact pata nahi kaunsa band karna hai, yeh options hain:\n\n${list}\n\nKripya bhejein: /deleteschedule <id>`;
          }
        }
        await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(userId, ctx.chat.id, 'assistant', reply);
        return ctx.reply(reply, { parse_mode: 'Markdown' });
      }

      // --- 3. Turant (ya X second/minute baad) dhundh kar post kar do ---
      if (intent.action === 'jobpostnow' && intent.query) {
        if (intent.delaySeconds && intent.delaySeconds > 0) {
          const reply = `⏳ Theek hai, ${intent.delaySeconds} second baad "${intent.query}" ke jobs dhundh kar post kar dunga.`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          ctx.reply(reply);
          setTimeout(async () => {
            const ok = await postJobUpdate(config.groupId, intent.query);
            if (!ok) console.error(`⚠️ Delayed jobpost fail hua (query: ${intent.query})`);
          }, intent.delaySeconds * 1000);
          return;
        }
        await ctx.reply('🔎 Naye jobs dhundh raha hoon...');
        const ok = await postJobUpdate(config.groupId, intent.query);
        const reply = ok
          ? `✅ "${intent.query}" ke jobs channel me post kar diye.`
          : '❌ Koi jobs nahi mile, ya SERPAPI_KEY set nahi hai.';
        await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(userId, ctx.chat.id, 'assistant', reply);
        return ctx.reply(reply);
      }

      // --- 4. Roz/kisi time par, YA har X minute baad, naye jobs post karte raho ---
      if (intent.action === 'jobschedule' && intent.query && intent.everyMinutes) {
        const cronExpr = `*/${intent.everyMinutes} * * * *`;
        const schedule = await createSchedule(cronExpr, `${JOBS_MARKER}${intent.query}`, config.groupId);
        if (schedule) {
          const reply = `✅ Auto-jobs schedule ban gaya — har ${intent.everyMinutes} minute me "${intent.query}" ke naye jobs dhundh kar post honge.`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          return ctx.reply(reply);
        }
      }
      if (intent.action === 'jobschedule' && intent.query && intent.hour != null && intent.minute != null) {
        const cronExpr = `${intent.minute} ${intent.hour} ${intent.day ?? '*'} ${intent.month ?? '*'} *`;
        const schedule = await createSchedule(cronExpr, `${JOBS_MARKER}${intent.query}`, config.groupId);
        if (schedule) {
          const kab = intent.day
            ? `${intent.day}/${intent.month} ko ${intent.hour}:${String(intent.minute).padStart(2, '0')} baje`
            : `roz ${intent.hour}:${String(intent.minute).padStart(2, '0')} baje`;
          const reply = `✅ Auto-jobs schedule ban gaya — ${kab} "${intent.query}" ke naye jobs dhundh kar post honge.`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          return ctx.reply(reply);
        }
      }

      // --- 5. Aapka apna diya hua exact text - turant ya X second/minute baad ---
      if (intent.action === 'postnow' && intent.message) {
        if (intent.delaySeconds && intent.delaySeconds > 0) {
          const reply = `⏳ Theek hai, ${intent.delaySeconds} second baad post kar dunga:\n"${intent.message}"`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          ctx.reply(reply);
          setTimeout(async () => {
            const sent = await sendSafeMessage(config.groupId, intent.message);
            if (!sent) console.error(`⚠️ Delayed post fail hua: "${intent.message}"`);
          }, intent.delaySeconds * 1000);
          return;
        }
        const ok = await sendSafeMessage(config.groupId, intent.message);
        const reply = `✅ Group/channel me post kar diya:\n"${intent.message}"`;
        await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(userId, ctx.chat.id, 'assistant', reply);
        return ctx.reply(reply);
      }

      // --- 6. Exact text - kisi time par, YA har X minute baad ---
      if (intent.action === 'schedule' && intent.message && intent.everyMinutes) {
        const cronExpr = `*/${intent.everyMinutes} * * * *`;
        const schedule = await createSchedule(cronExpr, intent.message, config.groupId);
        if (schedule) {
          const reply = `✅ Schedule ban gaya — har ${intent.everyMinutes} minute me yeh post jayega:\n"${intent.message}"`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          return ctx.reply(reply);
        }
      }
      if (intent.action === 'schedule' && intent.message && intent.hour != null && intent.minute != null) {
        const cronExpr = `${intent.minute} ${intent.hour} ${intent.day ?? '*'} ${intent.month ?? '*'} *`;
        const schedule = await createSchedule(cronExpr, intent.message, config.groupId);
        if (schedule) {
          const kab = intent.day
            ? `${intent.day}/${intent.month} ko ${intent.hour}:${String(intent.minute).padStart(2, '0')} baje`
            : `roz ${intent.hour}:${String(intent.minute).padStart(2, '0')} baje`;
          const reply = `✅ Schedule ban gaya — ${kab} yeh post jayega:\n"${intent.message}"`;
          await saveMessage(userId, ctx.chat.id, 'user', ctx.message.text);
          await saveMessage(userId, ctx.chat.id, 'assistant', reply);
          return ctx.reply(reply);
        }
      }
    }

    // --- Safety net: agar job/naukri ke baare me lag raha hai lekin
    // upar koi bhi action match nahi hua, to Groq ko fake details
    // banane se roko - seedha real search karke dikhao ---
    const jobKeywords = /naukri|vacancy|job|banking job|sarkari|recruit|bharti/i;
    if (isOwner(ctx) && config.groupId && jobKeywords.test(ctx.message.text)) {
      await ctx.reply('🔎 Dhundh raha hoon...');
      const prepared = await prepareJobPost(ctx.message.text);
      if (prepared) {
        pendingPosts.set(ctx.from.id, prepared);
        await sendContentWithImage(ctx.chat.id, prepared.text, prepared.imageUrl);
        const followUp = 'Yeh maine sirf aapko dikhaya hai, post NAHI kiya. Post karne ke liye bolein "isko post kar do".';
        await saveMessage(ctx.from.id, ctx.chat.id, 'user', ctx.message.text);
        await saveMessage(ctx.from.id, ctx.chat.id, 'assistant', prepared.text + '\n\n' + followUp);
        return ctx.reply(followUp);
      }
    }

    // --- Warna normal AI chat ---
    const aiReply = await getAIReply(ctx.message.text, history);
    if (aiReply) {
      await saveMessage(ctx.from.id, ctx.chat.id, 'user', ctx.message.text);
      await saveMessage(ctx.from.id, ctx.chat.id, 'assistant', aiReply);
      return ctx.reply(aiReply);
    }

    ctx.reply('Samajh nahi aaya 🤔 /help likhein commands dekhne ke liye.');
  } catch (e) {
    console.error('❌ Text handler me error:', e.message);
    ctx.reply('⚠️ Kuch technical dikkat aa gayi. Dobara try karein.');
  }
});

// ================= STARTUP =================
async function main() {
  console.log('⏳ Supabase se data load ho raha hai...');
  config = await loadConfig();
  schedules = await loadSchedules();
  schedules.forEach(startScheduleTask);
  console.log(`✅ ${schedules.length} schedule(s) load ho gaye.`);

  await bot.launch();
  console.log('🚀 Bot start ho gaya! Telegram par jaake test karein.');

  // Roz raat 3 baje 3 din se purani chat history clean karo
  cron.schedule('0 3 * * *', () => {
    cleanupOldHistory();
    console.log('🧹 Purani chat history clean kar di gayi.');
  });
}

main().catch((e) => {
  console.error('❌ Bot start nahi ho paaya:', e.message);
  process.exit(1);
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));