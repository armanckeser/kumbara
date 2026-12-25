import { type ReactNode, useRef } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { usePhoneLayout } from "@/lib/use-phone-layout";

import { useFilter } from "./filter-context";
import { useColumnVisibility } from "./column-visibility-context";
import { FilterPanel } from "./filter-sheet";

type ColumnToggle = {
  id: string;
  canHide: boolean;
  isVisible: boolean;
  toggleVisibility: (value: boolean) => void;
};

/**
 * Search first, then one Filter button that also holds the column toggles. On a phone the search field
 * lives in the bottom bar by the thumb (see TabBar) and Filter sits in the page header (FilterButton), so
 * this row shows only once a search or filter narrows the list: the query as a chip, and the count.
 */
export function DataTableToolbar({ trailing }: { trailing?: ReactNode }) {
  const { viewState, updateSearchQuery, filteredCount, activeFilterCount } =
    useFilter();
  const columnVisibility = useColumnVisibility();
  const phone = usePhoneLayout();
  const query = viewState.searchQuery.trim();
  const narrowed = activeFilterCount > 0 || query.length > 0;

  if (phone) {
    if (!narrowed) return null;
    return (
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1">
          {query && (
            <button
              type="button"
              onClick={() => updateSearchQuery("")}
              aria-label={`Clear search ${query}`}
              className="flex h-8 min-w-0 items-center gap-1.5 rounded-full bg-surface-overlay pr-2 pl-3 text-sm text-text-primary"
            >
              <Search className="size-3.5 shrink-0 text-text-secondary" aria-hidden />
              <span className="truncate">{query}</span>
              <X className="size-3.5 shrink-0 text-text-secondary" aria-hidden />
            </button>
          )}
        </div>
        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{filteredCount} found</span>
        {trailing}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <SearchInput
        value={viewState.searchQuery}
        onChange={updateSearchQuery}
      />
      {/* A count only once a filter or a search narrows the list; the full list's size says nothing. */}
      {narrowed && (
        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{filteredCount} found</span>
      )}
      {/* Optional consumer-supplied controls (e.g. the transactions summary button). Rendered inside the
          provider so the slot can read useFilter; omitted by other tables. */}
      {trailing}
      <FilterPopover
        activeFilterCount={activeFilterCount}
        columns={columnVisibility?.columns.filter((col) => col.canHide) ?? []}
      />
    </div>
  );
}

/** The phone's Filter button, for a page header inside a FilterProvider. Renders nothing on a desktop,
 *  where the toolbar carries it. */
export function FilterButton() {
  const { activeFilterCount } = useFilter();
  const phone = usePhoneLayout();
  if (!phone) return null;
  return <FilterPopover activeFilterCount={activeFilterCount} columns={[]} />;
}

function FilterPopover({
  activeFilterCount,
  columns,
}: {
  activeFilterCount: number;
  columns: ColumnToggle[];
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label="Filter"
            className="relative min-w-8 shrink-0 justify-center"
          />
        }
      >
        <SlidersHorizontal className="h-4 w-4" />
        {activeFilterCount > 0 && (
          <Badge
            variant="secondary"
            className="ml-2 h-5 min-w-5 rounded-full px-1.5 text-xs"
          >
            {activeFilterCount}
          </Badge>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <FilterPanel />
        {columns.length > 0 && <ColumnToggles columns={columns} />}
      </PopoverContent>
    </Popover>
  );
}

function SearchInput({
  value,
  onChange,
  placeholder = "Search...",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClear = () => {
    onChange("");
    inputRef.current?.focus();
  };

  return (
    <div className="relative flex-1">
      <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 pl-8 text-base md:text-sm [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleClear}
          className="absolute right-0.5 top-1/2 h-7 w-7 -translate-y-1/2 p-0 hover:bg-transparent"
        >
          <X className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      )}
    </div>
  );
}

function ColumnToggles({ columns }: { columns: ColumnToggle[] }) {
  return (
    <fieldset className="mt-3 border-t border-border-subtle pt-3">
      <legend className="sr-only">Columns</legend>
      <p className="mb-2 text-xs font-medium text-text-muted">Show</p>
      <div className="flex flex-wrap gap-1.5">
        {columns.map((col) => (
          <button
            key={col.id}
            type="button"
            aria-pressed={col.isVisible}
            onClick={() => col.toggleVisibility(!col.isVisible)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs capitalize transition-colors",
              col.isVisible
                ? "border-transparent bg-surface-overlay text-text-primary"
                : "border-border-subtle text-text-muted hover:text-text-secondary",
            )}
          >
            {col.id}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
