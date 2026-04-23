# ts-cost-ledger

Track, aggregate, and budget API/LLM token costs across projects with time-windowed reporting and budget alerts.

## Features

- 📊 **Entry Tracking** — Record token usage with automatic cost calculation from configurable pricing tables
- 📈 **Time-Windowed Reports** — Generate cost reports by hour, day, week, month, or custom windows with per-model breakdowns
- 💰 **Budget Enforcement** — Set spending limits per project or globally with real-time alert listeners
- 🏷️ **Metadata Support** — Tag entries with custom metadata for flexible filtering
- 🔒 **Strict TypeScript** — Full strict mode with comprehensive type exports

## Install

```bash
npm install ts-cost-ledger
```

## Quick Start

```typescript
import { CostLedger } from 'ts-cost-ledger';

const ledger = new CostLedger({
  pricing: {
    'gpt-4': { inputPer1K: 0.03, outputPer1K: 0.06 },
    'claude-3': { inputPer1K: 0.015, outputPer1K: 0.075 },
  },
});

// Set a budget
ledger.addBudget({ name: 'daily', project: '*', limit: 5.0, window: 'day' });

// Listen for alerts
ledger.onAlert((alert) => {
  console.warn(`Budget "${alert.rule.name}" exceeded: $${alert.totalSpend.toFixed(2)} / $${alert.rule.limit}`);
});

// Record usage (cost auto-computed from pricing table)
ledger.add({
  project: 'my-app',
  model: 'gpt-4',
  inputTokens: 1500,
  outputTokens: 800,
  timestamp: new Date().toISOString(),
});

// Generate a report
const report = ledger.report('my-app', 'day');
console.log(`Today's spend: $${report.totalCost.toFixed(4)}`);
console.log(`Calls: ${report.entryCount}`);
```

## API

### `CostLedger`

| Method | Description |
|--------|-------------|
| `add(entry)` | Record a cost entry (auto-computes cost if omitted) |
| `getEntries(project?)` | Get all entries, optionally filtered by project |
| `remove(id)` | Remove an entry by id |
| `clear()` | Clear all entries |
| `setPricing(model, pricing)` | Set per-token pricing for a model |
| `getPricing(model)` | Get pricing for a model |
| `report(project?, window?, windowMs?)` | Generate a cost report |
| `addBudget(rule)` | Add a budget rule |
| `removeBudget(name)` | Remove a budget rule |
| `onAlert(listener)` | Subscribe to budget breach alerts (returns unsubscribe fn) |

## License

MIT
