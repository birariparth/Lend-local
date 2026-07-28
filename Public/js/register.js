document.getElementById('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const name = document.getElementById('name').value;
  const email = document.getElementById('email').value;
  const phone = document.getElementById('phone').value;
  const password = document.getElementById('password').value;
  const confirmPassword = document.getElementById('confirmPassword').value;
  const messageEl = document.getElementById('message');

  if (password !== confirmPassword) {
    messageEl.style.color = 'red';
    messageEl.textContent = 'Passwords do not match';
    return;
  }

  try {
    const response = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, phone, password })
    });

    const data = await response.json();

    if (response.ok) {

        messageEl.style.color = "green";
        messageEl.textContent = data.message;

        // Save logged in user
        localStorage.setItem(
            "loggedInUser",
            JSON.stringify(data.user)
        );

        setTimeout(() => {
            window.location.href = "/index.html";
        },1000);
        
    } else {
      messageEl.style.color = 'red';
      messageEl.textContent = data.message;
    }
  } catch (err) {
    messageEl.style.color = 'red';
    messageEl.textContent = 'Something went wrong. Try again.';
  }
});