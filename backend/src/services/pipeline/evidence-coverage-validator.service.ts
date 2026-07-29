import type { EvidenceCoverageResult, LogicalPlan } from '@/interfaces/pipeline';
import type { ExecutionResult } from '@/interfaces/execution';

const normalized = (value: unknown) => String(value ?? '').replace(/\s+\(film\)$/i, '').trim().toLowerCase();
const sectionCoverage: Record<string, string[]> = {
  director: ['director', 'crew', 'summary', 'lead'],
  ending: ['ending', 'plot', 'themes'],
  quality: ['quality', 'reception', 'reviews', 'legacy'],
  characters: ['characters', 'cast', 'plot'],
  soundtrack: ['soundtrack', 'music'],
  score: ['score', 'music'],
  summary: ['summary', 'overview', 'lead'],
  overview: ['overview', 'summary', 'lead'],
  cast: ['cast', 'characters'],
  production: ['production', 'crew', 'behind_the_scenes'],
  trivia: ['trivia', 'production', 'behind_the_scenes'],
  timeline: ['timeline', 'plot'],
  budget: ['budget', 'metadata'],
  awards: ['awards', 'metadata'],
  'box office': ['box_office', 'metadata'],
};

export class EvidenceCoverageValidator {
  static validate(plan: LogicalPlan, result: ExecutionResult): EvidenceCoverageResult {
    const evidence = result.evidence?.items ?? [];
    const movieTitles = [
      ...(Array.isArray(result.structuredData.movies) ? result.structuredData.movies : [])
        .map((movie) => normalized((movie as Record<string, unknown>).title)),
      ...result.documents.map(({ title }) => normalized(title)),
    ];
    const requiredEntities = plan.requirements
      .filter(({ kind, required }) => kind === 'ENTITY' && required)
      .map(({ entity }) => entity ?? '');
    const resolvedCount = Array.isArray(result.structuredData.entityResolutions)
      ? result.structuredData.entityResolutions.filter((resolution) =>
        (resolution as Record<string, unknown>).resolved === true).length
      : 0;
    const missingEntities = requiredEntities.length > 0
      && (resolvedCount >= requiredEntities.length || movieTitles.length >= requiredEntities.length)
      ? []
      : requiredEntities.filter((entity) =>
        !movieTitles.some((title) => title === normalized(entity)));
    const availableSections = new Set(evidence.map(({ section }) => normalized(section)));
    const missingSections = plan.requirements
      .filter(({ kind, required }) => kind === 'EVIDENCE' && required)
      .map(({ section }) => section ?? '')
      .filter((section) => {
        const requested = normalized(section);
        const alternatives = sectionCoverage[requested] ?? [requested];

        return !alternatives.some((candidate) => availableSections.has(candidate));
      });
    const requiresEvidence = plan.requirements.some(({ kind }) =>
      kind === 'EVIDENCE' || kind === 'ENTITY');
    const valid = !missingEntities.length && !missingSections.length
      && (!requiresEvidence || evidence.length > 0);

    return {
      valid,
      missingEntities,
      missingSections,
      ...(!valid ? { reason: 'Execution did not cover all logical requirements' } : {}),
    };
  }
}
