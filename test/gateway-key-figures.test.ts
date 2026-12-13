// key_figures (#66, #110): sums per key figure code for whole accounting periods, compared with the same dates twelve
// months earlier, read from e-conomic's own accounting years and periods; no account-level data; and report_data's
// totals per year or period. All companies, years and amounts here are made up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isIsoDate, sameDateYearBefore, todayInDenmark } from '../src/economic/fiscal-dates.js';
import { createEconomicGateway, resolveEconomicReadTarget, type GatewayJsonObject } from '../src/gateway.js';

const context = { credentials: { agreementGrantToken: 'grant-token-for-tests' } };

interface YearDef {
  year: string;
  fromDate: string;
  toDate: string;
  closed?: boolean;
  /** The periods as [fromDate, toDate]; default: months, the first from the year's first day. */
  periods?: Array<[string, string]>;
}

const idOf = (year: string) => year.replace('/', '_6_');

function monthly(fromDate: string, toDate: string): Array<[string, string]> {
  const periods: Array<[string, string]> = [];
  let start = fromDate;
  while (start <= toDate) {
    const [year, month] = start.split('-').map(Number) as [number, number];
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    periods.push([start, end]);
    start = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }
  return periods;
}

const calendarYears = (...years: number[]): YearDef[] =>
  years.map(year => ({ year: String(year), fromDate: `${year}-01-01`, toDate: `${year}-12-31`, closed: year < 2026 }));

/** Turnover 1000 a period from 2026, 800 before: a comparison gives +25 %. */
const defaultAmounts = (fromDate: string): Array<[number, number]> => [[1010, fromDate >= '2026-01-01' ? -1000 : -800]];

// Accounts with their key figure codes: 1 turnover, 2 variable costs, 5 overheads, 9 tax, 12 customers, 14 cash, 20 suppliers.
const openApiAccounts = {
  items: [
    { number: 1010, keyFigureCodeNumber: 1 },
    { number: 1020, keyFigureCodeNumber: 1 },
    { number: 1310, keyFigureCodeNumber: 2 },
    { number: 2210, keyFigureCodeNumber: 5 },
    { number: 3610, keyFigureCodeNumber: 9 },
    { number: 5600, keyFigureCodeNumber: 12 },
    { number: 5820, keyFigureCodeNumber: 14 },
    { number: 6800, keyFigureCodeNumber: 20 },
    { number: 6902 },
  ],
  cursor: null,
};

const codes = {
  items: [
    { number: 1, isBalance: false }, { number: 2, isBalance: false }, { number: 5, isBalance: false }, { number: 9, isBalance: false },
    { number: 12, isBalance: true }, { number: 14, isBalance: true }, { number: 20, isBalance: true },
  ],
};

interface FakeOptions {
  years: YearDef[];
  amounts?: (fromDate: string, toDate: string) => Array<[number, number]>;
  self?: unknown;
  /** Answers a path before the fake's own routes do. */
  override?: (path: string, url: URL) => Response | undefined;
}

function fakeEconomic(options: FakeOptions) {
  const paths: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const amounts = options.amounts ?? defaultAmounts;
  const byId = new Map(options.years.map(year => [idOf(year.year), year]));
  const periodsOf = (year: YearDef) => year.periods ?? monthly(year.fromDate, year.toDate);
  const rows = (pairs: Array<[number, number]>, fromDate: string, toDate: string) =>
    pairs.map(([account, amount]) => ({ account: { accountNumber: account }, totalInBaseCurrency: amount, fromDate, toDate }));

  const gateway = createEconomicGateway({
    appSecretToken: 'app-secret-for-tests',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const path = url.pathname;
      paths.push(path);
      const overridden = options.override?.(path, url);
      if (overridden) return overridden;
      if (path === '/accounting-years') {
        return Response.json({
          collection: options.years.map(year => ({
            year: year.year,
            fromDate: year.fromDate,
            toDate: year.toDate,
            closed: year.closed ?? false,
            self: `https://restapi.e-conomic.com/accounting-years/${idOf(year.year)}`,
          })),
          pagination: { results: options.years.length },
        });
      }
      const periodList = /^\/accounting-years\/([^/]+)\/periods$/.exec(path);
      if (periodList && byId.has(periodList[1]!)) {
        return Response.json({
          collection: periodsOf(byId.get(periodList[1]!)!).map(([fromDate, toDate], index) => ({ periodNumber: index + 1, fromDate, toDate, closed: false })),
        });
      }
      const periodTotals = /^\/accounting-years\/([^/]+)\/periods\/(\d+)\/totals$/.exec(path);
      if (periodTotals && byId.has(periodTotals[1]!)) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(resolve => setTimeout(resolve, 2));
        inFlight -= 1;
        const period = periodsOf(byId.get(periodTotals[1]!)!)[Number(periodTotals[2]) - 1];
        if (!period) return new Response('{"message":"not found"}', { status: 404 });
        return Response.json({ collection: rows(amounts(period[0], period[1]), period[0], period[1]) });
      }
      const yearTotals = /^\/accounting-years\/([^/]+)\/totals$/.exec(path);
      if (yearTotals && byId.has(yearTotals[1]!)) {
        const year = byId.get(yearTotals[1]!)!;
        const sums = new Map<number, number>();
        for (const [fromDate, toDate] of periodsOf(year)) {
          for (const [account, amount] of amounts(fromDate, toDate)) sums.set(account, (sums.get(account) ?? 0) + amount);
        }
        return Response.json({ collection: rows([...sums], year.fromDate, year.toDate) });
      }
      if (path.endsWith('/Accounts')) return Response.json(openApiAccounts);
      if (path.endsWith('/KeyFigureCodes')) return Response.json(codes);
      if (path === '/accounts') {
        return Response.json({
          collection: [
            { accountNumber: 5600, balance: 12500 },
            { accountNumber: 5820, balance: 5935.5 },
            { accountNumber: 6800, balance: -2500 },
            { accountNumber: 6902, balance: -1250 },
          ],
        });
      }
      if (path === '/vat-accounts') return Response.json({ collection: [{ vatCode: 'U25', account: { accountNumber: 6902 } }] });
      if (path === '/invoices/totals') {
        return Response.json({
          booked: { unpaid: { grossRemainderInBaseCurrency: 12500, invoiceCount: 3, overdue: { grossRemainderInBaseCurrency: 5000, invoiceCount: 1 } } },
        });
      }
      if (path === '/self') return Response.json(options.self ?? { companyName: 'Eksempel ApS', settings: { baseCurrency: 'DKK' } });
      return new Response('{"message":"not found"}', { status: 404 });
    }) as typeof fetch,
  });
  return { gateway, paths, maxInFlight: () => maxInFlight };
}

