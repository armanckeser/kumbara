import type { ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { useToSortCount } from "./use-to-sort-count";
import { sectionOf } from "./sections";

/**
 * The one header every section page renders: the section's name, the page's own actions, and, when the
 * section has more than one page, a row of segments to move between them.
 */
export function PageHeader({ actions, children }: { actions?: ReactNode; children?: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const section = sectionOf(pathname);
  const toSort = useToSortCount();

  return (
    <header className="mb-6 flex flex-col gap-4 [.flex-col>&]:mb-0">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h1 className="font-display text-2xl tracking-tight sm:text-3xl">{section?.label}</h1>
        {actions !== undefined && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
      </div>
      {section !== undefined && section.pages.length > 1 && (
        <nav aria-label={section.label} className="-mx-1 flex gap-1.5 overflow-x-auto px-1">
          {section.pages.map((page) => (
            <Link
              key={page.to}
              to={page.to}
              activeOptions={{ exact: page.to === "/" }}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 px-3.5 py-1.5 text-sm text-text-secondary transition-colors",
                "hover:text-text-primary [&.active]:border-text-primary [&.active]:text-text-primary",
              )}
            >
              {page.label}
              {page.to === "/inbox" && toSort > 0 && (
                <span className="tabular-nums text-warning">{toSort}</span>
              )}
            </Link>
          ))}
        </nav>
      )}
      {children}
    </header>
  );
}
