import { prisma } from '../src/config/database.js';
import { redis } from '../src/config/redis.js';
import { ConversationService } from '../src/services/chat/conversation/conversation.service.js';
import { LLMGenerationEngine } from '../src/services/chat/generation/llm-generation.service.js';
import { LLMFactory } from '../src/gateways/llm/llm.factory.js';
import { ModelManager } from '../src/services/chat/query-understanding/model-manager.service.js';

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

const main = async (): Promise<void> => {
  await LLMFactory.initialize();
  const generationOnly = process.argv.includes('--generation-only');
  const generationRuns = [];
  for (let index = 0; index < 3; index += 1) {
    const result = await LLMGenerationEngine.generate(
      {
        template: 'GREETING',
        systemPrompt: 'You are MovieChat, a concise film curator.',
        userPrompt: 'Briefly recommend one thoughtful science-fiction film.',
        estimatedTokens: 20,
      },
      { maxTokens: 80 },
    );
    generationRuns.push({
      totalMs: result.generationTimeMs,
      promptTokens: result.inputTokens,
      completionTokens: result.outputTokens,
    });
  }

  const pipelineRuns = [];
  for (let index = 0; index < (generationOnly ? 0 : 2); index += 1) {
    const startedAt = performance.now();
    const result = await ConversationService.runTurn({
      query: 'Tell me about Interstellar.',
      history: [],
      context: [],
    });
    const metadata = result.execution?.metadata;
    pipelineRuns.push({
      status: result.status,
      endToEndMs: performance.now() - startedAt,
      retrievalMs:
        typeof metadata?.retrievalLatencyMs === 'number'
          ? metadata.retrievalLatencyMs
          : null,
      generationMs: result.generation?.generationTimeMs ?? null,
      promptTokens: result.generation?.inputTokens ?? null,
      completionTokens: result.generation?.outputTokens ?? null,
      sources: result.sources.length,
    });
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        model: LLMFactory.getAnswerGateway().model,
        generation: {
          runs: generationRuns,
          average: {
            totalMs: mean(generationRuns.map(({ totalMs }) => totalMs)),
            promptTokens: mean(generationRuns.map(({ promptTokens }) => promptTokens)),
            completionTokens: mean(
              generationRuns.map(({ completionTokens }) => completionTokens),
            ),
          },
        },
        pipeline: pipelineRuns,
      },
      null,
      2,
    )}\n`,
  );
};

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([prisma.$disconnect(), ModelManager.dispose()]);
    redis.disconnect();
  });
