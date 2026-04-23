// ── Types & Interfaces ────────────────────────────────────────────────

/** Supported cost time windows for reporting */
export type CostWindow = 'hour' | 'day' | 'week' | 'month' | 'custom';

/** A single cost entry representing one API/LLM call */
export interface CostEntry {
  /** Unique entry id (auto-generated if omitted) */
  id: string;
  /** Project or service identifier */
  project: string;
  /** Model or provider name (e.g. "gpt-4", "claude-3") */
  model: string;
  /** Number of prompt/input tokens */
  inputTokens: number;
  /** Number of completion/output tokens */
  outputTokens: number;
  /** Cost in USD for this entry (computed or explicit) */
  cost: number;
  /** ISO-8601 timestamp */
  timestamp: string;
  /** Optional metadata for custom tags */
  metadata?: Record<string, string>;
}

/** Pricing configuration per model */
export interface ModelPricing {
  /** Cost per 1K input tokens in USD */
  inputPer1K: number;
  /** Cost per 1K output tokens in USD */
  outputPer1K: number;
}

/** Budget rule that triggers when exceeded */
export interface BudgetRule {
  /** Unique rule name */
  name: string;
  /** Which project to track (use "*" for all) */
  project: string;
  /** Maximum allowed spend in USD */
  limit: number;
  /** Rolling time window */
  window: CostWindow;
  /** Optional custom window duration in ms (when window='custom') */
  windowMs?: number;
}

/** Event emitted when a budget is breached */
export interface BudgetAlert {
  /** The rule that was violated */
  rule: BudgetRule;
  /** Total spend in the window */
  totalSpend: number;
  /** Percentage of budget used (>= 100 means breached) */
  percentUsed: number;
  /** Entries contributing to the spend */
  entries: CostEntry[];
}

/** Listener function for budget alerts */
export type BudgetAlertListener = (alert: BudgetAlert) => void;

/** Aggregated cost report */
export interface CostReport {
  /** Project name (or "*" for all) */
  project: string;
  /** Time window type */
  window: CostWindow;
  /** Window start ISO timestamp */
  from: string;
  /** Window end ISO timestamp */
  to: string;
  /** Total cost in USD */
  totalCost: number;
  /** Total input tokens */
  totalInputTokens: number;
  /** Total output tokens */
  totalOutputTokens: number;
  /** Number of entries */
  entryCount: number;
  /** Per-model breakdown */
  byModel: Record<string, { cost: number; inputTokens: number; outputTokens: number; calls: number }>;
}

/** Options for the CostLedger constructor */
export interface CostLedgerOptions {
  /** Model pricing table */
  pricing?: Record<string, ModelPricing>;
  /** Budget rules to enforce */
  budgets?: BudgetRule[];
}

// ── Helpers ──────────────────────────────────────────────────────────

