# MovieChat Backend

A stateless chat API for MovieChat: Express, TypeScript, PostgreSQL with PGVector (via Drizzle), a local
Transformers.js embedding model and an OpenAI-compatible answer model. Setup is in the [root README](../README.md);
the pipeline is described in [`docs/pipeline/message-response-cycle.md`](../docs/pipeline/message-response-cycle.md).

## Commands

| Command                      | Purpose                                                   |
| ---------------------------- | --------------------------------------------------------- |
| `pnpm dev`                   | Run migrations and start the API on `:4000`               |
| `pnpm test`                  | Run the unit tests (`src/**/*.test.ts`, no LLM calls)     |
| `pnpm smoke`                 | Run the chat scenarios in `smoke/scenarios.json`          |
| `pnpm build` / `pnpm start`  | Compile to `dist` and run the compiled server             |
| `pnpm typecheck`             | Check TypeScript                                          |
| `pnpm lint` / `pnpm lint:fix`| Run ESLint                                                |
| `pnpm db:generate`           | Generate a migration from `drizzle/schema.ts`             |
| `pnpm db:migrate`            | Apply migrations                                          |
| `pnpm db:studio`             | Open Drizzle Studio                                       |
