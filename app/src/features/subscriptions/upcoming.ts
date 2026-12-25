import { addDays } from "@/lib/calendar";
import type { SeriesItem, SubscriptionSections } from "./sections";

export interface Charge {
  readonly item: SeriesItem;
  /** "YYYY-MM-DD" the charge is expected. */
  readonly date: string;
  readonly amount: number;
}

/** What still has to go out: active subscriptions and bills. Income, ended and muted series don't. */
const outgoing = (sections: SubscriptionSections): ReadonlyArray<SeriesItem> => [
  ...sections.subscriptions,
  ...sections.bills,
];

/**
 * Every expected charge from `from` to `to` (inclusive), earliest first. A series charging more often than the
 * window (weekly gym, biweekly cleaner) shows up once per expected date. A charge expected before `from`
 * that hasn't posted yet still counts as due on `from`, because it is late, not skipped.
 */
export const upcomingCharges = (sections: SubscriptionSections, from: string, to: string): ReadonlyArray<Charge> => {
  const charges: Charge[] = [];
  for (const item of outgoing(sections)) {
    const step = Math.max(1, Math.round(item.row.period_days));
    const amount = Number.parseFloat(item.row.med_amount);
    let date = item.row.next_expected;
    if (date < from) {
      charges.push({ item, date: from, amount });
      date = addDays(date, step);
      while (date <= from) date = addDays(date, step);
    }
    for (; date <= to; date = addDays(date, step)) charges.push({ item, date, amount });
  }
  return charges.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
};

export interface MonthOfBills {
  /** Expected charges between today and the end of the month. */
  readonly left: number;
  readonly leftCount: number;
  /** What recurring charges already took this month. */
  readonly paid: number;
}

export const monthOfBills = (sections: SubscriptionSections, today: string): MonthOfBills => {
  const month = today.slice(0, 7);
  const [year, mon] = month.split("-").map(Number);
  const monthEnd = `${month}-${String(new Date(Date.UTC(year, mon, 0)).getUTCDate()).padStart(2, "0")}`;
  const due = upcomingCharges(sections, today, monthEnd);
  const paid = outgoing(sections)
    .filter((item) => item.row.last_seen.startsWith(month))
    .reduce((sum, item) => sum + Number.parseFloat(item.row.last_amount), 0);
  return { left: due.reduce((sum, charge) => sum + charge.amount, 0), leftCount: due.length, paid };
};
