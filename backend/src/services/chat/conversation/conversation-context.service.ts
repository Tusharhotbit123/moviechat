import type {
  ConversationContextEntry,
  ConversationContextGroup,
  ConversationDiscourseEntity,
  ConversationReference,
  ConversationResolutionResult,
  PendingConversationReference,
  ResolvedConversationEntity,
} from '@/interfaces/conversations';
import {
  Intent,
  type QueryEntityType,
  type QueryUnderstanding,
} from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { contentTokens } from '@/services/chat/query-understanding/entity-linker.service.js';
import type { QueryExtraction } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';
import type { QuerySpan } from '@/interfaces/query-understanding';

/** Below this many content words, an unresolved pronoun leaves the question unanswerable. */
const SELF_CONTAINED_CONTENT_TOKENS = 4;

const PEOPLE: readonly QueryEntityType[] = [
  'PERSON',
  'ACTOR',
  'DIRECTOR',
  'WRITER',
  'COMPOSER',
  'PRODUCER',
  'CHARACTER',
];
const REFERENCES =
  /\b(?:the\s+first(?:\s+(?:one|movie|film))?|first\s+(?:one|movie|film)|(?:the\s+)?former|the\s+second(?:\s+(?:one|movie|film))?|second\s+(?:one|movie|film)|the\s+other\s+one|(?:the\s+)?latter|which\s+(?:one|movie|film)|this\s+one|that\s+one|(?:these|those|both)\s+(?:movies?|films?)|they|them|their|he|him|his|she|her|hers|it|its|(?:this|that|the)\s+(?:director|actor|movie|film|character|franchise)|the\s+previous\s+(?:movie|film)|(?:the\s+)?(?:sequel|prequel))\b/giu;
type Candidate = {
  type: QueryEntityType;
  name: string;
  members: readonly string[];
  plural: boolean;
  role: string | null;
  position: number;
};

