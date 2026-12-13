/*
 * overdue_by_customer: the overdue booked invoices (classic REST GET /invoices/overdue) summed per customer. Pure
 * functions, so the grouping, the sums and the dates can be tested with any "today". Only sums per customer and the
 * oldest due date leave here: no invoice, line, text or address.
 */
import { isIsoDate } from './fiscal-dates.js';

/** The most customers overdue_by_customer lists. */
export const OVERDUE_MAX_LIMIT = 50;
/** The number of customers listed when the input gives no limit. */
export const OVERDUE_DEFAULT_LIMIT = 10;
/** Invoices read per page of /invoices/overdue (e-conomic's largest page). */
export const OVERDUE_PAGE_SIZE = 1000;
/** The most pages of /invoices/overdue read in one call; past it the answer says complete: false. */
export const OVERDUE_PAGES = 20;

export interface OverdueCustomerRow {
  customerNumber: number | null;
  name: string | null;
  overdueRemainder: number;
  invoiceCount: number;
  oldestDueDate: string | null;
  daysOverdue: number | null;
}

/** One age bracket of what is overdue: days since the due date, fromDays to toDays (null: no upper end). */
export interface OverdueAgeBracket {
  fromDays: number;
  toDays: number | null;
  overdueRemainder: number;
  invoiceCount: number;
}

/** The age brackets, in days since the due date: 1-30, 31-60, 61-90 and over 90. */
export const OVERDUE_AGE_BRACKETS: readonly { fromDays: number; toDays: number | null }[] = [
  { fromDays: 1, toDays: 30 },
  { fromDays: 31, toDays: 60 },
  { fromDays: 61, toDays: 90 },
  { fromDays: 91, toDays: null },
];

export interface OverdueByCustomer {
  currency: string | null;
  asOf: string;
  complete: boolean;
  notInBaseCurrency: number;
  totals: { overdueRemainder: number; invoiceCount: number; customerCount: number };
  /** All overdue invoices counted in totals, by days since their own due date. */
  byAge: OverdueAgeBracket[];
  /** Overdue invoices counted in totals that have no due date, so no age. */
  ageUnknown: { overdueRemainder: number; invoiceCount: number };
  customers: OverdueCustomerRow[];
}

/**
 * An amount in whole hundredths (øre, cent), rounded once per invoice, so every sum made of them adds up to the same
 * total whichever way it is grouped: per customer, per age bracket or all together. toFixed(6) first, so 3125.555 is not
 * read as 312555.4999.
 */
