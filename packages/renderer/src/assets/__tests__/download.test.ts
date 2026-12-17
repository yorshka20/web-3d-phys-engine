import { describe, expect, it } from 'vitest';
import { fetchBytes } from '../download';

describe('fetchBytes', () => {
  it('holds back what is asked for beyond its requests at once, and loses none of it', async () => {
    let open = 0;
    let most = 0;
    const fetchFn = (async (url: string) => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve));
      open--;
      // A failed one gives its turn on too
      return url === '7' ? new Response(null, { status: 404 }) : new Response(url);
    }) as typeof fetch;
    const results = await Promise.allSettled(
      Array.from({ length: 2000 }, (_, k) => fetchBytes(String(k), undefined, fetchFn)),
    );
    expect(most).toBe(256);
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
    const last = results[1999] as PromiseFulfilledResult<Uint8Array>;
    expect(new TextDecoder().decode(last.value)).toBe('1999');
  });
});
