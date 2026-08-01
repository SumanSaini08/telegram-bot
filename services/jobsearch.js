// ==========================================================
// SIRF trusted, bade Indian news/job portals se job updates
// dhundhna (NDTV, Amar Ujala, Hindustan, Jagran, waghera) -
// government/bank ki apni raw website se NAHI, kyunki:
// 1. Wo sites bot requests block karti hain
// 2. Unki apni preview-image nahi hoti
// 3. Trusted news sources zyada reliable/readable hote hain
//
// Image priority:
// 1. Pehle try karo - us article ki apni image (og:image) hai ya nahi
// 2. Agar nahi hai, to Pixabay se related category image
// ==========================================================

const { webSearchResults } = require('./serpapi');
const { searchImage } = require('./pixabay');

const DEFAULT_QUERY = 'latest sarkari naukri government jobs India today';

// Bade, trusted Indian news portals jo job/naukri news cover karte hain
// aur reliably achhi preview-image dete hain. Government (.gov.in) sites
// jaan-boojh kar NAHI rakhi - wo bot requests block karti hain aur
// generic/junk pages (jaise "In-Depth Jobs" list) return kar deti hain.
const TRUSTED_SOURCES = [
  'ndtv.com',
  'amarujala.com',
  'livehindustan.com',
  'jagran.com',
  'aajtak.in',
  'zeenews.india.com',
];

function siteFilter() {
  return '(' + TRUSTED_SOURCES.map((s) => `site:${s}`).join(' OR ') + ')';
}

function getJobImageQuery(query) {
  const q = (query || '').toLowerCase();
  if (/bank/.test(q)) return 'bank finance office';
  if (/railway/.test(q)) return 'indian railway train';
  if (/teach|school|professor/.test(q)) return 'teacher classroom India';
  if (/police|army|defence|military|soldier/.test(q)) return 'indian police uniform';
  if (/sarkari|government|govt/.test(q)) return 'government office India';
  if (/it |software|tech|developer/.test(q)) return 'office computer work';
  if (/nurse|hospital|medical|doctor/.test(q)) return 'hospital medical India';
  return 'job interview office success';
}

// Kisi article ka apna preview-image (og:image) hai ya nahi, check karna
async function checkOgImage(url) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    clearTimeout(timeout);

    const html = await res.text();
    const match =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);

    return match ? match[1] : null;
  } catch (e) {
    return null;
  }
}

async function fetchJobPost(query, excludeLinks = []) {
  let searchQuery = query && query.trim() ? query.trim() : DEFAULT_QUERY;
  if (!/india/i.test(searchQuery)) {
    searchQuery += ' India';
  }

  const trustedQuery = `${searchQuery} ${siteFilter()}`;
  console.log(`🔎 [DEBUG] Trusted-source query: "${trustedQuery}"`);

  let results = await webSearchResults(trustedQuery, 'in', 8);

  // Agar trusted sources me kuch na mile, to bina filter ke try karo
  // (kuch dena, kuch na dene se behtar hai)
  if (!results || results.length === 0) {
    console.log('⚠️ [DEBUG] Trusted sources me kuch nahi mila, general search try kar raha hoon');
    results = await webSearchResults(searchQuery, 'in', 8);
  }

  if (!results || results.length === 0) return null;

  // Jo pehle recently post ho chuke hain unhe avoid karo, taaki
  // recurring schedule me baar-baar wahi job repeat na ho
  let candidates = results.filter((r) => !excludeLinks.includes(r.link));
  if (candidates.length === 0) candidates = results; // sab exclude ho gaye to sab me se hi le lo

  const pick = candidates[Math.floor(Math.random() * Math.min(3, candidates.length))];
  const text = `📰 ${pick.title}\n🏷️ Source: ${pick.source}\n\n${pick.link}\n\n#SarkariNaukri #GovtJob`;

  // Pehle asli article ki image try karo (trusted sources me aksar hoti hai)
  const ownImage = await checkOgImage(pick.link);
  if (ownImage) {
    return { text, imageUrl: null, link: pick.link }; // Telegram khud dikha dega
  }

  // Nahi mili to Pixabay fallback
  const fallbackImage = await searchImage(getJobImageQuery(searchQuery));
  return { text, imageUrl: fallbackImage || null, link: pick.link };
}

module.exports = { fetchJobPost, DEFAULT_QUERY };