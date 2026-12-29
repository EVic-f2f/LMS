document.addEventListener("DOMContentLoaded", async () => {
  const requestForm = document.getElementById("reset-request-form");
  const completeForm = document.getElementById("reset-complete-form");
  const description = document.getElementById("reset-description");
  const message = document.getElementById("reset-message");
  if (!requestForm || !completeForm || !description || !message) return;

  const token = new URLSearchParams(window.location.hash.slice(1)).get("token")
    || new URLSearchParams(window.location.search).get("token")
    || "";
  if (token) {
    completeForm.hidden = false;
    requestForm.hidden = true;
    description.textContent = "Choose a new password with at least 12 characters.";
    window.history.replaceState(null, "", window.location.pathname);
    completeForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      message.textContent = "";
      const password = completeForm.password.value;
      if (password !== completeForm.confirmPassword.value) {
        message.textContent = "Passwords do not match.";
        message.style.color = "#c0392b";
        return;
      }
      try {
        const response = await fetch("/api/auth/password-reset/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, password })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || "Could not update your password.");
        completeForm.hidden = true;
        description.textContent = "Your password was updated. Sign in with your new password.";
        message.textContent = "Password updated.";
        message.style.color = "#18864b";
      } catch (error) {
        message.textContent = error.message || "Could not update your password.";
        message.style.color = "#c0392b";
      }
    });
    return;
  }

  try {
    const response = await fetch("/api/auth/password-reset/status");
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success || !result.enabled) {
      requestForm.hidden = true;
      description.textContent = "Password reset email is not available yet. Contact your school administrator for help.";
      return;
    }
  } catch {
    requestForm.hidden = true;
    description.textContent = "Password reset email is temporarily unavailable. Please try again later.";
    return;
  }

  requestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    message.textContent = "";
    const submit = requestForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const response = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: requestForm.email.value.trim() })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not request a reset link.");
      requestForm.hidden = true;
      description.textContent = result.message;
    } catch (error) {
      message.textContent = error.message || "Could not request a reset link.";
      message.style.color = "#c0392b";
    } finally {
      submit.disabled = false;
    }
  });
});
