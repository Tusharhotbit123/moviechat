import { describe, expect, it } from 'vitest';
import { loadSmokeScenarios } from '../src/smoke/smoke-dataset.js';

describe('developer smoke scenarios', () => {
  it('loads exactly ten unique, sequential scenarios', async () => {
    const scenarios = await loadSmokeScenarios('smoke/scenarios.json');

    expect(scenarios).toHaveLength(10);
    expect(new Set(scenarios.map(({ id }) => id)).size).toBe(10);
    expect(scenarios.every(({ turns }) => turns.length > 0)).toBe(true);
  });
});
