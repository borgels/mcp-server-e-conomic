/*
 * bills_due: the open supplier invoices (booked entries with a supplier, an unpaid remainder and a due date) that fall
 * due between two dates, summed per day, with the largest bills. Pure functions, so the grouping, the sums and the
 * dates can be tested with any "today". Only sums per day and per bill (supplier, amount, due date) leave here: no
 * entry text, voucher, account or payment details.
 */
import { addDays, isIsoDate } from './fiscal-dates.js';
import { daysBetween } from './overdue.js';

/** The most bills bills_due lists. */
export const BILLS_MAX_LIMIT = 50;
/** The number of bills listed when the input gives no limit. */
export const BILLS_DEFAULT_LIMIT = 10;
/** The longest span bills_due reads, in days from fromDate to toDate, both counted. */
export const BILLS_MAX_DAYS = 31;
/** The most pages of booked entries read in one call; past it the answer says complete: false. */
export const BILLS_PAGES = 20;

export interface BillsDueDay {
  date: string;
  remainder: number;
  billCount: number;
}

export interface BillsDueRow {
  supplierNumber: number | null;
  name: string | null;
  remainder: number;
  dueDate: string;
}

export interface BillsDue {
  currency: string | null;
  asOf: string;
  fromDate: string;
  toDate: string;
  complete: boolean;
  notInBaseCurrency: number;
  totals: { remainder: number; billCount: number; supplierCount: number };
  /** Every day from fromDate to toDate, also those with nothing due. */
  byDay: BillsDueDay[];
  /** The largest bills, at most limit. */
  bills: BillsDueRow[];
}

/** See overdue.ts: whole hundredths, rounded once per bill, so every sum adds up whichever way it is grouped. */
const toCents = (value: number): number => Math.round(Number((value * 100).toFixed(6)));
const fromCents = (cents: number): number => (cents === 0 ? 0 : cents / 100);

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/**
 * What is left to pay on one supplier invoice in the base currency, as a positive amount, or undefined when it cannot
 * be told without converting: the remainder when the entry is in the base currency, or, when nothing has been paid yet
 * (remainder equal to the amount), the amount in the base currency e-conomic booked. A part-paid bill in another
 * currency is never converted here. A remainder of zero or more (paid, or a credit) gives 0.
 */
export function owedInBase(entry: Record<string, unknown>, baseCurrency: string | null): number | undefined {
  const remainder = finite(entry.remainder);
  if (remainder === undefined) return undefined;
  if (remainder >= 0) return 0;
  if (baseCurrency !== null && entry.currencyCode === baseCurrency) return -remainder;
  const amount = finite(entry.amount);
  const inBase = finite(entry.amountInBaseCurrency);
  if (amount !== undefined && inBase !== undefined && amount === remainder && inBase < 0) return -inBase;
  return undefined;
}

/** The ISO date of an e-conomic date-time ("2026-12-17T00:00:00"), or null. */
function dateOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.slice(0, 10);
  return isIsoDate(date) ? date : null;
}

/**
 * Sums the open supplier invoices that fall due from fromDate to toDate per day and lists the largest. An entry without
 * a supplier, a due date in the span or anything left to pay is not counted. One whose remainder in the base currency
 * cannot be told is counted in `notInBaseCurrency` and left out of every sum and count. Names are filled in later.
 */
