import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

// The app's one grouped list: a quiet label, then rows on a raised, rounded surface (Today, Investments).
// A page builds its sections from these instead of a bordered card per fact, so every page reads alike.

export function Block({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center justify-between px-1 text-sm text-text-muted">
        {to === undefined ? (
          title
        ) : (
          <Link to={to} className="flex w-full items-center justify-between">
            {title}
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        )}
      </h2>
      <div className="divide-y divide-border-subtle rounded-2xl bg-surface-raised px-4">{children}</div>
    </section>
  );
}

export function Row({
  to,
  leading,
  title,
  detail,
  value,
}: {
  to?: string;
  leading?: ReactNode;
  title: string;
  detail?: string;
  value?: ReactNode;
}) {
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        {detail !== undefined && <span className="block truncate text-sm text-text-muted">{detail}</span>}
      </span>
      {value}
    </>
  );
  const className = "flex min-h-14 items-center gap-3 py-3";
  return to === undefined ? (
    <div className={className}>{body}</div>
  ) : (
    <Link to={to} className={className}>
      {body}
    </Link>
  );
}
