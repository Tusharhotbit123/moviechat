import { resolve } from 'node:path';
import { loadSmokeScenarios } from './smokeDataset.js';
import { runSmokeSuite } from './smokeRunner.js';

const dataset = resolve('smoke/scenarios.json');

try {

  const failed = await runSmokeSuite(await loadSmokeScenarios(dataset));
  process.exit(failed > 0 ? 1 : 0);

} catch {

  process.exit(1);

}
