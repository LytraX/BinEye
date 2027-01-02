import { headerNames, headerValues } from './request-headers';

describe('the headers that are offered', () => {
  it('have those that begin with the text first, and are all without one', () => {
    expect(headerNames('CONTENT')[0]).toBe('Content-Type');
    expect(headerNames('type')).toEqual(['Content-Type']);
    expect(headerNames('mod')).toEqual(['If-Modified-Since', 'If-Unmodified-Since']);
    expect(headerNames('X-Mine')).toEqual([]);
    expect(headerNames()).toContain('User-Agent');
  });

  it('leave out what the host writes itself', () => {
    for (const name of ['Connection', 'Content-Length', 'Transfer-Encoding'])
      expect(headerNames()).not.toContain(name);
  });

  it('have the usual values of a known name, however it is written', () => {
    expect(headerValues('accept', 'json')).toEqual(['application/json']);
    expect(headerValues(' Cache-Control ')).toContain('no-cache');
    expect(headerValues('Authorization')).toEqual([]);
    expect(headerValues('X-Mine')).toEqual([]);
  });
});
