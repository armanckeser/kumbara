// Card credits: the fixed monthly or half-yearly statement credits a card pays back (a dining credit
// each month, a restaurant-booking credit each half year). A credit only posts in a period where the card
// was used at the partner, so a period with no credit is money left on the table.
//
// Pure: the caller hands in the posted incoming rows on credit-card accounts whose description says
// CREDIT, and this module decides which of them are capped credits and how much of the current period's
// cap is still unused. A credit counts as capped when one period total repeats in most periods; credits
// with no repeating total (a rent rebate, points paying for travel) are left out.

export interface CreditFact {
  readonly account_id: string;
  readonly description_raw: string;
  /** YYYY-MM-DD */
  readonly date: string;
  /** Positive dollars. */
  readonly amount: number;
}

export type CreditCadence = "monthly" | "semiannual";

export interface CardCredit {
  readonly key: string;
  readonly name: string;
  readonly account_id: string;
  readonly cadence: CreditCadence;
  readonly cap: number;
  readonly used: number;
  readonly left: number;
  /** YYYY-MM-DD, the last day the current period's credit can be earned. */
  readonly period_end: string;
}

export const isCreditDescription = (description: string): boolean => /\bcredit\b/i.test(description);

/** Statement credits are small; a large repeating "credit" is a rebate or a transfer, not a perk. */
const MAX_CAP = 300;
/** A credit not seen in this many days belongs to a card that changed or closed. */
const STALE_DAYS = 400;

const toCents = (amount: number): number => Math.round(amount * 100);

const creditKey = (fact: CreditFact): string =>
  `${fact.account_id}|${fact.description_raw.toLowerCase().replace(/\s+/g, " ").trim()}`;

const monthOf = (date: string): string => date.slice(0, 7);
const halfOf = (date: string): string => `${date.slice(0, 4)}-${Number(date.slice(5, 7)) <= 6 ? "H1" : "H2"}`;

const lastDayOfMonth = (year: number, month: number): string =>
  new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

const periodEnd = (cadence: CreditCadence, today: string): string => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (cadence === "monthly") return lastDayOfMonth(year, month);
  return month <= 6 ? `${year}-06-30` : `${year}-12-31`;
};

const totalsBy = (facts: ReadonlyArray<CreditFact>, period: (date: string) => string): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const fact of facts) {
    const key = period(fact.date);
    totals.set(key, (totals.get(key) ?? 0) + toCents(fact.amount));
  }
  return totals;
};

/** The repeating period total in cents, when one total covers most periods. */
const repeatingCap = (totals: Map<string, number>): number | undefined => {
  const counts = new Map<number, number>();
  for (const cents of totals.values()) counts.set(cents, (counts.get(cents) ?? 0) + 1);
  let best: [number, number] | undefined;
  for (const entry of counts) {
    if (best === undefined || entry[1] > best[1] || (entry[1] === best[1] && entry[0] > best[0])) best = entry;
  }
  if (best === undefined || best[1] < 2 || best[1] / totals.size < 0.6) return undefined;
  return best[0];
};

const monthsPerHalf = (facts: ReadonlyArray<CreditFact>): number => {
  const months = new Map<string, Set<string>>();
  for (const fact of facts) {
    const half = halfOf(fact.date);
    months.set(half, (months.get(half) ?? new Set()).add(monthOf(fact.date)));
  }
  return Math.max(...[...months.values()].map((set) => set.size));
};

const classify = (facts: ReadonlyArray<CreditFact>): { cadence: CreditCadence; cap: number } | undefined => {
  if (monthsPerHalf(facts) < 3) {
    const cap = repeatingCap(totalsBy(facts, halfOf));
    if (cap !== undefined) return { cadence: "semiannual", cap };
  }
  const cap = repeatingCap(totalsBy(facts, monthOf));
  return cap === undefined ? undefined : { cadence: "monthly", cap };
};

const daysBetween = (from: string, to: string): number =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/** Every capped credit still in use, with how much of today's period is left. */
export const cardCredits = (facts: ReadonlyArray<CreditFact>, today: string): ReadonlyArray<CardCredit> => {
  const groups = new Map<string, CreditFact[]>();
  for (const fact of facts) {
    if (fact.amount <= 0 || fact.date > today) continue;
    const key = creditKey(fact);
    groups.set(key, [...(groups.get(key) ?? []), fact]);
  }

  const credits: CardCredit[] = [];
  for (const [key, group] of groups) {
    const latest = group.reduce((a, b) => (b.date > a.date ? b : a));
    if (daysBetween(latest.date, today) > STALE_DAYS) continue;
    const verdict = classify(group);
    if (verdict === undefined || verdict.cap > MAX_CAP * 100) continue;
    const current = verdict.cadence === "monthly" ? monthOf(today) : halfOf(today);
    const period = verdict.cadence === "monthly" ? monthOf : halfOf;
    const usedCents = group.filter((fact) => period(fact.date) === current).reduce((sum, f) => sum + toCents(f.amount), 0);
    credits.push({
      key,
      name: latest.description_raw,
      account_id: latest.account_id,
      cadence: verdict.cadence,
      cap: verdict.cap / 100,
      used: usedCents / 100,
      left: Math.max(0, verdict.cap - usedCents) / 100,
      period_end: periodEnd(verdict.cadence, today),
    });
  }
  return credits.sort((a, b) => a.period_end.localeCompare(b.period_end) || b.left - a.left);
};
