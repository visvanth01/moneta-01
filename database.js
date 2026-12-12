
"use strict";

window.MonetaCloud = (() => {
  const client = window.supabaseClient;
  const LEGACY_KEY = "moneta_budget_planner_v2";
  const MIGRATION_KEY = "moneta_legacy_migration_owner_v1";

  let userId = null;
  let cacheKey = null;
  let lastSynced = null;
  let saveQueue = Promise.resolve();

  const clone = value => JSON.parse(JSON.stringify(value));

  function isUUID(value) {
    return typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  function newUUID() {
    return crypto.randomUUID();
  }

  function readLocal(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === "object" ? value : null;
    } catch {
      return null;
    }
  }

  function normalizeData(raw, defaults) {
    const data = {
      ...clone(defaults),
      ...(raw || {})
    };

    data.categories = Array.isArray(data.categories)
      ? data.categories : [...defaults.categories];

    data.expenses = Array.isArray(data.expenses) ? data.expenses : [];
    data.savings = Array.isArray(data.savings) ? data.savings : [];
    data.goals = Array.isArray(data.goals) ? data.goals : [];
    data.activity = Array.isArray(data.activity) ? data.activity : [];
    data.categoryBudgets = data.categoryBudgets || {};

    const idMap = new Map();

    for (const collection of ["expenses", "savings", "goals"]) {
      data[collection].forEach(item => {
        const oldId = item.id;

        if (!isUUID(oldId)) {
          item.id = newUUID();
          if (oldId) idMap.set(oldId, item.id);
        }
      });
    }

    data.savings.forEach(item => {
      if (item.goalId && idMap.has(item.goalId)) {
        item.goalId = idMap.get(item.goalId);
      }
    });

    return data;
  }

  function settingsRecord(data) {
    return {
      user_id: userId,
      overall_budget: Number(data.overallBudget || 0),
      monthly_savings_target: Number(data.savingsTarget || 0),
      currency: "INR",
      categories: data.categories,
      category_budgets: data.categoryBudgets
    };
  }

  function expenseRecords(data) {
    return data.expenses.map(item => ({
      id: item.id,
      user_id: userId,
      name: item.name,
      amount: Number(item.amount),
      category: item.category,
      payment_method: item.payment || "Other",
      expense_date: item.date,
      note: item.note || ""
    }));
  }

  function goalRecords(data) {
    return data.goals.map(item => ({
      id: item.id,
      user_id: userId,
      name: item.name,
      target_amount: Number(item.target),
      target_date: item.date || null
    }));
  }

  function savingsRecords(data) {
    const goalIds = new Set(data.goals.map(goal => goal.id));

    return data.savings.map(item => ({
      id: item.id,
      user_id: userId,
      goal_id: goalIds.has(item.goalId) ? item.goalId : null,
      transaction_type: item.type === "withdraw" ? "withdrawal" : "deposit",
      amount: Number(item.amount),
      transaction_date: item.date,
      note: item.note || ""
    }));
  }

  async function check(result, description) {
    if (result.error) {
      throw new Error(`${description}: ${result.error.message}`);
    }
    return result.data;
  }

  async function writeAll(data) {
    await check(
      await client.from("user_settings")
        .upsert(settingsRecord(data), { onConflict: "user_id" }),
      "Saving settings failed"
    );

    const expenses = expenseRecords(data);
    if (expenses.length) {
      await check(
        await client.from("expenses").upsert(expenses, { onConflict: "id" }),
        "Saving expenses failed"
      );
    }

    const goals = goalRecords(data);
    if (goals.length) {
      await check(
        await client.from("savings_goals").upsert(goals, { onConflict: "id" }),
        "Saving goals failed"
      );
    }

    const savings = savingsRecords(data);
    if (savings.length) {
      await check(
        await client.from("savings_transactions").upsert(savings, { onConflict: "id" }),
        "Saving savings transactions failed"
      );
    }
  }

  async function syncCollection(table, previous, current) {
    const currentIds = new Set(current.map(item => item.id));
    const removedIds = previous
      .filter(item => !currentIds.has(item.id))
      .map(item => item.id);

    if (removedIds.length) {
      await check(
        await client.from(table)
          .delete()
          .eq("user_id", userId)
          .in("id", removedIds),
        `Deleting from ${table} failed`
      );
    }
  }

  async function sync(data) {
    const current = clone(data);
    const previous = lastSynced || {
      expenses: [],
      goals: [],
      savings: []
    };

    await check(
      await client.from("user_settings")
        .upsert(settingsRecord(current), { onConflict: "user_id" }),
      "Saving settings failed"
    );

    await syncCollection("expenses", previous.expenses, current.expenses);
    await syncCollection("savings_goals", previous.goals, current.goals);
    await syncCollection("savings_transactions", previous.savings, current.savings);

    const expenses = expenseRecords(current);
    if (expenses.length) {
      await check(
        await client.from("expenses").upsert(expenses, { onConflict: "id" }),
        "Saving expenses failed"
      );
    }

    const goals = goalRecords(current);
    if (goals.length) {
      await check(
        await client.from("savings_goals").upsert(goals, { onConflict: "id" }),
        "Saving goals failed"
      );
    }

    const savings = savingsRecords(current);
    if (savings.length) {
      await check(
        await client.from("savings_transactions").upsert(savings, { onConflict: "id" }),
        "Saving savings transactions failed"
      );
    }

    lastSynced = current;
    localStorage.setItem(cacheKey, JSON.stringify(current));
  }

  async function initialize(defaults) {
    if (!client) throw new Error("Supabase client is missing.");

    const user = window.monetaUser;
    if (!user?.id) throw new Error("No signed-in user was found.");

    userId = user.id;
    cacheKey = `${LEGACY_KEY}_${userId}`;

    const tables = [
      "expenses",
      "budgets",
      "savings_goals",
      "savings_transactions",
      "activity_log"
    ];

    const results = await Promise.all(
      tables.map(table =>
        client.from(table).select("*").eq("user_id", userId)
      )
    );

    const rows = {};
    tables.forEach((table, index) => {
      rows[table] = check(results[index], `Loading ${table} failed`);
    });

    const resolved = {};
    for (const table of tables) {
      resolved[table] = await rows[table];
    }

    const settingsResult = await client.from("user_settings")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    const settings = await check(settingsResult, "Loading settings failed");

    const cloudHasData =
      Boolean(settings) ||
      tables.some(table => resolved[table].length > 0);

    let data;

    if (cloudHasData) {
      const localCache = readLocal(cacheKey);

      data = {
        ...clone(defaults),
        categories: settings?.categories || [...defaults.categories],
        overallBudget: Number(settings?.overall_budget || 0),
        savingsTarget: Number(settings?.monthly_savings_target || 0),
        categoryBudgets: settings?.category_budgets || {},
        expenses: resolved.expenses.map(item => ({
          id: item.id,
          name: item.name,
          amount: Number(item.amount),
          category: item.category,
          payment: item.payment_method || "Other",
          date: item.expense_date,
          note: item.note || ""
        })),
        goals: resolved.savings_goals.map(item => ({
          id: item.id,
          name: item.name,
          target: Number(item.target_amount),
          date: item.target_date || ""
        })),
        savings: resolved.savings_transactions.map(item => ({
          id: item.id,
          amount: Number(item.amount),
          type: item.transaction_type === "withdrawal" ? "withdraw" : "deposit",
          date: item.transaction_date,
          note: item.note || "",
          goalId: item.goal_id
        })),
        activity: localCache?.activity || []
      };
    } else {
      const migrationOwner = localStorage.getItem(MIGRATION_KEY);

      let source = null;

      if (!migrationOwner) {
        source = readLocal(LEGACY_KEY);
      } else if (migrationOwner === userId) {
        source = readLocal(cacheKey);
      }

      data = normalizeData(source || defaults, defaults);

      await writeAll(data);

      localStorage.setItem(MIGRATION_KEY, userId);
    }

    data = normalizeData(data, defaults);

    lastSynced = clone(data);
    localStorage.setItem(cacheKey, JSON.stringify(data));

    return data;
  }

  function save(data) {
    const snapshot = clone(data);

    if (!userId) {
      return Promise.reject(new Error("Cloud is not initialized."));
    }

    saveQueue = saveQueue.then(
      () => sync(snapshot),
      () => sync(snapshot)
    );

    return saveQueue;
  }

  return {
    initialize,
    save
  };
})();
