// A story value opened in Activity: the ledger narrowed to exactly the transactions behind one bar, dot or
// number, with the rows, trips and detail sheet Activity always has. The URL names the value; the server says
// which transactions are behind it (GET /api/stories/:id/rows), never the browser (R2).

import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, X } from "lucide-react";
import type { TxnRef } from "../../../domain/story";
import { apiGet } from "../../lib/api";

/** The Activity search params that name a story value. */
export interface StorySliceSearch {
  /** "<story id>/<frame>/<block>" */
  readonly story?: string;
  readonly storyKey?: string;
  readonly storySeries?: string;
  readonly storyLabel?: string;
}

export const storySliceSearch = (
  id: string,
  frame: number,
  block: number,
  key: string | null,
  series: string | null,
  label: string,
): StorySliceSearch => ({
  story: `${id}/${frame}/${block}`,
  storyKey: key ?? undefined,
  storySeries: series ?? undefined,
  storyLabel: label === "" ? undefined : label,
});

export type StorySlice =
  | { readonly kind: "off" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly ids: ReadonlySet<string> };

const pathOf = ({ story, storyKey, storySeries }: StorySliceSearch): string | null => {
  if (story === undefined) return null;
  const [id = "", frame = "0", block = "0"] = story.split("/");
  const query = new URLSearchParams({ frame, block });
  if (storyKey !== undefined) query.set("key", storyKey);
  if (storySeries !== undefined) query.set("series", storySeries);
  return `stories/${encodeURIComponent(id)}/rows?${query.toString()}`;
};

export function useStorySlice(search: StorySliceSearch): StorySlice {
  const path = pathOf(search);
  const [loaded, setLoaded] = useState<{ readonly path: string; readonly slice: StorySlice } | null>(null);
  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    const settle = (slice: StorySlice) => {
      if (!cancelled) setLoaded({ path, slice });
    };
    apiGet<{ rows: ReadonlyArray<TxnRef> }>(path)
      .then(({ rows }) => settle({ kind: "ready", ids: new Set(rows.map((row) => row.txn_id)) }))
      .catch((cause: unknown) => settle({ kind: "failed", message: cause instanceof Error ? cause.message : String(cause) }));
    return () => {
      cancelled = true;
    };
  }, [path]);
  if (path === null) return { kind: "off" };
  return loaded !== null && loaded.path === path ? loaded.slice : { kind: "loading" };
}

/** Says which story value the list is narrowed to, with the way back and the way out. */
export function StorySliceBar({ search, slice, onClear }: { search: StorySliceSearch; slice: StorySlice; onClear: () => void }) {
  if (slice.kind === "off") return null;
  const count = slice.kind === "ready" ? slice.ids.size : null;
  return (
    <div className="mb-3 flex items-center gap-3 rounded-xl border border-border bg-surface-raised px-4 py-3">
      <div className="min-w-0 flex-1">
        <Link to="/stories" search={{ id: search.story?.split("/")[0] }} className="flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary">
          <ArrowLeft className="size-3.5" aria-hidden /> Back to story
        </Link>
        <p className="truncate text-[15px] font-medium text-text-primary">{search.storyLabel ?? "From a story"}</p>
        <p className="text-xs text-text-muted">
          {slice.kind === "failed"
            ? `Could not load these transactions: ${slice.message}`
            : count === null
              ? "Loading…"
              : `${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`}
        </p>
      </div>
      <button type="button" onClick={onClear} className="flex shrink-0 items-center gap-1 text-sm text-text-secondary hover:text-text-primary">
        <X className="size-4" aria-hidden /> Show all
      </button>
    </div>
  );
}
