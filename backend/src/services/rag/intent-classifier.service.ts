import type { IntentClassification } from '@/interfaces/rag';

const ASSETS: Array<[string, RegExp]> = [
  ['trailer', /\b(?:trailer|teaser)\b/i],
  ['poster', /\b(?:poster|wallpaper)\b/i],
  ['images', /\b(?:images?|backdrops?|stills?)\b/i],
  ['logo', /\blogos?\b/i],
  ['soundtrack', /\b(?:soundtracks?|spotify|apple music)\b/i],
  ['script', /\b(?:screenplay|scripts?)\b/i],
  ['subtitles', /\bsubtitles?\b/i],
  ['official_website', /\bofficial (?:site|website)\b/i],
  ['wikipedia', /\bwikipedia (?:page|link)\b/i],
];

export class IntentClassifierService {
  static classify(query: string): IntentClassification {
    const requestedAssets = ASSETS.filter(([, pattern]) => pattern.test(query)).map(
      ([asset]) => asset,
    );
    const deep =
      /\b(?:complete|comprehensive|in-depth|deep)\s+(?:audit|analysis|research|review)\b/i.test(
        query,
      ) ||
      /\b(?:every review|production history|behind the scenes|character psychology|compare critics|gather references)\b/i.test(
        query,
      );
    const live =
      /\b(?:latest|today|current|currently|recent|news|rumou?rs?|controversy|new interview|breaking|this week|this month)\b/i.test(
        query,
      );
    const metadata =
      /\b(?:runtime|budget|box office|revenue|release date|release status|certification|age rating|production compan(?:y|ies)|countr(?:y|ies)|languages?|collection|watch providers?|where (?:can|to) watch|streaming)\b/i.test(
        query,
      );

    if (deep)
      return {
        type: 'deep_research',
        preferredLayers: [1, 2, 3],
        requiresMetadata: true,
        requiresFreshness: true,
        requestedAssets,
      };
    if (requestedAssets.length)
      return {
        type: 'assets',
        preferredLayers: [4],
        requiresMetadata: false,
        requiresFreshness: false,
        requestedAssets,
      };
    if (live)
      return {
        type: 'live_information',
        preferredLayers: [3],
        requiresMetadata: false,
        requiresFreshness: true,
        requestedAssets: [],
      };
    if (metadata)
      return {
        type: 'metadata',
        preferredLayers: [2],
        requiresMetadata: true,
        requiresFreshness: false,
        requestedAssets: [],
      };

    return {
      type: 'knowledge',
      preferredLayers: [1],
      requiresMetadata: false,
      requiresFreshness: false,
      requestedAssets: [],
    };
  }
}
