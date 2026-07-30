import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';

const retainedTraceStages = new Set([
  'REQUEST_START',
  'PREPROCESS',
  'CONVERSATION_RESOLVER',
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
const DATE_LINE = '#'.repeat(80);
const REQUEST_LINE = '='.repeat(80);
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'gu');
const MAX_FILE_VALUE_LENGTH = 20_000;

type LogRecord = Readonly<Record<string, unknown>>;

const usefulChatRecord = (record: LogRecord): boolean => {
  if (record.chatRequest !== true || typeof record.requestId !== 'string') return false;
  if (record.chatConversation === true) return true;

  return (
    record.pipelineTrace === true &&
    typeof record.traceStage === 'string' &&
    retainedTraceStages.has(record.traceStage)
  );
};

const clean = (value: unknown): string =>
  String(value ?? 'unavailable')
    .replace(ANSI_ESCAPE, '')
    .slice(0, MAX_FILE_VALUE_LENGTH);

const timestamp = (record: LogRecord): Date =>
  new Date(typeof record.time === 'number' ? record.time : Date.now());

const dateKey = (date: Date): string =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

const dateTitle = (date: Date): string =>
  date.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

const timeTitle = (date: Date): string =>
  date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

const conversation = (record: LogRecord): string =>
  [
    '💬 CONVERSATION',
    `  Conversation ID: ${clean(record.conversationId)}`,
    `  User: ${clean(record.userMessage)}`,
    `  Assistant: ${clean(record.assistantMessage)}`,
    `  Outcome: ${clean(record.outcome)}`,
    `  Time: ${clean(record.latencyMs)}ms`,
  ].join('\n');

const recordText = (record: LogRecord): string =>
  record.chatConversation === true ? conversation(record) : clean(record.msg);

const previousDate = (filePath: string): string | undefined => {
  if (!existsSync(filePath)) return undefined;
  const matches = [
    ...readFileSync(filePath, 'utf8').matchAll(/^# DATE: (\d{4}-\d{2}-\d{2}) /gmu),
  ];

  return matches.at(-1)?.[1];
};

export const chatRequestLogStream = (filePath: string): Writable => {
  const absoluteFilePath = path.resolve(filePath);
  mkdirSync(path.dirname(absoluteFilePath), { recursive: true });
  const destination = pino.destination({ dest: absoluteFilePath, sync: false });
  const requests = new Map<string, LogRecord[]>();
  const failureFlushes = new Map<string, NodeJS.Timeout>();
  let lastDate = previousDate(absoluteFilePath);
  let buffered = '';

  const flushRequest = (requestId: string): void => {
    const failureFlush = failureFlushes.get(requestId);
    if (failureFlush) clearTimeout(failureFlush);
    failureFlushes.delete(requestId);
    const records = requests.get(requestId);
    if (!records?.length) return;
    requests.delete(requestId);
    const startedAt = timestamp(records[0]!);
    const requestDate = dateKey(startedAt);
    const conversationRecord = records.find((record) => record.chatConversation === true);
    const dateHeader =
      requestDate === lastDate
        ? ''
        : `\n${DATE_LINE}\n# DATE: ${requestDate} — ${dateTitle(startedAt)}\n${DATE_LINE}\n`;
    lastDate = requestDate;
    const requestHeader = [
      dateHeader === '' ? '\n' : '',
      REQUEST_LINE,
      `# REQUEST BEGIN: ${requestId}`,
      `# STARTED: ${timeTitle(startedAt)}`,
      ...(conversationRecord && typeof conversationRecord.conversationId === 'string'
        ? [`# CONVERSATION: ${conversationRecord.conversationId}`]
        : []),
      REQUEST_LINE,
    ].join('\n');
    const body = records.map(recordText).filter(Boolean).join('\n\n');
    const requestFooter = [
      REQUEST_LINE,
      `# REQUEST END: ${requestId}`,
      REQUEST_LINE,
      '',
      '',
    ].join('\n');

    destination.write(`${dateHeader}${requestHeader}\n${body}\n${requestFooter}`);
  };

  const accept = (line: string): void => {
    try {
      const record = JSON.parse(line) as LogRecord;
      if (!usefulChatRecord(record)) return;
      const requestId = String(record.requestId);
      const pendingFailureFlush = failureFlushes.get(requestId);
      if (pendingFailureFlush) clearTimeout(pendingFailureFlush);
      failureFlushes.delete(requestId);
      const records = requests.get(requestId) ?? [];
      records.push(record);
      requests.set(requestId, records);
      if (record.traceStage === 'REQUEST_COMPLETE') flushRequest(requestId);
      if (record.traceStage === 'REQUEST_FAILURE') {
        const timer = setTimeout(() => flushRequest(requestId), 1_000);
        timer.unref();
        failureFlushes.set(requestId, timer);
      }
    } catch {
      // Ignore malformed logger output.
    }
  };

  return new Writable({
    write(chunk, _encoding, callback) {
      buffered += String(chunk);
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) if (line) accept(line);
      callback();
    },
    final(callback) {
      if (buffered) accept(buffered);
      for (const timer of failureFlushes.values()) clearTimeout(timer);
      failureFlushes.clear();
      for (const requestId of requests.keys()) flushRequest(requestId);
      destination.flush(callback);
    },
  });
};
