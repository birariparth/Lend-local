const roleRadios = document.querySelectorAll('input[name="role"]');
const lenderFields = document.getElementById('lenderFields');

roleRadios.forEach(radio => {
  radio.addEventListener('change', () => {
    const isLender = document.querySelector('input[name="role"]:checked').value === 'lender';
    lenderFields.style.display = isLender ? 'block' : 'none';
  });
});

document.getElementById('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const messageEl = document.getElementById('message');
  const name = document.getElementById('name').value.trim();
  const email = document.getElementById('email').value.trim();
  const phone = document.getElementById('phone').value.trim();
  const password = document.getElementById('password').value;
  const confirmPassword = document.getElementById('confirmPassword').value;
  const role = document.querySelector('input[name="role"]:checked').value;

  if (password !== confirmPassword) {
    messageEl.style.color = 'red';
    messageEl.textContent = 'Passwords do not match.';
    return;
  }

  const body = { name, email, phone, password, role };

  if (role === 'lender') {
    body.upi_id = document.getElementById('upiId').value.trim();
    body.bank_account_number = document.getElementById('bankAccount').value.trim();
    body.bank_ifsc = document.getElementById('bankIfsc').value.trim();

    if (!body.upi_id) {
      messageEl.style.color = 'red';
      messageEl.textContent = 'Lenders must enter a UPI ID.';
      return;
    }
  }

  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const data = await res.json();
    messageEl.style.color = res.ok ? 'green' : 'red';
    messageEl.textContent = data.message;

    if (res.ok) {
      setTimeout(() => { window.location.href = 'login.html'; }, 1200);
    }
  } catch (err) {
    messageEl.style.color = 'red';
    messageEl.textContent = 'Something went wrong. Try again.';
  }
});