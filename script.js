
"use strict";

const STORAGE_KEY = "moneta_budget_planner_v2";
const MAX_HISTORY = 30;

const DEFAULT_CATEGORIES = [
  "Food", "Transport", "Shopping", "Bills",
  "Entertainment", "Health", "Other"
];

const $ = (id) => document.getElementById(id);
const money = (amount) => "₹" + Number(amount || 0).toLocaleString("en-IN", {
  maximumFractionDigits: 2
});

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const currentMonth = () => today().slice(0, 7);

function uid() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function freshData() {
  return {
    categories: [...DEFAULT_CATEGORIES],
    overallBudget: 0,
    categoryBudgets: {},
    expenses: [],
    savingsTarget: 0,
    savings: [],
    goals: [],
    activity: []
  };
}

// Never load the shared legacy key here.
// database.js handles the one-time migration after authentication.
function loadUserCache() {
  try {
    const key = `${STORAGE_KEY}_${window.monetaUser.id}`;
    const saved = JSON.parse(localStorage.getItem(key));

    if (!saved || typeof saved !== "object") return freshData();

    return {
      ...freshData(),
      ...saved,
      categories: Array.isArray(saved.categories) ? saved.categories : [...DEFAULT_CATEGORIES],
      categoryBudgets: saved.categoryBudgets && typeof saved.categoryBudgets === "object"
        ? saved.categoryBudgets : {},
      expenses: Array.isArray(saved.expenses) ? saved.expenses : [],
      savings: Array.isArray(saved.savings) ? saved.savings : [],
      goals: Array.isArray(saved.goals) ? saved.goals : [],
      activity: Array.isArray(saved.activity) ? saved.activity : []
    };
  } catch {
    return freshData();
  }
}

let data = freshData();
let selectedMonth = currentMonth();
let toastTimer;
let cloudReady = false;
let lastQueuedData = "";

function saveData() {
  const serialized = JSON.stringify(data);

  // Save only to this signed-in user's local cache.
  if (window.monetaUser?.id) {
    const localKey = `${STORAGE_KEY}_${window.monetaUser.id}`;
    localStorage.setItem(localKey, serialized);
  }

  // Do not sync until cloud initialization succeeds.
  if (!cloudReady || !window.MonetaCloud) return;

  if (serialized === lastQueuedData) return;

  lastQueuedData = serialized;

  window.MonetaCloud.save(data).catch(error => {
    console.error("Moneta cloud save failed:", error);
    lastQueuedData = "";
    showToast("Cloud save failed. Your local data is safe. Try again later.");
  });
}

function monthData(key) {
  return data.expenses.filter(item => item.date?.slice(0, 7) === key);
}

function monthSavings(key) {
  return data.savings.filter(item => item.date?.slice(0, 7) === key);
}

function totalSpent(key = selectedMonth) {
  return monthData(key).reduce((sum, item) => sum + Number(item.amount), 0);
}

function totalSaved(key = selectedMonth) {
  return monthSavings(key).reduce((sum, item) => {
    return sum + (item.type === "deposit" ? Number(item.amount) : -Number(item.amount));
  }, 0);
}

function goalSaved(goalId) {
  return data.savings
    .filter(item => item.goalId === goalId)
    .reduce((sum, item) => sum + (item.type === "deposit" ? Number(item.amount) : -Number(item.amount)), 0);
}

function snapshot() {
  const copy = JSON.parse(JSON.stringify(data));
  copy.activity = [];
  return copy;
}

function performChange(label, callback) {
  const before = snapshot();
  callback();

  data.activity.unshift({
    id: uid(),
    label,
    date: new Date().toISOString(),
    before
  });

  data.activity = data.activity.slice(0, MAX_HISTORY);
  saveData();
  render();
  showToast(label);
}

function undoLast() {
  const last = data.activity[0];
  if (!last) return;

  const confirmed = confirm(`Undo "${last.label}"?`);
  if (!confirmed) return;

  const history = data.activity.slice(1);
  data = { ...last.before, activity: history };
  saveData();
  render();
  showToast("Last action undone");
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}

function formatDate(date) {
  if (!date) return "";
  return new Date(date + "T00:00:00").toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric"
  });
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  })[char]);
}

