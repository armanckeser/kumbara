import { cn } from "@/lib/utils";
import { directionOf, formatFlow, formatMoney, splitCents } from "@/lib/money";

/** A level (balance, total, value): never green, a minus when owed. */
export function Money({ value, whole, className }: { value: number; whole?: boolean; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{formatMoney(value, { whole })}</span>;
}

/** A movement: signed, and green only when money comes in. */
export function Flow({ value, whole, className }: { value: number; whole?: boolean; className?: string }) {
  return (
    <span className={cn("tabular-nums", directionOf(value) === "in" && "text-positive", className)}>
      {formatFlow(value, { whole })}
    </span>
  );
}

/** The one big number a screen leads with, cents set small. */
export function HeroMoney({ value, className }: { value: number; className?: string }) {
  const { dollars, cents } = splitCents(value);
  return (
    <span className={cn("font-display text-5xl leading-none tracking-tight tabular-nums", className)}>
      {dollars}
      <span className="align-top text-2xl">{cents}</span>
    </span>
  );
}
