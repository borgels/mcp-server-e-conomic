// Answers in a fixed form (outputSchema): the tools whose answer the server composes itself (check_connection,
// company_context, key_figures) declare the form, and every answer they give fits it, live and in contract mode.
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { describe, expect, it, vi } from 'vitest';
import { createEconomicGateway, economicGatewayTools, economicToolCatalog, type GatewayJsonObject } from '../src/gateway.js';

const context = { credentials: { agreementGrantToken: 'grant-token-for-tests' } };
const FORMED = ['check_connection', 'company_context', 'key_figures', 'overdue_by_customer', 'bills_due'];

function formOf(name: string): GatewayJsonObject {
  const schema = economicGatewayTools.find(tool => tool.name === name)?.outputSchema;
  if (!schema) throw new Error(`${name} has no outputSchema`);
  return schema;
}

function fits(name: string, data: unknown): { valid: boolean; errorMessage?: string } {
  return new AjvJsonSchemaValidator().getValidator(formOf(name) as never)(data);
}

const self = {
  agreementNumber: 424242,
  agreementType: { agreementTypeNumber: 1, name: 'Plus' },
  company: { name: 'Eksempel ApS', addressLine1: 'Eksempelvej 1', zip: 8000, city: 'Byen', country: 'Danmark', companyIdentificationNumber: '12345678' },
  bankInformation: { bankAccountNumber: '0000000000' },
  modules: [{ moduleNumber: 4, name: 'Projektstyring' }, { name: 'Uden nummer' }],
  settings: { baseCurrency: 'DKK', internationalLedger: false },
};

const total = (account: number, amount: number, from: string, to: string) => ({
  account: { accountNumber: account },
  totalInBaseCurrency: amount,
  fromDate: from,
  toDate: to,
});

/** Twelve monthly periods of a calendar accounting year. */
function monthsOf(year: number) {
  return Array.from({ length: 12 }, (_, index) => ({
    periodNumber: index + 1,
    fromDate: new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10),
    toDate: new Date(Date.UTC(year, index + 1, 0)).toISOString().slice(0, 10),
  }));
}

/** An e-conomic that answers /self and everything key_figures reads. */
function fakeEconomic() {
  return createEconomicGateway({
    appSecretToken: 'app-secret-for-tests',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(new Request(input, init).url).pathname;
      if (path === '/self') return Response.json(self);
      if (path === '/accounting-years') {
        return Response.json({
          collection: [
            { year: '2025', fromDate: '2025-01-01', toDate: '2025-12-31', self: 'https://restapi.e-conomic.com/accounting-years/2025' },
            { year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31', self: 'https://restapi.e-conomic.com/accounting-years/2026' },
          ],
          pagination: { results: 2 },
        });
      }
      if (path === '/accounting-years/2026/totals') return Response.json({ collection: [total(1010, -12000.456, '2026-01-01', '2026-12-31')] });
      if (path === '/accounting-years/2025/totals') return Response.json({ collection: [total(1010, -8000, '2025-01-01', '2025-12-31')] });
      if (/\/periods\/\d+\/totals$/.test(path)) return Response.json({ collection: [] });
      const periods = /^\/accounting-years\/(\d{4})\/periods$/.exec(path);
      if (periods) return Response.json({ collection: monthsOf(Number(periods[1])) });
      if (path.endsWith('/Accounts')) return Response.json({ items: [{ number: 1010, keyFigureCodeNumber: 1 }, { number: 5820, keyFigureCodeNumber: 14 }], cursor: null });
      if (path.endsWith('/KeyFigureCodes')) return Response.json({ items: [{ number: 1, isBalance: false }, { number: 14, isBalance: true }] });
      if (path === '/accounts') return Response.json({ collection: [{ accountNumber: 5820, balance: 5935.5 }] });
      if (path === '/vat-accounts') return Response.json({ collection: [] });
      if (path === '/invoices/totals') return Response.json({ booked: { unpaid: {} } });
      return new Response('{"message":"not found"}', { status: 404 });
    }) as typeof fetch,
  });
}

describe('the forms', () => {
  it('are declared on exactly the tools whose answer the server composes, with an object root, and in the catalog', () => {
    expect(economicGatewayTools.filter(tool => tool.outputSchema).map(tool => tool.name)).toEqual(FORMED);
    for (const name of FORMED) {
      expect(formOf(name).type, name).toBe('object');
      expect(economicToolCatalog.find(entry => entry.name === name)?.outputSchema, name).toEqual(formOf(name));
    }
  });

  it('compile with Ajv in strict mode', () => {
    for (const name of FORMED) expect(() => new AjvJsonSchemaValidator().getValidator(formOf(name) as never), name).not.toThrow();
  });
});