/** The clock as on that day in Denmark (only Date is faked; timers run as they do). */
function today(date: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${date}T12:00:00Z`));
}

afterEach(() => {
  vi.useRealTimers();
});

const answer = (result: { structuredContent?: unknown }) => result.structuredContent as GatewayJsonObject;
const totalsRead = (paths: string[]) => paths.filter(path => path.endsWith('/totals') && path !== '/invoices/totals');
const turnover = (value: number) => expect.objectContaining({ turnover: value });
const summary = (result: { content: Array<{ text: string }> }) => result.content[0]?.text.split('\n\n')[0];

describe('key_figures: the span and the same dates a year earlier (#110)', () => {
  it('1, 14: calendar years, nothing given: the year to the latest finished period, against the same dates the year before; a year created ahead is not used', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: calendarYears(2024, 2025, 2026, 2027) });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(summary(result)).toBe(
      'key_figures: 2026-01-01 to 2026-10-31 (accounting year 2026), compared with 2025-01-01 to 2025-10-31 (accounting year 2025).',
    );
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-10-31', periods: 10, includesUnfinishedPeriod: false },
      accountingYears: [{ year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, closed: false }],
      currency: 'DKK',
      figures: turnover(10000),
      comparison: {
        period: { fromDate: '2025-01-01', toDate: '2025-10-31', periods: 10 },
        accountingYears: [{ year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', periods: 12, closed: true }],
        figures: turnover(8000),
        changePercent: expect.objectContaining({ turnover: 25 }),
      },
      noComparison: null,
      firstAccountingYearFromDate: '2024-01-01',
    });
    expect(totalsRead(paths).sort()).toEqual([
      ...Array.from({ length: 10 }, (_, index) => `/accounting-years/2025/periods/${index + 1}/totals`),
      ...Array.from({ length: 10 }, (_, index) => `/accounting-years/2026/periods/${index + 1}/totals`),
    ].sort());
    expect(paths.some(path => path.startsWith('/accounting-years/2027'))).toBe(false);
  });

  it('2, 7: a year from 1 July: July to October against July to October the year before, with the split year in the path', async () => {
    today('2026-11-30');
    const years: YearDef[] = [
      { year: '2024/2025', fromDate: '2024-07-01', toDate: '2025-06-30', closed: true },
      { year: '2025/2026', fromDate: '2025-07-01', toDate: '2026-06-30', closed: true },
      { year: '2026/2027', fromDate: '2026-07-01', toDate: '2027-06-30' },
    ];
    const { gateway, paths } = fakeEconomic({ years });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(summary(result)).toBe(
      'key_figures: 2026-07-01 to 2026-10-31 (accounting year 2026/2027), compared with 2025-07-01 to 2025-10-31 (accounting year 2025/2026).',
    );
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-07-01', toDate: '2026-10-31', periods: 4 },
      accountingYears: [{ year: '2026/2027', fromDate: '2026-07-01', toDate: '2027-06-30', periods: 12 }],
      figures: turnover(4000),
      comparison: { period: { fromDate: '2025-07-01', toDate: '2025-10-31', periods: 4 }, accountingYears: [{ year: '2025/2026' }], figures: turnover(3200) },
    });
    expect(paths).toContain('/accounting-years/2026_6_2027/periods');
    expect(totalsRead(paths).sort()).toEqual([
      '/accounting-years/2025_6_2026/periods/1/totals', '/accounting-years/2025_6_2026/periods/2/totals',
      '/accounting-years/2025_6_2026/periods/3/totals', '/accounting-years/2025_6_2026/periods/4/totals',
      '/accounting-years/2026_6_2027/periods/1/totals', '/accounting-years/2026_6_2027/periods/2/totals',
      '/accounting-years/2026_6_2027/periods/3/totals', '/accounting-years/2026_6_2027/periods/4/totals',
    ]);
  });

  const longFirstYear: YearDef[] = [
    { year: '2024/2025', fromDate: '2024-07-01', toDate: '2025-12-31', closed: true },
    { year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31' },
  ];

  it('3: a long first year of 18 periods: the year before is periods 7-16 of it, not periods 1-10', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: longFirstYear });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-10-31', periods: 10 },
      comparison: {
        period: { fromDate: '2025-01-01', toDate: '2025-10-31', periods: 10 },
        accountingYears: [{ year: '2024/2025', fromDate: '2024-07-01', toDate: '2025-12-31', periods: 18, closed: true }],
        figures: turnover(8000),
      },
      noComparison: null,
      firstAccountingYearFromDate: '2024-07-01',
    });
    const earlier = totalsRead(paths).filter(path => path.startsWith('/accounting-years/2024_6_2025/'));
    expect(earlier.sort()).toEqual(Array.from({ length: 10 }, (_, index) => `/accounting-years/2024_6_2025/periods/${index + 7}/totals`).sort());
  });

  it('3 (period given): a period number follows its dates, not the same number in the year before', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: longFirstYear });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026', period: 3 }, context);
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-03-01', toDate: '2026-03-31', periods: 1, includesUnfinishedPeriod: false },
      comparison: { period: { fromDate: '2025-03-01', toDate: '2025-03-31', periods: 1 }, accountingYears: [{ year: '2024/2025' }] },
    });
    expect(paths).toContain('/accounting-years/2024_6_2025/periods/9/totals');
    expect(paths).not.toContain('/accounting-years/2024_6_2025/periods/3/totals');
  });

  it('4: the long year asked for by name: its 18 periods, and no comparison of 18 months', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: longFirstYear });
    const result = await gateway.callTool('key_figures', { accountingYear: '2024/2025' }, context);
    expect(summary(result)).toBe(
      'key_figures: 2024-07-01 to 2025-12-31 (accounting year 2024/2025). No comparison: the span is longer than twelve months, so the same dates a year earlier would overlap it.',
    );
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2024-07-01', toDate: '2025-12-31', periods: 18, includesUnfinishedPeriod: false },
      accountingYears: [{ year: '2024/2025', periods: 18 }],
      figures: turnover(18 * 800),
      comparison: null,
      noComparison: 'longerThanTwelveMonths',
    });
    expect(totalsRead(paths)).toEqual(['/accounting-years/2024_6_2025/totals']);
  });

  it('5: a short first year: no comparison before it, and one from its first day on', async () => {
    today('2026-11-30');
    const years: YearDef[] = [{ year: '2025', fromDate: '2025-09-01', toDate: '2025-12-31', closed: true }, { year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31' }];
    const { gateway } = fakeEconomic({ years });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(summary(result)).toBe(
      'key_figures: 2026-01-01 to 2026-10-31 (accounting year 2026). No comparison: the same dates a year earlier start before the first accounting year (2025-09-01).',
    );
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-10-31' },
      comparison: null,
      noComparison: 'beforeFirstAccountingYear',
      firstAccountingYearFromDate: '2025-09-01',
    });
    const later = await gateway.callTool('key_figures', { fromDate: '2026-09-01' }, context);
    expect(answer(later)).toMatchObject({
      period: { fromDate: '2026-09-01', toDate: '2026-10-31', periods: 2 },
      comparison: { period: { fromDate: '2025-09-01', toDate: '2025-10-31', periods: 2 }, accountingYears: [{ year: '2025', periods: 4 }] },
      noComparison: null,
    });
  });

  it('6: the first accounting year of the company: no year before', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: calendarYears(2026) });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(answer(result)).toMatchObject({ comparison: null, noComparison: 'beforeFirstAccountingYear', firstAccountingYearFromDate: '2026-01-01' });
    expect(totalsRead(paths)).toHaveLength(10);
  });

  it('7: a first year from the middle of a month: that month cannot be compared the year after, the next can', async () => {
    today('2026-11-30');
    const years: YearDef[] = [{ year: '2025', fromDate: '2025-03-14', toDate: '2025-12-31', closed: true }, { year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31' }];
    const { gateway, paths } = fakeEconomic({ years });
    const march = await gateway.callTool('key_figures', { fromDate: '2026-03-01', toDate: '2026-03-31' }, context);
    expect(answer(march)).toMatchObject({ comparison: null, noComparison: 'beforeFirstAccountingYear', firstAccountingYearFromDate: '2025-03-14' });
    const first = await gateway.callTool('key_figures', { accountingYear: '2025', period: 1, compare: false }, context);
    expect(answer(first)).toMatchObject({ period: { fromDate: '2025-03-14', toDate: '2025-03-31', periods: 1 } });
    paths.length = 0;
    const april = await gateway.callTool('key_figures', { fromDate: '2026-04-01', toDate: '2026-04-30' }, context);
    expect(answer(april)).toMatchObject({ comparison: { period: { fromDate: '2025-04-01', toDate: '2025-04-30', periods: 1 } }, noComparison: null });
    expect(paths).toContain('/accounting-years/2025/periods/2/totals');
  });

  it('8: a span across a change of year: the periods of both years, against the same dates in the two years before', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: calendarYears(2024, 2025, 2026) });
    const result = await gateway.callTool('key_figures', { fromDate: '2025-11-01', toDate: '2026-01-31' }, context);
    expect(summary(result)).toBe(
      'key_figures: 2025-11-01 to 2026-01-31 (accounting years 2025 and 2026), compared with 2024-11-01 to 2025-01-31 (accounting years 2024 and 2025).',
    );
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2025-11-01', toDate: '2026-01-31', periods: 3 },
      accountingYears: [{ year: '2025' }, { year: '2026' }],
      figures: turnover(800 + 800 + 1000),
      comparison: { period: { periods: 3 }, accountingYears: [{ year: '2024' }, { year: '2025' }], figures: turnover(2400) },
    });
    expect(totalsRead(paths).sort()).toEqual([
      '/accounting-years/2024/periods/11/totals', '/accounting-years/2024/periods/12/totals', '/accounting-years/2025/periods/1/totals',
      '/accounting-years/2025/periods/11/totals', '/accounting-years/2025/periods/12/totals', '/accounting-years/2026/periods/1/totals',
    ]);
  });

  it('9: a moved accounting year with a short year between: the dates decide, read from the two years that hold them', async () => {
    today('2026-11-30');
    const years: YearDef[] = [
      { year: '2024', fromDate: '2024-01-01', toDate: '2024-12-31', closed: true },
      { year: '2025', fromDate: '2025-01-01', toDate: '2025-06-30', closed: true },
      { year: '2025/2026', fromDate: '2025-07-01', toDate: '2026-06-30', closed: true },
      { year: '2026/2027', fromDate: '2026-07-01', toDate: '2027-06-30' },
    ];
    const { gateway, paths } = fakeEconomic({ years });
    const result = await gateway.callTool('key_figures', { accountingYear: '2025/2026' }, context);
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2025-07-01', toDate: '2026-06-30', periods: 12, includesUnfinishedPeriod: false },
      accountingYears: [{ year: '2025/2026', periods: 12 }],
      figures: turnover(6 * 800 + 6 * 1000),
      comparison: {
        period: { fromDate: '2024-07-01', toDate: '2025-06-30', periods: 12 },
        accountingYears: [{ year: '2024', periods: 12 }, { year: '2025', fromDate: '2025-01-01', toDate: '2025-06-30', periods: 6 }],
        figures: turnover(12 * 800),
      },
    });
    expect(totalsRead(paths).sort()).toEqual([
      ...[7, 8, 9, 10, 11, 12].map(number => `/accounting-years/2024/periods/${number}/totals`),
      '/accounting-years/2025/totals',
      '/accounting-years/2025_6_2026/totals',
    ].sort());
  });

  it('10: leap years: 29 February to 28 February, and 28 February to 29 February', async () => {
    today('2029-06-01');
    const { gateway } = fakeEconomic({ years: calendarYears(2027, 2028, 2029) });
    const leap = await gateway.callTool('key_figures', { fromDate: '2028-02-01', toDate: '2028-02-29' }, context);
    expect(answer(leap)).toMatchObject({ comparison: { period: { fromDate: '2027-02-01', toDate: '2027-02-28', periods: 1 } } });
    const after = await gateway.callTool('key_figures', { fromDate: '2029-02-01', toDate: '2029-02-28' }, context);
    expect(answer(after)).toMatchObject({ comparison: { period: { fromDate: '2028-02-01', toDate: '2028-02-29', periods: 1 } } });
  });

  it('11: the first days of a new year, created or not: the whole year before against the year before that', async () => {
    today('2027-01-05');
    for (const years of [calendarYears(2025, 2026, 2027), calendarYears(2025, 2026)]) {
      const { gateway, paths } = fakeEconomic({ years });
      const result = await gateway.callTool('key_figures', {}, context);
      expect(answer(result)).toMatchObject({
        period: { fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, includesUnfinishedPeriod: false },
        comparison: { period: { fromDate: '2025-01-01', toDate: '2025-12-31', periods: 12 } },
      });
      expect(totalsRead(paths).sort()).toEqual(['/accounting-years/2025/totals', '/accounting-years/2026/totals']);
    }
  });

  it('12: no finished period yet: the first period, marked as not ended, with no comparison', async () => {
    today('2026-01-15');
    const { gateway } = fakeEconomic({ years: calendarYears(2026) });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(summary(result)).toContain('It includes a period that has not ended');
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-01-31', periods: 1, includesUnfinishedPeriod: true },
      comparison: null,
      noComparison: 'beforeFirstAccountingYear',
    });
  });

  it('13: the current year by name, or a toDate whose period has not ended: figures and the year before, but no change in percent', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026) });
    const nullPercent = { turnover: null, grossProfit: null, contributionMargin: null, resultBeforeDepreciation: null, operatingResult: null, resultBeforeTax: null, result: null };
    const year = await gateway.callTool('key_figures', { accountingYear: '2026' }, context);
    expect(answer(year)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, includesUnfinishedPeriod: true },
      comparison: { figures: turnover(9600), changePercent: nullPercent },
    });
    const toNow = await gateway.callTool('key_figures', { toDate: '2026-11-30' }, context);
    expect(answer(toNow)).toMatchObject({
      period: { fromDate: '2026-01-01', toDate: '2026-11-30', periods: 11, includesUnfinishedPeriod: true },
      comparison: { period: { fromDate: '2025-01-01', toDate: '2025-11-30' }, changePercent: nullPercent },
    });
  });

  it('15: a period without entries: zero in every figure, with the period\'s dates', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts: fromDate => (fromDate === '2026-03-01' ? [] : defaultAmounts(fromDate)) });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026', period: 3 }, context);
    expect(answer(result)).toMatchObject({
      period: { fromDate: '2026-03-01', toDate: '2026-03-31', periods: 1 },
      figures: { turnover: 0, grossProfit: 0, contributionMargin: 0, resultBeforeDepreciation: 0, operatingResult: 0, resultBeforeTax: 0, result: 0 },
      comparison: { figures: turnover(800), changePercent: expect.objectContaining({ turnover: -100 }) },
    });
  });

  it('18: earlier dates that do not fall on the earlier year\'s periods: no comparison', async () => {
    today('2026-11-30');
    const quarters: Array<[string, string]> = [['2025-01-01', '2025-03-31'], ['2025-04-01', '2025-06-30'], ['2025-07-01', '2025-09-30'], ['2025-10-01', '2025-12-31']];
    const years: YearDef[] = [{ year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', closed: true, periods: quarters }, ...calendarYears(2026)];
    const { gateway, paths } = fakeEconomic({ years });
    const result = await gateway.callTool('key_figures', { fromDate: '2026-01-01', toDate: '2026-01-31' }, context);
    expect(summary(result)).toBe(
      'key_figures: 2026-01-01 to 2026-01-31 (accounting year 2026). No comparison: the same dates a year earlier do not fall on the accounting periods of the earlier years.',
    );
    expect(answer(result)).toMatchObject({ comparison: null, noComparison: 'periodsDoNotMatch', figures: turnover(1000) });
    expect(paths.some(path => path.startsWith('/accounting-years/2025/') && path.endsWith('/totals'))).toBe(false);
  });

  it('earlier periods with a gap between them: no comparison, and none of their totals read', async () => {
    today('2026-11-30');
    // February is missing from the earlier year's periods: January ends 31 January, the next begins 1 March.
    const withGap = monthly('2025-01-01', '2025-12-31').filter(([fromDate]) => fromDate !== '2025-02-01');
    const years: YearDef[] = [{ year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', closed: true, periods: withGap }, ...calendarYears(2026)];
    const { gateway, paths } = fakeEconomic({ years });
    const result = await gateway.callTool('key_figures', { fromDate: '2026-01-01', toDate: '2026-03-31' }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(answer(result)).toMatchObject({ comparison: null, noComparison: 'periodsDoNotMatch', figures: turnover(3000) });
    expect(paths.some(path => path.startsWith('/accounting-years/2025/') && path.endsWith('/totals'))).toBe(false);
  });

  it('compare: false: no request for an earlier year, and noComparison says it was not asked for', async () => {
    today('2026-11-30');
    const { gateway, paths } = fakeEconomic({ years: calendarYears(2025, 2026) });
    const result = await gateway.callTool('key_figures', { compare: false }, context);
    expect(summary(result)).toBe('key_figures: 2026-01-01 to 2026-10-31 (accounting year 2026). No comparison was asked for.');
    expect(answer(result)).toMatchObject({ comparison: null, noComparison: 'notAskedFor' });
    expect(paths.some(path => path.startsWith('/accounting-years/2025'))).toBe(false);
  });
});

describe('key_figures: refusals in one sentence, with no figure (#110)', () => {
  it('16: a date that is not a period boundary names the nearest that are', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026) });
    const cases: Array<[GatewayJsonObject, string]> = [
      [{ fromDate: '2026-03-15', toDate: '2026-10-31' }, 'fromDate 2026-03-15 is not the first day of an accounting period; the nearest are 2026-03-01 and 2026-04-01.'],
      [{ fromDate: '2026-01-01', toDate: '2026-10-15' }, 'toDate 2026-10-15 is not the last day of an accounting period; the nearest are 2026-09-30 and 2026-10-31.'],
      [{ fromDate: '2026-12-15' }, 'fromDate 2026-12-15 is not the first day of an accounting period; the nearest is 2026-12-01.'],
      [{ toDate: '2025-01-15' }, 'toDate 2025-01-15 is not the last day of an accounting period; the nearest is 2025-01-31.'],
    ];
    for (const [input, text] of cases) {
      const result = await gateway.callTool('key_figures', input, context);
      expect(result.isError, JSON.stringify(input)).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text }]);
      expect(result.structuredContent).toBeUndefined();
    }
  });

  it('17: dates in the wrong order, a year with dates, more than 24 periods, dates outside every year, an unknown year or period', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({ years: calendarYears(2024, 2025, 2026) });
    const cases: Array<[GatewayJsonObject, string]> = [
      [{ fromDate: '2026-03-01', toDate: '2026-01-31' }, 'fromDate 2026-03-01 is after toDate 2026-01-31.'],
      [{ accountingYear: '2026', fromDate: '2026-01-01' }, 'accountingYear cannot be given together with fromDate or toDate.'],
      [{ period: 3, toDate: '2026-03-31' }, 'period cannot be given together with fromDate or toDate.'],
      [{ fromDate: '2024-01-01', toDate: '2026-10-31' }, '2024-01-01 to 2026-10-31 is more than 24 accounting periods, the most key_figures sums.'],
      [{ fromDate: '2019-01-01', toDate: '2019-12-31' }, 'fromDate 2019-01-01 is outside the accounting years in e-conomic, which run from 2024-01-01 to 2026-12-31.'],
      [{ toDate: '2027-03-31' }, 'toDate 2027-03-31 is outside the accounting years in e-conomic, which run from 2024-01-01 to 2026-12-31.'],
      [{ accountingYear: '2019' }, 'There is no accounting year 2019 in e-conomic.'],
      [{ accountingYear: '2026', period: 13 }, 'Accounting year 2026 has no period 13; it has 12.'],
      [{ fromDate: '2026-02-30' }, 'fromDate must be a date written as YYYY-MM-DD.'],
    ];
    for (const [input, text] of cases) {
      const result = await gateway.callTool('key_figures', input, context);
      expect(result.isError, JSON.stringify(input)).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text }]);
      expect(result.structuredContent).toBeUndefined();
    }
    for (const input of [
      { accountingYear: 'last year' }, { period: 0 }, { period: 1.5 }, { compare: 'yes' }, { accountNumber: 1010 },
      { fromDate: '30.11.2026' }, { toDate: 20261130 }, { fromDate: '2026-03-01', toDate: '2026-01-31' }, { accountingYear: '2026', toDate: '2026-12-31' },
    ] as GatewayJsonObject[]) {
      expect(resolveEconomicReadTarget('key_figures', input).ok, JSON.stringify(input)).toBe(false);
    }
  });

  it('refuses a span whose periods do not follow each other, within a year or across a change of year', async () => {
    today('2026-11-30');
    const gapText = (fromDate: string, toDate: string) =>
      `The accounting periods from ${fromDate} to ${toDate} in e-conomic do not follow each other without a gap.`;
    // Within a year: 2026 has no period for February.
    const withinYear = fakeEconomic({
      years: [{ year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31', periods: monthly('2026-01-01', '2026-12-31').filter(([fromDate]) => fromDate !== '2026-02-01') }],
    });
    const within = await withinYear.gateway.callTool('key_figures', { fromDate: '2026-01-01', toDate: '2026-03-31', compare: false }, context);
    expect(within).toMatchObject({ isError: true, content: [{ type: 'text', text: gapText('2026-01-01', '2026-03-31') }] });
    expect(within.structuredContent).toBeUndefined();
    expect(totalsRead(withinYear.paths)).toEqual([]);
    // Across a change of year: the 2025 periods end on 30 November, a month before the year does.
    const acrossYears = fakeEconomic({
      years: [{ year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', closed: true, periods: monthly('2025-01-01', '2025-11-30') }, ...calendarYears(2026)],
    });
    const across = await acrossYears.gateway.callTool('key_figures', { fromDate: '2025-11-01', toDate: '2026-01-31', compare: false }, context);
    expect(across).toMatchObject({ isError: true, content: [{ type: 'text', text: gapText('2025-11-01', '2026-01-31') }] });
    expect(totalsRead(acrossYears.paths)).toEqual([]);
  });

  it('refuses when e-conomic gives a year no periods', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({
      years: calendarYears(2026),
      override: path => (path === '/accounting-years/2026/periods' ? Response.json({ collection: [] }) : undefined),
    });
    const result = await gateway.callTool('key_figures', {}, context);
    expect(result).toMatchObject({ isError: true, content: [{ text: 'e-conomic has no periods for accounting year 2026.' }] });
    expect(result.structuredContent).toBeUndefined();
  });
});

describe('key_figures: the answer', () => {
  it('sums the totals per key figure code, turned to read income positive, in the base currency from /self', async () => {
    today('2027-02-01');
    const amounts = (fromDate: string): Array<[number, number]> => (fromDate.startsWith('2026')
      ? [[1010, -10000 / 12], [1020, -2000 / 12], [1310, 4400 / 12], [2210, 5000 / 12], [3610, 600 / 12], [5820, 300 / 12]]
      : [[1010, -8000 / 12]]);
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026' }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(answer(result)).toEqual({
      period: { fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, includesUnfinishedPeriod: false },
      accountingYears: [{ year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, closed: false }],
      currency: 'DKK',
      figures: {
        turnover: 12000,
        grossProfit: 7600,
        contributionMargin: 7600,
        resultBeforeDepreciation: 2600,
        operatingResult: 2600,
        resultBeforeTax: 2600,
        result: 2000,
      },
      comparison: {
        period: { fromDate: '2025-01-01', toDate: '2025-12-31', periods: 12 },
        accountingYears: [{ year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', periods: 12, closed: true }],
        figures: {
          turnover: 8000,
          grossProfit: 8000,
          contributionMargin: 8000,
          resultBeforeDepreciation: 8000,
          operatingResult: 8000,
          resultBeforeTax: 8000,
          result: 8000,
        },
        changePercent: {
          turnover: 50,
          grossProfit: -5,
          contributionMargin: -5,
          resultBeforeDepreciation: -67.5,
          operatingResult: -67.5,
          resultBeforeTax: -67.5,
          result: -75,
        },
      },
      noComparison: null,
      byPeriod: null,
      firstAccountingYearFromDate: '2025-01-01',
      balancesNow: { cash: 5935.5, receivables: 12500, supplierDebt: 2500, vatOwed: 1250 },
      invoicesNow: { unpaidGross: 12500, unpaidCount: 3, overdueGross: 5000, overdueCount: 1 },
    });
  });

  it('gives the turnover per period of the year up to the one asked for, with the year before, by default for one period', async () => {
    today('2026-12-14');
    const amounts = (fromDate: string): Array<[number, number]> => [[1010, fromDate.startsWith('2026') ? -1200 : -1000]];
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts });
    const november = answer(await gateway.callTool('key_figures', { accountingYear: '2026', period: 11 }, context));
    const series = november.byPeriod as Array<Record<string, unknown>>;
    expect(series).toHaveLength(11);
    expect(series[0]).toEqual({ fromDate: '2026-01-01', toDate: '2026-01-31', turnover: 1200, turnoverYearBefore: 1000 });
    expect(series.at(-1)).toEqual({ fromDate: '2026-11-01', toDate: '2026-11-30', turnover: 1200, turnoverYearBefore: 1000 });
    expect(answer(await gateway.callTool('key_figures', { accountingYear: '2026', period: 11, byPeriod: false }, context)).byPeriod).toBeNull();
    expect(answer(await gateway.callTool('key_figures', { accountingYear: '2026' }, context)).byPeriod).toBeNull();
    const asked = answer(await gateway.callTool('key_figures', { accountingYear: '2026', byPeriod: true }, context)).byPeriod as unknown[];
    expect(asked).toHaveLength(12);
    const alone = answer(await gateway.callTool('key_figures', { accountingYear: '2026', period: 3, compare: false }, context)).byPeriod as Array<Record<string, unknown>>;
    expect(alone.map(point => point.turnoverYearBefore)).toEqual([null, null, null]);
  });

  it('has no year before in the series for periods before the first accounting year', async () => {
    today('2026-12-14');
    const { gateway } = fakeEconomic({ years: calendarYears(2026), amounts: () => [[1010, -500]] });
    const result = answer(await gateway.callTool('key_figures', { accountingYear: '2026', period: 2 }, context));
    expect((result.byPeriod as Array<Record<string, unknown>>).map(point => [point.turnover, point.turnoverYearBefore])).toEqual([[500, null], [500, null]]);
  });

  it('refuses a byPeriod that is not true or false', async () => {
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts: () => [] });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026', byPeriod: 'ja' }, context);
    expect(result.isError).toBe(true);
  });

  it('5: change in percent to one decimal, none when the earlier figure is zero or negative', async () => {
    today('2026-11-30');
    const amounts = (fromDate: string): Array<[number, number]> => (fromDate >= '2026-01-01'
      ? [[1010, -1000], [1310, 200]]
      : [[1010, -300], [1310, 300], [2210, 100]]);
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026', period: 2 }, context);
    expect(answer(result)).toMatchObject({
      figures: { turnover: 1000, grossProfit: 800, resultBeforeDepreciation: 800 },
      comparison: {
        figures: { turnover: 300, grossProfit: 0, resultBeforeDepreciation: -100 },
        changePercent: {
          turnover: 233.3,
          grossProfit: null,
          contributionMargin: null,
          resultBeforeDepreciation: null,
          operatingResult: null,
          resultBeforeTax: null,
          result: null,
        },
      },
    });
  });

  it('6: currency is the code from /self, and null when /self has none', async () => {
    today('2026-11-30');
    for (const [self, currency] of [
      [{ settings: { baseCurrency: 'EUR' } }, 'EUR'],
      [{ settings: {} }, null],
      [{}, null],
      [{ settings: { baseCurrency: 'base currency' } }, null],
    ] as Array<[unknown, string | null]>) {
      const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), self });
      const result = await gateway.callTool('key_figures', { compare: false }, context);
      expect(answer(result).currency, JSON.stringify(self)).toBe(currency);
    }
  });

  it('10: answers with sums only: no account number, entry, customer or supplier', async () => {
    today('2026-11-30');
    const amounts = (): Array<[number, number]> => [[1010, -10000], [1020, -2000], [1310, 4400], [2210, 5000], [3610, 600], [5820, 300]];
    const { gateway } = fakeEconomic({ years: calendarYears(2025, 2026), amounts });
    const result = await gateway.callTool('key_figures', {}, context);
    const text = JSON.stringify(result.structuredContent);
    for (const account of ['1010', '1020', '1310', '2210', '3610', '5600', '5820', '6800', '6902']) {
      expect(text).not.toContain(account);
    }
    expect(text).not.toMatch(/accountNumber|customer|supplierNumber|entryNumber|Eksempel/);
    expect(result.content[0]?.text).not.toMatch(/accountNumber|Eksempel/);
  });

  it('11: stays under the ceiling of requests, at most four totals at a time, also in the worst case', async () => {
    today('2026-11-30');
    // Twelve periods across a change of year, against twelve across the change before: 24 period totals.
    const { gateway, paths, maxInFlight } = fakeEconomic({ years: calendarYears(2024, 2025, 2026) });
    const result = await gateway.callTool('key_figures', { fromDate: '2025-02-01', toDate: '2026-01-31' }, context);
    expect(answer(result)).toMatchObject({ period: { periods: 12 }, comparison: { period: { fromDate: '2024-02-01', toDate: '2025-01-31', periods: 12 } } });
    expect(totalsRead(paths)).toHaveLength(24);
    expect(new Set(totalsRead(paths)).size).toBe(24);
    // 24 totals, at most four lists of periods, and the fixed reads: years, accounts, codes, balances, VAT, invoices, /self.
    expect(paths.length).toBeLessThanOrEqual(24 + 4 + 7);
    expect(maxInFlight()).toBeLessThanOrEqual(4);
    expect(maxInFlight()).toBeGreaterThan(1);

    // 24 periods with no comparison (longer than twelve months): a whole year is one request.
    const longest = fakeEconomic({ years: calendarYears(2024, 2025, 2026) });
    const long = await longest.gateway.callTool('key_figures', { fromDate: '2024-11-01', toDate: '2026-10-31' }, context);
    expect(answer(long)).toMatchObject({ period: { periods: 24 }, noComparison: 'longerThanTwelveMonths' });
    expect(totalsRead(longest.paths).sort()).toEqual([
      '/accounting-years/2024/periods/11/totals', '/accounting-years/2024/periods/12/totals', '/accounting-years/2025/totals',
      ...Array.from({ length: 10 }, (_, index) => `/accounting-years/2026/periods/${index + 1}/totals`),
    ].sort());
  });

  it('19: more than 1,000 accounts and totals: every page is read', async () => {
    today('2026-11-30');
    const many = Array.from({ length: 1500 }, (_, index) => ({ number: 10000 + index, keyFigureCodeNumber: 1 }));
    const { gateway, paths } = fakeEconomic({
      years: calendarYears(2026),
      override: (path, url) => {
        if (path.endsWith('/Accounts')) {
          return Response.json(url.searchParams.get('cursor') ? { items: many.slice(1000) } : { items: many.slice(0, 1000), cursor: 'next' });
        }
        if (path === '/accounting-years/2026/periods/1/totals') {
          const accounts = Number(url.searchParams.get('skippages')) === 0 ? many.slice(0, 1000) : many.slice(1000);
          return Response.json({
            collection: accounts.map(account => ({ account: { accountNumber: account.number }, totalInBaseCurrency: -1 })),
            pagination: { results: 1500 },
          });
        }
        return undefined;
      },
    });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026', period: 1, compare: false }, context);
    expect(answer(result)).toMatchObject({ figures: turnover(1500) });
    expect(paths.filter(path => path === '/accounting-years/2026/periods/1/totals')).toHaveLength(2);
  });

  it('names what it reads for the host log, without a year id it cannot know before the call', () => {
    for (const input of [{}, { accountingYear: '2025/2026', period: 3 }, { fromDate: '2026-01-01', toDate: '2026-10-31' }] as GatewayJsonObject[]) {
      expect(resolveEconomicReadTarget('key_figures', input)).toEqual({
        ok: true,
        target: { serviceId: 'rest', resource: 'accounting-years', method: 'GET', pathTemplate: '/accounting-years' },
      });
    }
  });

  it('fails instead of answering with incomplete sums when a cursor repeats', async () => {
    today('2026-11-30');
    const { gateway } = fakeEconomic({
      years: calendarYears(2025, 2026),
      override: path => (path.endsWith('/Accounts') ? Response.json({ items: [{ number: 1010, keyFigureCodeNumber: 1 }], cursor: 'same' }) : undefined),
    });
    const result = await gateway.callTool('key_figures', { accountingYear: '2026' }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('same cursor twice');
  });
});

describe('report_data totals', () => {
  it('reads the totals per account of a year or a period', async () => {
    const { gateway, paths } = fakeEconomic({ years: calendarYears(2025, 2026) });
    expect((await gateway.callTool('report_data', { resource: 'accounting-years', number: '2026', totals: true }, context)).isError).toBeUndefined();
    expect((await gateway.callTool('report_data', { resource: 'accounting-years', number: 2026, totals: true, period: 3 }, context)).isError).toBeUndefined();
    expect(paths).toEqual(['/accounting-years/2026/totals', '/accounting-years/2026/periods/3/totals']);
  });

  it('refuses totals on another resource, without a year, or a period without totals', () => {
    for (const input of [
      { resource: 'Accounts', number: 2026, totals: true },
      { resource: 'accounting-years', totals: true },
      { resource: 'accounting-years', number: 2026, period: 3 },
      { resource: 'accounting-years', number: '../self', totals: true },
    ] as GatewayJsonObject[]) {
      expect(resolveEconomicReadTarget('report_data', input).ok, JSON.stringify(input)).toBe(false);
    }
  });
});

describe('dates for key_figures', () => {
  it('moves a date twelve months back, the last day of a month to the last day of the same month', () => {
    expect(sameDateYearBefore('2028-02-29')).toBe('2027-02-28');
    expect(sameDateYearBefore('2029-02-28')).toBe('2028-02-29');
    expect(sameDateYearBefore('2026-03-14')).toBe('2025-03-14');
    expect(sameDateYearBefore('2026-04-30')).toBe('2025-04-30');
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('2028-02-29')).toBe(true);
    // Late on 30 November in UTC is already 1 December in Denmark.
    expect(todayInDenmark(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
  });

  it('gives the Danish date in summer time, two hours ahead of UTC, and around the changes of clock', () => {
    // Summer time: 22:30 UTC on 30 June is 00:30 on 1 July in Denmark; 21:59 UTC is still 30 June.
    expect(todayInDenmark(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
    expect(todayInDenmark(new Date('2026-06-30T21:59:00Z'))).toBe('2026-06-30');
    // The night summer time begins (29 March 2026) and ends (25 October 2026).
    expect(todayInDenmark(new Date('2026-03-28T23:30:00Z'))).toBe('2026-03-29');
    expect(todayInDenmark(new Date('2026-03-29T21:59:00Z'))).toBe('2026-03-29');
    expect(todayInDenmark(new Date('2026-03-29T22:00:00Z'))).toBe('2026-03-30');
    expect(todayInDenmark(new Date('2026-10-24T22:00:00Z'))).toBe('2026-10-25');
    expect(todayInDenmark(new Date('2026-10-25T22:59:00Z'))).toBe('2026-10-25');
    expect(todayInDenmark(new Date('2026-10-25T23:00:00Z'))).toBe('2026-10-26');
  });
});
