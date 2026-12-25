import { useRef, useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePhoneLayout } from "@/lib/use-phone-layout";
import { useScrollDirection } from "@/lib/use-scroll-direction";
import { useToSortCount } from "./use-to-sort-count";
import { ACTIVITY, TABS, sectionOf } from "./sections";

/** The long lists. Search shows only on these: a page with nothing to search gets no search button. */
const SEARCHABLE = ["/transactions", "/merchants"] as const;
type SearchTarget = (typeof SEARCHABLE)[number];

function searchTargetOf(pathname: string): SearchTarget | undefined {
  return SEARCHABLE.find((path) => path === pathname);
}

type BarMode = "tabs" | "search";

/**
 * Floating bottom tabs, one per job, and on a phone, on a long list, a search button beside them: search
 * sits where the thumb already is, and the field rises with the keyboard instead of sitting at the far top
 * of the screen. Hides while scrolling down so content gets the whole screen — except mid-search.
 */
export function TabBar() {
  const phone = usePhoneLayout();
  const target = searchTargetOf(useRouterState({ select: (state) => state.location.pathname }));
  const [mode, setMode] = useState<BarMode>("tabs");
  // Leaving the list ends the search: the field never follows you onto a page it can't search.
  const searching = mode === "search" && target !== undefined;
  const scrolledDown = useScrollDirection() === "down";
  const hidden = scrolledDown && !searching;

  return (
    <nav
      aria-label="Primary"
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex justify-center gap-2 px-4",
        "transition-transform duration-300 ease-(--ease-drawer)",
        hidden && "translate-y-[calc(100%+1.5rem)]",
      )}
    >
      {searching ? (
        <SearchField target={target} onDone={() => setMode("tabs")} />
      ) : (
        <>
          <Tabs />
          {phone && target !== undefined && <SearchButton onClick={() => setMode("search")} />}
        </>
      )}
    </nav>
  );
}

const FLOATING = "pointer-events-auto rounded-full border border-border/60 bg-surface-raised/80 shadow-lg shadow-black/40 backdrop-blur-xl";

function Tabs() {
  const current = sectionOf(useRouterState({ select: (state) => state.location.pathname }));
  const toSort = useToSortCount();

  return (
    <div className={cn(FLOATING, "flex items-center gap-1 p-1.5")}>
      {TABS.map((section) => {
        const active = section === current;
        const Icon = section.icon;
        const badge = section === ACTIVITY && toSort > 0;
        return (
          <Link
            key={section.label}
            to={section.pages[0].to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-11 min-w-16 flex-col items-center justify-center gap-0.5 rounded-full px-3 text-xs text-text-muted transition-[color,background-color,transform] duration-150 select-none active:scale-[0.97]",
              "sm:min-w-0 sm:flex-row sm:gap-2 sm:px-4 sm:text-sm",
              "hover:text-text-primary",
              active && "bg-surface-overlay text-text-primary",
            )}
          >
            <Icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
            {section.label}
            {badge && (
              <span
                aria-label={`${toSort} to sort`}
                className="absolute top-1 right-3 size-2 rounded-full bg-warning sm:static sm:size-auto sm:bg-transparent sm:text-warning"
              >
                <span className="hidden sm:inline tabular-nums">{toSort}</span>
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function SearchButton({ onClick }: { onClick: () => void }) {
  const query = useRouterState({ select: (state) => searchParamOf(state.location.search) });
  return (
    <button
      type="button"
      aria-label={query ? `Search: ${query}` : "Search"}
      onClick={onClick}
      className={cn(
        FLOATING,
        "relative flex size-[58px] shrink-0 items-center justify-center text-text-primary transition-transform duration-150 select-none active:scale-[0.95]",
      )}
    >
      <Search className="size-5" strokeWidth={2} aria-hidden />
      {query && <span aria-hidden className="absolute top-3 right-3 size-2 rounded-full bg-primary" />}
    </button>
  );
}

function searchParamOf(search: unknown): string {
  if (typeof search !== "object" || search === null || !("search" in search)) return "";
  return typeof search.search === "string" ? search.search : "";
}

function SearchField({ target, onDone }: { target: SearchTarget; onDone: () => void }) {
  const navigate = useNavigate();
  const query = useRouterState({ select: (state) => searchParamOf(state.location.search) });
  const inputRef = useRef<HTMLInputElement>(null);

  const setQuery = (value: string) => {
    const search = value.length > 0 ? value : undefined;
    void navigate({ to: target, search: (previous) => ({ ...previous, search }), replace: true });
  };

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        inputRef.current?.blur();
        onDone();
      }}
      className="pointer-events-auto flex w-full max-w-md items-center gap-2"
    >
      <label className={cn(FLOATING, "flex h-[58px] min-w-0 flex-1 items-center gap-2 px-4")}>
        <Search className="size-5 shrink-0 text-text-secondary" strokeWidth={2} aria-hidden />
        <input
          ref={inputRef}
          autoFocus
          type="search"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          placeholder={target === "/merchants" ? "Search merchants" : "Search activity"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-base text-text-primary outline-none placeholder:text-text-muted [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-overlay text-text-secondary"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </label>
      <button
        type="button"
        aria-label="Close search"
        onClick={onDone}
        className={cn(FLOATING, "flex size-[58px] shrink-0 items-center justify-center text-text-primary active:scale-[0.95]")}
      >
        <X className="size-5" aria-hidden />
      </button>
    </form>
  );
}
