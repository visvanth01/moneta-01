
"use strict";

window.MonetaCloud = (() => {
  const client = window.supabaseClient;

  const LEGACY_KEY = "moneta_budget_planner_v2";
  const MIGRATION_KEY = "moneta_legacy_migration_owner_v1";
  const CACHE_PREFIX = "moneta_budget_planner_v2_";
  const MIGRATION_PREFIX = "moneta_migration_state_v1_";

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
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }

    throw new Error("Your browser cannot generate secure record IDs. Please use an updated browser.");
  }

  function readLocal(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key));

      return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : null;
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
      ? data.categories
      : [...defaults.categories];

    data.expenses = Array.isArray(data.expenses) ? data.expenses : [];
    data.savings = Array.isArray(data.savings) ? data.savings : [];
    data.goals = Array.isArray(data.goals) ? data.goals : [];
    data.activity = Array.isArray(data.activity) ? data.activity : [];

    if (
      !data.categoryBudgets ||
      typeof data.categoryBudgets !== "object" ||
      Array.isArray(data.categoryBudgets)
    ) {
      data.categoryBudgets = {};
    }

    // Normalize goal IDs first so savings transactions can reference them.
    const goalIdMap = new Map();

    data.goals.forEach(goal => {
      const oldId = goal.id;

      if (!isUUID(oldId)) {
        goal.id = newUUID();

        if (oldId) {
          goalIdMap.set(oldId, goal.id);
        }
      }
    });

    // Normalize IDs for the other collections.
    for (const collection of ["expenses", "savings", "activity"]) {
      data[collection].forEach(item => {
        if (!isUUID(item.id)) {
          item.id = newUUID();
        }
      });
    }

    // Only goal IDs are remapped here.
    data.savings.forEach(item => {
      if (item.goalId && goalIdMap.has(item.goalId)) {
        item.goalId = goalIdMap.get(item.goalId);
      }
    });

    return data;
  }

  function check(result, description) {
    if (result.error) {
      throw new Error(`${description}: ${result.error.message}`);
    }

    return result.data;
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
      transaction_type:
        item.type === "withdraw" ? "withdrawal" : "deposit",
      amount: Number(item.amount),
      transaction_date: item.date,
      note: item.note || ""
    }));
  }

  async function upsertRecords(table, records, description) {
    if (!records.length) return;

    check(
      await client.from(table).upsert(records, { onConflict: "id" }),
      description
    );
  }

  async function writeAll(data) {
    check(
      await client.from("user_settings")
        .upsert(settingsRecord(data), { onConflict: "user_id" }),
      "Saving settings failed"
    );

    await upsertRecords(
      "savings_goals",
      goalRecords(data),
      "Saving goals failed"
    );

    await upsertRecords(
      "expenses",
      expenseRecords(data),
      "Saving expenses failed"
    );

    await upsertRecords(
      "savings_transactions",
      savingsRecords(data),
      "Saving savings transactions failed"
    );
  }

  async function deleteRemovedRows(table, previous, current) {
    const currentIds = new Set(current.map(item => item.id));

    const removedIds = previous
      .filter(item => !currentIds.has(item.id))
      .map(item => item.id);

    if (!removedIds.length) return;

    check(
      await client.from(table)
        .delete()
        .eq("user_id", userId)
        .in("id", removedIds),
      `Deleting from ${table} failed`
    );
  }

  async function sync(data) {
    const current = clone(data);

    const previous = lastSynced || {
      expenses: [],
      goals: [],
      savings: []
    };

    // Upsert goals, expenses and savings before deleting removed records.
    // This also detaches savings transactions from goals that were deleted.
    check(
      await client.from("user_settings")
        .upsert(settingsRecord(current), { onConflict: "user_id" }),
      "Saving settings failed"
    );

    await upsertRecords(
      "savings_goals",
      goalRecords(current),
      "Saving goals failed"
    );

    await upsertRecords(
      "expenses",
      expenseRecords(current),
      "Saving expenses failed"
    );

    await upsertRecords(
      "savings_transactions",
      savingsRecords(current),
      "Saving savings transactions failed"
    );

    await deleteRemovedRows(
      "savings_transactions",
      previous.savings,
      current.savings
    );

    await deleteRemovedRows(
      "expenses",
      previous.expenses,
      current.expenses
    );

    await deleteRemovedRows(
      "savings_goals",
      previous.goals,
      current.goals
    );

    lastSynced = current;

    // Keep the signed-in user's local backup up to date.
    localStorage.setItem(cacheKey, JSON.stringify(current));
  }

  async function loadCloudData(defaults) {
    const tables = [
      "expenses",
      "savings_goals",
      "savings_transactions"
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

    const settingsResult = await client
      .from("user_settings")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    const settings = check(settingsResult, "Loading settings failed");

    const cloudHasData =
      Boolean(settings) ||
      tables.some(table => rows[table].length > 0);

    if (!cloudHasData) {
      return {
        hasData: false,
        data: null
      };
    }

    const localCache = readLocal(cacheKey);

    const data = {
      ...clone(defaults),

      categories: Array.isArray(settings?.categories)
        ? settings.categories
        : [...defaults.categories],

      overallBudget: Number(settings?.overall_budget || 0),

      savingsTarget: Number(settings?.monthly_savings_target || 0),

      categoryBudgets:
        settings?.category_budgets &&
        typeof settings.category_budgets === "object" &&
        !Array.isArray(settings.category_budgets)
          ? settings.category_budgets
          : {},

      expenses: rows.expenses.map(item => ({
        id: item.id,
        name: item.name,
        amount: Number(item.amount),
        category: item.category,
        payment: item.payment_method || "Other",
        date: item.expense_date,
        note: item.note || ""
      })),

      goals: rows.savings_goals.map(item => ({
        id: item.id,
        name: item.name,
        target: Number(item.target_amount),
        date: item.target_date || ""
      })),

      savings: rows.savings_transactions.map(item => ({
        id: item.id,
        amount: Number(item.amount),
        type: item.transaction_type === "withdrawal"
          ? "withdraw"
          : "deposit",
        date: item.transaction_date,
        note: item.note || "",
        goalId: item.goal_id
      })),

      // Undo history remains local to this user's browser.
      activity: Array.isArray(localCache?.activity)
        ? localCache.activity
        : []
    };

    return {
      hasData: true,
      data
    };
  }

  async function initialize(defaults) {
    if (!client) {
      throw new Error("Supabase client is missing.");
    }

    const user = window.monetaUser;

    if (!user?.id) {
      throw new Error("No signed-in user was found.");
    }

    userId = user.id;
    cacheKey = `${CACHE_PREFIX}${userId}`;

    const migrationStateKey = `${MIGRATION_PREFIX}${userId}`;

    const migrationState = localStorage.getItem(migrationStateKey);
    const migrationOwner = localStorage.getItem(MIGRATION_KEY);

    // Always check the cloud before deciding whether to migrate.
    const cloudResult = await loadCloudData(defaults);

    let data;

    const shouldMigrate =
      migrationState === "started" ||
      (!cloudResult.hasData && migrationState !== "completed");

    if (shouldMigrate) {
      let source = null;

      // The original legacy data may only be imported by its first owner.
      if (!migrationOwner || migrationOwner === userId) {
        source = readLocal(cacheKey) || readLocal(LEGACY_KEY);
      }

      data = normalizeData(source || defaults, defaults);

      // Save prepared IDs before uploading so retries use the same IDs.
      localStorage.setItem(cacheKey, JSON.stringify(data));
      localStorage.setItem(migrationStateKey, "started");

      await writeAll(data);

      if (!migrationOwner || migrationOwner === userId) {
        localStorage.setItem(MIGRATION_KEY, userId);
      }

      localStorage.setItem(migrationStateKey, "completed");
    } else if (cloudResult.hasData) {
      // Existing cloud data is authoritative.
      data = cloudResult.data;
    } else {
      // No cloud data and no legacy migration to perform.
      data = normalizeData(readLocal(cacheKey) || defaults, defaults);
      await writeAll(data);
    }

    data = normalizeData(data, defaults);

    lastSynced = clone(data);

    localStorage.setItem(cacheKey, JSON.stringify(data));

    return data;
  }

  function save(data) {
    if (!userId || !cacheKey) {
      return Promise.reject(
        new Error("Cloud is not initialized.")
      );
    }

    const snapshot = clone(data);

    // Queue writes so rapid changes do not overlap.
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
