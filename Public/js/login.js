console.log("login.js loaded");

const form = document.getElementById("loginForm");
const messageEl = document.getElementById("message");

console.log(form);

form.addEventListener("submit", async (e) => {
    console.log("Form submitted");
    e.preventDefault();

    const email = document.getElementById("email").value;
    const password = document.getElementById("password").value;

    try {
        const response = await fetch("/api/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                email,
                password
            })
        });

        const data = await response.json();

        if (response.ok) {

            localStorage.setItem(
                "loggedInUser",
                JSON.stringify(data.user)
            );

            console.log("User object:", data.user);
            console.log("Stored:", localStorage.getItem("loggedInUser"));

            messageEl.style.color = "green";
            messageEl.textContent = data.message;

            setTimeout(() => {
                window.location.href = "/index.html";
            }, 1000);

        } else {

            messageEl.style.color = "red";
            messageEl.textContent = data.message;

        }

    } catch (err) {

        console.error(err);

        messageEl.style.color = "red";
        messageEl.textContent = "Something went wrong.";

    }
});