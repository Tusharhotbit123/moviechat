import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const collectTypescript = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);

    return entry.isDirectory()
      ? collectTypescript(path)
      : Promise.resolve(path.endsWith('.ts') ? [path] : []);
  }));

  return nested.flat();
};

describe('LLM provider architecture', () => {
  it('keeps provider-specific dependencies inside gateways and selection config', async () => {
    const sourceRoot = join(process.cwd(), 'src');
    const files = await collectTypescript(sourceRoot);
    const allowed = new Set([
      'config/env.ts',
      'gateways/llm/groq.gateway.ts',
      'gateways/llm/ollama.gateway.ts',
      'gateways/llm/gemini.gateway.ts',
      'gateways/llm/openrouter.gateway.ts',
      'gateways/llm/openai-compatible.gateway.ts',
      'gateways/llm/http-client.ts',
      'gateways/llm/gateway-errors.ts',
      'services/llm/llm.factory.ts',
    ]);
    const forbidden = [
      /from ['"]groq-sdk['"]/,
      /\bnew\s+Groq\s*\(/,
      /api\.groq\.com/,
      /\/api\/(?:chat|generate)/,
      /\b(?:GROQ_API_KEY|OLLAMA_BASE_URL|GEMINI_API_KEY|OPENROUTER_API_KEY)\b/,
      /from ['"]@\/gateways\/llm['"]/,
    ];

    for (const file of files) {
      const path = relative(sourceRoot, file);
      if (allowed.has(path)) continue;
      const source = await readFile(file, 'utf8');
      for (const pattern of forbidden)
        expect(source, `${path} bypasses LLMFactory via ${pattern}`).not.toMatch(pattern);
    }
  });

  it('routes business-layer LLM methods through role-specific factory gateways', async () => {
    const chat = await readFile(
      join(process.cwd(), 'src/services/chat/llm-chat.service.ts'),
      'utf8',
    );
    const planner = await readFile(
      join(
        process.cwd(),
        'src/services/query-understanding/query-planner.service.ts',
      ),
      'utf8',
    );

    expect(chat).toContain('LLMFactory.getAnswerGateway().stream');
    expect(chat).toContain('LLMFactory.getAnswerGateway().chat');
    expect(chat).toContain('LLMFactory.getAnswerGateway().generate');
    expect(planner).toContain('LLMFactory.getPlannerGateway().jsonChat');
  });
});
