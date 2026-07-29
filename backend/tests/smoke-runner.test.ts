import { describe, expect, it } from 'vitest';
import { loadSmokeScenarios } from '../src/smoke/smoke-dataset.js';

describe('developer smoke scenarios', () => {
  it('loads the production orchestration scenarios with unique ids', async () => {
    const scenarios = await loadSmokeScenarios('smoke/scenarios.json');

    expect(scenarios.length).toBeGreaterThanOrEqual(20);
    expect(new Set(scenarios.map(({ id }) => id)).size).toBe(scenarios.length);
    expect(scenarios.every(({ turns }) => turns.length > 0)).toBe(true);
  });
});