function setPage(page) {
  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle("active", section.id === page);
  });

  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.page === page);
  });

  const titles = {
    dashboard: "Good things start with a plan.",
    transactions: "Your money, in motion.",
    budgets: "Make a plan that works.",
    savings: "Dream a little. Save a little."
  };

  $("pageTitle").textContent = titles[page] || "Moneta";
  render();
}

function populateMonthSelect() {
  const select = $("monthSelect");
  const months = new Set([currentMonth(), selectedMonth]);

  data.expenses.forEach(item => {
    if (item.date) months.add(item.date.slice(0, 7));
  });

  data.savings.forEach(item => {
    if (item.date) months.add(item.date.slice(0, 7));
  });

  const sorted = [...months].sort().reverse();

  select.innerHTML = sorted.map(month => {
    const label = new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", {
      month: "long", year: "numeric"
    });
    return `<option value="${month}">${label}</option>`;
  }).join("");

  select.value = selectedMonth;
}

function render() {
  populateMonthSelect();
  renderDashboard();
  renderTransactions();
  renderBudgets();
  renderSavings();
  $("undoBtn").disabled = !data.activity.length;
  saveData();
}

function renderDashboard() {
  const spent = totalSpent();
  const budget = Number(data.overallBudget || 0);
  const remaining = budget - spent;
  const percent = budget > 0 ? Math.round(spent / budget * 100) : 0;

  $("totalBudget").textContent = money(budget);
  $("totalSpent").textContent = money(spent);
  $("remaining").textContent = money(remaining);
  $("remaining").style.color = remaining < 0 ? "var(--red)" : "";
  $("totalSavings").textContent = money(totalSaved());
  $("budgetPercent").textContent = percent + "%";
  $("budgetProgressText").textContent = `${money(spent)} of ${money(budget)} spent`;
  $("overallProgress").style.width = Math.min(percent, 100) + "%";
  $("overallProgress").style.background = percent > 100 ? "var(--red)" : "var(--terracotta)";

  const categories = data.categories;

  $("categoryProgress").innerHTML = categories.map(category => {
    const spentInCategory = monthData().filter(item => item.category === category)
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const limit = Number(data.categoryBudgets[category] || 0);
    const ratio = limit > 0 ? Math.min(spentInCategory / limit * 100, 100) : 0;

    return `
      <div class="category-row">
        <div class="category-meta">
          <strong>${escapeHTML(category)}</strong>
          <span>${money(spentInCategory)} / ${limit ? money(limit) : "No limit"}</span>
        </div>
        <div class="mini-track"><div class="mini-fill" style="width:${ratio}%;${limit && spentInCategory > limit ? "background:var(--red)" : ""}"></div></div>
      </div>`;
  }).join("");

  const payments = ["UPI", "Cash", "Card", "Other"];

  $("paymentBreakdown").innerHTML = payments.map(method => {
    const amount = monthData()
      .filter(item => item.payment === method)
      .reduce((sum, item) => sum + Number(item.amount), 0);

    return `<div class="payment-row"><strong>${method}</strong><span>${money(amount)}</span></div>`;
  }).join("");

  const recent = [...monthData()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);

  $("recentTransactions").innerHTML = transactionHTML(recent, false);
}

function transactionHTML(items, actions = true) {
  if (!items.length) {
    return `<div class="empty-state">Nothing here yet. Add your first expense to get started.</div>`;
  }

  return `<div class="transaction-list">${items.map(item => `
    <div class="transaction">
      <div class="transaction-icon">↗</div>
      <div class="transaction-info">
        <strong>${escapeHTML(item.name)}</strong>
        <small>${escapeHTML(item.category)} · ${formatDate(item.date)} · ${escapeHTML(item.payment || "Other")}</small>
      </div>
      <div class="transaction-amount">− ${money(item.amount)}</div>
      ${actions ? `<div class="transaction-actions">
        <button class="icon-btn" title="Edit" data-edit-expense="${item.id}">✎</button>
        <button class="icon-btn" title="Delete" data-delete-expense="${item.id}">×</button>
      </div>` : ""}
    </div>`).join("")}</div>`;
}

function renderTransactions() {
  const filter = $("categoryFilter").value || "all";

  $("categoryFilter").innerHTML = `<option value="all">All categories</option>` +
    data.categories.map(category =>
      `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`
    ).join("");

  $("categoryFilter").value = data.categories.includes(filter) ? filter : "all";

  const chosen = $("categoryFilter").value;

  const items = monthData()
    .filter(item => chosen === "all" || item.category === chosen)
    .sort((a, b) => b.date.localeCompare(a.date));

  $("allTransactions").innerHTML = transactionHTML(items, true);
}

