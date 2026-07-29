import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';

const retainedTraceStages = new Set([
  'REQUEST_START',
  'PREPROCESS',
  'QUERY_ANALYSIS',
  'TASK_PLANNER',
  'RETRIEVAL',
  'CONTEXT',
  'PROMPT',
  'GENERATION',
  'RESPONSE',
  'REQUEST_FAILURE',
  'REQUEST_COMPLETE',
]);

const isUsefulChatRecord = (record: Record<string, unknown>): boolean => {
  if (record.chatRequest !== true || typeof record.requestId !== 'string') return false;
  if (record.chatConversation === true) return true;

  return record.pipelineTrace === true
    && typeof record.traceStage === 'string'
    && retainedTraceStages.has(record.traceStage);
};

export const chatRequestLogStream = (filePath: string): Writable => {
  const absoluteFilePath = path.resolve(filePath);
  mkdirSync(path.dirname(absoluteFilePath), { recursive: true });
  const destination = pino.destination({
    dest: absoluteFilePath,
    sync: false,
  });
  let buffered = '';

  const writeRecord = (line: string): void => {
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      if (!isUsefulChatRecord(record)) return;
      destination.write(`${line}\n`);
    } catch {
      // Malformed logger output is never copied into a request trace.
    }
  };

  return new Writable({
    write(chunk, _encoding, callback) {
      buffered += String(chunk);
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) if (line) writeRecord(line);
      callback();
    },
    final(callback) {
      if (buffered) writeRecord(buffered);
      destination.flush(callback);
    },
  });
};
