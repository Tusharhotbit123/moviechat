import { prisma } from '../src/config/database.js';
import { redis } from '../src/config/redis.js';
import { TurnOrchestrator } from '../src/services/chat/conversation/conversation-pipeline.service.js';
import { ConversationStateService } from '../src/services/chat/conversation/conversation-state.service.js';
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
    const result = await LLMGenerationEngine.generate({
      template: 'GREETING',
      systemPrompt: 'You are MovieChat, a concise film curator.',
      userPrompt: 'Briefly recommend one thoughtful science-fiction film.',
      estimatedTokens: 20,
    }, { maxTokens: 80 });
    generationRuns.push({
      ttftMs: result.ttftMs ?? result.generationTimeMs,
      totalMs: result.generationTimeMs,
      tokensPerSecond: result.tokensPerSecond ?? 0,
      promptTokens: result.inputTokens,
      completionTokens: result.outputTokens,
    });
  }

  const pipelineRuns = [];
  for (let index = 0; index < (generationOnly ? 0 : 2); index += 1) {
    const startedAt = performance.now();
    let firstTokenAt: number | undefined;
    let streamed = '';
    const result = await TurnOrchestrator.run({
      query: 'Tell me about Interstellar.',
      history: [],
      state: ConversationStateService.empty(),
    }, {
      streamGeneration: true,
      onToken: (token) => {
        firstTokenAt ??= performance.now();
        streamed += token;
      },
    });
    const metadata = result.execution?.metadata;
    pipelineRuns.push({
      status: result.status,
      ttftMs: firstTokenAt === undefined ? null : firstTokenAt - startedAt,
      endToEndMs: performance.now() - startedAt,
      retrievalMs: typeof metadata?.retrievalLatencyMs === 'number'
        ? metadata.retrievalLatencyMs
        : null,
      generationMs: result.generation?.generationTimeMs ?? null,
      tokensPerSecond: result.generation?.tokensPerSecond ?? null,
      promptTokens: result.generation?.inputTokens ?? null,
      completionTokens: result.generation?.outputTokens ?? null,
      streamedEqualsFinal: streamed === result.answer,
      sources: result.sources.length,
    });
  }

  process.stdout.write(`${JSON.stringify({
    model: LLMFactory.getAnswerGateway().model,
    generation: {
      runs: generationRuns,
      average: {
        ttftMs: mean(generationRuns.map(({ ttftMs }) => ttftMs)),
        totalMs: mean(generationRuns.map(({ totalMs }) => totalMs)),
        tokensPerSecond: mean(generationRuns.map(({ tokensPerSecond }) => tokensPerSecond)),
        promptTokens: mean(generationRuns.map(({ promptTokens }) => promptTokens)),
        completionTokens: mean(generationRuns.map(({ completionTokens }) => completionTokens)),
      },
    },
    pipeline: pipelineRuns,
  }, null, 2)}\n`);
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
