import { fileURLToPath } from 'node:url';

// Vercel entry: vercel.json sends every request here. `pnpm build:vercel` compiles the app to dist first.
// Vercel starts the function in /var/task, but relative paths such as MODEL_ROOT=./models expect the backend folder.
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { default: app } = await import('../dist/src/app.js');

export default app;
