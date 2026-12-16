// Changes in batch in ./gateway (src/batch.ts): many rows of one write tool in one call, every row checked before
// anything is sent, one outcome per row, and the values a host logs for every row.
import { describe, expect, it } from 'vitest';
import {
  createEconomicGateway,
  economicToolCatalog,
  resolveEconomicBatchChange,
  resolveEconomicChange,
  type EconomicHostPolicy,
} from '../src/gateway.js';

const context = { credentials: { agreementGrantToken: 'grant-token-for-tests' } };

function fakeEconomic(policy: EconomicHostPolicy, answer: (request: Request, body: unknown) => Response | undefined = () => undefined) {
  const requests: Array<{ method: string; path: string; body?: unknown }> = [];
  const gateway = createEconomicGateway({
    readRetryDelaysMs: [],
    appSecretToken: 'app-secret-for-tests',
    policy,
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const text = request.method === 'GET' ? '' : await request.clone().text();
      const body = text ? JSON.parse(text) : undefined;
      requests.push({ method: request.method, path: new URL(request.url).pathname, ...(body ? { body } : {}) });
      return answer(request, body) ?? Response.json({ ok: true });
    }) as typeof fetch,
  });
  return { gateway, requests };
}

const payment = (customerNumber: number, amount: number) => ({
  journalNumber: 1,
  accountingYear: '2026',
  kind: 'customerPayment',
  date: '2026-03-02',
  amount,
  customerNumber,
  contraAccountNumber: 5820,
});

describe('the catalog', () => {
  it('lists the batch tools with their row tool, limit and the fields a host logs per row', () => {
    const batches = economicToolCatalog.filter(entry => entry.batch).map(entry => [entry.name, entry.batch!.rowTool, entry.batch!.maxItems]);
    expect(batches).toEqual([
      ['register_payments', 'register_payment', 200],
      ['create_journal_vouchers', 'create_journal_entries', 200],
      ['upsert_products', 'upsert_product', 200],
      ['upsert_customers', 'upsert_customer', 200],
      ['create_time_entries', 'create_time_entry', 200],
    ]);
    const payments = economicToolCatalog.find(entry => entry.name === 'register_payments')!;
    const row = economicToolCatalog.find(entry => entry.name === 'register_payment')!;
    expect(payments.batch!.itemLogFields).toEqual(row.change!.logFields);
    expect(payments.inputSchema).toMatchObject({ required: ['items'], properties: { items: { type: 'array', minItems: 1, maxItems: 200 } } });
    expect(payments.riskLevel).toBe(row.riskLevel);
    expect(payments.booking).toBe(false);
    expect(payments.upstream).toEqual(row.upstream);
  });
});

describe('resolveEconomicBatchChange', () => {
  it('gives each row the values its row tool would log, and the call the number of rows', () => {
    const input = { items: [payment(1001, -1250), payment(1002, 300)] };
    expect(resolveEconomicChange('register_payments', input)).toMatchObject({ ok: true, change: { values: { itemCount: 2 } } });
    const resolved = resolveEconomicBatchChange('register_payments', input);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.rowTool).toBe('register_payment');
    expect(resolved.rows.map(row => row.values)).toEqual([
      resolveEconomicChange('register_payment', payment(1001, -1250)).ok && (resolveEconomicChange('register_payment', payment(1001, -1250)) as { change: { values: unknown } }).change.values,
      (resolveEconomicChange('register_payment', payment(1002, 300)) as { change: { values: unknown } }).change.values,
    ]);
    expect(resolved.rows[0]!.values).toMatchObject({ customerNumber: 1001, amount: -1250, journalNumber: 1 });
  });

  it('refuses what is not a batch of resolvable rows, naming the row', () => {
    expect(resolveEconomicBatchChange('register_payment', {}).ok).toBe(false);
    expect(resolveEconomicBatchChange('register_payments', { items: [] }).ok).toBe(false);
    expect(resolveEconomicBatchChange('register_payments', { items: Array.from({ length: 201 }, () => payment(1, 1)) }).ok).toBe(false);
    expect(resolveEconomicBatchChange('register_payments', { items: [payment(1, 1), { ...payment(2, 2), extra: 1 }] })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('items[1]'),
    });
  });
});

