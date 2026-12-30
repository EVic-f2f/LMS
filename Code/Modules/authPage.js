document.addEventListener("DOMContentLoaded", async () => {

  const currentUser = Auth.getCurrentUser();
  const page = window.location.pathname.split("/").pop();
  const invitationParams = new URLSearchParams(window.location.hash.slice(1));
  const invitationCode = String(invitationParams.get("invite") || "").trim();
  const invitationEmail = String(invitationParams.get("email") || "").trim();
  const invitationName = String(invitationParams.get("name") || "").trim();
  const invitationRole = String(invitationParams.get("role") || "").trim().toLowerCase();
  const invitationUrl = (targetPage) => {
    const params = new URLSearchParams();
    if (invitationCode) params.set("invite", invitationCode);
    if (invitationEmail) params.set("email", invitationEmail);
    if (invitationName) params.set("name", invitationName);
    if (invitationRole) params.set("role", invitationRole);
    const hash = params.toString();
    return `${targetPage}${hash ? `#${hash}` : ""}`;
  };
  const invitationLandingPage = invitationRole === "student"
    ? "student-claim.html"
    : "join-school.html";
  const applyInvitationEmail = (form) => {
    if (!invitationEmail) return;
    form.email.value = invitationEmail;
    form.email.readOnly = true;
    const note = document.getElementById("invitation-email-note");
    if (note) note.hidden = false;
  };

  if (currentUser && (page === "sign-in.html" || page === "sign-up.html")) {
    if (invitationCode) window.location.replace(invitationUrl(invitationLandingPage));
    else if (typeof IntroVideo !== "undefined") IntroVideo.navigate("vic-home.html");
    else window.location.href = "vic-home.html";
    return;
  }

  if (page === "sign-in.html") {
    const form = document.getElementById("sign-in-form");
    const message = document.getElementById("sign-in-message");
    if (!form) return;
    applyInvitationEmail(form);
    if (invitationCode) {
      const createAccountLink = document.querySelector('.auth-switch a[href="sign-up.html"]');
      if (createAccountLink) {
        createAccountLink.href = invitationUrl(invitationRole === "student"
          ? "student-claim.html"
          : "sign-up.html");
      }
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      message.textContent = "";
      const email = form.email.value.trim();
      const password = form.password.value;
      const remember = form.remember.checked;

      try {
        const user = await Auth.login(email, password, remember);
        Auth.saveCurrentUser(user);
        if (invitationCode) window.location.replace(invitationUrl(invitationLandingPage));
        else if (typeof IntroVideo !== "undefined") IntroVideo.navigate("vic-home.html");
        else window.location.href = "vic-home.html";
      } catch (err) {
        message.textContent = err.message;
        message.style.color = "#c0392b";
      }
    });
  }

  if (page === "sign-up.html") {
    const form = document.getElementById("sign-up-form");
    const message = document.getElementById("sign-up-message");
    const statusSelect = document.getElementById("status");
    if (!form || !statusSelect) return;

    if (invitationCode && invitationName) form.name.value = invitationName;
    applyInvitationEmail(form);
    if (invitationCode) {
      const signInLink = document.querySelector('.auth-switch a[href="sign-in.html"]');
      if (signInLink) signInLink.href = invitationUrl("sign-in.html");
    }

    const allowedStatuses = Auth.getAllowedStatuses();
    statusSelect.innerHTML = allowedStatuses
      .map((status) => `<option value=\"${status}\">${status}</option>`)
      .join("");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      message.textContent = "";

      const profile = {
        name: form.name.value.trim(),
        email: form.email.value.trim(),
        password: form.password.value,
        confirmPassword: form.confirmPassword.value,
        status: form.status.value,
        preferences: {
          notifications: form.notifications.checked,
          autoLogin: form.remember.checked
        }
      };

      if (profile.password !== profile.confirmPassword) {
        message.textContent = "Passwords do not match.";
        message.style.color = "#c0392b";
        return;
      }

      try {
        const user = await Auth.registerUser(profile);

        Auth.saveCurrentUser(user);
        if (invitationCode) window.location.replace(invitationUrl(invitationLandingPage));
        else if (typeof IntroVideo !== "undefined") IntroVideo.navigate("vic-home.html");
        else window.location.href = "vic-home.html";
      } catch (err) {
        message.textContent = err.message;
        message.style.color = "#c0392b";
      }

    });
  }
});
