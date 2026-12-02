import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ChatService } from './chat.service.js';

const notFound = 'I couldn\'t find that in the knowledge base.';

describe('ChatService.ground', () => {

  const references = [{ ref: '1' }, { ref: 'F1' }];

  it('accepts a reply that cites the supplied evidence', () => {

    const grounding = ChatService['ground'](' Released in 2010 [F1]. ', references);

    assert.deepEqual(grounding, { answer: 'Released in 2010 [F1].', grounded: true });

  });

  it('rejects a reply that states a figure without citing any evidence', () => {

    const grounding = ChatService['ground']('It was released in 2010.', references);

    assert.deepEqual(grounding, { answer: notFound, grounded: false });

  });

  it('accepts small talk and replies when no evidence was supplied', () => {

    assert.equal(ChatService['ground']('Hello! Ask me about movies.', references).grounded, true);
    assert.equal(ChatService['ground']('It came out in 2010.', []).grounded, true);

  });

  it('turns an empty reply into the not-found sentence', () => {

    assert.equal(ChatService['ground']('  ', references).answer, notFound);

  });

});

describe('ChatService.retrieveRequest', () => {

  it('reads the movie, year and section', () => {

    const request = ChatService['retrieveRequest']('<retrieve movie="Dune" year="1984" section="Plot"/>');

    assert.deepEqual(request, { movie: 'Dune', year: 1984, section: 'Plot' });

  });

  it('leaves out a missing year and section', () => {

    assert.deepEqual(ChatService['retrieveRequest']('<retrieve movie="Inception"/>'), { movie: 'Inception', year: null, section: null });

  });

  it('returns null without a tag or a movie', () => {

    assert.equal(ChatService['retrieveRequest']('Inception was directed by Christopher Nolan.'), null);
    assert.equal(ChatService['retrieveRequest']('<retrieve year="2010"/>'), null);

  });

});
