#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const backendDirectory = dirname(fileURLToPath(import.meta.url));
const tsx = resolve(backendDirectory, 'node_modules', '.bin', 'tsx');
const child = spawn(tsx, ['src/evaluation/cli.ts', ...process.argv.slice(2)], {
  cwd: backendDirectory,
  env: process.env,
  stdio: 'inherit',
});

child.once('error', (error) => {
  process.stderr.write(`Unable to start evaluation: ${error.message}\n`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal) {
    process.stderr.write(`Evaluation stopped by ${signal}\n`);
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
