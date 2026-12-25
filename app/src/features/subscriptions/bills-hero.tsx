// The top of Bills: how much recurring money still goes out this month, and which days this week it goes.

import { HeroMoney, Money } from "@/components/money";
import { Face } from "@/components/merchant-face";
import { addDays, localIsoDate } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { brandDomain } from "./brand-domains";
import type { SubscriptionSections } from "./sections";
import { type Charge, monthOfBills, upcomingCharges } from "./upcoming";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long" });
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "narrow" });
const NEXT_DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });
const asLocalDate = (isoDate: string): Date => new Date(`${isoDate}T00:00:00`);

export function BillsHero({ sections, today = localIsoDate() }: { sections: SubscriptionSections; today?: string }) {
  const { left, leftCount, paid } = monthOfBills(sections, today);
  const week = Array.from({ length: 7 }, (_, offset) => addDays(today, offset));
  const charges = upcomingCharges(sections, today, week[6]);
  const total = paid + left;

  return (
    <div className="flex flex-col gap-5">
      {left < 0.005 && total > 0 ? (
        // A big $0.00 and a full bar both say "done" without saying it; one sentence does.
        <div className="flex flex-col gap-2">
          <p className="font-display text-4xl tracking-tight">All paid</p>
          <p className="text-text-muted">
            <Money value={paid} whole /> of bills paid in {MONTH.format(asLocalDate(today))}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <HeroMoney value={left} />
          <p>
            left to pay in {MONTH.format(asLocalDate(today))}
            {leftCount > 0 && (
              <span className="text-text-muted">
                {" "}
                · {leftCount} {leftCount === 1 ? "charge" : "charges"}
              </span>
            )}
          </p>
          {total > 0 && (
            <>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-overlay">
                <div className="h-full rounded-full bg-text-primary" style={{ width: `${(paid / total) * 100}%` }} />
              </div>
              <p className="text-sm text-text-muted">
                <Money value={paid} whole /> of <Money value={total} whole /> paid
              </p>
            </>
          )}
        </div>
      )}

      {charges.length > 0 ? (
        <ol className="grid grid-cols-7 gap-1" aria-label="The next seven days">
          {week.map((day) => (
            <WeekDay key={day} day={day} isToday={day === today} charges={charges.filter((c) => c.date === day)} />
          ))}
        </ol>
      ) : (
        <NextCharge sections={sections} from={addDays(today, 7)} />
      )}
    </div>
  );
}

/** A week with nothing due gets one line naming the next charge, not seven empty days. */
function NextCharge({ sections, from }: { sections: SubscriptionSections; from: string }) {
  const later = upcomingCharges(sections, from, addDays(from, 92));
  if (later.length === 0) return null;
  const day = later[0].date;
  const sameDay = later.filter((charge) => charge.date === day);
  return (
    <p className="text-sm text-text-muted">
      Nothing due this week. Next: {sameDay[0].item.displayName}
      {sameDay.length > 1 && ` and ${sameDay.length - 1} more`} on {NEXT_DAY.format(asLocalDate(day))}.
    </p>
  );
}

/** One day of the strip: the weekday, the date, and a logo per charge (two at most, then +N). */
function WeekDay({ day, isToday, charges }: { day: string; isToday: boolean; charges: ReadonlyArray<Charge> }) {
  const amount = charges.reduce((sum, charge) => sum + charge.amount, 0);
  const label =
    charges.length === 0
      ? undefined
      : `${charges.map((charge) => charge.item.displayName).join(", ")}: ${Math.round(amount)} dollars`;
  return (
    <li
      aria-label={label}
      className={cn(
        "flex min-h-20 flex-col items-center gap-1.5 rounded-xl py-2",
        charges.length > 0 ? "bg-surface-raised" : "",
      )}
    >
      <span className="text-[10px] font-semibold text-text-muted">{WEEKDAY.format(asLocalDate(day))}</span>
      <span
        className={cn(
          "grid size-6 place-items-center rounded-full text-sm tabular-nums",
          isToday ? "bg-text-primary font-semibold text-surface" : "text-text-secondary",
        )}
      >
        {Number(day.slice(8))}
      </span>
      <span className="flex flex-col items-center gap-1">
        {charges.slice(0, 2).map((charge, index) => (
          <Face
            key={`${charge.item.row.id}-${index}`}
            name={charge.item.displayName}
            domain={brandDomain(charge.item.row.merchant_key) ?? brandDomain(charge.item.displayName)}
            size="sm"
          />
        ))}
        {charges.length > 2 && <span className="text-[10px] text-text-muted">+{charges.length - 2}</span>}
      </span>
    </li>
  );
}
