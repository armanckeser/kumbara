import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "@tanstack/react-db";
import { ChevronRight, Settings } from "lucide-react";
import { Block, Row } from "@/components/block";
import { Face } from "@/components/merchant-face";
import { Flow, HeroMoney, Money } from "@/components/money";
import { currentMonth, localIsoDate, addDays } from "@/lib/calendar";
import { accountCollection, type Account } from "@/lib/collections";
import { cn } from "@/lib/utils";
import { useToSortCount } from "@/app/use-to-sort-count";
import { toAccountItem } from "../accounts/account-item";
import { daysRemainingInMonth, leftToSpend, monthName, perDay } from "../budget/summary";
import { useBudgetSummary } from "../budget/use-budget-summary";
import { brandDomain } from "../subscriptions/brand-domains";
import { upcomingCharges, type Charge } from "../subscriptions/upcoming";
import { useRecurringSections } from "../subscriptions/use-recurring-sections";
import { cashTotal, sumBalances } from "./home-summary";

const WEEKDAY_DATE = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

/** Today: am I OK this month, and what needs me. Every block opens the page that explains it. */
export function HomePage() {
  const month = currentMonth();
  const today = localIsoDate();

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <header className="flex items-center justify-between">
        <h1 className="text-sm font-medium text-text-muted">{monthName(month)}</h1>
        <Link
          to="/settings"
          aria-label="Settings"
          className="flex size-11 items-center justify-center rounded-full text-text-muted transition-colors hover:text-text-primary"
        >
          <Settings className="size-5" strokeWidth={2} />
        </Link>
      </header>
      <MonthHero month={month} />
      <ToSortStrip />
      <NextBills today={today} />
      <MoneyRows month={month} />
    </div>
  );
}

function MonthHero({ month }: { month: string }) {
  const { summary } = useBudgetSummary(month);
  const daysLeft = daysRemainingInMonth(month, new Date());
  const runway = useMemo(() => (summary === null ? null : leftToSpend(summary, month, daysLeft)), [summary, month, daysLeft]);

  if (summary === null) return <div className="h-32" aria-busy />;
  if (runway === null) {
    return (
      <Link to="/budget" className="flex flex-col gap-2">
        <span className="text-text-secondary">No budget for {monthName(month)} yet.</span>
        <span className="text-sm text-text-muted underline underline-offset-4">Set one up</span>
      </Link>
    );
  }

  const over = runway.left < 0;
  const daily = perDay(runway.left, daysLeft);
  const share = Math.min(1, runway.spent / runway.target);
  return (
    <Link to="/budget" className="flex flex-col gap-2">
      <HeroMoney value={Math.abs(runway.left)} className={cn(over && "text-negative")} />
      <p>
        {over ? "over the day-to-day budget" : "left to spend"}
        {!over && daily !== null && (
          <span className="text-text-muted">
            {" "}
            · <Money value={daily} whole /> a day for {daysLeft} {daysLeft === 1 ? "day" : "days"}
          </span>
        )}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-overlay">
        <div
          className={cn(
            "h-full rounded-full",
            runway.status === "over" ? "bg-negative" : runway.status === "ahead" ? "bg-warning" : "bg-text-primary",
          )}
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <p className="text-sm text-text-muted">
        <Money value={runway.spent} whole /> of <Money value={runway.target} whole /> spent
        {runway.status === "ahead" && <span className="text-warning"> · faster than planned</span>}
      </p>
    </Link>
  );
}

function ToSortStrip() {
  const count = useToSortCount();
  if (count === 0) return null;
  return (
    <Link to="/inbox" className="flex items-center gap-3 rounded-2xl bg-surface-raised px-4 py-3.5">
      <span className="size-2 rounded-full bg-warning" aria-hidden />
      <span className="font-medium">{count} to sort</span>
      <ChevronRight className="ml-auto size-4 text-text-muted" aria-hidden />
    </Link>
  );
}

function NextBills({ today }: { today: string }) {
  const { sections } = useRecurringSections();
  const next = useMemo(() => firstDay(upcomingCharges(sections, today, addDays(today, 31))), [sections, today]);
  if (next.length === 0) return null;

  const [first] = next;
  const total = next.reduce((sum, charge) => sum + charge.amount, 0);
  const more = next.length - 1;
  return (
    <Block title="Next bill" to="/bills">
      <Row
        leading={<Face name={first.item.displayName} domain={brandDomain(first.item.row.merchant_key) ?? brandDomain(first.item.displayName)} />}
        title={more === 0 ? first.item.displayName : `${first.item.displayName} + ${more} more`}
        detail={first.date === today ? "Today" : WEEKDAY_DATE.format(new Date(`${first.date}T00:00:00`))}
        value={<Money value={total} />}
      />
    </Block>
  );
}

const firstDay = (charges: ReadonlyArray<Charge>): ReadonlyArray<Charge> =>
  charges.filter((charge) => charge.date === charges[0]?.date);

function MoneyRows({ month }: { month: string }) {
  const { data } = useLiveQuery((q) => q.from({ accountCollection }).select(({ accountCollection }) => accountCollection));
  const accounts = useMemo(
    () =>
      ((data ?? []) as Account[])
        .filter((account) => account.enrollment !== "discovered")
        .map((account) => toAccountItem(account, { institutionNameById: new Map(), institutionDomainById: new Map() })),
    [data],
  );
  const { summary } = useBudgetSummary(month);
  if (accounts.length === 0) {
    return (
      <Block title="Money" to="/accounts">
        <Row title="Connect a bank" detail="Balances and spending fill in from your accounts" />
      </Block>
    );
  }
  const saved = summary === null ? null : Number.parseFloat(summary.saved);
  return (
    <Block title="Money">
      <Row to="/accounts" title="Net worth" detail={`${accounts.length} accounts`} value={<Money value={sumBalances(accounts)} whole />} />
      <Row to="/accounts" title="Cash" detail="Checking and savings" value={<Money value={cashTotal(accounts)} whole />} />
      {saved !== null && (
        <Row to="/budget" title={`Saved in ${monthName(month)}`} detail="So far" value={<Flow value={saved} whole />} />
      )}
    </Block>
  );
}
