// categories.js - dynamic categories + ML/keyword classifier for LendLocal
// Put this file next to server.js (same folder as db.js).

const pool = require('./db');

const ML_URL = (
  process.env.ML_SERVICE_URL || 'http://127.0.0.1:5001'
).replace(/\/+$/, '');

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'new', 'used', 'good', 'condition', 'set', 'kit', 'pack', 'pro', 'max', 'mini', 'big', 'small']);

function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w));
}

function slugify(text) {
  return String(text || '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
}

// Single word: whole-word match with optional plural. Phrase: substring match.
function hasKeyword(words, text, k) {
  if (k.includes(' ')) return text.includes(k);
  return words.has(k) || words.has(k + 's') || words.has(k + 'es');
}

// Keyword scoring using the keywords column of the categories table
async function keywordGuess(name = '', description = '') {
  const [cats] = await pool.query('SELECT slug, label, keywords FROM categories WHERE slug <> ?', ['other']);
  const nameText = String(name).toLowerCase();
  const descText = String(description).toLowerCase();
  const nameWords = new Set(tokenize(name));
  const descWords = new Set(tokenize(description));

  let best = null, bestScore = 0;
  for (const c of cats) {
    const keywords = (c.keywords || '').split(',').map(k => k.trim()).filter(Boolean);
    let score = 0;
    for (const k of keywords) {
      if (hasKeyword(nameWords, nameText, k)) score += 2;
      if (hasKeyword(descWords, descText, k)) score += 1;
    }
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;   // null when nothing matches
}

// Ask the Python machine learning service
async function mlPredict(name, description) {
  try {
    const res = await fetch(ML_URL + '/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null;   // service not running: fall back to keywords
  }
}

async function categoryBySlug(slug) {
  const [rows] = await pool.query('SELECT slug, label FROM categories WHERE slug = ?', [slug]);
  return rows[0] || null;
}

// ML first when confident, then keywords, then a weaker ML guess
async function guessCategory(name = '', description = '') {
  const ml = await mlPredict(name, description);

  if (ml && ml.category && ml.confidence >= 0.40) {
    const cat = await categoryBySlug(ml.category);
    if (cat) return cat;
  }

  const byKeyword = await keywordGuess(name, description);
  if (byKeyword) return byKeyword;

  if (ml && ml.category && ml.confidence >= 0.25) {
    const cat = await categoryBySlug(ml.category);
    if (cat) return cat;
  }

  return null;
}

// Add the words of an item's name to its category's keywords
async function learnKeywords(slug, name) {
  if (slug === 'other') return;
  const [rows] = await pool.query('SELECT keywords FROM categories WHERE slug = ?', [slug]);
  if (rows.length === 0) return;

  const merged = new Set((rows[0].keywords || '').split(',').map(k => k.trim()).filter(Boolean));
  tokenize(name).forEach(w => merged.add(w));

  await pool.query('UPDATE categories SET keywords = ? WHERE slug = ?',
    [[...merged].slice(0, 300).join(','), slug]);
}

// 1) new category typed by the lender  2) category they picked  3) auto-guess  4) other
async function resolveCategory(body) {
  const newLabel = String(body.new_category || '').trim().slice(0, 80);
  let slug;

  if (newLabel) {
    slug = slugify(newLabel) || 'other';
    await pool.query('INSERT IGNORE INTO categories (slug, label, keywords) VALUES (?, ?, ?)',
      [slug, newLabel, '']);
  } else {
    const chosen = String(body.category || '').trim().toLowerCase();
    let found = [];
    if (chosen && chosen !== 'auto') {
      [found] = await pool.query('SELECT slug FROM categories WHERE slug = ?', [chosen]);
    }
    if (found.length > 0) {
      slug = found[0].slug;
    } else {
      const guess = await guessCategory(body.name, body.description);
      slug = guess ? guess.slug : 'other';
    }
  }

  await learnKeywords(slug, body.name);
  return slug;
}

// Send all real listings to the Python service so the model learns from them
async function retrainModel() {
  try {
    const [rows] = await pool.query(
      "SELECT name, description, category FROM items " +
      "WHERE category IS NOT NULL AND category <> 'other'"
    );

    const headers = { 'Content-Type': 'application/json' };

    if (process.env.ML_SERVICE_TOKEN) {
      headers.Authorization = `Bearer ${process.env.ML_SERVICE_TOKEN}`;
    }

    const res = await fetch(ML_URL + '/train', {
      method: 'POST',
      headers,
      body: JSON.stringify({ samples: rows }),
      signal: AbortSignal.timeout(120000)
    });

    if (!res.ok) {
      throw new Error(`ML service returned HTTP ${res.status}`);
    }

    console.log('ML model retrained on', rows.length, 'listings');
  } catch (err) {
    console.error('ML model retraining failed:', err.message);
  }
}

// Routes used by list_item.html (and later the homepage chips)
function registerCategoryRoutes(app) {

  // All categories
  app.get('/api/categories', async (req, res) => {
    try {
      const [cats] = await pool.query("SELECT slug, label FROM categories ORDER BY slug = 'other', label");
      res.json(cats);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error' });
    }
  });

  // Live suggestion while the lender types
  app.get('/api/suggest-category', async (req, res) => {
    try {
      const guess = await guessCategory(String(req.query.name || ''), String(req.query.description || ''));
      res.json(guess ? { category: guess.slug, label: guess.label } : { category: null, label: null });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error' });
    }
  });
}

module.exports = { registerCategoryRoutes, resolveCategory, retrainModel, guessCategory };