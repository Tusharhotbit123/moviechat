import { resolve } from 'node:path';
import { loadSmokeScenarios } from './smoke-dataset.js';
import { runSmokeSuite } from './smoke-runner.js';

const dataset = resolve('smoke/scenarios.json');

try {

  await runSmokeSuite(await loadSmokeScenarios(dataset));
  process.exit(0);

} catch {

  process.exit(1);

}
