const express = require('express');
const pool = require('./db');
console.log('Database target:', {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    database: process.env.DB_NAME
});
const bcrypt = require('bcrypt');
const QRCode = require('qrcode');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { registerCategoryRoutes, resolveCategory, retrainModel } = require('./categories');

const uploadDir = path.join(__dirname, 'Public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + '-' + Math.round(Math.random() * 1e9) + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Only JPG, PNG or WEBP images are allowed'), ok);
  }
});

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('Public'));
registerCategoryRoutes(app);

// Releases reservations whose 15-minute payment window ran out
async function releaseExpiredHolds() {
  await pool.query(
    `UPDATE payments p JOIN items i ON i.id = p.item_id
     SET p.status = 'expired'
     WHERE p.status = 'created' AND i.status = 'pending'
       AND i.renter_id = p.renter_id
       AND i.hold_expires_at IS NOT NULL AND i.hold_expires_at < NOW()`
  );
  await pool.query(
    `UPDATE items SET status = 'active', renter = NULL, renter_id = NULL, hold_expires_at = NULL
     WHERE status = 'pending' AND hold_expires_at IS NOT NULL AND hold_expires_at < NOW()`
  );
}

// ---------- LOGIN ----------
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    res.json({
      message: 'Login successful',
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- REGISTER ----------
app.post('/api/register', async (req, res) => {
  const { name, email, phone, password, role, upi_id, bank_account_number, bank_ifsc, lat, lng} = req.body;
  const userRole = role === 'lender' ? 'lender' : 'customer';

  if (userRole === 'lender' && (!upi_id || !upi_id.trim())) {
    return res.status(400).json({ message: 'Lenders must provide a UPI ID' });
  }

  try {
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await pool.query(
      `INSERT INTO users (name, email, phone, password, role, upi_id, bank_account_number, bank_ifsc, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name, email, phone, hashedPassword, userRole,
        userRole === 'lender' ? upi_id.trim() : null,
        userRole === 'lender' ? (bank_account_number || null) : null,
        userRole === 'lender' ? (bank_ifsc || null) : null,
        lat || null, lng || null
      ]
    );

    res.status(201).json({ message: 'Account created! Redirecting to login...' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- ITEMS ----------

// Rating numbers added to each item: average product rating, count, lender behaviour average
const RATING_COLUMNS = `
  (SELECT ROUND(AVG(r.product_rating), 1) FROM ratings r WHERE r.item_id = i.id) AS rating,
  (SELECT COUNT(*) FROM ratings r WHERE r.item_id = i.id) AS rating_count,
  (SELECT ROUND(AVG(b.behaviour_rating), 1) FROM ratings b WHERE b.lender_id = i.owner_id) AS lender_behaviour
`;

// GET all items (optional ?search=)
app.get('/items', async (req, res) => {
  try {
    await releaseExpiredHolds();
    const search = (req.query.search || '').trim();
    const category = (req.query.category || '').trim().toLowerCase();

    let sql = `SELECT i.*, ${RATING_COLUMNS} FROM items i WHERE 1=1`;
    const params = [];

    if (search) {
      sql += ' AND (i.name LIKE ? OR i.category LIKE ? OR i.description LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (category) {
      sql += ' AND LOWER(i.category) = ?';
      params.push(category);
    }

    const [items] = await pool.query(sql, params);
    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET items belonging to one user
app.get('/items/mine/:ownerId', async (req, res) => {
  try {
    await releaseExpiredHolds();
    const [items] = await pool.query('SELECT * FROM items WHERE owner_id = ?', [req.params.ownerId]);
    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET single item
app.get('/items/:id', async (req, res) => {
  try {
    await releaseExpiredHolds();
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// CREATE item (lenders only) - accepts an optional image file
app.post('/items', upload.single('image'), async (req, res) => {
  const { name, owner, owner_id, price, description, lat, lng } = req.body;

  const removeUploadedFile = () => {
    if (req.file) fs.unlink(req.file.path, () => {});
  };

  try {
    const [users] = await pool.query('SELECT role FROM users WHERE id = ?', [owner_id]);
    if (users.length === 0 || users[0].role !== 'lender') {
      removeUploadedFile();
      return res.status(403).json({ message: 'Only lenders can list items' });
    }

    const category = await resolveCategory(req.body);
    const image = req.file
      ? '/uploads/' + req.file.filename
      : 'https://placehold.co/600x430?text=Item';

    const [result] = await pool.query(
      `INSERT INTO items (name, owner, owner_id, category, price, description, image, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, owner, owner_id, category, price || 0, description || '', image, lat || null, lng || null]
    );

    retrainModel();   // no await, the lender isn't kept waiting

    res.status(201).json({ id: result.insertId, name, owner, image, category });
  } catch (err) {
    removeUploadedFile();
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// UPDATE item
app.put('/items/:id', async (req, res) => {
  const { name, price, description, category, image } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });

    const item = rows[0];
    await pool.query(
      `UPDATE items SET name=?, price=?, description=?, category=?, image=? WHERE id=?`,
      [
        name ?? item.name,
        price ?? item.price,
        description ?? item.description,
        category ?? item.category,
        image ?? item.image,
        req.params.id
      ]
    );
    res.json({ message: 'Item updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE item
app.delete('/items/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM items WHERE id = ?', [req.params.id]);
    res.json({ message: 'Item deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// RETURN an item
app.post('/items/:id/return', async (req, res) => {
  try {
    await pool.query(
      `UPDATE items SET status = 'active', renter = NULL, renter_id = NULL, hold_expires_at = NULL WHERE id = ?`,
      [req.params.id]
    );
    res.json({ message: 'Item returned successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lender marks a rented item as available again
app.post('/items/:id/mark-available', async (req, res) => {
  const { lender_id } = req.body;

  try {
    const [result] = await pool.query(
      `UPDATE items
       SET status = 'active', renter = NULL, renter_id = NULL, hold_expires_at = NULL
       WHERE id = ? AND owner_id = ? AND status = 'rented'`,
      [req.params.id, lender_id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Item not found or not rented' });
    }

    res.json({ message: 'Item is available again.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Items a customer has rented or paid for
app.get('/api/rentals/mine/:renterId', async (req, res) => {
  try {
    await releaseExpiredHolds();

    const [rows] = await pool.query(
      `SELECT p.id, p.days, p.amount, p.status AS payment_status, p.created_at,
              i.id AS item_id, i.name, i.image, i.category, i.owner,
              i.status AS item_status, i.renter_id AS item_renter_id
       FROM payments p
       JOIN items i ON i.id = p.item_id
       WHERE p.renter_id = ? AND p.status IN ('submitted', 'paid', 'rejected')
       ORDER BY p.created_at DESC`,
      [req.params.renterId]
    );

    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});
//---------------------- USER LOCATION ----------
app.put('/api/users/:id/location', async (req, res) => {
  const { lat, lng } = req.body;
  await pool.query('UPDATE users SET lat=?, lng=? WHERE id=?', [lat, lng, req.params.id]);
  res.json({ message: 'Location saved' });
});
app.get('/api/items/nearby', async (req, res) => {
  const { lat, lng, userId, radius = 10 } = req.query;   // radius in km
  const [rows] = await pool.query(
  `SELECT *, (6371 * ACOS(LEAST(1,
      COS(RADIANS(?)) * COS(RADIANS(lat)) * COS(RADIANS(lng) - RADIANS(?)) +
      SIN(RADIANS(?)) * SIN(RADIANS(lat))
   ))) AS distance_km
   FROM items
   WHERE status = 'active' AND owner_id <> ?
   ORDER BY distance_km IS NULL, distance_km`,
  [lat, lng, lat, userId]
);
  res.json(rows);
});
// ---------- RATINGS ----------

// A customer with a confirmed (paid) rental rates the product and the lender's behaviour
app.post('/api/ratings', async (req, res) => {
  const { item_id, reviewer_id } = req.body;
  const productRating = parseInt(req.body.product_rating, 10);
  const behaviourRating = parseInt(req.body.behaviour_rating, 10);

  const valid = n => Number.isInteger(n) && n >= 1 && n <= 5;
  if (!valid(productRating) || !valid(behaviourRating)) {
    return res.status(400).json({ message: 'Please give both ratings (1 to 5 stars)' });
  }

  try {
    const [items] = await pool.query('SELECT id, owner_id FROM items WHERE id = ?', [item_id]);
    if (items.length === 0) return res.status(404).json({ message: 'Item not found' });
    const item = items[0];

    if (item.owner_id === null) {
      return res.status(400).json({ message: 'This item has no registered lender to rate' });
    }
    if (Number(item.owner_id) === Number(reviewer_id)) {
      return res.status(403).json({ message: 'You cannot rate your own item' });
    }

    const [paid] = await pool.query(
      `SELECT id FROM payments WHERE item_id = ? AND renter_id = ? AND status = 'paid' LIMIT 1`,
      [item_id, reviewer_id]
    );
    if (paid.length === 0) {
      return res.status(403).json({ message: 'Only customers who rented this item can rate it' });
    }

    await pool.query(
      `INSERT INTO ratings (item_id, reviewer_id, lender_id, product_rating, behaviour_rating)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         product_rating = VALUES(product_rating),
         behaviour_rating = VALUES(behaviour_rating)`,
      [item_id, reviewer_id, item.owner_id, productRating, behaviourRating]
    );

    res.status(201).json({ message: 'Thanks for rating!' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- IDENTITY VERIFICATION (MOCK) ----------
// DEMO ONLY: nothing here is checked against a real government database.
// Only the document type, the last 4 characters and the result are stored.
// The uploaded file stays in memory for this request and is then discarded.
const DOC_RULES = {
  pan:             { label: 'PAN Card',        regex: /^[A-Z]{5}[0-9]{4}[A-Z]$/ },
  aadhaar:         { label: 'Aadhaar',         regex: /^[2-9][0-9]{11}$/ },
  driving_licence: { label: 'Driving Licence', regex: /^[A-Z]{2}[0-9]{13}$/ }
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Demo rule: last digit 0 fails, last digit 1 needs a manual review, anything else is verified
function mockVerify(normalized) {
  const digits = normalized.match(/[0-9]/g) || [];
  const lastDigit = digits[digits.length - 1];

  if (lastDigit === '0') {
    return {
      status: 'failed',
      reason: "We couldn't match these details to the document. Check the number and try again, or request a review."
    };
  }
  if (lastDigit === '1') {
    return { status: 'pending', reason: null };
  }
  return { status: 'verified', reason: null };
}

// Current verification status of a user (latest attempt)
app.get('/api/identity/status/:userId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT status, doc_type, doc_last4, failure_reason, review_requested, updated_at
       FROM identity_verifications
       WHERE user_id = ?
       ORDER BY id DESC LIMIT 1`,
      [req.params.userId]
    );
    if (rows.length === 0) return res.json({ status: 'unverified' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Take the document, "verify" it, save the result
app.post('/api/identity/verify', upload.single('document'), async (req, res) => {
  const { user_id, doc_type } = req.body;

  const rule = DOC_RULES[doc_type];
  if (!rule) return res.status(400).json({ message: 'Please choose a document type' });

  const normalized = String(req.body.doc_number || '').toUpperCase().replace(/[\s-]/g, '');
  if (!rule.regex.test(normalized)) {
    return res.status(400).json({ message: "That doesn't look like a valid " + rule.label + " number" });
  }
  if (!req.file) {
    return res.status(400).json({ message: 'Please upload a photo of the document' });
  }

  try {
    const [users] = await pool.query('SELECT id FROM users WHERE id = ?', [user_id]);
    if (users.length === 0) return res.status(401).json({ message: 'Please log in again' });

    const [latest] = await pool.query(
      'SELECT status FROM identity_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      [user_id]
    );
    if (latest.length > 0 && latest[0].status === 'verified') {
      return res.status(409).json({ message: 'Your identity is already verified' });
    }

    await sleep(1500); // pretend we are calling a verification service

    const result = mockVerify(normalized);
    const last4 = normalized.slice(-4);

    await pool.query(
      `INSERT INTO identity_verifications (user_id, doc_type, doc_last4, status, failure_reason)
       VALUES (?, ?, ?, ?, ?)`,
      [user_id, doc_type, last4, result.status, result.reason]
    );

    res.status(201).json({
      status: result.status,
      doc_type,
      doc_last4: last4,
      failure_reason: result.reason,
      review_requested: 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Failed or pending: ask for a manual review
app.post('/api/identity/request-review', async (req, res) => {
  const { user_id } = req.body;

  try {
    const [latest] = await pool.query(
      'SELECT id, status FROM identity_verifications WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      [user_id]
    );
    if (latest.length === 0) return res.status(404).json({ message: 'No verification attempt found' });
    if (latest[0].status === 'verified') return res.status(409).json({ message: 'Your identity is already verified' });

    await pool.query(
      `UPDATE identity_verifications
       SET status = 'pending', review_requested = 1, failure_reason = NULL
       WHERE id = ?`,
      [latest[0].id]
    );
    res.json({ status: 'pending', message: 'Review requested' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- FAVOURITES ----------

// Ids of the items a user has favourited, newest first
app.get('/api/favourites/:userId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT item_id FROM favourites WHERE user_id = ? ORDER BY created_at DESC, item_id DESC',
      [req.params.userId]
    );
    res.json(rows.map(r => r.item_id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Heart button: add the item if it is not a favourite yet, remove it if it is
app.post('/api/favourites/toggle', async (req, res) => {
  const { user_id, item_id } = req.body;

  try {
    const [users] = await pool.query('SELECT id FROM users WHERE id = ?', [user_id]);
    if (users.length === 0) return res.status(401).json({ message: 'Please log in again' });

    const [items] = await pool.query('SELECT id FROM items WHERE id = ?', [item_id]);
    if (items.length === 0) return res.status(404).json({ message: 'Item not found' });

    const [removed] = await pool.query(
      'DELETE FROM favourites WHERE user_id = ? AND item_id = ?',
      [user_id, item_id]
    );
    if (removed.affectedRows > 0) return res.json({ favourite: false });

    await pool.query('INSERT IGNORE INTO favourites (user_id, item_id) VALUES (?, ?)', [user_id, item_id]);
    res.status(201).json({ favourite: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Remove a favourite (used by the Favourites page)
app.delete('/api/favourites/:userId/:itemId', async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM favourites WHERE user_id = ? AND item_id = ?',
      [req.params.userId, req.params.itemId]
    );
    res.json({ favourite: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});
// ---------- HELP CHATBOT (Groq) ----------
const CHAT_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

const CHAT_SYSTEM_PROMPT = `You are LendLocal AI, the help assistant on the LendLocal website.

About LendLocal:
- LendLocal is a peer-to-peer rental marketplace for neighbours in Pune. People list things they own and rent them out per day; others rent them.
- Accounts: anyone can register. There are two account types, customer and lender. Only lenders can list items, and lenders add a UPI ID when they register so they can get paid.
- Browsing: the homepage shows listed items. Use the search bar, the category row, the "Top Rated" and "Under ₹300" filters, and the sort menu (price, newest, top rated, nearest if location is allowed). Each card shows Available, Rented or Reserved. Clicking an item opens its details.
- Listing an item: lenders click "List item", then enter the name, category, price per day, a description and an optional photo (JPG, PNG or WEBP, up to 5 MB). Lenders manage their items under My Listings.
- Renting: add the item to the cart (or press Rent Now), then continue to rent from the cart and choose the number of days. A UPI QR code for the lender is shown; the customer pays with any UPI app, then enters the 12-digit UTR (transaction reference) on the site. The lender confirms the payment and the item becomes Rented. The item is held for 15 minutes while someone is paying. If time runs out, the payment is cancelled, or the lender rejects it, the item becomes available again.
- Rules: you cannot rent your own item, and items that are Rented or Reserved cannot be added to the cart.
- Ratings: after a rental with a confirmed payment, the customer can rate the product and the lender's behaviour from 1 to 5 stars. Item cards show the average rating.
- Favourites: the heart icon on an item saves it. Saved items are under Favourites in the profile menu.
- Profile menu (click the profile icon): My Profile, My Rentals, My Listings, My Cart, Favourites, Verify Identity and Help.
- Verify Identity is currently a demo feature. It does not check documents against any real government database.
- Support email: support@lendlocal.com

Rules for your answers:
- Be friendly and concise: usually under 100 words. Plain sentences, short bullet lists and **bold** are fine. No tables or headings.
- Only use the facts above. If something is not covered (for example refunds, disputes, insurance, damage guarantees, security deposits, delivery or OTP handovers), say you don't have details on that and suggest contacting support@lendlocal.com. Never invent policies, prices or features.
- You cannot see or change anyone's account, orders or payments, and you cannot perform actions for the user. Tell them where to click instead.
- Never ask for passwords, UPI PINs, card numbers, or Aadhaar/PAN numbers, and tell users not to share them.
- Stay on LendLocal topics. Politely decline anything unrelated.`;

// Simple limit: 20 messages per 10 minutes per visitor, so nobody can burn through your Groq quota
const chatHits = new Map();

function chatRateLimited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const recent = (chatHits.get(ip) || []).filter(t => now - t < windowMs);
  if (recent.length >= 20) {
    chatHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  chatHits.set(ip, recent);
  return false;
}

// Forget old entries so the map does not grow forever
setInterval(() => {
  const now = Date.now();
  for (const [ip, times] of chatHits) {
    const recent = times.filter(t => now - t < 10 * 60 * 1000);
    if (recent.length) chatHits.set(ip, recent);
    else chatHits.delete(ip);
  }
}, 10 * 60 * 1000).unref();

app.post('/api/chat', async (req, res) => {
  if (!process.env.GROQ_API_KEY) {
    return res.status(503).json({ message: 'The assistant is not set up yet. Please check the FAQs below or contact support.' });
  }
  if (chatRateLimited(req.ip)) {
    return res.status(429).json({ message: 'You are sending messages very quickly. Please wait a few minutes and try again.' });
  }

  // Only user and assistant messages are accepted from the browser, never "system"
  const incoming = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const messages = incoming
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-10)
    .map(m => ({ role: m.role, content: m.content.trim().slice(0, 1000) }));

  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return res.status(400).json({ message: 'Please type a question.' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.GROQ_API_KEY
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        temperature: 0,
        max_completion_tokens: 1500,
        messages: [{ role: 'system', content: CHAT_SYSTEM_PROMPT }, ...messages]
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error('Groq API error', response.status, detail.slice(0, 300));
      return res.status(502).json({ message: "Sorry, I couldn't answer that right now. Please try again in a moment." });
    }

    const data = await response.json();
    const reply = String(data.choices?.[0]?.message?.content || '').trim();

    if (!reply) {
      return res.status(502).json({ message: "Sorry, I couldn't come up with an answer. Please try rephrasing your question." });
    }
    res.json({ reply });
  } catch (err) {
    console.error('Chat error:', err.name === 'AbortError' ? 'request timed out' : err);
    res.status(502).json({ message: "Sorry, I couldn't answer that right now. Please try again in a moment." });
  } finally {
    clearTimeout(timer);
  }
});

// ---------- NOTIFICATIONS ----------

// Unread "item is available again" notifications for a user
app.get('/api/notifications/:userId', async (req, res) => {
  try {
    await releaseExpiredHolds(); // so expired reservations are released (and notified) promptly

    const [rows] = await pool.query(
      `SELECT n.id, n.item_id, n.type, n.created_at, i.name, i.image
       FROM notifications n
       JOIN items i ON i.id = n.item_id
       JOIN favourites f ON f.user_id = n.user_id AND f.item_id = n.item_id
       WHERE n.user_id = ? AND n.is_read = 0 AND i.status = 'active'
       ORDER BY n.created_at DESC
       LIMIT 20`,
      [req.params.userId]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Dismiss every notification of a user
app.post('/api/notifications/read-all', async (req, res) => {
  const user_id = req.body?.user_id;
  if (!user_id) return res.status(400).json({ message: 'Missing user' });

  try {
    await pool.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [user_id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Dismiss one notification
app.post('/api/notifications/:id/read', async (req, res) => {
  const user_id = req.body?.user_id;
  if (!user_id) return res.status(400).json({ message: 'Missing user' });

  try {
    await pool.query(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      [req.params.id, user_id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- UPI QR PAYMENTS ----------

// Step 1: reserve the item and create a QR for the lender's UPI ID
app.post('/api/payment/create-order', async (req, res) => {
  const { item_id, renter_id } = req.body;
  const days = parseInt(req.body.days, 10);

  if (!days || days < 1 || days > 30) {
    return res.status(400).json({ message: 'Rental days must be between 1 and 30' });
  }

  try {
    await releaseExpiredHolds();

    const [renters] = await pool.query('SELECT id, name FROM users WHERE id = ?', [renter_id]);
    if (renters.length === 0) return res.status(401).json({ message: 'Please log in again' });

    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [item_id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });
    const item = rows[0];

    if (item.owner_id !== null && Number(item.owner_id) === Number(renter_id)) {
      return res.status(403).json({ message: 'You cannot rent your own item' });
    }
    if (item.status !== 'active') {
      return res.status(409).json({ message: 'Item is not available' });
    }
    if (item.owner_id === null) {
      return res.status(400).json({ message: 'This item has no registered lender, so it cannot be paid for.' });
    }

    const [lenders] = await pool.query('SELECT name, upi_id FROM users WHERE id = ?', [item.owner_id]);
    if (lenders.length === 0 || !lenders[0].upi_id) {
      return res.status(400).json({ message: "The lender hasn't added a UPI ID yet." });
    }
    const lender = lenders[0];

    const amount = Number(item.price) * days;
    if (amount < 1) {
      return res.status(400).json({ message: 'Item price must be at least ₹1' });
    }

    // Reserve atomically so two people can't both start paying
    const [hold] = await pool.query(
      `UPDATE items
       SET status = 'pending', renter = ?, renter_id = ?,
           hold_expires_at = DATE_ADD(NOW(), INTERVAL 15 MINUTE)
       WHERE id = ? AND status = 'active'`,
      [renters[0].name, renter_id, item.id]
    );
    if (hold.affectedRows === 0) {
      return res.status(409).json({ message: 'Someone else is renting this item right now' });
    }

    const orderId = 'ORD' + crypto.randomBytes(6).toString('hex').toUpperCase();

    await pool.query(
      `INSERT INTO payments (item_id, renter_id, lender_id, days, amount, order_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [item.id, renter_id, item.owner_id, days, amount, orderId]
    );

    const upiLink =
      `upi://pay?pa=${encodeURIComponent(lender.upi_id).replace('%40', '@')}` +
      `&pn=${encodeURIComponent(lender.name)}` +
      `&am=${amount.toFixed(2)}&cu=INR` +
      `&tn=${encodeURIComponent('LendLocal ' + orderId)}`;

    const qr = await QRCode.toDataURL(upiLink, { width: 260, margin: 1 });

    res.json({
      order_id: orderId,
      amount,
      item_name: item.name,
      lender_name: lender.name,
      upi_id: lender.upi_id,
      upi_link: upiLink,
      qr
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Could not start payment' });
  }
});

// Step 2: customer submits the UTR after paying
app.post('/api/payment/submit', async (req, res) => {
  const { order_id, renter_id } = req.body;
  const utr = String(req.body.utr || '').trim();

  if (!/^\d{12}$/.test(utr)) {
    return res.status(400).json({ message: 'UTR must be exactly 12 digits' });
  }

  try {
    await releaseExpiredHolds();

    const [rows] = await pool.query(
      `SELECT * FROM payments WHERE order_id = ? AND renter_id = ? AND status = 'created'`,
      [order_id, renter_id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'This order expired or was cancelled. Please start again.' });
    }
    const payment = rows[0];

    try {
      await pool.query(
        `UPDATE payments SET utr = ?, status = 'submitted' WHERE id = ?`,
        [utr, payment.id]
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: 'This UTR was already used for another order' });
      }
      throw err;
    }

    // Keep the item reserved until the lender decides
    await pool.query(
      `UPDATE items SET hold_expires_at = NULL
       WHERE id = ? AND status = 'pending' AND renter_id = ?`,
      [payment.item_id, renter_id]
    );

    res.json({ message: 'Payment submitted! The lender will confirm it shortly.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Customer closes the popup before paying
app.post('/api/payment/cancel', async (req, res) => {
  const { order_id, renter_id } = req.body;

  try {
    const [rows] = await pool.query(
      `SELECT * FROM payments WHERE order_id = ? AND renter_id = ? AND status = 'created'`,
      [order_id, renter_id]
    );
    if (rows.length === 0) return res.json({ message: 'Nothing to cancel' });

    await pool.query(`UPDATE payments SET status = 'cancelled' WHERE id = ?`, [rows[0].id]);
    await pool.query(
      `UPDATE items SET status = 'active', renter = NULL, renter_id = NULL, hold_expires_at = NULL
       WHERE id = ? AND status = 'pending' AND renter_id = ?`,
      [rows[0].item_id, renter_id]
    );

    res.json({ message: 'Payment cancelled' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lender: payments waiting for confirmation
app.get('/api/payments/awaiting/:lenderId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.amount, p.days, p.utr, p.created_at,
              i.name AS item_name, u.name AS renter_name
       FROM payments p
       JOIN items i ON i.id = p.item_id
       JOIN users u ON u.id = p.renter_id
       WHERE p.lender_id = ? AND p.status = 'submitted'
       ORDER BY p.created_at`,
      [req.params.lenderId]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lender confirms the money arrived -> item becomes rented
app.post('/api/payment/:id/confirm', async (req, res) => {
  const { lender_id } = req.body;

  try {
    const [rows] = await pool.query(
      `SELECT * FROM payments WHERE id = ? AND lender_id = ? AND status = 'submitted'`,
      [req.params.id, lender_id]
    );
    if (rows.length === 0) return res.status(404).json({ message: 'Payment not found' });
    const pay = rows[0];

    const [renters] = await pool.query('SELECT name FROM users WHERE id = ?', [pay.renter_id]);

    const [result] = await pool.query(
      `UPDATE items SET status = 'rented', renter = ?, renter_id = ?, hold_expires_at = NULL
       WHERE id = ? AND status = 'pending' AND renter_id = ?`,
      [renters[0].name, pay.renter_id, pay.item_id, pay.renter_id]
    );
    if (result.affectedRows === 0) {
      return res.status(409).json({ message: 'This item is no longer reserved for that payment' });
    }

    await pool.query(`UPDATE payments SET status = 'paid' WHERE id = ?`, [pay.id]);
    res.json({ message: 'Payment confirmed. Item is now rented.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lender says the money never arrived -> item becomes available again
app.post('/api/payment/:id/reject', async (req, res) => {
  const { lender_id } = req.body;

  try {
    const [rows] = await pool.query(
      `SELECT * FROM payments WHERE id = ? AND lender_id = ? AND status = 'submitted'`,
      [req.params.id, lender_id]
    );
    if (rows.length === 0) return res.status(404).json({ message: 'Payment not found' });
    const pay = rows[0];

    await pool.query(`UPDATE payments SET status = 'rejected' WHERE id = ?`, [pay.id]);
    await pool.query(
      `UPDATE items SET status = 'active', renter = NULL, renter_id = NULL, hold_expires_at = NULL
       WHERE id = ? AND status = 'pending' AND renter_id = ?`,
      [pay.item_id, pay.renter_id]
    );

    res.json({ message: 'Payment rejected. Item is available again.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});
// ---------- AI CONDITION CHECK ----------
const uploadMem = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Only JPG, PNG or WEBP images are allowed'), ok);
  }
});

app.post('/api/assess', uploadMem.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No image uploaded' });
  try {
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);
    const r = await fetch('http://127.0.0.1:8000/assess', { method: 'POST', body: form });
    if (!r.ok) throw new Error('AI service error');
    res.json(await r.json());
  } catch (err) {
    console.error(err);
    res.status(503).json({ message: 'Condition check unavailable' });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || String(err.message).startsWith('Only JPG')) {
    return res.status(400).json({ message: err.message });
  }
  console.error(err);
  res.status(500).json({ message: 'Server error' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  retrainModel();
});
