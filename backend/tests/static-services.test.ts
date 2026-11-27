import { describe, expect, it } from 'vitest';
import { AuthService, TokenService } from '@/services/auth';
import { ConversationService } from '@/services/chat/conversation';
import { EtlService, LocalEmbeddingService } from '@/services/knowledge/embeddings';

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

  it('exposes chat operations statically', () => {
    expectStatic(ConversationService, 'respond');
  });

  it('exposes ETL operations statically', () => {
    expectStatic(EtlService, 'ingest');
    expectStatic(LocalEmbeddingService, 'embed');
  });
});
