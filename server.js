console.log("🔥 RUNNING server.js");
const express = require('express');
const pool = require('./db'); 
const bcrypt = require('bcrypt'); // for storing encrypted pswd

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static('Public'));

// ---------- LOGIN ----------
app.post('/api/login', async (req, res) => {    //api post for creating login for new memb
  const { email, password } = req.body;

  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);

    if (rows.length === 0) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const user = rows[0];
    console.log("Entered password:", password);
    console.log("Stored hash:", user.password);

    const match = await bcrypt.compare(password, user.password);

    console.log("Password match:", match);

    if (!match) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    console.log("Sending response:", {
      message: "Login successful",
      user: {
        name: user.name,
        email: user.email
      }
    });
    console.log(">>> LOGIN ROUTE EXECUTED");
    console.log(user);
    res.json({
      message: 'Login successful',
      user: {
          name: user.name,
          email: user.email
      }
  });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- REGISTER ----------
app.post('/api/register', async (req, res) => {     // api post for creating new member in db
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

    res.status(201).json({
      success: true,
      message: "Account created!",
      user: {
          name,
          email,
          phone
      }
  });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- ITEMS ----------
app.get('/items', async (req, res) => {   //api get to fetch items(members) from db 
  try {
    const [items] = await pool.query('SELECT * FROM items');
    res.json(items);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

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

app.post('/items', async (req, res) => { //api post to add new item (member) to db
  const { name, owner } = req.body;
  try {
    const [result] = await pool.query(
      'INSERT INTO items (name, owner) VALUES (?, ?)',
      [name, owner]
    );
    res.status(201).json({ id: result.insertId, name, owner });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.put('/items/:id', async (req, res) => {
  const { name, owner } = req.body;
  try {
    const [rows] = await pool.query('SELECT * FROM items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });

    const item = rows[0];
    const updatedName = name ?? item.name;
    const updatedOwner = owner ?? item.owner;

    await pool.query(
      'UPDATE items SET name = ?, owner = ? WHERE id = ?',
      [updatedName, updatedOwner, req.params.id]
    );

    res.json({ id: item.id, name: updatedName, owner: updatedOwner });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.delete('/items/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM items WHERE id = ?', [req.params.id]);
    res.json({ message: 'Item deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.listen(PORT, async () => {
  console.log(`Server running on http://localhost:${PORT}`);

  try {
    const [rows] = await pool.query("SELECT NOW() AS currentTime");
    console.log("✅ Connected to MySQL");
    console.log(rows);
  } catch (err) {
    console.error("❌ MySQL Connection Failed");
    console.error(err);
  }
});