function renderBudgets() {
  $("budgetDisplay").textContent = money(data.overallBudget);

  $("budgetEditor").innerHTML = data.categories.map(category => `
    <div class="budget-edit-row">
      <strong>${escapeHTML(category)}</strong>
      <input type="number" min="0" step="1" placeholder="No limit"
        value="${Number(data.categoryBudgets[category] || 0) || ""}"
        data-category-budget="${escapeHTML(category)}">
      <button class="icon-btn" title="Remove category" data-remove-category="${escapeHTML(category)}">×</button>
    </div>`).join("");
}

function renderSavings() {
  const saved = totalSaved();

  const goalTotal = data.goals.reduce(
    (sum, goal) => sum + Math.max(0, goalSaved(goal.id)), 0
  );

  $("savingsThisMonth").textContent = money(saved);
  $("savingsTarget").textContent = money(data.savingsTarget);
  $("goalTotal").textContent = money(goalTotal);

  $("goalsList").innerHTML = data.goals.length ? data.goals.map(goal => {
    const amount = Math.max(0, goalSaved(goal.id));
    const target = Number(goal.target || 0);
    const percent = target > 0 ? Math.min(amount / target * 100, 100) : 0;

    return `
      <article class="goal-card">
        <p class="eyebrow">SAVINGS GOAL</p>
        <h3>${escapeHTML(goal.name)}</h3>
        <div class="goal-amount">${money(amount)} <small>of ${money(target)}</small></div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
        <small>${target ? Math.round(percent) + "% completed" : "No target set"}${goal.date ? " · Target " + formatDate(goal.date) : ""}</small>
        <div class="goal-actions">
          <button class="secondary-btn" data-goal-deposit="${goal.id}">＋ Add</button>
          <button class="secondary-btn" data-goal-withdraw="${goal.id}">− Withdraw</button>
          <button class="icon-btn" data-edit-goal="${goal.id}">Edit</button>
          <button class="icon-btn" data-delete-goal="${goal.id}">Delete</button>
        </div>
      </article>`;
  }).join("") : `
    <div class="empty-state">No savings goals yet. Create one for something you're looking forward to.</div>`;

  const activities = monthSavings(selectedMonth)
    .sort((a, b) => b.date.localeCompare(a.date));

  $("savingsActivity").innerHTML = activities.length ? activities.map(item => `
    <div class="transaction">
      <div class="transaction-icon">${item.type === "deposit" ? "＋" : "−"}</div>
      <div class="transaction-info">
        <strong>${escapeHTML(item.note || (item.type === "deposit" ? "Savings deposit" : "Savings withdrawal"))}</strong>
        <small>${formatDate(item.date)}${item.goalId ? " · " + escapeHTML(data.goals.find(g => g.id === item.goalId)?.name || "Goal") : ""}</small>
      </div>
      <div class="transaction-amount" style="color:${item.type === "deposit" ? "var(--green)" : "var(--red)"}">
        ${item.type === "deposit" ? "+" : "−"} ${money(item.amount)}
      </div>
    </div>`).join("") : `
    <div class="empty-state">Your savings activity will appear here.</div>`;
}

function openExpenseModal(item = null) {
  $("expenseForm").reset();
  $("expenseId").value = item?.id || "";
  $("modalTitle").textContent = item ? "Edit expense" : "Add expense";
  $("expenseName").value = item?.name || "";
  $("expenseAmount").value = item?.amount || "";
  $("expensePayment").value = item?.payment || "UPI";
  $("expenseDate").value = item?.date || today();
  $("expenseNote").value = item?.note || "";

  $("expenseCategory").innerHTML = data.categories.map(category =>
    `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`
  ).join("");

  $("expenseCategory").value = item?.category || data.categories[0];

  $("modalBackdrop").classList.add("show");
  $("expenseName").focus();
}

function closeModal() {
  $("modalBackdrop").classList.remove("show");
}

