import { describe, expect, it } from 'vitest';
import { AuthService, TokenService } from '@/services/auth';
import { ConversationService } from '@/services/chat/conversation';
import { EtlService, LocalEmbeddingService } from '@/services/knowledge/embeddings';
import * as retrievalModule from '@/services/chat/retrieval';

const { ChatRetrievalService } = retrievalModule;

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
    expectStatic(ConversationService, 'respond');
    expectStatic(ChatRetrievalService, 'retrieve');
  });

  it('exposes only the retrieval facade from the retrieval module', () => {
    expect(Object.keys(retrievalModule)).toEqual(['ChatRetrievalService']);
  });

  it('exposes ETL operations statically', () => {
    expectStatic(EtlService, 'ingest');
    expectStatic(LocalEmbeddingService, 'embed');
  });
});