export function billsDue(
  entries: readonly unknown[],
  options: { today: string; fromDate: string; toDate: string; baseCurrency: string | null; complete: boolean; limit: number },
): BillsDue {
  const days = daysBetween(options.fromDate, options.toDate) + 1;
  const byDay = Array.from({ length: days }, (_, i) => ({ date: addDays(options.fromDate, i), cents: 0, count: 0 }));
  const bills: { supplierNumber: number | null; cents: number; dueDate: string; entryNumber: number }[] = [];
  const suppliers = new Set<string>();
  let notInBaseCurrency = 0;
  for (const raw of entries) {
    const entry = asObject(raw);
    const supplier = finite(entry.supplierNumber);
    const dueDate = dateOf(entry.dueDate);
    if (supplier === undefined || dueDate === null || dueDate < options.fromDate || dueDate > options.toDate) continue;
    const owed = owedInBase(entry, options.baseCurrency);
    if (owed === undefined) {
      notInBaseCurrency += 1;
      continue;
    }
    const cents = toCents(owed);
    if (cents <= 0) continue;
    const day = byDay[daysBetween(options.fromDate, dueDate)]!;
    day.cents += cents;
    day.count += 1;
    const supplierNumber = Number.isSafeInteger(supplier) ? supplier : null;
    suppliers.add(supplierNumber === null ? 'none' : String(supplierNumber));
    bills.push({ supplierNumber, cents, dueDate, entryNumber: finite(entry.entryNumber) ?? 0 });
  }
  bills.sort((a, b) => b.cents - a.cents || a.dueDate.localeCompare(b.dueDate) || a.entryNumber - b.entryNumber);
  return {
    currency: options.baseCurrency,
    asOf: options.today,
    fromDate: options.fromDate,
    toDate: options.toDate,
    complete: options.complete,
    notInBaseCurrency,
    totals: {
      remainder: fromCents(byDay.reduce((sum, day) => sum + day.cents, 0)),
      billCount: bills.length,
      supplierCount: suppliers.size,
    },
    byDay: byDay.map(day => ({ date: day.date, remainder: fromCents(day.cents), billCount: day.count })),
    bills: bills.slice(0, options.limit).map(bill => ({
      supplierNumber: bill.supplierNumber,
      name: null,
      remainder: fromCents(bill.cents),
      dueDate: bill.dueDate,
    })),
  };
}

/** The Sunday that ends the (Monday to Sunday) week of a date. */
export function endOfWeek(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return addDays(date, weekday === 0 ? 0 : 7 - weekday);
}

/** The checked input of bills_due: from today to the end of this week unless given. */
export function billsArgs(
  input: Record<string, unknown>,
  today: string,
): { fromDate: string; toDate: string; limit: number } | { error: string } {
  const { fromDate, toDate, limit } = input;
  if (fromDate !== undefined && fromDate !== null && !isIsoDate(fromDate)) return { error: 'fromDate must be a date (YYYY-MM-DD).' };
  if (toDate !== undefined && toDate !== null && !isIsoDate(toDate)) return { error: 'toDate must be a date (YYYY-MM-DD).' };
  const from = typeof fromDate === 'string' ? fromDate : today;
  const to = typeof toDate === 'string' ? toDate : endOfWeek(from);
  if (to < from) return { error: 'toDate must not be before fromDate.' };
  if (daysBetween(from, to) + 1 > BILLS_MAX_DAYS) return { error: `The span may be at most ${BILLS_MAX_DAYS} days.` };
  if (limit !== undefined && limit !== null) {
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > BILLS_MAX_LIMIT) {
      return { error: `limit must be a whole number 1-${BILLS_MAX_LIMIT}.` };
    }
    return { fromDate: from, toDate: to, limit };
  }
  return { fromDate: from, toDate: to, limit: BILLS_DEFAULT_LIMIT };
}

/** The filter on booked entries for the open supplier invoices due in the span (bookedEntriesapi filter syntax). */
export function billsFilter(fromDate: string, toDate: string): string {
  return `supplierNumber$gt:0$and:remainder$lt:0$and:dueDate$gte:${fromDate}$and:dueDate$lte:${toDate}`;
}

/** Fills in each bill's supplier name from the suppliers read (GET /suppliers). Unknown names stay null. */
export function withNames(result: BillsDue, suppliers: readonly unknown[]): BillsDue {
  const names = new Map<number, string>();
  for (const raw of suppliers) {
    const supplier = asObject(raw);
    const number = finite(supplier.supplierNumber);
    if (number !== undefined && typeof supplier.name === 'string' && supplier.name.trim()) names.set(number, supplier.name.trim());
  }
  return { ...result, bills: result.bills.map(bill => ({ ...bill, name: bill.supplierNumber === null ? null : names.get(bill.supplierNumber) ?? null })) };
}