export class ConversationContextService {
  static resolve(
    query: CanonicalQuery,
    extraction: QueryExtraction & Readonly<{ titleSpans?: readonly QuerySpan[] }>,
    stack: readonly ConversationContextEntry[],
  ): ConversationResolutionResult {
    const rawQuery = query.originalQuery;
    const titleSpans = extraction.titleSpans ?? [];
    // A question that names its own subject ("a linguist ... how she perceives
    // time") does not depend on an earlier turn, so a dangling pronoun in it is
    // left alone instead of triggering clarification.
    const selfContained =
      extraction.entities.length > 0 ||
      contentTokens(rawQuery).length >= SELF_CONTAINED_CONTENT_TOKENS;
    const lowerQuery = rawQuery.toLocaleLowerCase();
    const discourse: ConversationDiscourseEntity[] = extraction.entities.map(
      ({ type, name }) => {
        const value = name.toLocaleLowerCase();
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        const resolvedType =
          new RegExp(`\\b(?:played|portrays?)\\s+${escaped}\\s+in\\b`, 'iu').test(
            rawQuery,
          ) ||
          new RegExp(
            `\\b${escaped}\\s+and\\s+(?:his|her|their)\\s+relationship\\s+with\\b`,
            'iu',
          ).test(rawQuery)
            ? 'CHARACTER'
            : new RegExp(
                  `\\brelationship\\s+with\\s+(?:the\\s+)?${escaped}(?:\\b|(?=[.!?,]))`,
                  'iu',
                ).test(rawQuery)
              ? 'FRANCHISE'
              : type;

        return {
          type: resolvedType,
          name,
          role: resolvedType.toLocaleLowerCase(),
          mentionIndex: Math.max(0, lowerQuery.indexOf(value)),
        };
      },
    );
    const current: Candidate[] = discourse.map(({ type, name, role, mentionIndex }) => ({
      type,
      name,
      role,
      position: mentionIndex,
      plural: false,
      members: [name],
    }));
    const currentMovies = current.filter(({ type }) => type === 'MOVIE');
    if (currentMovies.length > 1)
      current.push({
        type: 'MOVIE',
        name: currentMovies.map(({ name }) => name).join(' and '),
        role: 'comparison',
        position: Math.max(...currentMovies.map(({ position }) => position)),
        plural: true,
        members: currentMovies.map(({ name }) => name),
      });

    const scopes: Candidate[][] = [current];
    for (const entry of stack.slice(0, 6)) {
      const candidates: Candidate[] = entry.entities.map(
        ({ type, name, role }, position) => ({
          type,
          name,
          role,
          position,
          plural: false,
          members: [name],
        }),
      );
      for (const group of entry.groups)
        candidates.push(
          ...group.members.map((name, position) => ({
            type: group.type,
            name,
            role: group.kind,
            position,
            plural: false,
            members: [name],
          })),
          {
            type: group.type,
            name: group.members.join(' and '),
            role: group.kind,
            position: -1,
            plural: true,
            members: group.members,
          },
        );
      scopes.push(candidates);
    }

    const references: ConversationReference[] = [];
    const resolvedEntities: ResolvedConversationEntity[] = [];
    const pending: PendingConversationReference[] = [];
    const replacements: Array<{ start: number; end: number; value: string }> = [];
    for (const match of rawQuery.matchAll(REFERENCES)) {
      const text = match[0];
      const start = match.index;
      const end = start + text.length;
      // "It", "Her" or "Up" inside a linked title is part of the title.
      if (titleSpans.some((span) => start < span.end && end > span.start)) continue;
      // "the movie Her" introduces a title rather than referring back.
      if (
        /^(?:this|that|the)\s+(?:movie|film)$/iu.test(text) &&
        titleSpans.some(
          (span) => span.start >= end && !rawQuery.slice(end, span.start).trim(),
        )
      )
        continue;
      const first = /\b(?:first|former)\b/iu.test(text)
        ? 0
        : /\b(?:second|other|latter)\b/iu.test(text)
          ? 1
          : null;
      const comparison =
        /\bwhich\s+one\b/iu.test(text) &&
        /\b(?:first|earlier|later|longer|shorter|better|older|newer|higher|lower|more|less)\b/iu.test(
          rawQuery,
        );
      const plural =
        comparison ||
        /^(?:these|those|both)\s+(?:movies?|films?)$|^(?:they|them|their)$/iu.test(text);
      const possessive =
        /^(?:his|hers|their|its)$/iu.test(text) ||
        (/^her$/iu.test(text) &&
          /\b(?:role|movies?|films?|awards?|career|performance)\b/iu.test(
            rawQuery.slice(start),
          ));
      const expected: readonly QueryEntityType[] = /director/iu.test(text)
        ? ['DIRECTOR']
        : /actor/iu.test(text)
          ? ['ACTOR', 'PERSON']
          : /\b(?:he|him|his|she|her|hers)\b/iu.test(text)
            ? PEOPLE
            : /character/iu.test(text)
              ? ['CHARACTER']
              : /franchise/iu.test(text)
                ? ['FRANCHISE']
                : /sequel|prequel/iu.test(text)
                  ? ['MOVIE', 'FRANCHISE']
                  : ['MOVIE'];
      let candidates: Candidate[] = [];
      if (first !== null) {
        for (const scope of scopes) {
          const group = scope.find(
            ({ type, role, plural }) =>
              type === 'MOVIE' && role === 'comparison' && plural,
          );
          const name = group?.members[first];
          if (group && name) {
            candidates = [{ ...group, name, plural: false, members: [name] }];
            break;
          }
        }
      } else {
        for (const scope of scopes) {
          candidates = scope.filter(
            ({ type, plural: candidatePlural, role }) =>
              candidatePlural === plural &&
              (expected.includes(type) ||
                (expected.includes('PERSON') && PEOPLE.includes(type))) &&
              (!comparison || role === 'comparison'),
          );
          if (candidates.length) break;
        }
      }

      if (!candidates.length && selfContained) continue;
      const selected = candidates.length === 1 ? candidates[0] : null;
      const status = !candidates.length
        ? 'UNRESOLVED'
        : selected
          ? 'RESOLVED'
          : 'AMBIGUOUS';
      references.push({
        reference: text,
        resolvedTo: selected ? selected.members : [],
        status,
        candidates: candidates.map(({ type, name }) => ({ type, name })),
      });
      if (!selected) {
        pending.push({
          start,
          end: start + text.length,
          expectedTypes: expected,
          cardinality: plural ? 'PLURAL' : 'SINGULAR',
          candidates: candidates.map(({ type, name }) => ({ type, name })),
        });
        continue;
      }
      for (const name of selected.members)
        resolvedEntities.push({ type: selected.type, name, normalizedName: name });
      const joined = selected.members.join(' and ');
      replacements.push({
        start,
        end: start + text.length,
        value: /sequel|prequel/iu.test(text)
          ? `${/prequel/iu.test(text) ? 'prequel' : 'sequel'} to ${joined}`
          : possessive
            ? `${joined}${joined.endsWith('s') ? "'" : "'s"}`
            : joined,
      });
    }

    const status = references.some(({ status }) => status === 'AMBIGUOUS')
      ? 'AMBIGUOUS'
      : references.some(({ status }) => status === 'UNRESOLVED')
        ? 'UNRESOLVED'
        : 'RESOLVED';

    return {
      status,
      rawQuery,
      resolvedQuery: [...replacements]
        .sort((a, b) => b.start - a.start)
        .reduce(
          (value, item) =>
            `${value.slice(0, item.start)}${item.value}${value.slice(item.end)}`,
          rawQuery,
        ),
      resolvedEntities: [
        ...new Map(
          resolvedEntities.map((entity) => [
            `${entity.type}:${entity.name.toLocaleLowerCase()}`,
            entity,
          ]),
        ).values(),
      ],
      conversationReferences: references,
      pendingClarification: pending.length
        ? { originalQuery: rawQuery, references: pending }
        : null,
    };
  }