describe('live answers', () => {
  it('fit for check_connection and company_context, with a zip given as a number written as text', async () => {
    const gateway = fakeEconomic();
    const connection = await gateway.callTool('check_connection', {}, context);
    expect(fits('check_connection', connection.structuredContent)).toMatchObject({ valid: true });
    const company = await gateway.callTool('company_context', {}, context);
    expect(fits('company_context', company.structuredContent)).toMatchObject({ valid: true });
    expect(company.structuredContent).toMatchObject({
      company: { zip: '8000', addressLine2: null, vatNumber: null },
      modules: [{ moduleNumber: 4, name: 'Projektstyring' }, { moduleNumber: null, name: 'Uden nummer' }],
    });
    expect(JSON.stringify(company.structuredContent)).not.toContain('bankAccountNumber');
  });

  it('fit for key_figures: the default, the year, a period, dates, and with no comparison, with missing invoice totals as null', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    const gateway = fakeEconomic();
    const inputs: GatewayJsonObject[] = [
      {},
      { accountingYear: '2026' },
      { accountingYear: '2026', period: 3 },
      { accountingYear: '2026', compare: false },
      { accountingYear: '2025' },
      { fromDate: '2025-11-01', toDate: '2026-01-31' },
      { fromDate: '2025-01-01', toDate: '2026-10-31' },
    ];
    for (const input of inputs) {
      const result = await gateway.callTool('key_figures', input, context);
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      const checked = fits('key_figures', result.structuredContent);
      expect(checked.valid, `${JSON.stringify(input)}: ${checked.errorMessage}`).toBe(true);
    }
    const year = await gateway.callTool('key_figures', { accountingYear: '2026' }, context);
    expect(year.structuredContent).toMatchObject({ figures: { turnover: 12000.46 }, invoicesNow: { unpaidGross: null, unpaidCount: null } });
    vi.useRealTimers();
  });

  it('do not fit when the form is broken: the check catches an amount written as text', () => {
    const zero = { turnover: 0, grossProfit: 0, contributionMargin: 0, resultBeforeDepreciation: 0, operatingResult: 0, resultBeforeTax: 0, result: 0 };
    const answer = {
      period: { fromDate: '2026-01-01', toDate: '2026-10-31', periods: 10, includesUnfinishedPeriod: false },
      accountingYears: [{ year: '2026', fromDate: '2026-01-01', toDate: '2026-12-31', periods: 12, closed: false }],
      currency: 'DKK',
      figures: zero,
      comparison: null,
      noComparison: 'beforeFirstAccountingYear',
      byPeriod: null,
      firstAccountingYearFromDate: '2026-01-01',
      balancesNow: { cash: 0, receivables: 0, supplierDebt: 0, vatOwed: 0 },
      invoicesNow: { unpaidGross: null, unpaidCount: null, overdueGross: null, overdueCount: null },
    };
    expect(fits('key_figures', answer).valid).toBe(true);
    expect(fits('key_figures', { ...answer, figures: { ...zero, turnover: '12000.00' } }).valid).toBe(false);
    // The answer before 0.28.0 no longer fits: previousYear and accountingYear at the root are gone.
    expect(fits('key_figures', { ...answer, previousYear: { accountingYear: '2025', figures: zero } }).valid).toBe(false);
    expect(fits('key_figures', { ...answer, noComparison: 'notComparable' }).valid).toBe(false);
    expect(fits('key_figures', { ...answer, comparison: undefined }).valid).toBe(false);
    // byPeriod (0.32.0): its points or null, never left out, an amount never as text.
    expect(fits('key_figures', { ...answer, byPeriod: [{ fromDate: '2026-01-01', toDate: '2026-01-31', turnover: 1, turnoverYearBefore: null }] }).valid).toBe(true);
    expect(fits('key_figures', { ...answer, byPeriod: [{ fromDate: '2026-01-01', toDate: '2026-01-31', turnover: '1', turnoverYearBefore: null }] }).valid).toBe(false);
    expect(fits('key_figures', { ...answer, byPeriod: undefined }).valid).toBe(false);
  });
});

describe('contract mode', () => {
  it('answers in the same forms', async () => {
    const gateway = createEconomicGateway({ contractMode: true });
    for (const name of FORMED) {
      const result = await gateway.callTool(name, {});
      const checked = fits(name, result.structuredContent);
      expect(checked.valid, `${name}: ${checked.errorMessage}`).toBe(true);
    }
  });
});