$("expenseForm").addEventListener("submit", event => {
  event.preventDefault();

  const id = $("expenseId").value;
  const amount = Number($("expenseAmount").value);

  if (!Number.isFinite(amount) || amount <= 0) {
    alert("Please enter a valid amount.");
    return;
  }

  const item = {
    id: id || uid(),
    name: $("expenseName").value.trim(),
    amount,
    category: $("expenseCategory").value,
    payment: $("expensePayment").value,
    date: $("expenseDate").value,
    note: $("expenseNote").value.trim()
  };

  if (!item.name || !item.date) return;

  const key = item.date.slice(0, 7);

  performChange(id ? "Expense updated" : "Expense added", () => {
    const index = data.expenses.findIndex(expense => expense.id === id);

    if (index >= 0) data.expenses[index] = item;
    else data.expenses.push(item);
  });

  selectedMonth = key;
  closeModal();
  render();
});

function editExpense(id) {
  const item = data.expenses.find(expense => expense.id === id);
  if (item) openExpenseModal(item);
}

function deleteExpense(id) {
  const item = data.expenses.find(expense => expense.id === id);
  if (!item || !confirm(`Delete "${item.name}"?`)) return;

  performChange("Expense deleted", () => {
    data.expenses = data.expenses.filter(expense => expense.id !== id);
  });
}

function editOverallBudget() {
  const value = prompt("Enter your monthly budget in ₹:", data.overallBudget || "");
  if (value === null) return;

  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return alert("Enter a valid budget.");

  performChange("Monthly budget updated", () => data.overallBudget = amount);
}

function addCategory() {
  const name = prompt("Enter a new category name:");
  if (!name) return;

  const clean = name.trim();
  if (!clean) return;

  if (data.categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
    return alert("That category already exists.");
  }

  performChange("Category added", () => {
    data.categories.push(clean);
  });
}

function removeCategory(name) {
  const used = data.expenses.some(item => item.category === name);

  const message = used
    ? `"${name}" is used by existing expenses. Remove it anyway? Those expenses will be moved to Other.`
    : `Remove "${name}"?`;

  if (!confirm(message)) return;

  performChange("Category removed", () => {
    data.categories = data.categories.filter(c => c !== name);

    if (!data.categories.includes("Other")) data.categories.push("Other");

    data.expenses.forEach(item => {
      if (item.category === name) item.category = "Other";
    });

    delete data.categoryBudgets[name];
  });
}

function setCategoryBudget(input) {
  const category = input.dataset.categoryBudget;
  const amount = Number(input.value || 0);

  if (!Number.isFinite(amount) || amount < 0) {
    return alert("Enter a valid limit.");
  }

  performChange("Category budget updated", () => {
    data.categoryBudgets[category] = amount;
  });
}

function setSavingsTarget() {
  const value = prompt(
    "How much would you like to save each month? (₹)",
    data.savingsTarget || ""
  );

  if (value === null) return;

  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return alert("Enter a valid amount.");

  performChange("Savings target updated", () => data.savingsTarget = amount);
}

function createGoal(existing = null) {
  const name = prompt("What are you saving for?", existing?.name || "");
  if (name === null || !name.trim()) return;

  const targetText = prompt(
    "What is your target amount in ₹?",
    existing?.target || ""
  );

  if (targetText === null) return;

  const target = Number(targetText);
  if (!Number.isFinite(target) || target <= 0) {
    return alert("Enter a valid target amount.");
  }

  const date = prompt("Target date (YYYY-MM-DD), optional:", existing?.date || "");
  if (date === null) return;

  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return alert("Use YYYY-MM-DD for the date.");
  }

  performChange(existing ? "Savings goal updated" : "Savings goal created", () => {
    if (existing) {
      const goal = data.goals.find(g => g.id === existing.id);
      if (goal) Object.assign(goal, { name: name.trim(), target, date });
    } else {
      data.goals.push({ id: uid(), name: name.trim(), target, date });
    }
  });
}

function deleteGoal(id) {
  const goal = data.goals.find(g => g.id === id);

  if (!goal || !confirm(
    `Delete the "${goal.name}" goal? Its contribution history will remain in your savings activity.`
  )) return;

  performChange("Savings goal deleted", () => {
    data.goals = data.goals.filter(g => g.id !== id);
  });
}

