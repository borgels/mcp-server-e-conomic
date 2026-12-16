import { describe, expect, it, vi } from 'vitest';
import { EconomicClient, READ_RETRY_DELAYS_MS } from '../src/economic/client.js';
import { createEconomicGateway } from '../src/gateway.js';

function clientWith(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, readRetryDelaysMs: readonly number[] = [0, 0]) {
  return new EconomicClient({
    appSecretToken: 'app-secret',
    agreementGrantToken: 'grant-token',
    restBaseUrl: 'https://example.test',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    readRetryDelaysMs,
  });
}

/** Answers with the given statuses in turn (200 = a JSON body), the last one for every later call. */
function answers(...statuses: Array<number | Error>) {
  return vi.fn(async (_url: string, _init: RequestInit) => {
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    if (next instanceof Error) throw next;
    return next === 200
      ? Response.json({ ok: true })
      : new Response('<html>Bad gateway</html>', { status: next, headers: { 'content-type': 'text/html' } });
  });
}

describe('a read is tried again after a short outage at e-conomic', () => {
  it('waits two short pauses by default', () => {
    expect(READ_RETRY_DELAYS_MS).toEqual([300, 1_000]);
  });

  for (const status of [500, 502, 503, 504]) {
    it(`gets the answer when a GET first gets ${status}`, async () => {
      const fetchImpl = answers(status, 200);
      await expect(clientWith(fetchImpl).rest('/self')).resolves.toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  }

  it('gives up after two more tries and reports e-conomic’s last status', async () => {
    const fetchImpl = answers(502, 503, 502);
    await expect(clientWith(fetchImpl).rest('/self')).rejects.toMatchObject({ status: 502 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('tries again when the connection broke before an answer', async () => {
    const fetchImpl = answers(new TypeError('fetch failed'), 200);
    await expect(clientWith(fetchImpl).rest('/self')).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not try a timeout again: it has already waited the full time', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const fetchImpl = answers(timeout, 200);
    await expect(clientWith(fetchImpl).rest('/self')).rejects.toBe(timeout);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not try again for a status that will not pass (400, 401, 403, 404, 429)', async () => {
    for (const status of [400, 401, 403, 404, 429]) {
      const fetchImpl = answers(status, 200);
      await expect(clientWith(fetchImpl).rest('/self')).rejects.toMatchObject({ status });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('does not wait for a long Retry-After', async () => {
    const fetchImpl = vi.fn(async () => new Response('busy', { status: 503, headers: { 'retry-after': '120' } }));
    await expect(clientWith(fetchImpl).rest('/self')).rejects.toMatchObject({ status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('waits for a short Retry-After before the next try', async () => {
    const fetchImpl = vi
      .fn(async () => Response.json({ ok: true }))
      .mockImplementationOnce(async () => new Response('busy', { status: 503, headers: { 'retry-after': '1' } }));
    const started = Date.now();
    await expect(clientWith(fetchImpl).rest('/self')).resolves.toEqual({ ok: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('closes the body of an answer it does not use', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ pull() {}, cancel });
    const fetchImpl = vi
      .fn(async () => Response.json({ ok: true }))
      .mockImplementationOnce(async () => new Response(body, { status: 502 }));
    await expect(clientWith(fetchImpl).rest('/self')).resolves.toEqual({ ok: true });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not try again a TypeError that is not a broken connection', async () => {
    const fetchImpl = answers(new TypeError('Request with GET/HEAD method cannot have body.'), 200);
    await expect(clientWith(fetchImpl).rest('/self')).rejects.toThrow('cannot have body');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not try again once five seconds have passed since the read was first sent', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      let clock = 1_000_000;
      now.mockImplementation(() => clock);
      const fetchImpl = vi.fn(async () => {
        clock += 6_000; // e-conomic answered slowly
        return new Response('Gateway timeout', { status: 504 });
      });
      await expect(clientWith(fetchImpl).rest('/self')).rejects.toMatchObject({ status: 504 });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it('never sends a write twice', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const fetchImpl = answers(502, 200);
      await expect(clientWith(fetchImpl).rest('/journals/1/vouchers', { method, body: { a: 1 } })).rejects.toMatchObject({ status: 502 });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const broken = answers(new TypeError('fetch failed'), 200);
      await expect(clientWith(broken).rest('/journals/1/vouchers', { method, body: { a: 1 } })).rejects.toThrow('fetch failed');
      expect(broken).toHaveBeenCalledTimes(1);
    }
  });

  it('can be turned off', async () => {
    const fetchImpl = answers(502, 200);
    await expect(clientWith(fetchImpl, []).rest('/self')).rejects.toMatchObject({ status: 502 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('a tool through ./gateway gets its answer after one 502', async () => {
    let selfCalls = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/self') {
        selfCalls += 1;
        if (selfCalls === 1) return new Response('Bad gateway', { status: 502 });
        return Response.json({ agreementNumber: 1, company: { name: 'Testfirma ApS' }, application: { requiredRoles: [] } });
      }
      return Response.json({});
    });
    const gateway = createEconomicGateway({
      appSecretToken: 'app-secret',
      agreementGrantToken: 'grant-token',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      readRetryDelaysMs: [0],
    });
    const result = await gateway.callTool('check_connection');
    expect(result.isError).not.toBe(true);
    expect(selfCalls).toBe(2);
  });
});
