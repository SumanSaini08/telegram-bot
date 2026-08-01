# Telegram Agent Bot — पूरा Step-by-Step Guide (VS Code + APIs)

यह bot अब यह सब करता है:
- **"hello"/"hi"** जैसे fixed greetings का reply देता है
- बाकी normal messages पर **Groq AI** से smart जवाब देता है
- `/image` से **Pixabay** से photo ढूंढ के भेजता है
- `/search` से **SerpAPI** से Google जैसे results देता है
- Group/channel set करके उसमें **scheduled posts** भेजता है (cron schedule से)
- सारा data (group config + schedules) **Supabase** में save होता है — यानी bot restart हो तब भी data नहीं खोता

---

## Step 1 — Node.js install करें

[nodejs.org](https://nodejs.org) से LTS version install करें (v18 या ऊपर — `fetch` की वजह से ज़रूरी है)।
```bash
node -v
```

---

## Step 2 — Folder VS Code में खोलें

1. Zip extract करें
2. VS Code → `File > Open Folder` → इसी folder को select करें
3. Terminal खोलें (`` Ctrl+` ``)

---

## Step 3 — Dependencies install करें

```bash
npm install
```

---

## Step 4 — Supabase Setup करें (data storage)

1. [supabase.com](https://supabase.com) पर account बनाएं / login करें
2. **New Project** बनाएं
3. Project बनने के बाद, बाएं sidebar में **SQL Editor** खोलें और यह पूरा SQL चलाएं (Run बटन दबाएं):

```sql
create table if not exists bot_config (
  id int primary key default 1,
  group_id text,
  group_title text
);

create table if not exists schedules (
  id text primary key,
  cron_expr text not null,
  message text not null,
  chat_id text not null,
  created_at timestamptz default now()
);

insert into bot_config (id) values (1) on conflict (id) do nothing;
```

4. बाएं sidebar में **Settings > API** पर जाएं:
   - **Project URL** copy करें → यह `SUPABASE_URL` है
   - **service_role key** (या testing के लिए `anon` key) copy करें → यह `SUPABASE_KEY` है

   > ⚠️ `service_role` key बहुत powerful होती है (सब table access कर सकती है) — इसे कभी public repo या frontend code में मत डालना। यहाँ सिर्फ आपके bot server पर `.env` में रहेगी, वो सुरक्षित है।

---

## Step 5 — API Keys लें

| API | कहाँ से मिलेगी | किस लिए |
|---|---|---|
| **Bot Token** | Telegram पर @BotFather → `/newbot` (या पुराना वाला use करें) | Bot login |
| **Groq** | [console.groq.com/keys](https://console.groq.com/keys) → Create API Key | AI smart replies |
| **Pixabay** | [pixabay.com/api/docs](https://pixabay.com/api/docs/) (account बनाकर key मिलती है) | `/image` command |
| **SerpAPI** | [serpapi.com/manage-api-key](https://serpapi.com/manage-api-key) | `/search` command |
| **OWNER_ID** | Telegram पर @userinfobot को message करें | सिर्फ आप admin commands चला सकें |

चूँकि आपने बताया कि आपके पास ये सब keys पहले से बनी हुई हैं, बस उन्हें Step 6 में डाल दें।

---

## Step 6 — `.env` file बनाएं

```bash
cp .env.example .env
```

`.env` खोलकर सब values भरें:
```
BOT_TOKEN=अपना_bot_token
OWNER_ID=अपनी_telegram_id

GROQ_API_KEY=अपनी_groq_key
PIXABAY_API_KEY=अपनी_pixabay_key
SERPAPI_KEY=अपनी_serpapi_key

SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_KEY=अपनी_supabase_key
```

⚠️ `.env` file कभी GitHub पर public न करें — इसमें सारे secret keys हैं।

> अगर कोई एक API अभी नहीं जोड़नी (जैसे सिर्फ SerpAPI छोड़ना है), तो उसकी line खाली/हटा भी सकते हैं — bot बाकी सब features के साथ चलता रहेगा, बस वो specific command काम नहीं करेगा और polite error देगा।

---

## Step 7 — Bot को Group/Channel में Add करें

1. Bot को अपने group/channel में add करें
2. Channel में bot को **Admin** बनाना ज़रूरी है (posting permission के साथ)

---

## Step 8 — Bot Run करें

```bash
npm start
```
या VS Code में **F5** दबाएं (Run and Debug पैनल से)।

सही चलने पर दिखेगा:
```
⏳ Supabase se data load ho raha hai...
✅ 0 schedule(s) load ho gaye.
🚀 Bot start ho gaya!
```

---

## Step 9 — Test करें

| Command | क्या होगा |
|---|---|
| `hello` | Fixed greeting reply |
| कोई भी और सवाल (जैसे "aaj weather kaisa hoga") | Groq AI से smart reply |
| `/image sunset` | Pixabay से photo आएगी |
| `/search latest AI news` | Google जैसे top 5 results |
| `/setgroup` (group के अंदर भेजें) | उस group को target set कर देगा |
| `/addschedule 30 9 * * * Good Morning!` | रोज़ सुबह 9:30 बजे यह message group में जाएगा |
| `/listschedules` | सारे active schedules |
| `/deleteschedule <id>` | कोई schedule हटाना |
| `/postnow <message>` | तुरंत test post |

---

## Step 10 — हमेशा चालू रखना (Optional)

```bash
npm install -g pm2
pm2 start index.js --name telegram-bot
```

---

## Project Structure

```
telegram-bot/
├── index.js                 → Main bot (commands, scheduling, AI reply logic)
├── services/
│   ├── supabase.js          → Group config + schedules save/load
│   ├── groq.js               → AI smart reply
│   ├── pixabay.js            → Image search
│   └── serpapi.js            → Google search
├── .env                      → Aapki saari secret keys (aap banayenge)
├── .env.example               → Template
└── package.json
```

नया feature जोड़ना हो तो `services/` में नई file बनाकर `index.js` में import कर लें — structure यही pattern follow करता है।
