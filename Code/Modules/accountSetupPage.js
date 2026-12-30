document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const email = String(params.get("email") || "").trim().toLowerCase();
  const initialCode = String(params.get("invite") || "").trim();
  const initialName = String(params.get("name") || "").trim();
  const name = document.getElementById("account-setup-name");
  const emailLabel = document.getElementById("account-setup-email");
  const codeInput = document.getElementById("account-setup-code");
  const verifyStep = document.getElementById("account-setup-verify-step");
  const verifyForm = document.getElementById("account-setup-verify-form");
  const verifyButton = document.getElementById("account-setup-verify");
  const passwordStep = document.getElementById("account-setup-password-step");
  const passwordForm = document.getElementById("account-setup-password-form");
  const passwordInput = document.getElementById("account-setup-password");
  const confirmPasswordInput = document.getElementById("account-setup-confirm-password");
  const submitButton = document.getElementById("account-setup-submit");
  const school = document.getElementById("account-setup-school");
  const role = document.getElementById("account-setup-role");
  const message = document.getElementById("account-setup-message");
  const completion = document.getElementById("account-setup-complete");
  const signIn = document.getElementById("account-setup-sign-in");
  let verified = false;

  name.textContent = initialName || "Your school account";
  emailLabel.textContent = email;
  codeInput.value = initialCode;
  signIn.href = `sign-in.html#${new URLSearchParams({ email }).toString()}`;

  function setMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("is-error", isError);
    message.classList.toggle("is-success", Boolean(text) && !isError);
  }

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    verifyForm.hidden = true;
    setMessage("Open the password setup link sent to your account email.", true);
    return;
  }

  verifyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage("");
    if (!verifyForm.reportValidity()) return;

    verifyButton.disabled = true;
    verifyButton.textContent = "Verifying code…";
    try {
      const response = await fetch("/api/auth/account-setup/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, claimCode: codeInput.value.trim() })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success || !result.verified) {
        throw new Error(result.error || "That code does not match an active account setup.");
      }
      if (result.email !== email || !["student", "teacher"].includes(result.accountRole)) {
        throw new Error("That code does not match an active account setup.");
      }
      verified = true;
      name.textContent = result.fullName;
      school.textContent = result.schoolName;
      role.textContent = result.accountRole;
      verifyStep.hidden = true;
      passwordStep.hidden = false;
      setMessage("");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      verifyButton.disabled = false;
      verifyButton.innerHTML = 'Verify code <span aria-hidden="true">→</span>';
    }
  });

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage("");
    if (!passwordForm.reportValidity()) return;
    if (!verified) {
      setMessage("Verify your code before setting a password.", true);
      return;
    }
    if (passwordInput.value !== confirmPasswordInput.value) {
      setMessage("Passwords do not match.", true);
      confirmPasswordInput.focus();
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Saving password…";
    try {
      const response = await fetch("/api/auth/account-setup/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          claimCode: codeInput.value.trim(),
          password: passwordInput.value
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not set your password.");
      }
      verifyStep.hidden = true;
      passwordStep.hidden = true;
      completion.hidden = false;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setMessage("");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      submitButton.disabled = false;
      submitButton.innerHTML = 'Save password <span aria-hidden="true">→</span>';
    }
  });
});
