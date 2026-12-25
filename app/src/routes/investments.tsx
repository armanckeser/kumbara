import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageHeader } from "@/app/page-header";
import { useLiveQuery } from "@tanstack/react-db";
import { useMemo, useState } from "react";
import { Schema } from "effect";
import {
  accountCollection,
  holdingCollection,
  portfolioSnapshotCollection,
  type Account,
  type Holding,
  type PortfolioSnapshot,
} from "../lib/collections";
import { HoldingRow, buildPositionDetail, computeInvestmentPortfolio, positionKey } from "../../domain/holding";
import {
  PortfolioSnapshotRow,
  assessFreshness,
  buildConcentrationPositions,
  computeConcentration,
  foldValueSeries,
  valueChange,
} from "../../domain/portfolio";
import { effectiveBalance } from "../../domain/account";
import { HeroMoney } from "@/components/money";
import { Block } from "@/components/block";
import { cn } from "@/lib/utils";
import { usd } from "../features/budget/summary";
import { AllocationChart } from "../features/investments/allocation-chart";
import { ValueTrendChart, shortDate } from "../features/investments/value-trend-chart";
import { FreshnessCard } from "../features/investments/portfolio-health";
import { PositionDetailSheet } from "../features/investments/position-detail";
import { StockGrantsSection } from "../features/investments/stock-grants";

export const Route = createFileRoute("/investments")({ component: InvestmentsPage });

const decodeRow = Schema.decodeUnknownSync(HoldingRow);
const decodeSnapshot = Schema.decodeUnknownSync(PortfolioSnapshotRow);

/**
 * The portfolio HEALTH overview across ALL investment accounts (Pitch 41). Read-only analytics: the page
 * answers, top to bottom, the four first-principles questions — how big and which way is it moving (hero
 * + value trend from portfolio_snapshot history), can I trust the numbers (freshness card + the
 * "Refresh prices" quote integration), am I taking a risk I didn't choose (concentration card + top
 * positions), and am I up vs what I put in (gain card). Every verdict is a shared pure domain derivation
 * (computeInvestmentPortfolio / foldValueSeries / computeConcentration / assessFreshness — R2); this file
 * only assembles inputs from the streamed collections and renders what the domain returns.
 */
