document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const email = document.getElementById('email').value;
  const password = document.getElementById('password').value;
  const messageEl = document.getElementById('message');

  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });

    const data = await response.json();

    if (response.ok) 
    {
         // Save the actual logged-in user's details
            localStorage.setItem("loggedInUser", JSON.stringify({
                id: data.id,
                name: data.name,
                email: data.email,
                phone: data.phone,
                role: data.role
            }));

        messageEl.style.color = 'green';
        messageEl.textContent = data.message;

        setTimeout(() => 
        {
            window.location.href = '/index.html';
        }, 1000);
    }   
    else 
    {
      messageEl.style.color = 'red';
      messageEl.textContent = data.message;
    }
  } catch (err) {
    messageEl.style.color = 'red';
    messageEl.textContent = 'Something went wrong. Try again.';
  }
});