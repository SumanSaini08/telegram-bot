// ==========================================================
// SerpAPI se Google web search results lena
// ==========================================================

async function webSearch(query, countryCode) {
  const apiKey = process.env.SERPAPI_KEY;
  if (!apiKey) return null;

  let url = `https://serpapi.com/search.json?q=${encodeURIComponent(
    query
  )}&api_key=${apiKey}`;

  if (countryCode) {
    url += `&gl=${countryCode}`; // gl = Google country code, jaise 'in' India ke liye
  }

  try {
    const res = await fetch(url);
    const data = await res.json();

    const results = (data.organic_results || []).slice(0, 5);
    if (results.length === 0) return null;

    return results
      .map((r, i) => `${i + 1}. ${r.title}\n${r.link}`)
      .join('\n\n');
  } catch (e) {
    console.error('⚠️ SerpAPI call fail hua:', e.message);
    return null;
  }
}

// Top N results nikalna (title, link, source) - job posts me variety
// laane ke liye, taaki hamesha same result na aaye
async function webSearchResults(query, countryCode, count = 5) {
  const apiKey = process.env.SERPAPI_KEY;
  if (!apiKey) return [];

  let url = `https://serpapi.com/search.json?q=${encodeURIComponent(
    query
  )}&api_key=${apiKey}`;

  if (countryCode) {
    url += `&gl=${countryCode}`;
  }

  try {
    const res = await fetch(url);
    const data = await res.json();

    const results = (data.organic_results || []).slice(0, count);

    return results.map((r) => {
      let source = r.source || r.displayed_link;
      if (!source) {
        try {
          source = new URL(r.link).hostname.replace('www.', '');
        } catch {
          source = 'Web';
        }
      }
      return { title: r.title, link: r.link, source };
    });
  } catch (e) {
    console.error('⚠️ SerpAPI (results) call fail hua:', e.message);
    return [];
  }
}

module.exports = { webSearch, webSearchResults };