function InvestmentsPage() {
  const navigate = useNavigate();

  const { data: accountData } = useLiveQuery((q) =>
    q.from({ accountCollection }).select(({ accountCollection }) => accountCollection),
  );
  const { data: holdingData } = useLiveQuery((q) =>
    q.from({ holdingCollection }).select(({ holdingCollection }) => holdingCollection),
  );
  const { data: snapshotData } = useLiveQuery((q) =>
    q.from({ portfolioSnapshotCollection }).select(({ portfolioSnapshotCollection }) => portfolioSnapshotCollection),
  );

  const holdings = useMemo(
    () => ((holdingData ?? []) as Holding[]).map((row) => decodeRow(row)),
    [holdingData],
  );
  const snapshots = useMemo(
    () => ((snapshotData ?? []) as PortfolioSnapshot[]).map((row) => decodeSnapshot(row)),
    [snapshotData],
  );

  // The portfolio value comes from investment/stock_plan ACCOUNTS' override-aware balances, not a sum of
  // holding rows (a bad sync can zero a holding's market_value while the account balance stays correct).
  // The effective-balance precedence (override vs provider) is decided ONCE in domain/account (R2).
  const investmentAccounts = useMemo(
    () =>
      ((accountData ?? []) as Account[])
        .filter((account) => account.type === "investment" || account.type === "stock_plan")
        .map((account) => ({
          id: account.id,
          name: account.name,
          effectiveBalance: effectiveBalance({
            balance: account.balance,
            balance_override: account.balance_override,
          }),
        })),
    [accountData],
  );

  const totals = useMemo(
    () => computeInvestmentPortfolio(investmentAccounts, holdings),
    [investmentAccounts, holdings],
  );

  // Value history: fold the per-account daily snapshots into the total series + the change read.
  const points = useMemo(() => foldValueSeries(snapshots), [snapshots]);
  const change = useMemo(() => valueChange(points), [points]);

  // Concentration: held positions aggregated by symbol across accounts, balance-only accounts (stock
  // plan) as one opaque position each — the assembly rule lives in the domain, not here.
  const concentration = useMemo(
    () => computeConcentration(buildConcentrationPositions(investmentAccounts, holdings)),
    [investmentAccounts, holdings],
  );

  // Freshness: only MANUAL (hand-set) held positions can rot — feed rows refresh on every sync.
  const freshness = useMemo(
    () =>
      assessFreshness(
        holdings.filter((holding) => holding.sfin_holding_id === null && (holding.shares ?? 0) > 0),
        new Date().toISOString(),
      ),
    [holdings],
  );

  // A Top-positions bar is labeled by either a SYMBOL (a real holding, folded across accounts) or an
  // ACCOUNT NAME (a balance-only account like the stock plan, which has no holding rows to fold). Tapping
  // must therefore do one of two different things, so the label is resolved against the data rather than
  // guessed — and rather than re-implementing buildConcentrationPositions' labeling rule here (R2).
  const accountNameById = useMemo(() => {
    const byId = new Map<string, string>();
    for (const account of investmentAccounts) byId.set(account.id, account.name);
    return byId;
  }, [investmentAccounts]);

  const heldPositionKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const holding of holdings) {
      if ((holding.shares ?? 0) > 0) keys.add(positionKey(holding));
    }
    return keys;
  }, [holdings]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selectedDetail = useMemo(
    () =>
      selectedKey === null
        ? null
        : buildPositionDetail(
            holdings.map((holding) => ({
              ...holding,
              accountName: accountNameById.get(holding.account_id) ?? "Unknown account",
            })),
            selectedKey,
            totals.marketValue,
          ),
    [selectedKey, holdings, accountNameById, totals.marketValue],
  );

  /** Route a tapped concentration bar: a real position opens the drill-in, a balance-only account opens
   *  its positions list (the same destination as tapping it on /accounts). */
  const inspectConcentrationLabel = (label: string) => {
    if (heldPositionKeys.has(label)) {
      setSelectedKey(label);
      return;
    }
    const account = investmentAccounts.find((candidate) => candidate.name === label);
    if (account !== undefined) navigate({ to: "/holdings", search: { account: account.id } });
  };

  // Nothing to show when there are no investment accounts AND no holdings streamed.
  if (investmentAccounts.length === 0 && holdings.length === 0) {
    return (
      <div>
        <PageHeader />
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-text-muted">
          No investment accounts yet. Enable one on the Accounts page.
        </div>
        <StockGrantsSection accounts={[]} />
      </div>
    );
  }

  const signed = (value: number) => `${value >= 0 ? "+" : "−"}${usd(Math.abs(value))}`;
  const percent = (value: number | null) =>
    value === null ? "" : ` (${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(1)}%)`;
  const toneOf = (value: number) => (value >= 0 ? "text-positive" : "text-negative");
  // Prices from a brokerage feed are as fresh as the last sync; only hand-set prices can go stale, and
  // only a stale or aging price earns a place on the page.
  const pricesNeedLook = freshness.known && freshness.level !== null && freshness.level !== "fresh";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader />

      {/* One number, how it moved, and the ride — the same hero as Accounts, no card around it. */}
      <div className="flex flex-col gap-2">
        <HeroMoney value={totals.marketValue} />
        <p>invested</p>
        <p className="text-sm text-text-muted">
          {change !== null && (
            <>
              <span className={cn("tabular-nums", toneOf(change.absolute))}>
                {signed(change.absolute)}
                {percent(change.percent)}
              </span>{" "}
              since {shortDate(change.fromDate)}
            </>
          )}
          {change !== null && totals.hasCostBasis && " · "}
          {totals.hasCostBasis && (
            <>
              <span className={cn("tabular-nums", toneOf(totals.gain))}>{signed(totals.gain)}</span> on{" "}
              {usd(totals.costBasis)} put in
            </>
          )}
        </p>
        {points.length >= 2 && (
          <div className="mt-2">
            <ValueTrendChart points={points} />
          </div>
        )}
      </div>

      {pricesNeedLook && <FreshnessCard freshness={freshness} />}

      {/* Top positions — weight-ranked exposures across ALL accounts (one ticker in two brokerages is one
          bar). The concentration verdict is its subtitle, and only says so when it is worth a look. */}
      {concentration.known && concentration.weights.length > 0 && (
        <Block title="Top positions">
          <div className="py-4">
            {concentration.level !== null && concentration.level !== "diversified" && (
              <p className="mb-3 text-sm text-warning">
                {concentration.topLabel} is {((concentration.topWeight ?? 0) * 100).toFixed(0)}% of the
                portfolio
              </p>
            )}
            <AllocationChart
              slices={concentration.weights.map((weight) => ({
                key: weight.label,
                label: weight.label,
                value: weight.value,
              }))}
              onSelect={inspectConcentrationLabel}
            />
          </div>
        </Block>
      )}

      {/* Where the money sits. Tapping an account opens its positions (/holdings), as on Accounts. */}
      <Block title="By account">
        <div className="py-4">
          <AllocationChart
            slices={totals.slices}
            onSelect={(accountId) => navigate({ to: "/holdings", search: { account: accountId } })}
          />
        </div>
      </Block>

      {/* Stock grants by STOCK (migration 0260): a grant is a promise of shares of a company, not a feature
          of some account — so it lives here, valued at the stock's own price, account optional. */}
      <StockGrantsSection accounts={investmentAccounts} />

      <PositionDetailSheet
        detail={selectedDetail}
        open={selectedKey !== null}
        onOpenChange={(next) => {
          if (!next) setSelectedKey(null);
        }}
        onSelectAccount={(id) => {
          setSelectedKey(null);
          navigate({ to: "/holdings", search: { account: id } });
        }}
      />
    </div>
  );
}
