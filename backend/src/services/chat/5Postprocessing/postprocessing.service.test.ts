import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DbOperation, type DbResult, PostprocessingService } from './postprocessing.service.js';

const references = [{ ref: '1' }, { ref: '2' }, { ref: 'F1' }];

const top: DbOperation = { op: 'top', where: {}, sort: { field: 'box_office', direction: 'desc' }, limit: 3, exclude: [] };

const rows: DbResult = {
  rows: [
    { movieId: 'm1', title: 'Avatar', year: 2009, runtimeMinutes: 162, boxOffice: 2_923_000_000, wikipediaUrl: '' },
    { movieId: 'm2', title: 'Untitled', year: null, runtimeMinutes: 85, boxOffice: 500_000_000, wikipediaUrl: '' },
  ],
  count: null,
};

describe('PostprocessingService.parse', () => {

  it('takes out a valid <db> lookup and keeps the lead-in text', () => {

    const parsed = PostprocessingService.parse('Here they are: <db>{"op":"top","sort":{"field":"box_office"},"limit":3}</db>');

    assert.equal(parsed.text, 'Here they are:');
    assert.equal(parsed.operation?.op, 'top');
    assert.deepEqual(parsed.operation?.sort, { field: 'box_office', direction: 'desc' });
    assert.equal(parsed.invalid, false);

  });

  it('marks a lookup that fails the whitelist or is not JSON as invalid', () => {

    const noCriteria = { text: 'x', operation: null, invalid: true, error: 'where: filter needs at least one where field' };
    assert.deepEqual(PostprocessingService.parse('x <db>{"op":"filter"}</db>'), noCriteria);
    const notJson = { text: 'x', operation: null, invalid: true, error: 'the <db> block is not valid JSON' };
    assert.deepEqual(PostprocessingService.parse('x <db>{nope</db>'), notJson);
    assert.deepEqual(PostprocessingService.parse('x <db>{"op":"count","sql":"drop"}</db>').invalid, true);

  });

  it('says which field was wrong and what was sent, for the model to correct', () => {

    const { error } = PostprocessingService.parse('x <db>{"op":"filter","where":{"actor":"A","star":"B"}}</db>');
    const limit = PostprocessingService.parse('x <db>{"op":"top","sort":"year","limit":50}</db>').error;

    assert.match(error ?? '', /^where: Unrecognized key\(s\) in object: 'star'/u);
    assert.match(limit ?? '', /^limit: .*\(sent 50\)$/u);

  });

  it('reads several names, named titles, exclusions and a bare sort field', () => {

    const reply = '<db>{"op":"top","sort":"box_office","where":{"actor":["Christian Bale","Michael Caine"],'
      + '"title":["Heat","Up"],"not":{"genre":"War","director":"Christopher Nolan"},"company":"Pixar"}}</db>';
    const { operation } = PostprocessingService.parse(reply);

    assert.deepEqual(operation?.sort, { field: 'box_office', direction: 'desc' });
    assert.deepEqual(operation?.where.actor, ['Christian Bale', 'Michael Caine']);
    assert.deepEqual(operation?.where.title, ['Heat', 'Up']);
    assert.deepEqual(operation?.where.not, { genre: ['War'], director: ['Christopher Nolan'] });
    assert.equal(operation?.where.company, 'Pixar');

  });

  it('returns no operation for a reply without a lookup', () => {

    const plain = { text: 'Nolan directed it [F1].', operation: null, invalid: false, error: null };
    assert.deepEqual(PostprocessingService.parse('Nolan directed it [F1].'), plain);

  });

  it('normalises other citation styles into the prompt\'s labels', () => {

    assert.equal(PostprocessingService.parse('A【1†L1-L3】 B [S2] C [Source 3]').text, 'A[1] B [2] C [3]');
    assert.equal(PostprocessingService.parse('A [1, 2] B [F1; 3] C [1 and 2]').text, 'A [1][2] B [F1][3] C [1][2]');

  });

  it('leaves non-citation brackets alone and removes stray tags', () => {

    assert.equal(PostprocessingService.parse('A [director\'s cut] </facts><retrieve movie="X"/> B').text, 'A [director\'s cut]  B');

  });

});

describe('PostprocessingService.listRows', () => {

  it('lists titles with years and the sorted-on box office', () => {

    assert.equal(PostprocessingService.listRows(top, rows), '- Avatar (2009), $2.92 billion\n- Untitled, $500 million');

  });

  it('shows runtimes when the lookup filtered on runtime', () => {

    const shorter: DbOperation = { op: 'filter', where: { runtime: { lt: 90 } }, limit: 10, exclude: [] };

    assert.equal(PostprocessingService.listRows(shorter, rows), '- Avatar (2009), 162 min\n- Untitled, 85 min');

  });

  it('answers a count with the number of movies', () => {

    assert.equal(PostprocessingService.listRows({ ...top, op: 'count' }, { rows: [], count: 7 }), '7 movies.');

  });

  it('says nothing matched when a lookup returns no rows', () => {

    assert.match(PostprocessingService.listRows(top, { rows: [], count: null }), /couldn't find any movies/u);

  });

});

describe('PostprocessingService.finish', () => {

  it('renumbers citations in order of first use and returns only the cited references', () => {

    const { message, cited } = PostprocessingService.finish('B [2]. A [F1]. B again [2].', references);

    assert.equal(message, 'B [1]. A [2]. B again [1].');
    assert.deepEqual(cited, [{ ref: '2' }, { ref: 'F1' }]);

  });

  it('drops citations to unknown labels and tidies repeated or comma-separated ones', () => {

    const { message } = PostprocessingService.finish('A [1][1], [2] [9].', references);

    assert.equal(message, 'A [1][2].');

  });

  it('removes repeated paragraphs, control characters and trailing spaces', () => {

    const { message } = PostprocessingService.finish('Same [1]\r\n\r\nsame [1]\n\nNext\u0007 line   ', references);

    assert.equal(message, 'Same [1]\n\nNext line');

  });

  it('closes an unclosed code fence', () => {

    assert.equal(PostprocessingService.finish('```\ncode', []).message, '```\ncode\n```');

  });

  it('removes scripts and neutralises unsafe link schemes but keeps web links', () => {

    const { message } = PostprocessingService.finish(
      '<script>alert(1)</script>[a](javascript:alert(1)) [b](data:text/html,x) [c](https://en.wikipedia.org)',
      [],
    );

    assert.equal(message, '[a](about:blank) [b](about:blank) [c](https://en.wikipedia.org)');

  });

});
