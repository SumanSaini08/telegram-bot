// ==========================================================
// Pixabay API se image search karna
// ==========================================================

async function searchImage(query) {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) return null;

  const url = `https://pixabay.com/api/?key=${apiKey}&q=${encodeURIComponent(
    query
  )}&image_type=photo&safesearch=true&per_page=5`;

  try {
    const res = await fetch(url);
    const data = await res.json();

    if (!data.hits || data.hits.length === 0) return null;

    // Random pehle 5 me se ek le lo taaki repeat na lage
    const pick = data.hits[Math.floor(Math.random() * data.hits.length)];
    return pick.largeImageURL;
  } catch (e) {
    console.error('⚠️ Pixabay call fail hua:', e.message);
    return null;
  }
}

module.exports = { searchImage };
