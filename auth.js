
"use strict";

const client = window.supabaseClient;

let authMode = "login";
let dashboardLoaded = false;

const authForm = document.getElementById("authForm");
const authMessage = document.getElementById("authMessage");
const submitButton = document.getElementById("authSubmit");

function showAuthMessage(message, isError = false) {
  if (!authMessage) return;

  authMessage.textContent = message;
  authMessage.className = isError
    ? "auth-message error"
    : "auth-message";
}

function setAuthMode(mode) {
  authMode = mode;

  document.getElementById("authTitle").textContent =
    mode === "signup" ? "Create your account" : "Welcome back";

  document.getElementById("authDescription").textContent =
    mode === "signup"
      ? "Start building a more mindful relationship with money."
      : "Sign in to access your personal financial space.";

  submitButton.textContent =
    mode === "signup" ? "Create account" : "Sign in";

  document.getElementById("authSwitchText").textContent =
    mode === "signup"
      ? "Already have an account?"
      : "Don't have an account?";

  document.getElementById("authSwitchButton").textContent =
    mode === "signup" ? "Sign in" : "Create account";

  document.getElementById("authPassword").value = "";
  showAuthMessage("");
}

function openDashboard(user) {
  if (dashboardLoaded || !user) return;

  dashboardLoaded = true;
  window.monetaUser = user;

  document.getElementById("authScreen").hidden = true;
  document.getElementById("appContent").hidden = false;
  document.getElementById("userEmail").textContent = user.email || "";

  const script = document.createElement("script");

  // Change this version whenever script.js is updated.
  script.src = "script.js?v=20261212-1";
  script.async = true;

  script.onerror = () => {
    dashboardLoaded = false;
    document.getElementById("appContent").hidden = true;
    document.getElementById("authScreen").hidden = false;

    showAuthMessage(
      "Could not load your dashboard. Please refresh.",
      true
    );
  };

  document.body.appendChild(script);
}

async function checkSession() {
  try {
    const { data, error } = await client.auth.getSession();

    if (error) throw error;

    if (data.session) {
      openDashboard(data.session.user);
    }
  } catch (error) {
    showAuthMessage(error.message, true);
  }
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!client) {
    showAuthMessage(
      "Supabase is not configured. Please check your configuration.",
      true
    );
    return;
  }

  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;

  submitButton.disabled = true;
  submitButton.textContent = "Please wait...";
  showAuthMessage("");

  try {
    if (authMode === "signup") {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin
        }
      });

      if (error) throw error;

      if (data.session) {
        openDashboard(data.session.user);
      } else {
        showAuthMessage(
          "Account created! Please verify your email, then sign in."
        );
      }
    } else {
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      openDashboard(data.user);
    }
  } catch (error) {
    showAuthMessage(
      error.message || "Something went wrong. Please try again.",
      true
    );
  } finally {
    submitButton.disabled = false;
    submitButton.textContent =
      authMode === "signup" ? "Create account" : "Sign in";
  }
});

document.getElementById("authSwitchButton").addEventListener("click", () => {
  setAuthMode(authMode === "login" ? "signup" : "login");
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    const { error } = await client.auth.signOut();

    if (error) throw error;

    window.location.reload();
  } catch (error) {
    alert(error.message);
  }
});

if (!client) {
  showAuthMessage(
    "Supabase is not configured. Please check your configuration.",
    true
  );
} else {
  checkSession();

  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" && session) {
      openDashboard(session.user);
    }
  });
}