describe('register_payments', () => {
  it('registers every row as its own voucher and answers per row', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, (_, body) => Response.json([{ voucherNumber: (body as { entries: { customerPayments: Array<{ customer: { customerNumber: number } }> } }).entries.customerPayments[0]!.customer.customerNumber }]));
    const result = await gateway.callTool('register_payments', { items: [payment(1001, -1250), payment(1002, 300), payment(1003, 75.5)] }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual(Array(3).fill('POST /journals/1/vouchers'));
    expect(result.structuredContent).toMatchObject({ total: 3, ok: 3, failed: 0, unknown: 0 });
    expect(result.content[0]?.text).toMatch(/^All 3 rows were carried out\./);
  });

  it('sends nothing when a row does not pass the check, and names the row', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true });
    const { customerNumber: _left, ...rest } = payment(1002, 300);
    const bad = { ...rest, supplierNumber: 5 };
    const result = await gateway.callTool('register_payments', { items: [payment(1001, -1250), bad] }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/^Nothing was sent.*items\[1\]: A customerPayment takes customerNumber/);
    expect(requests).toEqual([]);
  });

  it('sends nothing when a row has a field its row tool does not take', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true });
    const result = await gateway.callTool('register_payments', { items: [{ ...payment(1001, 1), iban: 'x' }] }, context);
    expect(result.isError).toBe(true);
    expect(requests).toEqual([]);
  });

  it('checks rows that need a read first without sending anything (the accounting year)', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true });
    const { accountingYear: _year, ...withoutYear } = payment(1001, 1);
    const result = await gateway.callTool('register_payments', { items: [withoutYear, { ...withoutYear, kind: 'nothing' }] }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('items[1]: kind must be customerPayment or supplierPayment');
    expect(requests).toEqual([]);
  });

  it('is failed for a write e-conomic refuses (4xx), unknown for a 5xx, and not an error while a row may have happened', async () => {
    const { gateway } = fakeEconomic({ enableWrites: true }, (_, body) => {
      const customer = (body as { entries: { customerPayments: Array<{ customer: { customerNumber: number } }> } }).entries.customerPayments[0]!.customer.customerNumber;
      if (customer === 1002) return Response.json({ message: 'Validation failed' }, { status: 400 });
      if (customer === 1003) return Response.json({ message: 'Oops' }, { status: 500 });
      return Response.json([{ voucherNumber: 1 }]);
    });
    const result = await gateway.callTool('register_payments', { items: [payment(1001, 1), payment(1002, 2), payment(1003, 3)] }, context);
    expect(result.isError).toBeUndefined();
    const data = result.structuredContent as { items: Array<{ status: string; httpStatus?: number }> };
    expect(data.items.map(item => item.status)).toEqual(['ok', 'failed', 'unknown']);
    expect(data.items[1]?.httpStatus).toBe(400);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('1 of 3 rows were carried out.');
    expect(text).toContain('may have been carried out');
    expect(text).not.toContain('changed nothing');
  });

  it('is an error that starts with e-conomic\'s own text only when every row was refused', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, () => Response.json({ message: 'Unauthorized' }, { status: 401 }));
    const result = await gateway.callTool('register_payments', { items: Array.from({ length: 8 }, (_, i) => payment(1001 + i, 1)) }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/^e-conomic API request failed with HTTP 401(?!\d)/);
    expect(result.content[0]?.text).toContain('changed nothing');
    expect(result.failure).toEqual({ httpStatus: 401 });
    // After the 401 no more rows are sent: only those already on their way (at most 4 at once).
    expect(requests.length).toBeLessThanOrEqual(4);
    expect(result.structuredContent).toMatchObject({ ok: 0, failed: 8, unknown: 0 });
  });

  it('leaves a row unknown when the connection breaks during its write', async () => {
    const gateway = createEconomicGateway({
      readRetryDelaysMs: [],
      appSecretToken: 'app-secret-for-tests',
      policy: { enableWrites: true },
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    const result = await gateway.callTool('register_payments', { items: [payment(1001, 1)] }, context);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ ok: 0, failed: 0, unknown: 1 });
  });

  it('is refused like its row tool when writes are off', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: false });
    const result = await gateway.callTool('register_payments', { items: [payment(1001, 1)] }, context);
    expect(result.isError).toBe(true);
    expect(requests).toEqual([]);
  });
});

