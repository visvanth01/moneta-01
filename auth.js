
"use strict";

const supabaseClient = window.supabaseClient;

let authMode = "login";
let dashboardLoaded = false;

const authForm = document.getElementById("authForm");
const authMessage = document.getElementById("authMessage");

function showAuthMessage(message, isError = false) {
  authMessage.textContent = message;
  authMessage.className = isError ? "auth-message error" : "auth-message";
}

function setAuthMode(mode) {
  authMode = mode;

  document.getElementById("authTitle").textContent =
    mode === "signup" ? "Create your account" : "Welcome back";

  document.getElementById("authDescription").textContent =
    mode === "signup"
      ? "Start building a more mindful relationship with money."
      : "Sign in to access your personal financial space.";

  document.getElementById("authSubmit").textContent =
    mode === "signup" ? "Create account" : "Sign in";

  document.getElementById("authSwitchText").textContent =
    mode === "signup"
      ? "Already have an account?"
      : "Don't have an account?";

  document.getElementById("authSwitchButton").textContent =
    mode === "signup" ? "Sign in" : "Create account";

  showAuthMessage("");
}

function openDashboard(user) {
  if (dashboardLoaded) return;

  dashboardLoaded = true;
  window.monetaUser = user;

  document.getElementById("authScreen").hidden = true;
  document.getElementById("appContent").hidden = false;
  document.getElementById("userEmail").textContent = user.email || "";

  const script = document.createElement("script");
  script.src = "script.js";
  script.onerror = () => {
    showAuthMessage("Could not load your dashboard. Please refresh.", true);
  };
  document.body.appendChild(script);
}

async function checkSession() {
  const { data, error } = await supabaseClient.auth.getSession();

  if (error) {
    showAuthMessage(error.message, true);
    return;
  }

  if (data.session) {
    openDashboard(data.session.user);
  }
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const submitButton = document.getElementById("authSubmit");

  submitButton.disabled = true;
  submitButton.textContent = "Please wait...";
  showAuthMessage("");

  try {
    if (authMode === "signup") {
      const { data, error } = await supabaseClient.auth.signUp({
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
        showAuthMessage("Account created! Please verify your email, then sign in.");
      }
    } else {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      openDashboard(data.user);
    }
  } catch (error) {
    showAuthMessage(error.message || "Something went wrong. Please try again.", true);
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
  const { error } = await supabaseClient.auth.signOut();

  if (error) {
    alert(error.message);
    return;
  }

  window.location.reload();
});

if (!supabaseClient) {
  showAuthMessage("Supabase is not configured. Please check your configuration.", true);
} else {
  checkSession();

  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" && session) {
      openDashboard(session.user);
    }
  });
}