function generateId(): string {
  return `entry_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function getWindowStart(now: Date, window: CostWindow, windowMs?: number): Date {
  switch (window) {
    case 'hour': {
      const d = new Date(now);
      d.setMinutes(0, 0, 0);
      return d;
    }
    case 'day': {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    case 'week': {
      const d = new Date(now);
      const day = d.getDay();
      d.setDate(d.getDate() - day);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    case 'month': {
      return new Date(now.getFullYear(), now.getMonth(), 1);
    }
    case 'custom': {
      const ms = windowMs ?? 24 * 60 * 60 * 1000;
      return new Date(now.getTime() - ms);
    }
  }
}

function computeCost(
  inputTokens: number,
  outputTokens: number,
  model: string,
  pricing: Record<string, ModelPricing>,
): number {
  const p = pricing[model];
  if (!p) return 0;
  return (inputTokens / 1000) * p.inputPer1K + (outputTokens / 1000) * p.outputPer1K;
}

// ── CostLedger ───────────────────────────────────────────────────────

/**
 * Main class — a lightweight, in-memory cost ledger for tracking
 * API/LLM token usage and enforcing budgets.
 */
export class CostLedger {
  private entries: CostEntry[] = [];
  private pricing: Record<string, ModelPricing>;
  private budgets: BudgetRule[];
  private listeners: BudgetAlertListener[] = [];

  constructor(options: CostLedgerOptions = {}) {
    this.pricing = options.pricing ?? {};
    this.budgets = options.budgets ?? [];
  }

  // ── Pricing ──────────────────────────────────────

  /** Register or update pricing for a model */
  setPricing(model: string, pricing: ModelPricing): void {
    this.pricing[model] = pricing;
  }

  /** Get current pricing for a model */
  getPricing(model: string): ModelPricing | undefined {
    return this.pricing[model];
  }

  // ── Entries ──────────────────────────────────────

  /**
   * Record a new cost entry. If `cost` is not provided, it will be
   * computed from token counts and the pricing table.
   */
  add(entry: Omit<CostEntry, 'id' | 'cost'> & { id?: string; cost?: number }): CostEntry {
    const cost =
      entry.cost ?? computeCost(entry.inputTokens, entry.outputTokens, entry.model, this.pricing);

    const full: CostEntry = {
      id: entry.id ?? generateId(),
      project: entry.project,
      model: entry.model,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cost,
      timestamp: entry.timestamp,
      metadata: entry.metadata,
    };

    this.entries.push(full);
    this.checkBudgets(full);
    return full;
  }

  /** Get all entries, optionally filtered by project */
  getEntries(project?: string): CostEntry[] {
    if (project) {
      return this.entries.filter((e) => e.project === project);
    }
    return [...this.entries];
  }

  /** Remove an entry by id */
  remove(id: string): boolean {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.entries.splice(idx, 1);
    return true;
  }

  /** Clear all entries */
  clear(): void {
    this.entries = [];
  }

  // ── Reporting ────────────────────────────────────

  /**
   * Generate a cost report for a given time window.
   * If `project` is "*" or omitted, reports across all projects.
   */
  report(project = '*', window: CostWindow = 'month', windowMs?: number): CostReport {
    const now = new Date();
    const from = getWindowStart(now, window, windowMs);
    const to = now.toISOString();

    let filtered = this.entries.filter(
      (e) => new Date(e.timestamp) >= from && new Date(e.timestamp) <= now,
    );

    if (project !== '*') {
      filtered = filtered.filter((e) => e.project === project);
    }

    let totalCost = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    const byModel: CostReport['byModel'] = {};

    for (const e of filtered) {
      totalCost += e.cost;
      totalInputTokens += e.inputTokens;
      totalOutputTokens += e.outputTokens;

      if (!byModel[e.model]) {
        byModel[e.model] = { cost: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
      }
      byModel[e.model].cost += e.cost;
      byModel[e.model].inputTokens += e.inputTokens;
      byModel[e.model].outputTokens += e.outputTokens;
      byModel[e.model].calls += 1;
    }

    return {
      project,
      window,
      from: from.toISOString(),
      to,
      totalCost,
      totalInputTokens,
      totalOutputTokens,
      entryCount: filtered.length,
      byModel,
    };
  }

  // ── Budgets ──────────────────────────────────────

  /** Add a budget rule */
  addBudget(rule: BudgetRule): void {
    this.budgets.push(rule);
  }

  /** Remove a budget rule by name */
  removeBudget(name: string): boolean {
    const idx = this.budgets.findIndex((b) => b.name === name);
    if (idx === -1) return false;
    this.budgets.splice(idx, 1);
    return true;
  }

  /** Subscribe to budget alerts */
  onAlert(listener: BudgetAlertListener): () => void {
    this.listeners.push(listener);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  private checkBudgets(latestEntry: CostEntry): void {
    const now = new Date();

    for (const rule of this.budgets) {
      if (rule.project !== '*' && rule.project !== latestEntry.project) continue;

      const from = getWindowStart(now, rule.window, rule.windowMs);
      const entries = this.entries.filter(
        (e) =>
          (rule.project === '*' || e.project === rule.project) &&
          new Date(e.timestamp) >= from &&
          new Date(e.timestamp) <= now,
      );

      const totalSpend = entries.reduce((sum, e) => sum + e.cost, 0);
      const percentUsed = (totalSpend / rule.limit) * 100;

      if (percentUsed >= 100) {
        const alert: BudgetAlert = { rule, totalSpend, percentUsed, entries };
        for (const listener of this.listeners) {
          listener(alert);
        }
      }
    }
  }
}
