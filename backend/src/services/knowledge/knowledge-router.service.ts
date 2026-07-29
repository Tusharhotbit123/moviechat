import {
  knowledgeRetrievalPlanSchema,
  type AnswerType,
  type KnowledgeMethod,
  type KnowledgeRetrievalPlan,
  type KnowledgeRoute,
  type KnowledgeSection,
  type MovieQueryIR,
} from '@/interfaces';
import { logger } from '@/logger';

const route = (
  section: KnowledgeSection,
  method: KnowledgeMethod,
  priority: number,
  required = false,
): KnowledgeRoute => ({ section, method, priority, required });

const propertyRoutes: Record<string, KnowledgeRoute[]> = {
  BUDGET: [route('BUDGET', 'STRUCTURED', 100, true)],
  BOX_OFFICE: [route('BOX_OFFICE', 'STRUCTURED', 100, true)],
  AWARD: [route('AWARDS', 'STRUCTURED', 100, true)],
  AWARDS: [route('AWARDS', 'STRUCTURED', 100, true)],
  CAST: [route('CAST', 'STRUCTURED', 100, true)],
  CHARACTER: [
    route('CAST', 'STRUCTURED', 100, true),
    route('CHARACTERS', 'VECTOR', 85),
  ],
  FILMOGRAPHY: [route('CAST', 'GRAPH', 100, true)],
  ACTOR: [
    route('CAST', 'STRUCTURED', 100, true),
    route('CAST', 'GRAPH', 70),
  ],
  DIRECTOR: [
    route('CREW', 'STRUCTURED', 100, true),
    route('CREW', 'GRAPH', 70),
  ],
  CREW: [route('CREW', 'STRUCTURED', 100, true)],
  RUNTIME: [route('METADATA', 'STRUCTURED', 100, true)],
  RELEASE_DATE: [route('RELEASE_INFORMATION', 'STRUCTURED', 100, true)],
  GENRE: [route('GENRES', 'STRUCTURED', 100, true)],
  GENRES: [route('GENRES', 'STRUCTURED', 100, true)],
  PRODUCTION: [route('PRODUCTION', 'VECTOR', 90, true), route('CREW', 'STRUCTURED', 75)],
  FRANCHISE: [route('FRANCHISE', 'GRAPH', 100, true)],
  SEQUELS: [route('FRANCHISE', 'GRAPH', 100, true)],
  PREQUELS: [route('FRANCHISE', 'GRAPH', 100, true)],
};

const routesForType: Record<AnswerType, KnowledgeRoute[]> = {
  PLOT: [
    route('PLOT', 'VECTOR', 100, true),
    route('CHARACTERS', 'VECTOR', 75),
    route('TIMELINE', 'VECTOR', 70),
  ],
  SUMMARY: [
    route('DETAILED_SUMMARY', 'VECTOR', 100, true),
    route('PLOT', 'VECTOR', 85),
    route('THEMES', 'VECTOR', 65),
  ],
  ENDING: [
    route('ENDING', 'VECTOR', 100, true),
    route('PLOT', 'VECTOR', 75),
    route('THEMES', 'VECTOR', 65),
  ],
  FACT: [
    route('METADATA', 'STRUCTURED', 100, true),
  ],
  FACT_COLLECTION: [
    route('METADATA', 'STRUCTURED', 100, true),
    route('AWARDS', 'STRUCTURED', 90),
    route('BUDGET', 'STRUCTURED', 85),
    route('BOX_OFFICE', 'STRUCTURED', 85),
  ],
  TRIVIA: [
    route('TRIVIA', 'VECTOR', 100, true),
    route('PRODUCTION', 'VECTOR', 75),
    route('BEHIND_THE_SCENES', 'VECTOR', 70),
  ],
  CAST: [
    route('CAST', 'STRUCTURED', 100, true),
    route('CHARACTERS', 'VECTOR', 65),
  ],
  DIRECTOR: [
    route('CREW', 'STRUCTURED', 100, true),
    route('PRODUCTION', 'VECTOR', 55),
  ],
  TIMELINE: [
    route('TIMELINE', 'VECTOR', 100, true),
    route('PLOT', 'VECTOR', 75),
  ],
  COMPARISON: [
    route('METADATA', 'STRUCTURED', 100, true),
    route('THEMES', 'VECTOR', 85),
    route('GENRES', 'STRUCTURED', 80),
    route('RATINGS', 'STRUCTURED', 75),
    route('PRODUCTION', 'VECTOR', 65),
  ],
  RECOMMENDATION: [
    route('RECOMMENDATION_GRAPH', 'GRAPH', 100, true),
    route('SIMILAR_MOVIES', 'GRAPH', 90),
    route('GENRES', 'STRUCTURED', 75),
    route('THEMES', 'VECTOR', 55),
  ],
  SEARCH_RESULTS: [
    route('RECOMMENDATION_GRAPH', 'GRAPH', 100, true),
    route('SIMILAR_MOVIES', 'GRAPH', 90),
    route('GENRES', 'STRUCTURED', 75),
    route('THEMES', 'VECTOR', 55),
  ],
  GENERAL_CHAT: [route('METADATA', 'STRUCTURED', 1)],
  INTRODUCTION: [route('METADATA', 'STRUCTURED', 1)],
  UNKNOWN: [route('METADATA', 'STRUCTURED', 50, true)],
};

const unique = (routes: KnowledgeRoute[]): KnowledgeRoute[] =>
  [...new Map(routes
    .sort((left, right) => right.priority - left.priority)
    .map((item) => [`${item.method}:${item.section}`, item])).values()];

export class KnowledgeRouter {
  static route(answerType: AnswerType, ir: MovieQueryIR): KnowledgeRetrievalPlan {
    const property = ir.property?.toLocaleUpperCase();
    const explicit = [
      ...(property ? propertyRoutes[property] ?? [] : []),
      ...(ir.properties ?? []).flatMap((item) =>
        propertyRoutes[item.toLocaleUpperCase()] ?? []),
    ];
    const sectionProperty = ir.section?.toLocaleUpperCase().replaceAll(' ', '_');
    const routes = unique([
      ...explicit,
      ...(sectionProperty ? propertyRoutes[sectionProperty] ?? [] : []),
      ...(explicit.length || (sectionProperty && propertyRoutes[sectionProperty]?.length)
        ? [] : routesForType[answerType]),
    ]);
    const plan = knowledgeRetrievalPlanSchema.parse({
      answerType,
      movieQueryIr: ir,
      routes,
      reuseProfile: ir.conversation.dependency === 'FOLLOW_UP'
        || ir.conversation.dependency === 'CLARIFICATION',
    });
    logger.info({
      answerType,
      task: ir.task,
      knowledgeRoute: plan.routes.map(({ section, method }) => `${method}:${section}`),
      reuseProfile: plan.reuseProfile,
    }, 'Knowledge route selected');

    return plan;
  }
}