const toCents = (value: number): number => Math.round(Number((value * 100).toFixed(6)));
const fromCents = (cents: number): number => (cents === 0 ? 0 : cents / 100);

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** Whole days from one ISO date to another, counted on the calendar (no time zone can move a day). */
export function daysBetween(fromDate: string, toDate: string): number {
  const utc = (date: string) => {
    const [year, month, day] = date.split('-').map(Number) as [number, number, number];
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((utc(toDate) - utc(fromDate)) / 86_400_000);
}

/**
 * The remainder of one invoice in the agreement's base currency, or undefined when e-conomic does not give it:
 * `remainderInBaseCurrency` when present; otherwise `remainder`, but only when the invoice is known to be in the base
 * currency. Never converted here.
 */
export function remainderInBase(invoice: Record<string, unknown>, baseCurrency: string | null): number | undefined {
  const inBase = finite(invoice.remainderInBaseCurrency);
  if (inBase !== undefined) return inBase;
  const remainder = finite(invoice.remainder);
  if (remainder === undefined || baseCurrency === null) return undefined;
  return invoice.currency === baseCurrency ? remainder : undefined;
}

interface Group {
  customerNumber: number | null;
  name: string | null;
  nameDate: string;
  sum: number;
  count: number;
  oldest: string | null;
}

/**
 * Groups overdue invoices per customer. An invoice with nothing left to pay (remainder 0) is not counted. An invoice
 * whose remainder in the base currency is unknown is counted in `notInBaseCurrency` and left out of every sum and
 * count. The name is the invoice recipient's name as e-conomic gives it on the customer's newest overdue invoice.
 */
export function overdueByCustomer(
  invoices: readonly unknown[],
  options: { today: string; baseCurrency: string | null; complete: boolean; limit: number },
): OverdueByCustomer {
  const groups = new Map<string, Group>();
  let notInBaseCurrency = 0;
  const ages = OVERDUE_AGE_BRACKETS.map(() => ({ sum: 0, count: 0 }));
  const unknownAge = { sum: 0, count: 0 };
  for (const raw of invoices) {
    const invoice = asObject(raw);
    const amount = remainderInBase(invoice, options.baseCurrency);
    if (amount === undefined) {
      notInBaseCurrency += 1;
      continue;
    }
    if (amount === 0) continue;
    const cents = toCents(amount);
    const number = finite(asObject(invoice.customer).customerNumber);
    const customerNumber = number !== undefined && Number.isSafeInteger(number) ? number : null;
    const key = customerNumber === null ? 'none' : String(customerNumber);
    const group = groups.get(key) ?? { customerNumber, name: null, nameDate: '', sum: 0, count: 0, oldest: null };
    group.sum += cents;
    group.count += 1;
    const dueDate = isIsoDate(invoice.dueDate) ? invoice.dueDate : null;
    if (dueDate !== null && (group.oldest === null || dueDate < group.oldest)) group.oldest = dueDate;
    // The invoice's own age, not the customer's oldest. A due date of today or later (which /invoices/overdue should
    // not give) counts in the first bracket.
    const bracket = dueDate === null ? unknownAge : ages[ageBracket(daysBetween(dueDate, options.today))]!;
    bracket.sum += cents;
    bracket.count += 1;
    const name = asObject(invoice.recipient).name;
    const date = typeof invoice.date === 'string' ? invoice.date : '';
    // The name on the newest invoice, also when that invoice has none: then the name is not known (null), never an
    // older one.
    if (group.count === 1 || date > group.nameDate) {
      group.name = typeof name === 'string' && name.trim() ? name.trim() : null;
      group.nameDate = date;
    }
    groups.set(key, group);
  }

  const rows: OverdueCustomerRow[] = [...groups.values()].map(group => ({
    customerNumber: group.customerNumber,
    name: group.name,
    overdueRemainder: fromCents(group.sum),
    invoiceCount: group.count,
    oldestDueDate: group.oldest,
    daysOverdue: group.oldest === null ? null : daysBetween(group.oldest, options.today),
  }));
  rows.sort(
    (a, b) =>
      b.overdueRemainder - a.overdueRemainder
      || (a.customerNumber ?? Number.MAX_SAFE_INTEGER) - (b.customerNumber ?? Number.MAX_SAFE_INTEGER),
  );

  return {
    currency: options.baseCurrency,
    asOf: options.today,
    complete: options.complete,
    notInBaseCurrency,
    totals: {
      overdueRemainder: fromCents([...groups.values()].reduce((sum, group) => sum + group.sum, 0)),
      invoiceCount: rows.reduce((sum, row) => sum + row.invoiceCount, 0),
      customerCount: rows.length,
    },
    byAge: OVERDUE_AGE_BRACKETS.map((b, i) => ({ ...b, overdueRemainder: fromCents(ages[i]!.sum), invoiceCount: ages[i]!.count })),
    ageUnknown: { overdueRemainder: fromCents(unknownAge.sum), invoiceCount: unknownAge.count },
    customers: rows.slice(0, options.limit),
  };
}

/** The index of the age bracket for a number of days since the due date. */
function ageBracket(days: number): number {
  const i = OVERDUE_AGE_BRACKETS.findIndex(b => b.toDays === null || days <= b.toDays);
  return i === -1 ? OVERDUE_AGE_BRACKETS.length - 1 : i;
}

/** The checked input of overdue_by_customer. */
export function overdueArgs(input: Record<string, unknown>): { limit: number } | { error: string } {
  const limit = input.limit;
  if (limit === undefined || limit === null) return { limit: OVERDUE_DEFAULT_LIMIT };
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > OVERDUE_MAX_LIMIT) {
    return { error: `limit must be a whole number 1-${OVERDUE_MAX_LIMIT}.` };
  }
  return { limit };
}