describe('upsert_products', () => {
  it('reads and updates each product; a product that is missing and cannot be created is failed, with nothing written', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, request => {
      const path = new URL(request.url).pathname;
      if (request.method === 'GET' && path === '/products/A-1') return Response.json({ productNumber: 'A-1', name: 'Kabel', salesPrice: 10 });
      if (request.method === 'GET') return Response.json({ message: 'Not found' }, { status: 404 });
      return Response.json({ productNumber: 'A-1', salesPrice: 12 });
    });
    const result = await gateway.callTool('upsert_products', { items: [{ productNumber: 'A-1', salesPrice: 12 }, { productNumber: 'B-2', salesPrice: 5 }] }, context);
    expect(result.isError).toBeUndefined();
    const data = result.structuredContent as { items: Array<{ status: string; reason?: string }> };
    expect(data.items.map(item => item.status)).toEqual(['ok', 'failed']);
    expect(data.items[1]?.reason).toContain('Creating a product requires name and productGroupNumber');
    expect(requests.filter(r => r.method !== 'GET')).toEqual([{ method: 'PUT', path: '/products/A-1', body: expect.objectContaining({ salesPrice: 12 }) }]);
  });

  it('is failed, not unknown, when the read before the write fails', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, request =>
      request.method === 'GET' ? Response.json({ message: 'Oops' }, { status: 503 }) : undefined);
    const result = await gateway.callTool('upsert_products', { items: [{ productNumber: 'A-1', salesPrice: 12 }] }, context);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: 0, failed: 1, unknown: 0 });
    expect(requests.every(r => r.method === 'GET')).toBe(true);
  });
});

describe('a refused read', () => {
  it('stops the batch after a 401 on the read before a write, and every row is failed', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, () => Response.json({ message: 'Unauthorized' }, { status: 401 }));
    const result = await gateway.callTool('upsert_products', { items: Array.from({ length: 12 }, (_, i) => ({ productNumber: `P-${i}`, salesPrice: 1 })) }, context);
    expect(result.isError).toBe(true);
    expect(requests.length).toBeLessThanOrEqual(4);
    expect(requests.every(r => r.method === 'GET')).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: 0, failed: 12, unknown: 0 });
  });
});

describe('create_time_entries', () => {
  it('registers a week of time, one entry per row', async () => {
    const { gateway, requests } = fakeEconomic({ enableWrites: true }, () => Response.json({ number: 9 }));
    const days = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'];
    const result = await gateway.callTool(
      'create_time_entries',
      { items: days.map(date => ({ projectNumber: 1, activityNumber: 2, employeeNumber: 3, date, hours: 7.5 })) },
      context,
    );
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(requests).toHaveLength(5);
    expect(requests.every(r => r.method === 'POST' && r.path === '/projectsapi/v1.1.1/TimeEntries')).toBe(true);
    expect(result.structuredContent).toMatchObject({ total: 5, ok: 5 });
  });
});

describe('contract mode', () => {
  it('answers a batch with its row tool\'s fixture for every row', async () => {
    const gateway = createEconomicGateway({ contractMode: true, policy: { enableWrites: true } });
    const result = await gateway.callTool('register_payments', { items: [payment(1001, 1), payment(1002, 2)] });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ total: 2, ok: 2 });
    const refused = await gateway.callTool('register_payments', { items: [{ ...payment(1001, 1), extra: 1 }] });
    expect(refused.isError).toBe(true);
  });
});