function savingsTransaction(type, goalId = null) {
  const amountText = prompt(
    `Enter amount to ${type === "deposit" ? "add" : "withdraw"} (₹):`
  );

  if (amountText === null) return;

  const amount = Number(amountText);
  if (!Number.isFinite(amount) || amount <= 0) {
    return alert("Enter a valid amount.");
  }

  if (type === "withdraw") {
    const available = goalId ? goalSaved(goalId) : totalSaved();

    if (amount > available) {
      return alert("You cannot withdraw more than the available savings.");
    }
  }

  const note = prompt(
    "Add a note (optional):",
    type === "deposit" ? "Savings deposit" : "Savings withdrawal"
  );

  if (note === null) return;

  performChange(type === "deposit" ? "Savings added" : "Savings withdrawn", () => {
    data.savings.push({
      id: uid(),
      amount,
      type,
      date: today(),
      note: note.trim(),
      goalId
    });
  });
}

function exportCSV() {
  const items = monthData();

  if (!items.length) return showToast("No transactions to export.");

  const rows = [
    ["Date", "Name", "Category", "Payment method", "Amount", "Note"],
    ...items.map(item => [
      item.date, item.name, item.category, item.payment, item.amount, item.note || ""
    ])
  ];

  const csv = rows.map(row => row.map(value =>
    `"${String(value).replace(/"/g, '""')}"`
  ).join(",")).join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `moneta-transactions-${selectedMonth}.csv`;
  link.click();

  URL.revokeObjectURL(url);
  showToast("CSV exported");
}

// Navigation
document.querySelectorAll(".nav-item").forEach(button => {
  button.addEventListener("click", () => setPage(button.dataset.page));
});

document.querySelectorAll("[data-goto]").forEach(button => {
  button.addEventListener("click", () => setPage(button.dataset.goto));
});

// Main buttons
$("addExpenseBtn").addEventListener("click", () => openExpenseModal());
$("addExpenseBtn2").addEventListener("click", () => openExpenseModal());
$("undoBtn").addEventListener("click", undoLast);
$("editBudgetBtn").addEventListener("click", editOverallBudget);
$("addCategoryBtn").addEventListener("click", addCategory);
$("editSavingsTarget").addEventListener("click", setSavingsTarget);
$("addGoalBtn").addEventListener("click", () => createGoal());
$("addSavingsBtn").addEventListener("click", () => savingsTransaction("deposit"));
$("withdrawSavingsBtn").addEventListener("click", () => savingsTransaction("withdraw"));
$("exportBtn").addEventListener("click", exportCSV);

// Modal controls
$("closeModal").addEventListener("click", closeModal);
$("cancelModal").addEventListener("click", closeModal);

$("modalBackdrop").addEventListener("click", event => {
  if (event.target === $("modalBackdrop")) closeModal();
});

// Month and filters
$("monthSelect").addEventListener("change", event => {
  selectedMonth = event.target.value;
  render();
});

$("categoryFilter").addEventListener("change", renderTransactions);

// Dynamic action buttons
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;

  if (button.dataset.editExpense) editExpense(button.dataset.editExpense);
  if (button.dataset.deleteExpense) deleteExpense(button.dataset.deleteExpense);
  if (button.dataset.removeCategory) removeCategory(button.dataset.removeCategory);

  if (button.dataset.editGoal) {
    const goal = data.goals.find(g => g.id === button.dataset.editGoal);
    if (goal) createGoal(goal);
  }

  if (button.dataset.deleteGoal) deleteGoal(button.dataset.deleteGoal);

  if (button.dataset.goalDeposit) {
    savingsTransaction("deposit", button.dataset.goalDeposit);
  }

  if (button.dataset.goalWithdraw) {
    savingsTransaction("withdraw", button.dataset.goalWithdraw);
  }
});

// Save category budgets when edited
$("budgetEditor").addEventListener("change", event => {
  if (event.target.matches("[data-category-budget]")) {
    setCategoryBudget(event.target);
  }
});

// Initialize only after the authenticated user's cloud data is loaded.
async function startMoneta() {
  try {
    if (!window.MonetaCloud) {
      throw new Error("Moneta cloud database module is missing.");
    }

    data = await window.MonetaCloud.initialize(freshData());

    cloudReady = true;
    lastQueuedData = JSON.stringify(data);

    render();
  } catch (error) {
    console.error("Moneta startup failed:", error);

    // If the cloud is unavailable, use only this user's local cache.
    data = loadUserCache();
    cloudReady = false;

    render();
    showToast("Cloud connection unavailable. Changes are saved on this device only.");
  }
}

startMoneta();
