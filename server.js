const express = require('express');
const pool = require('./db');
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
const PORT = 3000;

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
