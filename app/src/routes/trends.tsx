import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/app/page-header";
import { TrendsCharts } from "../features/budget/insights/trends-charts";
import { useBudgetSummary } from "../features/budget/use-budget-summary";
import { currentMonth } from "@/lib/calendar";

export const Route = createFileRoute("/trends")({ component: TrendsPage });

function TrendsPage() {
  const month = currentMonth();
  const { summary } = useBudgetSummary(month);
  return (
    <div>
      <PageHeader />
      {summary === null ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <TrendsCharts month={month} summary={summary} />
      )}
    </div>
  );
}
