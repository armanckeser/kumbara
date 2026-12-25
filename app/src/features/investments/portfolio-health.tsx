// The /investments price-freshness verdict (Pitch 41): ONE fact + a level word + why — never a score and
// never a gauge — shown only when hand-set prices are aging or stale. All math is the shared pure domain
// (assessFreshness, R2); this file only renders it. Every level ships with its words, so colour never
// carries the meaning alone.

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { apiPost } from "@/lib/api";
import { Button } from "../../components/ui/button";
import type {
  FreshnessLevel,
  PriceFreshness,
} from "../../../domain/portfolio";

const FRESHNESS_TONE: Record<FreshnessLevel, string> = {
  fresh: "text-positive",
  aging: "text-warning",
  stale: "text-negative",
};
const FRESHNESS_WORD: Record<FreshnessLevel, string> = {
  fresh: "Prices current",
  aging: "Prices aging",
  stale: "Prices stale",
};

export function HealthCard({
  label,
  headline,
  headlineClassName,
  detail,
  action,
}: {
  label: string;
  headline: string;
  headlineClassName?: string;
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-surface-raised p-4">
      <div className="text-xs text-text-muted">{label}</div>
      <div className={cn("mt-1 font-display text-lg leading-tight", headlineClassName)}>{headline}</div>
      {detail !== undefined && <div className="mt-0.5 text-xs text-text-muted">{detail}</div>}
      {action !== undefined && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * The freshness card carries the integration: "Refresh prices" POSTs /api/quotes/refresh, the server
 * reprices manual positions from its QuoteSource (Stooq in prod) and re-captures snapshots, and the
 * updated rows stream back over Electric — no local state to reconcile, the cards simply re-derive.
 */
export function FreshnessCard({ freshness }: { freshness: PriceFreshness }) {
  const [refreshState, setRefreshState] = useState<
    | { readonly _tag: "Idle" }
    | { readonly _tag: "Refreshing" }
    | { readonly _tag: "Done"; readonly summary: string }
    | { readonly _tag: "Failed"; readonly message: string }
  >({ _tag: "Idle" });

  const refresh = async () => {
    setRefreshState({ _tag: "Refreshing" });
    try {
      const outcome = await apiPost<{ positions_updated: number; symbols_skipped: readonly string[] }>(
        "quotes/refresh",
        {},
      );
      const skipped =
        outcome.symbols_skipped.length === 0 ? "" : ` · ${outcome.symbols_skipped.length} skipped`;
      setRefreshState({ _tag: "Done", summary: `${outcome.positions_updated} repriced${skipped}` });
    } catch {
      setRefreshState({ _tag: "Failed", message: "Quote source unavailable — try again later." });
    }
  };

  if (!freshness.known) {
    return (
      <HealthCard
        label="Price freshness"
        headline="All synced"
        headlineClassName="text-positive"
        detail="Prices come from your brokerage feeds."
      />
    );
  }

  const detail =
    freshness.stalestDays === null
      ? `${freshness.positions} hand-set position${freshness.positions === 1 ? "" : "s"} with no price date`
      : `Oldest: ${freshness.stalestLabel ?? "—"}, ${freshness.stalestDays} day${freshness.stalestDays === 1 ? "" : "s"} ago · ${freshness.positions} hand-set`;

  return (
    <HealthCard
      label="Price freshness"
      headline={freshness.level === null ? "—" : FRESHNESS_WORD[freshness.level]}
      headlineClassName={freshness.level === null ? undefined : FRESHNESS_TONE[freshness.level]}
      detail={detail}
      action={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshState._tag === "Refreshing"}
          >
            <RefreshCw
              className={cn("mr-1 size-3.5", refreshState._tag === "Refreshing" && "animate-spin")}
            />
            Refresh prices
          </Button>
          {refreshState._tag === "Done" && (
            <span className="text-xs text-text-muted">{refreshState.summary}</span>
          )}
          {refreshState._tag === "Failed" && (
            <span className="text-xs text-negative">{refreshState.message}</span>
          )}
        </div>
      }
    />
  );
}
