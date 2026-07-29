import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { chatRequestLogStream } from '@/logger/chat-request-log-stream.js';

describe('chatRequestLogStream', () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('saves all chat traces in one file and excludes unrelated logs', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'moviechat-request-logs-'));
    const logFile = path.join(directory, 'chat.jsonl');
    const stream = chatRequestLogStream(logFile);
    const write = (record: Record<string, unknown>) =>
      stream.write(`${JSON.stringify(record)}\n`);

    write({ msg: 'Database connected' });
    write({
      requestId: 'request-a',
      chatRequest: true,
      processorName: 'unicode-normalizer',
      msg: 'Query preprocessing stage completed',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'INTENT_CLASSIFIER',
      candidateRankings: ['MOVIE_FACT 0.5'],
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_START',
    });
    write({
      requestId: 'request-b',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_START',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'QUERY_ANALYSIS',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      chatConversation: true,
      userMessage: 'Hey',
      assistantMessage: 'Hello!',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_COMPLETE',
    });
    stream.end();
    await finished(stream);

    expect(await readdir(directory)).toEqual(['chat.jsonl']);
    const records = (await readFile(logFile, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const requestA = records.filter(({ requestId }) => requestId === 'request-a');

    expect(requestA.map(({ traceStage }) => traceStage).filter(Boolean)).toEqual([
      'REQUEST_START',
      'QUERY_ANALYSIS',
      'REQUEST_COMPLETE',
    ]);
    expect(records.some(({ requestId }) => requestId === 'request-b')).toBe(true);
    expect(records.some(({ msg }) => msg === 'Database connected')).toBe(false);
    expect(records.some(({ processorName }) => processorName !== undefined)).toBe(false);
    expect(records.some(({ traceStage }) => traceStage === 'INTENT_CLASSIFIER')).toBe(false);
    expect(requestA).toContainEqual(expect.objectContaining({
      chatConversation: true,
      userMessage: 'Hey',
      assistantMessage: 'Hello!',
    }));
  });
});
