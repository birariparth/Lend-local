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
  const { name, email, phone, password, role, upi_id, bank_account_number, bank_ifsc } = req.body;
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
      `INSERT INTO users (name, email, phone, password, role, upi_id, bank_account_number, bank_ifsc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name, email, phone, hashedPassword, userRole,
        userRole === 'lender' ? upi_id.trim() : null,
        userRole === 'lender' ? (bank_account_number || null) : null,
        userRole === 'lender' ? (bank_ifsc || null) : null
      ]
    );

    res.status(201).json({ message: 'Account created! Redirecting to login...' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- ITEMS ----------

// GET all items (optional ?search=)
app.get('/items', async (req, res) => {
  try {
    const search = (req.query.search || '').trim();
    let items;

    if (search) {
      [items] = await pool.query(
        'SELECT * FROM items WHERE name LIKE ? OR category LIKE ? OR description LIKE ?',
        [`%${search}%`, `%${search}%`, `%${search}%`]
      );
    } else {
      [items] = await pool.query('SELECT * FROM items');
    }

    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET items belonging to one user
app.get('/items/mine/:ownerId', async (req, res) => {
  try {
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
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// CREATE item (lenders only)
app.post('/items', async (req, res) => {
  const { name, owner, owner_id, category, price, description, image } = req.body;
  try {
    const [users] = await pool.query('SELECT role FROM users WHERE id = ?', [owner_id]);
    if (users.length === 0 || users[0].role !== 'lender') {
      return res.status(403).json({ message: 'Only lenders can list items' });
    }

    const [result] = await pool.query(
      `INSERT INTO items (name, owner, owner_id, category, price, description, image)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        name, owner, owner_id,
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
  const { renter, renter_id } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });

    const item = rows[0];

    // Goal 1: lenders can't rent their own item
    const ownsById = item.owner_id !== null && Number(item.owner_id) === Number(renter_id);
    const ownsByName = item.owner_id === null && item.owner === renter;
    if (ownsById || ownsByName) {
      return res.status(403).json({ message: 'You cannot rent your own item' });
    }

    // Goal 3: only succeeds if still active (prevents double-renting)
    const [result] = await pool.query(
      `UPDATE items SET status = 'rented', renter = ?, renter_id = ?
       WHERE id = ? AND status = 'active'`,
      [renter, renter_id, req.params.id]
    );

    if (result.affectedRows === 0) {
      return res.status(409).json({ message: 'Item is already rented' });
    }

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
      `UPDATE items SET status = 'active', renter = NULL, renter_id = NULL WHERE id = ?`,
      [req.params.id]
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