  /** The question to ask back when a reference in the query could not be resolved. */
  static clarificationQuestion(resolution: ConversationResolutionResult): string {
    const reference = resolution.conversationReferences.find(
      ({ status }) => status !== 'RESOLVED',
    );
    const names = [...new Set(reference?.candidates.map(({ name }) => name) ?? [])];
    if (reference?.status === 'AMBIGUOUS' && names.length > 1)
      return `Do you mean ${names.slice(0, 3).join(' or ')}?`;
    const types = reference?.candidates.map(({ type }) => type) ?? [];
    if (
      reference &&
      (/\b(?:movie|film|one|it|its)\b/iu.test(reference.reference) ||
        types.includes('MOVIE'))
    )
      return 'Which movie are you referring to?';
    if (
      reference &&
      (/\b(?:he|him|his|she|her|director|actor|person)\b/iu.test(reference.reference) ||
        types.some((type) => PEOPLE.includes(type) && type !== 'CHARACTER'))
    )
      return 'Which person are you referring to?';

    return 'Which person or movie are you referring to?';
  }

  static createEntry(understanding: QueryUnderstanding): ConversationContextEntry | null {
    const movies = understanding.entities
      .filter(({ type }) => type === 'MOVIE')
      .map(({ name }) => name);

    const kind: ConversationContextGroup['kind'] | null =
      understanding.intent === Intent.COMPARISON
        ? 'comparison'
        : [
              Intent.RECOMMENDATION,
              Intent.LIST_RECOMMENDATION,
              Intent.SIMILAR_MOVIES,
            ].includes(understanding.intent)
          ? 'recommendation'
          : movies.length > 1
            ? 'result'
            : null;

    const members = [
      ...new Set([
        ...(kind === 'comparison' ? understanding.entities.map(({ name }) => name) : []),
        ...movies,
      ]),
    ];

    const groups: ConversationContextGroup[] =
      kind && members.length > 1 ? [{ type: 'MOVIE', kind, members }] : [];

    const grouped = new Set(
      groups.flatMap(({ members: groupedMembers }) =>
        groupedMembers.map((name) => name.toLocaleLowerCase()),
      ),
    );

    const entities = understanding.entities
      .filter(
        ({ type, name }) => type !== 'MOVIE' || !grouped.has(name.toLocaleLowerCase()),
      )
      .map(({ type, name }) => ({ type, name, role: type.toLocaleLowerCase() }));

    return entities.length || groups.length ? { entities, groups } : null;
  }
}
