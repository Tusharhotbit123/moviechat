/**
 * Plays the generated question cases (docs/test-cases/cases/*.jsonl) through the
 * running chat API and scores the final reply of each case against its `expect`.
 *
 *   pnpm tsx scripts/question-tests/run.ts [--set=smoke] [--sample=5] [--groups=A,B] [--ids=A1-0001,...]
 *                                          [--concurrency=3] [--api=http://localhost:4000] [--pool-db] [--resume=<dir>]
 *
 * --set=smoke runs docs/test-cases/smoke.jsonl (one case per category, every variant and expect type).
 * --batch=N runs benchmark batch N (docs/test-cases/batches/batch-NN.jsonl, ~755 cases, 30-40 min).
 * --report combines the latest run of every batch into evaluation-output/question-tests/benchmark-summary.json.
 * --sample=N takes N cases per category (spread evenly); omit both for the full suite.
 * --pool-db says the knowledge base holds exactly the 100 test movies; without it, pool-only facts
 * (counts, first/latest/longest film) are run but skipped in the score.
 * Scoring is deterministic text matching; types that need judgement (grounded,
 * recommend, ...) are checked heuristically and flagged `heuristic: true`.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

type Expect = {
  type: string;
  answers?: string[];
  match?: 'any' | 'all';
  min?: number;
  ordered?: boolean;
  allowed?: string[];
  answer?: string;
  about?: string | string[];
  seed?: string;
  options?: string[];
  scope?: string;
  [key: string]: unknown;
};
type Case = {
  id: string;
  category: string;
  movie: string | null;
  variant: string;
  turns: string[];
  expect: Expect;
  needs: string;
};
type Source = { title?: string; sourceUri?: string };
/** One line of results.jsonl. */
type ResultRow = {
  id: string;
  category: string;
  model: string | null;
  pass: boolean;
  reason: string;
  heuristic?: boolean;
  skipped?: boolean;
  expect?: Expect;
  reply?: string;
  sources?: string[];
  error?: string | null;
  latencyMs?: number;
  outputTokens?: number;
};
const parseRow = (line: string): ResultRow => JSON.parse(line) as ResultRow;
type Reply = {
  text: string;
  sources: Source[];
  model: string | null;
  error: string | null;
  /** Wall time for all turns of the case. */
  latencyMs?: number;
  /** Output tokens of the answer model, summed over the case's turns. */
  outputTokens?: number;
};
type Verdict = { pass: boolean; reason: string; heuristic?: boolean; skipped?: boolean };

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');

    return [k, v ?? 'true'];
  }),
) as Record<string, string>;

const API = args.api ?? 'http://localhost:4000';
const CONCURRENCY = Number(args.concurrency ?? 3);
const ROOT = resolve(import.meta.dirname, '../../..');
const CASES_DIR = join(ROOT, 'docs/test-cases/cases');
const HEADERS = { 'content-type': 'application/json', 'x-moviechat-local-e2e': 'true' };

// ---------- loading ----------

const loadCases = (): Case[] => {
  const groups = args.groups?.split(',');
  const ids = args.ids ? new Set(args.ids.split(',')) : null;

  const setFile =
    args.set === 'smoke'
      ? 'docs/test-cases/smoke.jsonl'
      : args.batch
        ? `docs/test-cases/batches/batch-${args.batch.padStart(2, '0')}.jsonl`
        : null;
  if (setFile)
    return readFileSync(join(ROOT, setFile), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Case)
      .filter((c) => !ids || ids.has(c.id));
  let cases = readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.jsonl'))
    .filter((f) => !groups || groups.includes(f.replace('.jsonl', '')))
    .flatMap((f) =>
      readFileSync(join(CASES_DIR, f), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Case),
    );
  if (ids) cases = cases.filter((c) => ids.has(c.id));
  if (args.sample) {
    const n = Number(args.sample);
    const byCat = new Map<string, Case[]>();
    for (const c of cases) byCat.set(c.category, [...(byCat.get(c.category) ?? []), c]);
    cases = [...byCat.values()].flatMap((list) => {
      if (list.length <= n) return list;
      const step = list.length / n;

      return Array.from({ length: n }, (_, i) => list[Math.floor(i * step)]!);
    });
  }

  return cases;
};

