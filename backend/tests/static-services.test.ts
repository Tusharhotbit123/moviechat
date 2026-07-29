import { describe, expect, it } from 'vitest';
import { AuthService, TokenService } from '@/services/auth';
import { ConversationManagerService, LlmChatService } from '@/services/chat';
import {
  EtlService,
  LiveMovieSyncService,
  LocalEmbeddingService,
} from '@/services/embeddings';
import { RetrievalService } from '@/services/rag';

const expectStatic = (target: object, method: string) => {
  expect(Object.getOwnPropertyDescriptor(target, method)?.value).toBeTypeOf('function');
};

describe('static service APIs', () => {
  it('exposes auth operations statically', () => {
    expectStatic(AuthService, 'register');
    expectStatic(AuthService, 'login');
    expectStatic(AuthService, 'refresh');
    expectStatic(AuthService, 'logout');
    expectStatic(TokenService, 'issue');
  });

  it('exposes chat and retrieval operations statically', () => {
    expectStatic(ConversationManagerService, 'respond');
    expectStatic(LlmChatService, 'stream');
    expectStatic(RetrievalService, 'retrieve');
  });

  it('exposes ETL operations statically', () => {
    expectStatic(EtlService, 'ingest');
    expectStatic(LiveMovieSyncService, 'sync');
    expectStatic(LocalEmbeddingService, 'embed');
  });
});
