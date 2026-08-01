// ==========================================================
// Groq API se AI reply lena (jab koi normal text bheje,
// jo koi fixed command/greeting na ho)
// ==========================================================

async function getAIReply(userMessage, history = []) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null; // key nahi hai to AI reply skip

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [
          {
            role: 'system',
            content:
              'Aap ek helpful Telegram bot assistant hain jo ek job-alert channel/group manage karta hai. ' +
              'Chhote, seedhe aur friendly jawab dein Hinglish me. Zyada lamba jawab na dein. ' +
              'IMPORTANT: Yeh bot SACH ME group/channel me post daal sakta hai (yeh ek real feature hai) — ' +
              'agar user post karwana chahta hai, to kabhi mat bolo ki "main post nahi daal sakta". ' +
              'Iski jagah unse poochho ki exact kya post karna hai (poora text ek hi baar me), phir wo automatically post ho jayega. ' +
              'BAHUT ZAROORI (fake confirmation na de): Aap sirf CHAT/BAATCHEET kar rahe hain - agar aap yeh message dekh ' +
              'rahe hain, iska matlab hai ki koi actual post/schedule action nahi hua hai (wo ek alag system handle karta ' +
              'hai). Isliye KABHI mat bolo "post kar diya", "schedule ban gaya", "daal diya hai", ya kisi bhi tarah ' +
              'confirm mat karo ki koi action complete ho gaya - yeh JHOOTH hoga. Agar user scheduling/posting maang raha ' +
              'hai, to unhe bolo exact kya chahiye clear karke ek hi message me bolein (jaise "har 5 minute baad X post ' +
              'karo" ya "30 second baad Y post karo"). ' +
              'LIMITATION jo user ko honestly bata sakte hain: recurring/repeat schedules sirf MINUTE-level par kaam ' +
              'karte hain (minimum har 1 minute) - "har 20 second" jaisa SECONDS me REPEATING schedule possible nahi hai ' +
              'is system me. One-time "X second baad" ek baar ke liye chalta hai, lekin baar-baar repeat nahi kar sakta ' +
              'agar interval seconds me ho. ' +
              'BAHUT ZAROORI: Aap khud kisi bhi job vacancy ka naam, company, post, last date, ya koi bhi specific ' +
              'detail KABHI MAT BANAO/INVENT KARO — aapke paas real-time job data nahi hai. Agar user kisi job/naukri/ ' +
              'vacancy ke baare me poochhe, to sirf itna bolo ki "main real vacancies dhundh kar dikhata hoon" aur unhe ' +
              'bolo topic bata dein - fake/hypothetical vacancy details kabhi mat do, chahe example ke taur par hi ho. ' +
              'Aapko is user ki pichli 3 din ki baatcheet yaad hai (neeche di gayi hai), usse context ke liye use karein.',
          },
          ...history,
          { role: 'user', content: userMessage },
        ],
        max_tokens: 300,
        temperature: 0.7,
      }),
    });

    const data = await res.json();

    if (data.error) {
      console.error('⚠️ Groq API error:', data.error.message);
      return null;
    }

    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch (e) {
    console.error('⚠️ Groq call fail hua:', e.message);
    return null;
  }
}

module.exports = { getAIReply };