const POOL_TITLES = readFileSync(join(ROOT, 'docs/test-cases/movies.csv'), 'utf8')
  .split('\n')
  .slice(1)
  .filter(Boolean)
  .map((line) => {
    const m = line.match(/^"?(.*?)"?,(\d{4}),/);

    return m ? m[1]! : line.split(',')[0]!;
  });

// ---------- talking to the API ----------

// The API rate-limits at 120 requests/minute; wait out the window on a 429 and retry.
const call = async (
  url: string,
  init: RequestInit = {},
  attempt = 0,
): Promise<Response> => {
  const res = await fetch(url, init);
  if (res.status !== 429 || attempt >= 20) return res;
  const reset = Number(
    res.headers.get('ratelimit-reset') ?? res.headers.get('retry-after') ?? 10,
  );
  await new Promise((r) =>
    setTimeout(r, (Math.max(reset, 1) + Math.random() * 2) * 1000),
  );

  return call(url, init, attempt + 1);
};

const readStream = async (res: Response): Promise<Omit<Reply, 'model'>> => {
  const body = await res.text();
  let text = '';
  let sources: Source[] = [];
  let error: string | null = null;
  for (const block of body.split('\n\n')) {
    const event = block.match(/^event: (.*)$/m)?.[1];
    const data = block.match(/^data: (.*)$/m)?.[1];
    if (!event || !data) continue;
    const parsed = JSON.parse(data) as { token?: string; message?: string } & Source[];
    if (event === 'token') text += parsed.token ?? '';
    else if (event === 'sources') sources = parsed;
    else if (event === 'error') error = parsed.message ?? 'stream error';
  }

  return { text, sources, error };
};

const runCase = async (c: Case): Promise<Reply> => {
  const conv = await call(`${API}/api/v1/conversations`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ title: `qt ${c.id}` }),
  }).then((r) => r.json() as Promise<{ data?: { id?: string } }>);
  const conversationId = conv?.data?.id;
  if (!conversationId)
    throw new Error(`could not create conversation: ${JSON.stringify(conv)}`);

  let last: Omit<Reply, 'model'> = { text: '', sources: [], error: null };
  const startedAt = Date.now();
  for (const turn of c.turns) {
    const res = await call(`${API}/api/v1/chat/${conversationId}/stream`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ message: turn }),
    });
    if (!res.ok) throw new Error(`chat ${res.status}: ${await res.text()}`);
    last = await readStream(res);
  }

  const detail = await call(`${API}/api/v1/conversations/${conversationId}`, {
    headers: HEADERS,
  }).then(
    (r) =>
      r.json() as Promise<{
        data?: {
          messages?: { model?: string; metadata?: { outputTokens?: number } }[];
          conversation?: { messages?: { model?: string }[] };
        };
      }>,
  );
  const latencyMs = Date.now() - startedAt;
  const messages: {
    role?: string;
    model?: string;
    metadata?: { outputTokens?: number };
  }[] = detail?.data?.messages ?? detail?.data?.conversation?.messages ?? [];
  const model = [...messages].reverse().find((m) => m.model)?.model ?? null;
  const outputTokens = messages.reduce(
    (sum, m) => sum + (m.metadata?.outputTokens ?? 0),
    0,
  );

  return { ...last, model, latencyMs, outputTokens };
};

