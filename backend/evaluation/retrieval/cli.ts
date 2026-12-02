import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { QueryNormalizer } from '@/services/chat/1Preprocessing/index.js';
import { type RetrievalResult, RetrievalService } from '@/services/chat/2Retrieval/retrieval.service.js';

type Case = Readonly<{
  id: string;
  question: string;
  previous?: string;
  movie?: string;
  sections?: string[];
  offTopic?: boolean;
}>;

type Verdict = Readonly<{ movieMatched: boolean; evidenceFound: boolean; passed: boolean; detail: string }>;

class RetrievalEvaluation {

  // Runs every case through retrieval (no model calls) and prints one line per case, then the totals.
  static async run(path: string): Promise<void> {

    const cases = JSON.parse(await readFile(path, 'utf8')) as Case[];
    const verdicts: Verdict[] = [];
    for (const evalCase of cases) {

      const result = await RetrievalService.retrieve({
        question: evalCase.question,
        searchText: QueryNormalizer.normalize(evalCase.question),
        requested: [],
        section: null,
        previousQuestions: evalCase.previous ? [evalCase.previous] : [],
      });
      const verdict = RetrievalEvaluation.judge(evalCase, result);
      verdicts.push(verdict);
      console.log(`${verdict.passed ? 'PASS' : 'FAIL'}  ${evalCase.id.padEnd(24)} ${verdict.detail}`);

    }

    const onTopic = cases.filter(({ offTopic }) => !offTopic).length;
    const named = cases.filter(({ sections, offTopic }) => !offTopic && sections).length;
    const offTopic = cases.length - onTopic;
    const count = (pick: (verdict: Verdict, index: number) => boolean): number => verdicts.filter(pick).length;
    const movieMatched = count((verdict, index) => !cases[index]?.offTopic && verdict.movieMatched);
    const evidenceFound = count((verdict, index) => Boolean(cases[index]?.sections) && verdict.evidenceFound);
    const offTopicPassed = count((verdict, index) => Boolean(cases[index]?.offTopic) && verdict.passed);

    console.log('');
    console.log(`passed            ${count(({ passed }) => passed)}/${cases.length}`);
    console.log(`movie found       ${movieMatched}/${onTopic}`);
    console.log(`section in top 8  ${evidenceFound}/${named}`);
    console.log(`off-topic ignored ${offTopicPassed}/${offTopic}`);

  }

  // On-topic: the expected movie is matched or among the chunks, and (when sections are given) one of its chunks
  // from those sections comes back. Off-topic: retrieval says not relevant.
  private static judge(evalCase: Case, result: RetrievalResult): Verdict {

    const { movie, sections, offTopic } = evalCase;
    const returned = result.chunks.map(({ movieTitle, section }) => `${movieTitle ?? '?'} / ${section ?? '?'}`);
    const matchedTitles = result.matched.map(({ title }) => title);

    if (offTopic) {

      const verdict: Verdict = {
        movieMatched: false,
        evidenceFound: false,
        passed: !result.relevant,
        detail: `relevant=${result.relevant} top=${result.topSimilarity.toFixed(2)}`,
      };

      return verdict;

    }

    const movieChunks = result.chunks.filter(({ movieTitle }) => movieTitle === movie);
    const movieMatched = matchedTitles.includes(movie ?? '') || movieChunks.length > 0;
    const evidenceFound = sections ? movieChunks.some(({ section }) => sections.includes(section ?? '')) : movieMatched;
    const verdict: Verdict = {
      movieMatched,
      evidenceFound,
      passed: movieMatched && evidenceFound,
      detail: `matched=[${matchedTitles.join(', ')}] dropped=${result.droppedByFloor} chunks=[${returned.join('; ')}]`,
    };

    return verdict;

  }

}

await RetrievalEvaluation.run(resolve('evaluation/retrieval/cases.json'));
process.exit(0);
