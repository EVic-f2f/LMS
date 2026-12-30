document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const invitationCode = String(params.get("invite") || "").trim();
  const invitationEmail = String(params.get("email") || "").trim().toLowerCase();
  const invitationName = String(params.get("name") || "").trim();
  const verifyStep = document.getElementById("student-claim-verify-step");
  const verifyForm = document.getElementById("student-claim-verify-form");
  const verifyButton = document.getElementById("student-claim-verify");
  const profileStep = document.getElementById("student-claim-profile-step");
  const profileForm = document.getElementById("student-claim-profile-form");
  const displayNameInput = document.getElementById("student-claim-display-name");
  const codeInput = document.getElementById("student-claim-code");
  const passwords = document.getElementById("student-claim-passwords");
  const passwordInput = document.getElementById("student-claim-password");
  const confirmPasswordInput = document.getElementById("student-claim-confirm-password");
  const submitButton = document.getElementById("student-claim-submit");
  const message = document.getElementById("student-claim-message");
  const schoolName = document.getElementById("student-claim-school-name");
  const invitedName = document.getElementById("student-claim-invited-name");
  const invitedEmail = document.getElementById("student-claim-invited-email");
  const verifiedSchool = document.getElementById("student-claim-verified-school");
  const cardCopy = document.getElementById("student-claim-card-copy");
  const signIn = document.getElementById("student-claim-sign-in");
  const switchAccount = document.getElementById("student-claim-switch-account");
  const completion = document.getElementById("student-claim-complete");
  const completionCopy = document.getElementById("student-claim-complete-copy");
  const consent = document.getElementById("student-claim-consent");
  const sessionKey = Auth.SESSION_KEY;
  const signInParams = new URLSearchParams({
    invite: invitationCode,
    email: invitationEmail,
    role: "student"
  });
  let verifiedInvitation = null;
  let currentUser = Auth.getCurrentUser();

  if (currentUser && !localStorage.getItem(sessionKey)) {
    Auth.clearCurrentUser();
    currentUser = null;
  }

  function setMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("is-error", isError);
    message.classList.toggle("is-success", Boolean(text) && !isError);
  }

  function showSignedInState(user) {
    currentUser = user;
    passwords.hidden = true;
    passwordInput.required = false;
    confirmPasswordInput.required = false;
    signIn.hidden = true;
    submitButton.innerHTML = 'Save details &amp; join school <span aria-hidden="true">→</span>';
  }

  function failInvitation(text) {
    verifyForm.hidden = true;
    profileStep.hidden = true;
    setMessage(text, true);
    schoolName.textContent = "Invitation needs attention";
  }

  switchAccount.addEventListener("click", () => Auth.signOut());

  if (params.get("role") && params.get("role").toLowerCase() !== "student") {
    failInvitation("This link is not a student invitation.");
    return;
  }
  if (!invitationEmail) {
    failInvitation("Open the student invitation link from your school to continue.");
    return;
  }
  if (currentUser
    && String(currentUser.email || "").trim().toLowerCase() !== invitationEmail) {
    failInvitation("This browser is signed in with a different email. Sign out to switch to the invited account.");
    signIn.hidden = true;
    switchAccount.hidden = false;
    return;
  }

  invitedName.textContent = invitationName || "Your school’s roster name";
  invitedEmail.textContent = invitationEmail;
  codeInput.value = invitationCode;
  signIn.querySelector("a").href = `sign-in.html#${signInParams.toString()}`;
  if (currentUser) showSignedInState(currentUser);

  verifyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage("");
    if (!verifyForm.reportValidity()) return;

    verifyButton.disabled = true;
    verifyButton.textContent = "Verifying invitation…";
    try {
      const response = await fetch("/api/schools/verify-student-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: invitationEmail,
          claimCode: codeInput.value.trim()
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not verify the student invitation.");
      }
      if (!result.verified || result.accountRole !== "student") {
        throw new Error("That code does not match an active student invitation for this email.");
      }

      verifiedInvitation = result;
      invitedName.textContent = result.fullName;
      invitedEmail.textContent = result.email;
      schoolName.textContent = result.schoolName;
      verifiedSchool.textContent = result.schoolName;
      displayNameInput.value = currentUser?.name || result.fullName;
      verifyStep.hidden = true;
      profileStep.hidden = false;
      cardCopy.textContent = "Your invitation is verified. Finish your account details to join.";
      setMessage("");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      verifyButton.disabled = false;
      verifyButton.innerHTML = 'Verify invitation <span aria-hidden="true">→</span>';
    }
  });

  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage("");
    if (!profileForm.reportValidity()) return;
    if (!verifiedInvitation) {
      failInvitation("Verify your school invitation before continuing.");
      return;
    }
    if (!currentUser && passwordInput.value !== confirmPasswordInput.value) {
      setMessage("Passwords do not match.", true);
      confirmPasswordInput.focus();
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = currentUser ? "Joining your school…" : "Creating account…";
    try {
      if (!currentUser) {
        currentUser = await Auth.registerUser({
          name: displayNameInput.value.trim(),
          email: verifiedInvitation.email,
          password: passwordInput.value,
          confirmPassword: confirmPasswordInput.value,
          status: "Student",
          preferences: { autoLogin: true, notifications: false }
        });
        showSignedInState(currentUser);
      }

      const token = localStorage.getItem(sessionKey);
      const response = await fetch("/api/schools/request-join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          schoolId: verifiedInvitation.schoolId,
          schoolConfirmed: true,
          claimCode: codeInput.value.trim(),
          preferredName: displayNameInput.value.trim(),
          phone: document.getElementById("student-claim-phone").value.trim(),
          termsAccepted: true,
          privacyAccepted: true
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not claim the student invitation.");
      }

      currentUser.school_id = result.school_id || currentUser.school_id;
      Auth.saveCurrentUser(currentUser);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      profileStep.hidden = true;
      signIn.hidden = true;
      completionCopy.textContent = `You joined ${verifiedInvitation.schoolName}. Your school student ID is ${result.studentId}.`;
      completion.hidden = false;
      setMessage("");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      submitButton.disabled = false;
      if (!completion.hidden) return;
      submitButton.innerHTML = currentUser
        ? 'Save details &amp; join school <span aria-hidden="true">→</span>'
        : 'Create account &amp; join school <span aria-hidden="true">→</span>';
    }
  });
});
