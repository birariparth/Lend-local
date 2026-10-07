const express = require('express');
const app = express();
const PORT = 3000;

app.use(express.json()); // lets Express read JSON from request bodies
app.use(express.static('Public')); // serves login.html, css, js automatically

let items = [
  { id: 1, name: 'Drill Machine', owner: 'Parth' },
  { id: 2, name: 'Camping Tent', owner: 'Ishan' }
];

let users = [
  { email: 'parth@test.com', password: '1234' }
];

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = users.find(u => u.email === email && u.password === password);

  if (!user) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  res.json({ message: 'Login successful', email: user.email });
});

app.post('/api/register', (req, res) => {
  const { name, email, phone, password } = req.body;

  const existingUser = users.find(u => u.email === email);
  if (existingUser) {
    return res.status(409).json({ message: 'An account with this email already exists' });
  }

  const newUser = { name, email, phone, password };
  users.push(newUser);

  res.status(201).json({ message: 'Account created! Redirecting to login...' });
});

app.get('/items', (req, res) => {
  res.json(items);
});

app.get('/items/:id', (req, res) => {
  const item = items.find(i => i.id === parseInt(req.params.id));
  if (!item) return res.status(404).json({ message: 'Item not found' });
  res.json(item);
});

app.post('/items', (req, res) => {
  const newItem = {
    id: items.length + 1,
    name: req.body.name,
    owner: req.body.owner
  };
  items.push(newItem);
  res.status(201).json(newItem);
});

app.put('/items/:id', (req, res) => {
  const item = items.find(i => i.id === parseInt(req.params.id));
  if (!item) return res.status(404).json({ message: 'Item not found' });
  item.name = req.body.name ?? item.name;
  item.owner = req.body.owner ?? item.owner;
  res.json(item);
});

app.delete('/items/:id', (req, res) => {
  items = items.filter(i => i.id !== parseInt(req.params.id));
  res.json({ message: 'Item deleted' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
