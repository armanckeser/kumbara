// One merchant over any page: what it has cost over a year, month by month, its rhythm if it bills you,
// and its latest charges, each a link to that charge. Opened through the URL's `sheet` param
// (app/entity-sheet.tsx).

import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "@tanstack/react-db";
import { ChevronRight } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Face } from "@/components/merchant-face";
import { Flow, Money } from "@/components/money";
import { categoryCollection, merchantCollection, transactionCollection } from "@/lib/collections";
import { currentMonth, dayLabel } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { brandDomain } from "../brands/brand-domains";
import { useRecurringSections } from "../subscriptions/use-recurring-sections";
import { chargeDate, merchantHistory, type MonthSpend } from "./merchant-history";

const RECENT = 8;
const MONTH_INITIAL = new Intl.DateTimeFormat("en-US", { month: "narrow" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export function MerchantSheet({ merchantKey, onClose }: { merchantKey: string | null; onClose: () => void }) {
  return (
    <Sheet open={merchantKey !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-md">
        {merchantKey !== null && <MerchantSheetBody merchantKey={merchantKey} />}
      </SheetContent>
    </Sheet>
  );
}

function MerchantSheetBody({ merchantKey }: { merchantKey: string }) {
  const { data: rows } = useLiveQuery(
    (q) =>
      q
        .from({ transactionCollection })
        .select(({ transactionCollection }) => transactionCollection),
  );
  const { data: merchants } = useLiveQuery((q) =>
    q.from({ merchantCollection }).select(({ merchantCollection }) => merchantCollection),
  );
  const { data: categories } = useLiveQuery((q) =>
    q.from({ categoryCollection }).select(({ categoryCollection }) => categoryCollection),
  );
  const { sections } = useRecurringSections();

  const month = currentMonth();
  const history = useMemo(() => merchantHistory(rows ?? [], merchantKey, month), [rows, merchantKey, month]);
  const merchant = (merchants ?? []).find((candidate) => candidate.merchant_key === merchantKey) ?? null;
  const name = merchant?.canonical_name ?? history.charges[0]?.payee ?? merchantKey;
  const category =
    (categories ?? []).find((candidate) => candidate.id === merchant?.default_category_id)?.name ?? null;
  const series =
    [...sections.subscriptions, ...sections.bills, ...sections.income].find(
      (item) => item.row.merchant_key === merchantKey,
    ) ?? null;

  return (
    <div className="flex flex-col gap-7 px-5 pt-8 pb-10">
      <SheetHeader className="items-center gap-1 p-0 text-center">
        <Face name={name} domain={merchant?.domain ?? brandDomain(name)} size="xl" />
        <SheetTitle className="mt-2 text-lg font-medium">{name}</SheetTitle>
        <SheetDescription className="text-sm text-text-muted">
          {category ?? "No category yet"}
          {series !== null &&
            ` · ${series.row.cadence[0].toUpperCase()}${series.row.cadence.slice(1)}, next ${MONTH_DAY.format(new Date(`${series.row.next_expected}T00:00:00`))}`}
        </SheetDescription>
      </SheetHeader>

      <section className="flex flex-col gap-3">
        <p>
          <Money value={history.yearSpent} whole className="font-display text-3xl tracking-tight" />
          <span className="text-text-muted"> in the last 12 months</span>
        </p>
        <p className="text-sm text-text-muted">
          {history.yearCount} {history.yearCount === 1 ? "charge" : "charges"} · about{" "}
          <Money value={history.yearSpent / 12} whole /> a month
        </p>
        <MonthBars months={history.months} />
      </section>

      {history.charges.length > 0 && (
        <section className="flex flex-col">
          <h3 className="mb-1 text-xs font-medium text-text-muted">Latest</h3>
          <ul>
            {history.charges.slice(0, RECENT).map((charge) => (
              <li key={charge.id}>
                <Link
                  to="/transactions"
                  search={{ selected: charge.id }}
                  className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md border-b border-border-subtle px-2 py-2 text-sm outline-none focus-visible:bg-surface-overlay"
                >
                  <span className="text-text-secondary">{dayLabel(chargeDate(charge))}</span>
                  <Flow value={Number.parseFloat(charge.amount)} className="font-medium" />
                </Link>
              </li>
            ))}
          </ul>
          <Link
            to="/transactions"
            search={{ merchant: merchantKey }}
            className="flex min-h-11 items-center justify-between py-2 text-sm text-text-secondary hover:text-text-primary"
          >
            See all {history.charges.length} in Activity
            <ChevronRight className="size-4 opacity-60" aria-hidden />
          </Link>
        </section>
      )}
    </div>
  );
}

/** Twelve thin bars, this month's filled, so a jump or a stop reads at a glance. */
function MonthBars({ months }: { months: ReadonlyArray<MonthSpend> }) {
  const peak = Math.max(...months.map((entry) => entry.spent), 0);
  if (peak <= 0) return null;
  return (
    <figure className="mt-2" aria-label="Spend per month, the last twelve months">
      <div className="flex h-20 items-end gap-1.5">
        {months.map((entry, index) => (
          <div
            key={entry.month}
            title={`${entry.month}: ${Math.round(entry.spent)}`}
            className={cn(
              "flex-1 rounded-sm",
              index === months.length - 1 ? "bg-text-primary" : "bg-surface-overlay",
            )}
            style={{ height: `${Math.max(entry.spent > 0 ? 4 : 0, (entry.spent / peak) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {months.map((entry) => (
          <span key={entry.month} className="flex-1 text-center text-[10px] text-text-muted">
            {MONTH_INITIAL.format(new Date(`${entry.month}-01T00:00:00`))}
          </span>
        ))}
      </div>
    </figure>
  );
}
