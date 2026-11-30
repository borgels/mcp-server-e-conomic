import { EconomicClient } from '../src/economic/client.js';
import { lastDayOfMonth } from '../src/economic/fiscal-dates.js';

type Row = Record<string, unknown>;

async function all(client: EconomicClient, path: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 0; page < 50; page += 1) {
    const response = await client.rest<{ collection?: Row[] }>(path, { query: { skippages: page, pagesize: 1000 } });
    const collection = response.collection ?? [];
    rows.push(...collection);
    if (collection.length < 1000) return rows;
  }
  return rows;
}

/**
 * What key_figures assumes and e-conomic's documentation does not say (#110), checked on a real agreement. Prints
 * only yes/no and counts: no amount, account or name.
 */
async function keyFiguresAssumptions(client: EconomicClient): Promise<void> {
  const years = (await all(client, '/accounting-years'))
    .filter(year => typeof year.year === 'string' && typeof year.self === 'string' && typeof year.fromDate === 'string')
    .sort((a, b) => String(a.fromDate).localeCompare(String(b.fromDate)));
  const idOf = (year: Row) => String(year.self).split('/').filter(Boolean).pop()!;

  // A year named 2025/2026 has 2025_6_2026 in its self link.
  const split = years.filter(year => String(year.year).includes('/'));
  console.log(`split years: ${split.length}, all with _6_ in the self link: ${split.every(year => idOf(year) === String(year.year).replace('/', '_6_'))}`);

  // The periods are months; only the first period of the first year may be shorter.
  let notMonths = 0;
  for (const [index, year] of years.entries()) {
    const periods = await all(client, `/accounting-years/${idOf(year)}/periods`);
    for (const [number, period] of periods.entries()) {
      const [fromYear, fromMonth, fromDay] = String(period.fromDate).slice(0, 10).split('-').map(Number) as [number, number, number];
      const [toYear, toMonth, toDay] = String(period.toDate).slice(0, 10).split('-').map(Number) as [number, number, number];
      const firstOfAll = index === 0 && number === 0;
      const month = fromYear === toYear && fromMonth === toMonth && (fromDay === 1 || firstOfAll) && toDay === lastDayOfMonth(toYear, toMonth);
      if (!month) notMonths += 1;
    }
  }
  console.log(`periods that are not a calendar month (besides the first of the first year): ${notMonths}`);

  // On the profit and loss accounts, the periods of a closed year add up to the year: no opening or closing entries
  // in the period totals that the year's totals lack, or the other way round.
  const closed = years.filter(year => year.closed === true).at(-1);
  if (!closed) {
    console.log('no closed accounting year to compare period totals with');
    return;
  }
  const profitAndLoss = new Set((await all(client, '/accounts')).filter(account => account.accountType === 'profitAndLoss').map(account => account.accountNumber));
  const sums = (rows: Row[], into: Map<unknown, number>, sign: number) => {
    for (const row of rows) {
      const account = (row.account as Row | undefined)?.accountNumber;
      if (profitAndLoss.has(account) && typeof row.totalInBaseCurrency === 'number') {
        into.set(account, (into.get(account) ?? 0) + sign * row.totalInBaseCurrency);
      }
    }
  };
  const difference = new Map<unknown, number>();
  sums(await all(client, `/accounting-years/${idOf(closed)}/totals`), difference, 1);
  const periods = await all(client, `/accounting-years/${idOf(closed)}/periods`);
  for (const period of periods) {
    sums(await all(client, `/accounting-years/${idOf(closed)}/periods/${String(period.periodNumber)}/totals`), difference, -1);
  }
  const differing = [...difference.values()].filter(value => Math.abs(value) > 0.005).length;
  console.log(`profit and loss accounts whose period totals do not add up to the year's total in the latest closed year: ${differing}`);
}

async function main(): Promise<void> {
  const client = new EconomicClient();
  const root = await client.rest('/');
  console.log(JSON.stringify(root, null, 2));
  await keyFiguresAssumptions(client);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
