import { CostLedger } from './index';

describe('CostLedger', () => {
  const pricing = {
    'gpt-4': { inputPer1K: 0.03, outputPer1K: 0.06 },
    'claude-3': { inputPer1K: 0.015, outputPer1K: 0.075 },
  };

  function makeLedger(): CostLedger {
    return new CostLedger({ pricing });
  }

  function addEntry(ledger: CostLedger, overrides: Record<string, unknown> = {}) {
    return ledger.add({
      project: 'test-project',
      model: 'gpt-4',
      inputTokens: 1000,
      outputTokens: 500,
      cost: 0.06,
      timestamp: new Date().toISOString(),
      ...overrides,
    });
  }

  // ── Basic CRUD ──────────────────────────────

  it('adds an entry and assigns an id', () => {
    const ledger = makeLedger();
    const entry = addEntry(ledger);
    expect(entry.id).toMatch(/^entry_/);
    expect(entry.project).toBe('test-project');
    expect(entry.model).toBe('gpt-4');
  });

  it('uses provided id if given', () => {
    const ledger = makeLedger();
    const entry = addEntry(ledger, { id: 'custom-id' });
    expect(entry.id).toBe('custom-id');
  });

  it('computes cost from pricing when not provided', () => {
    const ledger = makeLedger();
    const entry = ledger.add({
      project: 'proj',
      model: 'gpt-4',
      inputTokens: 1000,
      outputTokens: 500,
      timestamp: new Date().toISOString(),
    });
    // 1000/1000 * 0.03 + 500/1000 * 0.06 = 0.03 + 0.03 = 0.06
    expect(entry.cost).toBeCloseTo(0.06, 6);
  });

  it('returns 0 cost for unknown model', () => {
    const ledger = makeLedger();
    const entry = ledger.add({
      project: 'proj',
      model: 'unknown-model',
      inputTokens: 1000,
      outputTokens: 500,
      timestamp: new Date().toISOString(),
    });
    expect(entry.cost).toBe(0);
  });

  it('retrieves all entries', () => {
    const ledger = makeLedger();
    addEntry(ledger);
    addEntry(ledger);
    expect(ledger.getEntries()).toHaveLength(2);
  });

  it('filters entries by project', () => {
    const ledger = makeLedger();
    addEntry(ledger, { project: 'alpha' });
    addEntry(ledger, { project: 'beta' });
    addEntry(ledger, { project: 'alpha' });
    expect(ledger.getEntries('alpha')).toHaveLength(2);
    expect(ledger.getEntries('beta')).toHaveLength(1);
  });

  it('removes an entry by id', () => {
    const ledger = makeLedger();
    const entry = addEntry(ledger);
    expect(ledger.remove(entry.id)).toBe(true);
    expect(ledger.getEntries()).toHaveLength(0);
  });

  it('returns false when removing non-existent id', () => {
    const ledger = makeLedger();
    expect(ledger.remove('nope')).toBe(false);
  });

  it('clears all entries', () => {
    const ledger = makeLedger();
    addEntry(ledger);
    addEntry(ledger);
    ledger.clear();
    expect(ledger.getEntries()).toHaveLength(0);
  });

  // ── Pricing ─────────────────────────────────

  it('sets and gets pricing', () => {
    const ledger = makeLedger();
    ledger.setPricing('new-model', { inputPer1K: 0.01, outputPer1K: 0.02 });
    expect(ledger.getPricing('new-model')).toEqual({ inputPer1K: 0.01, outputPer1K: 0.02 });
  });

  it('returns undefined for unknown pricing', () => {
    const ledger = makeLedger();
    expect(ledger.getPricing('nonexistent')).toBeUndefined();
  });

  // ── Reporting ───────────────────────────────

  it('generates a report for all projects', () => {
    const ledger = makeLedger();
    addEntry(ledger, { project: 'a', cost: 0.1 });
    addEntry(ledger, { project: 'b', cost: 0.2 });

    const report = ledger.report('*', 'month');
    expect(report.totalCost).toBeCloseTo(0.3, 6);
    expect(report.entryCount).toBe(2);
    expect(report.project).toBe('*');
  });

  it('generates a report for a specific project', () => {
    const ledger = makeLedger();
    addEntry(ledger, { project: 'a', cost: 0.1 });
    addEntry(ledger, { project: 'b', cost: 0.2 });

    const report = ledger.report('a', 'month');
    expect(report.totalCost).toBeCloseTo(0.1, 6);
    expect(report.entryCount).toBe(1);
  });

  it('breaks down by model', () => {
    const ledger = makeLedger();
    addEntry(ledger, { model: 'gpt-4', cost: 0.05, inputTokens: 500, outputTokens: 200 });
    addEntry(ledger, { model: 'claude-3', cost: 0.1, inputTokens: 1000, outputTokens: 300 });

    const report = ledger.report('*', 'month');
    expect(report.byModel['gpt-4']).toBeDefined();
    expect(report.byModel['gpt-4'].calls).toBe(1);
    expect(report.byModel['gpt-4'].cost).toBeCloseTo(0.05, 6);
    expect(report.byModel['claude-3'].calls).toBe(1);
  });

  it('uses hourly window', () => {
    const ledger = makeLedger();
    addEntry(ledger, { cost: 0.1 });
    const report = ledger.report('*', 'hour');
    expect(report.window).toBe('hour');
    expect(report.entryCount).toBe(1);
  });

  it('uses daily window', () => {
    const ledger = makeLedger();
    addEntry(ledger, { cost: 0.1 });
    const report = ledger.report('*', 'day');
    expect(report.window).toBe('day');
    expect(report.entryCount).toBe(1);
  });

  it('uses custom window', () => {
    const ledger = makeLedger();
    addEntry(ledger, { cost: 0.1 });
    const report = ledger.report('*', 'custom', 3600000);
    expect(report.window).toBe('custom');
    expect(report.entryCount).toBe(1);
  });

  // ── Budgets ─────────────────────────────────

  it('fires alert when budget exceeded', () => {
    const ledger = makeLedger();
    ledger.addBudget({ name: 'daily-limit', project: '*', limit: 0.1, window: 'day' });

    const alerts: unknown[] = [];
    ledger.onAlert((alert) => alerts.push(alert));

    addEntry(ledger, { cost: 0.05 });
    expect(alerts).toHaveLength(0);

    addEntry(ledger, { cost: 0.06 });
    expect(alerts).toHaveLength(1);
  });

  it('only checks relevant project budgets', () => {
    const ledger = makeLedger();
    ledger.addBudget({ name: 'alpha-budget', project: 'alpha', limit: 0.1, window: 'day' });

    const alerts: unknown[] = [];
    ledger.onAlert((alert) => alerts.push(alert));

    addEntry(ledger, { project: 'beta', cost: 0.5 });
    expect(alerts).toHaveLength(0);

    addEntry(ledger, { project: 'alpha', cost: 0.11 });
    expect(alerts).toHaveLength(1);
  });

  it('removes a budget rule', () => {
    const ledger = makeLedger();
    ledger.addBudget({ name: 'my-budget', project: '*', limit: 0.1, window: 'day' });
    expect(ledger.removeBudget('my-budget')).toBe(true);
    expect(ledger.removeBudget('my-budget')).toBe(false);
  });

  it('unsubscribes from alerts', () => {
    const ledger = makeLedger();
    ledger.addBudget({ name: 'b', project: '*', limit: 0.05, window: 'day' });

    const alerts: unknown[] = [];
    const unsub = ledger.onAlert((alert) => alerts.push(alert));

    unsub();
    addEntry(ledger, { cost: 0.1 });
    expect(alerts).toHaveLength(0);
  });

  it('preserves metadata on entries', () => {
    const ledger = makeLedger();
    const entry = addEntry(ledger, { metadata: { region: 'us-east', tier: 'pro' } });
    expect(entry.metadata).toEqual({ region: 'us-east', tier: 'pro' });
  });
});
