const express = require('express');
const pool = require('./db');
const bcrypt = require('bcrypt');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static('Public'));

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
      phone: user.phone
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- REGISTER ----------
app.post('/api/register', async (req, res) => {
  const { name, email, phone, password } = req.body;

  try {
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await pool.query(
      'INSERT INTO users (name, email, phone, password) VALUES (?, ?, ?, ?)',
      [name, email, phone, hashedPassword]
    );

    res.status(201).json({ message: 'Account created! Redirecting to login...' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- ITEMS ----------

// GET all items (browse page)
app.get('/items', async (req, res) => {
  try {
    const [items] = await pool.query('SELECT * FROM items');
    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET items belonging to one user (My Listings page)
app.get('/items/mine/:ownerId', async (req, res) => {
  try {
    const [items] = await pool.query('SELECT * FROM items WHERE owner_id = ?', [req.params.ownerId]);
    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET single item (item details page)
app.get('/items/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// CREATE item (list-item.html)
app.post('/items', async (req, res) => {
  const { name, owner, owner_id, category, price, description, image } = req.body;
  try {
    const [result] = await pool.query(
      `INSERT INTO items (name, owner, owner_id, category, price, description, image)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        owner,
        owner_id,
        category || 'general',
        price || 0,
        description || '',
        image || 'https://placehold.co/600x430?text=Item'
      ]
    );
    res.status(201).json({ id: result.insertId, name, owner });
  } catch (err) {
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

// RENT an item
app.post('/items/:id/rent', async (req, res) => {
  const { renter } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });

    const item = rows[0];
    if (item.status === 'rented') {
      return res.status(409).json({ message: 'Item is already rented' });
    }

    await pool.query(
      'UPDATE items SET status = ?, renter = ? WHERE id = ?',
      ['rented', renter, req.params.id]
    );

    res.json({ message: 'Item rented successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// RETURN an item
app.post('/items/:id/return', async (req, res) => {
  try {
    await pool.query(
      'UPDATE items SET status = ?, renter = NULL WHERE id = ?',
      ['active', req.params.id]
    );
    res.json({ message: 'Item returned successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});