// ==========================================================
// Groq se yeh samajhna ki user ka plain-language message
// ek POST/SCHEDULE instruction hai, ya sirf normal baatcheet.
// Pichli baatcheet (history) bhi dekhta hai, taaki agar user ne
// alag-alag messages me thodi-thodi jaankari di ho to bhi samajh sake.
// ==========================================================

async function parseIntent(userMessage, history = []) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return { action: 'chat' };

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const timeStr = now.toTimeString().slice(0, 5); // HH:MM

  const historyText = history
    .map((h) => `${h.role === 'user' ? 'User' : 'Bot'}: ${h.content}`)
    .join('\n');

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        temperature: 0,
        max_tokens: 250,
        messages: [
          {
            role: 'system',
            content: `Tum ek Telegram bot ke liye intent classifier ho. Aaj ki date ${todayStr} hai aur abhi ka time ${timeStr} (24-hour format) hai.

Neeche pichli baatcheet di gayi hai (agar hai), uske baad user ka naya message hai. Agar user ne alag-alag messages me thodi-thodi jaankari di ho (jaise pehle "post karo" bola, fir "banking jobs se related" bola), to sabko combine karke socho ki ab tak poori jaankari mil chuki hai ya nahi.

Pichli baatcheet:
${historyText || '(koi purani baat nahi)'}

Ab nichhe diye JSON format me hi jawab do (kuch aur text mat likhna, sirf JSON):

{"action": "postnow" | "schedule" | "jobpostnow" | "jobschedule" | "search" | "confirmpost" | "cancelschedule" | "chat", "message": "exact post text ya null", "query": "job search topic ya null", "delaySeconds": number ya null, "everyMinutes": number ya null, "minute": number ya null, "hour": number ya null, "day": number ya null, "month": number ya null}

Sabse pehle yeh decide karo: user **apna khud ka exact text** post karwana chahta hai, ya sirf ek **topic/category** bata raha hai jiske real job vacancies bot ko khud dhundhni hain, ya sirf **dekhna** chahta hai (post nahi karna abhi), ya pehle dikhaya gaya content **ab post** karna chahta hai?

- Agar user sirf DHUNDH KE DIKHANE ko keh raha hai, seedha post karne ko nahi (jaise "banking jobs dhundh kar dikhao", "pehle mujhe dikhao", "kya milta hai check karo") -> action="search", query me topic do
- Agar user pichle dikhaye/dhundhe gaye content ko AB POST karne ko keh raha hai, bina naya content diye (jaise "isko daal do", "ab post kar do", "yeh group me bhej do", "haan post karo") -> action="confirmpost", message aur query dono null
- Agar user ne EXACT poora text bataya hai jo hu-ba-hu post hona chahiye (jaise "yeh post karo: Naya update aa gaya hai") -> action="postnow" (ya "schedule" agar time diya hai), aur "message" me wahi exact text.
- Agar user ne sirf ek TOPIC/CATEGORY bataya hai aur seedha turant post karne ko bola hai (jaise "banking jobs ka update abhi post karo") -> bot ko khud search karke real vacancies post karni hain:
  - Turant chahiye to action="jobpostnow"
  - Kisi time/roz chahiye to action="jobschedule" (hour/minute zaroori, day/month sirf ek-baar wale case me)
  - Dono case me "query" field me sirf topic ke keywords do (jaise "banking jobs India 2026"), "message" null rakho

RELATIVE DELAY - EK BAAR (one-time, seconds/minutes/hours):
- Agar user "X second baad", "X minute baad", "X ghante baad" EK BAAR ke liye bole (jaise "10 second baad post karo") -> action wahi rakho jo hota (postnow ya jobpostnow), aur "delaySeconds" field me total seconds bharo (minute*60, ghanta*3600). "everyMinutes" null rahega.

REPEATING/RECURRING - HAR X MINUTE BAAD (baar baar):
- Agar user "har X minute baad", "roz X minute ke gap se", "X minute interval me baar baar" jaisa bole (repeating), aur X minute me ho (seconds me NAHI) -> action="schedule" ya "jobschedule", "everyMinutes" field me X bharo, hour/minute/day/month sab null rakho.
- BAHUT ZAROORI: agar user "har X SECOND baad" (repeating, seconds me) bole - yeh TECHNICALLY POSSIBLE NAHI hai is system me (minimum interval 1 minute hai). Is case me action="chat" rakho, taaki bot honestly limitation bata sake - kabhi bhi seconds-level repeating schedule ka confirmation mat do.

SCHEDULE CANCEL KARNA:
- Agar user pehle bataye gaye/chal rahe schedule ko BAND/CANCEL/STOP karne ko keh raha hai (jaise "usko band karo", "1 min wala schedule cancel karo", "schedule hata do", "rok do") -> action="cancelschedule". Agar user ne kisi specific schedule ka hint diya hai (jaise "1 minute wala", "UPSC wala"), wahi "query" field me daal do taaki sahi schedule identify ho sake, warna query null rakho.

VAGUE TIME-OF-DAY (exact time nahi, bas "shaam ko", "raat ko" jaisa bola ho):
- Agar user exact ghanta/minute nahi bataya, sirf general time-of-day bataya hai -> action="schedule" (ya "jobschedule"), aur hour ise set karo: "subah"=8, "dopahar"=14, "shaam"/"sham"=18, "raat"=21, minute=0
- Agar sirf "aaj" ke context me bola (ek baar) -> day aur month aaj ki date se bharo. Agar "roz" bola -> day/month null

- Agar (is message ya pichli baatcheet milakar) abhi tak clear nahi hai ki exact text chahiye ya topic-search -> action="chat"
- "message" field sirf tab bharo jab exact literal text pata ho (jobpostnow/jobschedule/search/confirmpost me hamesha null rahega)`,
          },
          { role: 'user', content: userMessage },
        ],
      }),
    });

    const data = await res.json();
    if (data.error) {
      console.error('⚠️ Intent parse Groq error:', data.error.message);
      return { action: 'chat' };
    }

    const raw = data.choices?.[0]?.message?.content?.trim() || '';
    const cleaned = raw.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return parsed;
  } catch (e) {
    console.error('⚠️ Intent parse fail hua:', e.message);
    return { action: 'chat' };
  }
}

module.exports = { parseIntent };