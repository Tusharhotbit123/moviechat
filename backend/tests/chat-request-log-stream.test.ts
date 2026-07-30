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

  it('writes readable, date-separated request blocks to one conversation file', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'moviechat-request-logs-'));
    const logFile = path.join(directory, 'conversations.log');
    const stream = chatRequestLogStream(logFile);
    const write = (record: Record<string, unknown>) =>
      stream.write(`${JSON.stringify(record)}\n`);
    const time = Date.UTC(2026, 6, 30, 12);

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
      time,
      msg: '🎬 REQUEST START',
    });
    write({
      requestId: 'request-b',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_START',
      time,
      msg: '🎬 REQUEST START',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'CONVERSATION_RESOLVER',
      time,
      msg: '🧩 CONVERSATION RESOLVER\n  resolvedQuery: What is the budget of Interstellar?',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'QUERY_ANALYSIS',
      time,
      msg: '🧠 QUERY ANALYSIS\n  intent: GENERAL_CHAT',
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      chatConversation: true,
      conversationId: 'conversation-a',
      userMessage: 'Hey',
      assistantMessage: 'Hello!',
      outcome: 'SUCCESS',
      latencyMs: 25,
      time,
    });
    write({
      requestId: 'request-a',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_COMPLETE',
      time,
      msg: '✅ REQUEST COMPLETE',
    });
    write({
      requestId: 'request-b',
      chatRequest: true,
      chatConversation: true,
      conversationId: 'conversation-b',
      userMessage: 'Recommend a movie',
      assistantMessage: 'Try Interstellar.',
      outcome: 'SUCCESS',
      latencyMs: 30,
      time,
    });
    write({
      requestId: 'request-b',
      chatRequest: true,
      pipelineTrace: true,
      traceStage: 'REQUEST_COMPLETE',
      time,
      msg: '✅ REQUEST COMPLETE',
    });
    stream.end();
    await finished(stream);

    expect(await readdir(directory)).toEqual(['conversations.log']);
    const output = await readFile(logFile, 'utf8');

    expect(output).toContain('# DATE: 2026-07-30');
    expect(output.match(/^# DATE:/gmu)).toHaveLength(1);
    expect(output).toContain('# REQUEST BEGIN: request-a');
    expect(output).toContain('# REQUEST END: request-a');
    expect(output).toContain('# CONVERSATION: conversation-a');
    expect(output).toContain(
      '🧩 CONVERSATION RESOLVER\n  resolvedQuery: What is the budget of Interstellar?',
    );
    expect(output).toContain('🧠 QUERY ANALYSIS\n  intent: GENERAL_CHAT');
    expect(output).toContain('User: Hey');
    expect(output).toContain('Assistant: Hello!');
    expect(output).toContain('# REQUEST BEGIN: request-b');
    expect(output).toContain('# REQUEST END: request-b');
    expect(output).toContain('# CONVERSATION: conversation-b');
    expect(output).not.toContain('Database connected');
    expect(output).not.toContain('unicode-normalizer');
    expect(output).not.toContain('INTENT CLASSIFIER');
    expect(output.indexOf('# REQUEST BEGIN: request-a')).toBeLessThan(
      output.indexOf('# REQUEST BEGIN: request-b'),
    );
    expect(output.indexOf('# REQUEST END: request-a')).toBeLessThan(
      output.indexOf('# REQUEST BEGIN: request-b'),
    );
    expect(output.match(/^# REQUEST BEGIN:/gmu)).toHaveLength(2);
    expect(output.match(/^# REQUEST END:/gmu)).toHaveLength(2);
  });
});
