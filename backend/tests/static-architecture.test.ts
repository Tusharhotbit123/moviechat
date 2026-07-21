import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const applicationRoots = ['controllers', 'gateways', 'repositories', 'services'];
const applicationClasses = [
  'AuthRepository',
  'ConversationRepository',
  'VectorRepository',
  'UserRepository',
  'AuthService',
  'TokenService',
  'RedisCacheService',
  'ChatService',
  'GroqChatService',
  'PromptService',
  'ConversationService',
  'LocalEmbeddingService',
  'RetrievalService',
  'UserService',
  'EtlService',
  'LiveMovieSyncService',
  'CsvDocumentSource',
  'JsonDocumentSource',
  'MarkdownDocumentSource',
  'TmdbDocumentSource',
  'TmdbService',
  'TmdbGateway',
];

const collectTypescript = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);

      return entry.isDirectory()
        ? collectTypescript(path)
        : Promise.resolve(path.endsWith('.ts') ? [path] : []);
    }),
  );

  return nested.flat();
};

describe('static-only backend architecture', () => {
  it('contains no application constructors or instance state', async () => {
    const files = (
      await Promise.all(
        applicationRoots.map((root) =>
          collectTypescript(join(process.cwd(), 'src', root)),
        ),
      )
    ).flat();

    for (const file of files) {
      const source = await readFile(file, 'utf8');
      expect(source, file).not.toMatch(/\bconstructor\s*\(/);
      expect(source, file).not.toMatch(/\bthis\s*\./);
    }
  });

  it('never constructs an application-owned class', async () => {
    const files = await collectTypescript(join(process.cwd(), 'src'));
    const pattern = new RegExp(`\\bnew\\s+(?:${applicationClasses.join('|')})\\s*\\(`);

    for (const file of files) {
      expect(await readFile(file, 'utf8'), file).not.toMatch(pattern);
    }
  });
});