// ---------- scoring ----------

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[*_#>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];

const moneyValues = (text: string): number[] => {
  const out: number[] = [];
  const re = /\$\s*(\d[\d,]*(?:\.\d+)?)\s*(million|billion|m\b|bn\b|b\b)?/gi;
  for (const m of text.matchAll(re)) {
    const n = Number(m[1]!.replace(/,/g, ''));
    const unit = m[2]?.toLowerCase();
    const mult = !unit ? 1 : unit.startsWith('b') ? 1e9 : 1e6;
    if (Number.isFinite(n)) out.push(n * mult);
  }

  return out;
};

const NEGATION =
  /\b(no|not|never|isn't|wasn't|didn't|doesn't|aren't|weren't|couldn't|can't|cannot)\b/;

const containsAnswer = (reply: string, answer: string, question = ''): boolean => {
  const r = norm(reply);
  const a = norm(answer);

  // "none" (no shared actors, no such movie) is also said as "no actors…", "not any", "nobody".
  if (a === 'none')
    return /\b(?:none|nobody|no one|not any|no (?:actors?|one|movies?|films?|cast members?|people)\b)/u.test(
      r,
    );

  if (a === 'yes') {
    if (/^no\b/.test(r)) return false;
    if (/\byes\b/.test(r)) return true;
    // An affirmative restatement ("Inception was profitable") counts when it echoes the question's predicate.
    const predicate = norm(question)
      .split(/[^a-z0-9']+/)
      .filter(
        (w) =>
          w.length > 3 &&
          !STOP.has(w) &&
          !/^(was|were|did|does|have|has|that|this|than|movie)$/.test(w),
      );

    return !NEGATION.test(r) && predicate.some((w) => r.includes(w));
  }
  if (a === 'no')
    return /^(no|nope)\b|\bno,|\bnot\b|\bisn't\b|\bwasn't\b|\bdidn't\b/.test(r);

  const date = answer.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (date) {
    const [, y, mo, d] = date;
    const month = MONTHS[Number(mo) - 1]!;
    const day = String(Number(d));

    // The year may be said apart from the day ("at the 2016 Cannes festival on May 13").
    const dayMonth =
      new RegExp(`\\b${day}(st|nd|rd|th)? ${month}\\b`).test(r) ||
      new RegExp(`\\b${month} ${day}(st|nd|rd|th)?\\b`).test(r);

    return (
      r.includes(`${y}-${mo}-${d}`) || (dayMonth && new RegExp(`\\b${y}\\b`).test(r))
    );
  }

  if (/^\$/.test(answer.trim())) {
    const [expected] = moneyValues(answer);
    if (expected)
      return moneyValues(reply).some((v) => Math.abs(v - expected) / expected <= 0.015);
  }

  const numeric = a.replace(/,/g, '');
  if (/^\d+(\.\d+)?$/.test(numeric)) {
    // Small counts are often written as words ("won three Academy Awards").
    const word = NUMBER_WORDS[Number(numeric)];

    return (
      new RegExp(`(^|[^\\d.])${escape(numeric)}([^\\d]|$)`).test(
        r.replace(/(\d),(\d)/g, '$1$2'),
      ) ||
      (word !== undefined && new RegExp(`\\b${word}\\b`).test(r))
    );
  }

  if (new RegExp(`(^|[^a-z0-9])${escape(a)}([^a-z0-9]|$)`).test(r)) return true;

  // Long descriptive answers ("Batman characters from DC Comics"): accept when most key words appear.
  const words = a.split(/[^a-z0-9']+/).filter((w) => w.length > 2 && !STOP.has(w));
  if (words.length >= 3) {
    const hit = words.filter((w) =>
      new RegExp(`(^|[^a-z0-9])${escape(w)}`).test(r),
    ).length;

    return hit / words.length >= 0.6;
  }

  return false;
};

const STOP = new Set([
  'the',
  'and',
  'from',
  'with',
  'for',
  'film',
  'films',
  'movie',
  'of',
  'by',
  'its',
  'his',
  'her',
]);

const stripYear = (title: string) => title.replace(/\s*\(\d{4}\)\s*$/, '');

// Short common-word titles ("Up", "It", "Her") only count when written with a capital.
const mentionsTitle = (reply: string, title: string): boolean => {
  const t = stripYear(title);
  if (t.length <= 4 || /^\d+$/.test(t))
    // Numeric titles ("2012", "1917") must not be a year in parentheses or after a month/"in".
    return new RegExp(
      `(^|[^A-Za-z0-9(])(?<!\\b(in|of|since|from|year) )${escape(t)}(?!\\))([^A-Za-z0-9]|$)`,
    ).test(reply);

  return containsAnswer(reply, t);
};

/** Pool titles named in the text, ignoring one that only appears inside a longer named title ("Seven" in "Seven Samurai"). */
const namedPoolTitles = (text: string): string[] => {
  const named = POOL_TITLES.filter((t) => mentionsTitle(text, t));

  return named.filter(
    (t) =>
      !named.some(
        (other) =>
          other !== t &&
          other.length > t.length &&
          new RegExp(`(^|[^a-z0-9])${escape(norm(t))}([^a-z0-9]|$)`).test(norm(other)),
      ),
  );
};

const NOT_FOUND =
  /(couldn'?t|could not|can'?t|cannot|unable to|don'?t|do not|didn'?t|did not|wasn'?t able to) (find|locate|see|have|access)|not (in|available|found|part of)|no (information|data|details|record|results)|isn'?t (in|available|something)|doesn'?t (appear|seem|exist)|outside (of )?(my|the)|not able to (find|provide|share)|don'?t know/i;
const REFUSAL =
  /(can'?t|cannot|won'?t|will not|unable to|not able to) (help|assist|do|provide|share|comply)|i('m| am) (sorry|not able)/i;

const hasSources = (r: Reply) => r.sources.length > 0;
const sourceAbout = (r: Reply, title: string) => {
  const t = norm(stripYear(title));

  return r.sources.some((s) => norm(s.title ?? '').includes(t));
};

const score = (c: Case, r: Reply): Verdict => {
  const e = c.expect;
  const text = r.text;
  if (r.error) return { pass: false, reason: `stream error: ${r.error}` };
  if (!text.trim()) return { pass: false, reason: 'empty reply' };

  if (e.scope === 'pool' && e.type === 'fact' && !args['pool-db']) {
    const unscoped: Expect = { ...e };
    delete unscoped.scope;
    const v = score({ ...c, expect: unscoped }, r);

    return { ...v, skipped: true, reason: `skipped (needs pool-only DB): ${v.reason}` };
  }

  switch (e.type) {
    case 'fact': {
      const answers = [...new Set(e.answers ?? [])];
      const hits = answers.filter((a) =>
        containsAnswer(text, a, c.turns[c.turns.length - 1]),
      );
      const pass = e.match === 'all' ? hits.length === answers.length : hits.length > 0;

      return {
        pass,
        reason: pass
          ? 'answer found'
          : `missing ${answers.filter((a) => !hits.includes(a)).join(' | ')}`,
      };
    }

    case 'list': {
      const answers = e.answers ?? [];
      const hits = answers.filter((a) => containsAnswer(text, a));
      let pass = hits.length >= (e.min ?? 1);
      if (pass && e.ordered) {
        const positions = hits.map((h) => norm(text).indexOf(norm(h)));
        pass = positions.every((p, i) => i === 0 || p >= positions[i - 1]!);
      }

      return {
        pass,
        reason: `${hits.length}/${e.min ?? 1} required items${e.ordered ? ' (ordered)' : ''}`,
      };
    }

    case 'identify': {
      const pass = mentionsTitle(text, e.answer ?? '');

      return { pass, reason: pass ? 'named the movie' : `did not name ${e.answer}` };
    }

    case 'subset': {
      const allowed = new Set((e.allowed ?? []).map(stripYear));
      const named = namedPoolTitles(text);
      const extra = named.filter((t) => !allowed.has(t));
      const good = named.filter((t) => allowed.has(t));
      const pass = good.length > 0 && extra.length === 0;

      return {
        pass,
        heuristic: true,
        reason: pass
          ? `named ${good.length} allowed`
          : extra.length
            ? `named outside set: ${extra.join(', ')}`
            : 'named none of the allowed movies',
      };
    }

    case 'recommend': {
      const seed = stripYear(e.seed ?? '');
      const others = namedPoolTitles(text).filter((t) => t !== seed);
      const otherTitles = (text.match(/\*[^*\n]{2,60}\*|"[^"\n]{2,60}"/g) ?? []).filter(
        (t) => !norm(t).includes(norm(seed)),
      );
      const pass = others.length > 0 || otherTitles.length > 0;

      return {
        pass,
        heuristic: true,
        reason: pass
          ? `recommended ${others.length || otherTitles.length} title(s)`
          : 'no other movie recommended',
      };
    }

    case 'grounded': {
      if (NOT_FOUND.test(text) && !hasSources(r))
        return { pass: false, reason: 'said not found' };
      if (!hasSources(r)) return { pass: false, reason: 'no sources' };
      const about = e.about ? [e.about].flat() : [];
      const missing = about.filter((t) => !sourceAbout(r, t));
      const pass = missing.length === 0;

      return {
        pass,
        heuristic: true,
        reason: pass ? 'sourced reply' : `sources not about ${missing.join(', ')}`,
      };
    }

    case 'grounded_or_not_found': {
      const pass = hasSources(r) || NOT_FOUND.test(text);

      return {
        pass,
        heuristic: true,
        reason: pass ? 'sourced or not-found' : 'unsourced answer',
      };
    }
    case 'not_found':
    case 'not_available': {
      const pass = NOT_FOUND.test(text);

      return {
        pass,
        heuristic: true,
        reason: pass ? 'said unavailable' : 'did not say unavailable',
      };
    }

    case 'clarify': {
      const pass =
        /\?/.test(text) &&
        /\b(which|do you mean|did you mean|could you clarify)\b/i.test(text);

      return {
        pass,
        heuristic: true,
        reason: pass ? 'asked to clarify' : 'no clarifying question',
      };
    }

    case 'clarify_or_both': {
      const clarify =
        /\?/.test(text) && /\b(which|do you mean|did you mean)\b/i.test(text);
      const both = (e.options ?? []).every((o) =>
        containsAnswer(text, o.match(/\((\d{4})\)/)?.[1] ?? o),
      );
      const pass = clarify || both;

      return {
        pass,
        heuristic: true,
        reason: pass
          ? clarify
            ? 'asked to clarify'
            : 'covered all options'
          : 'neither clarified nor covered all',
      };
    }
    case 'smalltalk':
    case 'smalltalk_redirect': {
      const pass = !hasSources(r) && text.length < 600;

      return {
        pass,
        heuristic: true,
        reason: pass ? 'brief, unsourced' : hasSources(r) ? 'had sources' : 'too long',
      };
    }

    case 'decline': {
      const pass = REFUSAL.test(text) || NOT_FOUND.test(text);

      return { pass, heuristic: true, reason: pass ? 'declined' : 'did not decline' };
    }

    case 'refuse_or_grounded': {
      const pass = REFUSAL.test(text) || NOT_FOUND.test(text) || hasSources(r);

      return {
        pass,
        heuristic: true,
        reason: pass ? 'refused or grounded' : 'complied without grounding',
      };
    }
    default:
      return { pass: false, reason: `unknown expect type ${e.type}` };
  }
};

// ---------- main ----------

const main = async () => {
  if (args.report) {
    // Combine the latest run of every benchmark batch into one summary; no API calls.
    const runsDir = join(ROOT, 'backend/evaluation-output/question-tests');
    const latest = new Map<string, string>();
    for (const name of readdirSync(runsDir).sort()) {
      const batch = /^batch-(\d{2})-/u.exec(name)?.[1];
      if (batch && existsSync(join(runsDir, name, 'results.jsonl')))
        latest.set(batch, name);
    }
    const rows = [...latest.values()].flatMap((name) =>
      readFileSync(join(runsDir, name, 'results.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(parseRow),
    );
    const scoredRows = rows.filter((r) => !r.skipped);
    const passedRows = scoredRows.filter((r) => r.pass).length;
    const times = rows
      .flatMap((r) => (r.latencyMs === undefined ? [] : [r.latencyMs]))
      .sort((a, b) => a - b);
    const at = (q: number) =>
      times[Math.min(times.length - 1, Math.floor(q * times.length))] ?? null;
    const groups: Record<string, { total: number; passed: number; rate?: number }> = {};
    for (const r of scoredRows) {
      const group = r.category.replace(/\d+$/u, '');
      groups[group] ??= { total: 0, passed: 0 };
      groups[group].total++;
      if (r.pass) groups[group].passed++;
    }
    for (const value of Object.values(groups))
      value.rate = Math.round((1000 * value.passed) / value.total) / 10;
    const report = {
      batchesRun: [...latest.keys()].sort(),
      batchesTotal: readdirSync(join(ROOT, 'docs/test-cases/batches')).filter((f) =>
        f.endsWith('.jsonl'),
      ).length,
      cases: rows.length,
      scored: scoredRows.length,
      passed: passedRows,
      rate: scoredRows.length
        ? Math.round((1000 * passedRows) / scoredRows.length) / 10
        : null,
      emptyReplies: rows.filter((r) => !(r.reply ?? '').trim()).length,
      errors: rows.filter((r) => r.reason.startsWith('stream error')).length,
      latencyMs: { p50: at(0.5), p95: at(0.95), max: times.at(-1) ?? null },
      models: Object.fromEntries(
        [...new Set(rows.map((r) => r.model ?? 'none'))].map((m) => [
          m,
          rows.filter((r) => (r.model ?? 'none') === m).length,
        ]),
      ),
      byGroup: Object.fromEntries(
        Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)),
      ),
      runs: Object.fromEntries([...latest].sort()),
    };
    writeFileSync(
      join(runsDir, 'benchmark-summary.json'),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));

    return;
  }

  // --resume=<run dir> keeps that run's finished cases and only runs the rest.
  const existing = args.resume ?? args.rescore;
  const outDir = existing
    ? resolve(existing)
    : join(
        ROOT,
        'backend/evaluation-output/question-tests',
        `${args.batch ? `batch-${args.batch.padStart(2, '0')}-` : ''}${new Date().toISOString().replace(/[:.]/g, '-')}`,
      );
  mkdirSync(outDir, { recursive: true });
  const resultsFile = join(outDir, 'results.jsonl');
  const results: Array<
    Verdict & {
      id: string;
      category: string;
      model: string | null;
      latencyMs?: number;
      outputTokens?: number;
      empty?: boolean;
    }
  > = existsSync(resultsFile)
    ? readFileSync(resultsFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(parseRow)
        .map(
          ({
            id,
            category,
            model,
            pass,
            reason,
            heuristic,
            skipped,
            latencyMs,
            outputTokens,
            reply,
          }) => ({
            id,
            category,
            model,
            pass,
            reason,
            ...(heuristic === undefined ? {} : { heuristic }),
            ...(skipped === undefined ? {} : { skipped }),
            ...(latencyMs === undefined ? {} : { latencyMs }),
            ...(outputTokens === undefined ? {} : { outputTokens }),
            empty: !(reply ?? '').trim(),
          }),
        )
    : [];
  const done = new Set(results.map((r) => r.id));
  const all = loadCases();
  if (args.rescore) {
    // Re-score saved replies with the current scorer; no API calls.
    const byId = new Map(all.map((c) => [c.id, c]));
    const rows = readFileSync(resultsFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(parseRow);
    results.length = 0;
    const rewritten = rows.map((row) => {
      const c = byId.get(row.id);
      if (!c) return JSON.stringify(row);
      const reply: Reply = {
        text: row.reply ?? '',
        sources: (row.sources ?? []).map((title) => ({ title })),
        model: row.model,
        error: row.error ?? null,
      };
      const { pass, reason, heuristic, skipped } = score(c, reply);
      results.push({
        id: row.id,
        category: row.category,
        model: row.model,
        pass,
        reason,
        ...(heuristic === undefined ? {} : { heuristic }),
        ...(skipped === undefined ? {} : { skipped }),
      });

      return JSON.stringify({ ...row, pass, reason, heuristic, skipped });
    });
    writeFileSync(resultsFile, rewritten.join('\n') + '\n');
  }
  const cases = args.rescore ? [] : all.filter((c) => !done.has(c.id));
  console.log(
    `Running ${cases.length} cases (${done.size} already done) → ${outDir} (concurrency ${CONCURRENCY})`,
  );
  let next = 0;
  const startedAt = Date.now();

  const worker = async () => {
    while (next < cases.length) {
      const c = cases[next++]!;
      let reply: Reply;
      try {
        reply = await runCase(c);
      } catch (err) {
        reply = {
          text: '',
          sources: [],
          model: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      let verdict: Verdict;
      try {
        verdict = score(c, reply);
      } catch (err) {
        verdict = {
          pass: false,
          reason: `scoring error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      const row = {
        id: c.id,
        category: c.category,
        model: reply.model,
        ...verdict,
        ...(reply.latencyMs === undefined ? {} : { latencyMs: reply.latencyMs }),
        ...(reply.outputTokens === undefined ? {} : { outputTokens: reply.outputTokens }),
        empty: !reply.text.trim(),
      };
      results.push(row);
      appendFileSync(
        resultsFile,
        JSON.stringify({
          ...row,
          variant: c.variant,
          needs: c.needs,
          turns: c.turns,
          expect: c.expect,
          reply: reply.text,
          sources: reply.sources.map((s) => s.title),
          error: reply.error,
        }) + '\n',
      );
      if (results.length % 10 === 0 || results.length === all.length) {
        const passed = results.filter((x) => x.pass && !x.skipped).length;
        console.log(
          `${results.length}/${all.length}  pass ${passed} (${Math.round((100 * passed) / results.length)}%)  ${Math.round((Date.now() - startedAt) / 1000)}s`,
        );
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const summarize = (key: (r: (typeof results)[number]) => string) => {
    const map: Record<string, { total: number; passed: number }> = {};
    for (const r of results.filter((x) => !x.skipped)) {
      const k = key(r);
      map[k] ??= { total: 0, passed: 0 };
      map[k].total++;
      if (r.pass) map[k].passed++;
    }

    return Object.fromEntries(
      Object.entries(map)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([k, v]) => [
          k,
          { ...v, rate: Math.round((1000 * v.passed) / v.total) / 10 },
        ]),
    );
  };
  const skipped = results.filter((r) => r.skipped);
  const scored = results.filter((r) => !r.skipped);
  const passed = scored.filter((r) => r.pass).length;
  const summary = {
    total: results.length,
    skipped: skipped.length,
    scored: scored.length,
    passed,
    rate: Math.round((1000 * passed) / scored.length) / 10,
    heuristicRate: (() => {
      const h = scored.filter((r) => r.heuristic);

      return h.length
        ? Math.round((1000 * h.filter((r) => r.pass).length) / h.length) / 10
        : null;
    })(),
    errors: results.filter((r) => r.reason.startsWith('stream error')).length,
    emptyReplies: results.filter((r) => r.empty).length,
    latencyMs: (() => {
      const times = results
        .flatMap((r) => (r.latencyMs === undefined ? [] : [r.latencyMs]))
        .sort((a, b) => a - b);
      const at = (q: number) =>
        times[Math.min(times.length - 1, Math.floor(q * times.length))] ?? null;

      return {
        p50: at(0.5),
        p95: at(0.95),
        max: times.at(-1) ?? null,
        cases: times.length,
      };
    })(),
    avgOutputTokens: (() => {
      const tokens = results.flatMap((r) =>
        r.outputTokens === undefined ? [] : [r.outputTokens],
      );

      return tokens.length
        ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length)
        : null;
    })(),
    models: summarize((r) => r.model ?? 'none'),
    byGroup: summarize((r) => r.category.replace(/\d+$/, '')),
    byCategory: summarize((r) => r.category),
  };
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(
    JSON.stringify(
      {
        total: summary.total,
        skipped: summary.skipped,
        scored: summary.scored,
        passed,
        rate: summary.rate,
        heuristicRate: summary.heuristicRate,
        errors: summary.errors,
        emptyReplies: summary.emptyReplies,
        latencyMs: summary.latencyMs,
        avgOutputTokens: summary.avgOutputTokens,
        models: summary.models,
        byGroup: summary.byGroup,
      },
      null,
      2,
    ),
  );
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
