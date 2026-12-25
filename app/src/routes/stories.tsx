// Stories (Pitch 50): data stories an agent writes from the ledger. The list streams the `story` table; the
// reader asks the server for a story's computed frames (GET /api/stories/:id/data) and only draws them (R2).
// Tapping a value opens the transactions behind it in Activity; linked words go to the page they name.

import { PageHeader } from "@/app/page-header";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useLiveQuery } from "@tanstack/react-db";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { Archive, ArrowLeft, BookOpen, Code, Send, Trash2, Undo2 } from "lucide-react";
import { storyCollection, type Story } from "../lib/collections";
import { apiDelete, apiGet, apiPatch } from "../lib/api";
import { Button } from "../components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../components/ui/sheet";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import type { RenderedBlock, StoryView, TxnRef } from "../../domain/story";
import { BlockChart, type Drill } from "../features/stories/charts";
import { storySliceSearch } from "../features/stories/story-slice";
import { Inline, StoryText, useOpenStoryLink } from "../features/stories/story-text";

const searchSchema = z.object({ id: z.string().optional() });

export const Route = createFileRoute("/stories")({ validateSearch: searchSchema, component: StoriesPage });

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const dateOf = (iso: string | null): string => (iso === null ? "" : DATE.format(new Date(iso)));

function StoriesPage() {
  const { id } = Route.useSearch();
  return id === undefined ? <StoryList /> : <StoryReader key={id} id={id} />;
}

// ---------- list ----------

function StoryList() {
  const { data } = useLiveQuery((q) => q.from({ storyCollection }).select(({ storyCollection }) => storyCollection));
  const stories = useMemo(
    () => [...((data ?? []) as Story[])].sort((a, b) => (b.published_at ?? b.updated_at).localeCompare(a.published_at ?? a.updated_at)),
    [data],
  );
  const live = stories.filter((story) => story.state !== "archived");
  const archived = stories.filter((story) => story.state === "archived");
  const [showArchived, setShowArchived] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader />
      {live.length === 0 ? (
        <div className="rounded-2xl bg-surface-raised p-5 text-text-secondary">
          <p className="text-text-primary">No stories yet.</p>
          <p className="mt-2 text-sm">
            Ask your AI assistant for one, for example “write a story about our eating out this year”. Assistants
            connected under Settings → Agent access can read your numbers and save a story here.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {live.map((story) => (
            <StoryCard key={story.id} story={story} />
          ))}
        </ul>
      )}
      {archived.length > 0 ? (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowArchived((value) => !value)}>
            {showArchived ? "Hide" : "Show"} {archived.length} archived
          </Button>
          {showArchived ? (
            <ul className="mt-3 flex flex-col gap-3 opacity-70">
              {archived.map((story) => (
                <StoryCard key={story.id} story={story} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StoryCard({ story }: { story: Story }) {
  return (
    <li>
      <Link
        to="/stories"
        search={{ id: story.id }}
        className="block rounded-2xl bg-surface-raised p-4 transition-colors hover:bg-surface-overlay"
      >
        <div className="flex items-center gap-2 text-xs text-text-muted">
          <BookOpen className="size-3.5" />
          <span>{dateOf(story.published_at ?? story.updated_at)}</span>
          {story.state === "draft" ? <span className="rounded-full bg-surface-overlay px-2 py-0.5 text-text-secondary">Draft</span> : null}
        </div>
        <div className="mt-1 font-display text-lg leading-snug text-text-primary">{story.title}</div>
        {story.dek !== null ? <div className="mt-1 text-sm text-text-secondary">{story.dek}</div> : null}
      </Link>
    </li>
  );
}

// ---------- reader ----------

/** The last computed view of each story, so Back from Activity lands where the reader left off. */
const viewed = new Map<string, StoryView>();

function StoryReader({ id }: { id: string }) {
  const router = useRouter();
  const [view, setView] = useState<StoryView | null>(() => viewed.get(id) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(0);
  const frameRefs = useRef<Array<HTMLElement | null>>([]);

  const load = useCallback(() => {
    apiGet<StoryView>(`stories/${id}/data`)
      .then((next) => {
        viewed.set(id, next);
        setView(next);
        setError(null);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [id]);
  useEffect(load, [load]);

  // Which frame is on screen, for the progress bar.
  useEffect(() => {
    if (view === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setCurrent(Number(entry.target.getAttribute("data-frame")));
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const element of frameRefs.current) if (element !== null) observer.observe(element);
    return () => observer.disconnect();
  }, [view]);

  const openTxn = (txn: TxnRef) => router.history.push(`/transactions?selected=${encodeURIComponent(txn.txn_id)}`);

  // A value opens in Activity, narrowed to the transactions behind it.
  const openDrill = (frame: number, block: number): Drill => (key, series, label) =>
    void router.navigate({ to: "/transactions", search: storySliceSearch(id, frame, block, key, series, label) });

  const setState = async (state: "draft" | "published" | "archived") => {
    await apiPatch("stories", id, { state });
    load();
  };
  const remove = async () => {
    if (!window.confirm("Delete this story? This can't be undone.")) return;
    await apiDelete("stories", id);
    router.history.push("/stories");
  };

  if (error !== null) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p className="text-text-secondary">This story could not be loaded. {error.includes("404") ? "It may have been deleted." : ""}</p>
      </div>
    );
  }
  if (view === null) return <p className="text-text-muted">Loading…</p>;

  return (
    <article className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-8 pb-24">
      <div className="sticky top-0 z-10 -mx-4 bg-surface/90 px-4 pt-2 pb-3 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <BackLink />
          <div className="flex items-center gap-1">
            {view.state === "draft" ? (
              <Button size="sm" onClick={() => setState("published")}>
                <Send /> Publish
              </Button>
            ) : null}
            {view.state === "archived" ? (
              <Button variant="ghost" size="sm" onClick={() => setState("published")} aria-label="Restore">
                <Undo2 /> Restore
              </Button>
            ) : (
              <Button variant="ghost" size="icon-sm" onClick={() => setState("archived")} aria-label="Archive" title="Archive">
                <Archive />
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" onClick={() => setEditing(true)} aria-label="Edit the story's spec" title="Edit spec">
              <Code />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={remove} aria-label="Delete" title="Delete">
              <Trash2 />
            </Button>
          </div>
        </div>
        {view.frames.length > 1 ? (
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {view.frames.map((_, index) => (
              <button
                key={index}
                type="button"
                tabIndex={-1}
                onClick={() => frameRefs.current[index]?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className={cn("h-1 flex-1 rounded-full transition-colors", index <= current ? "bg-primary" : "bg-surface-overlay")}
              />
            ))}
          </div>
        ) : null}
      </div>

      <header>
        <h1 className="font-display text-3xl leading-tight tracking-tight text-text-primary sm:text-4xl">{view.title}</h1>
        {view.dek !== null ? <p className="mt-2 text-lg text-text-secondary">{view.dek}</p> : null}
        <p className="mt-2 text-xs text-text-muted">
          {view.data_mode === "frozen" ? `Numbers as of ${dateOf(view.as_of)}` : `Live numbers, updated ${dateOf(view.as_of)}`}
          {view.state === "draft" ? " · Draft" : ""}
        </p>
      </header>

      {view.state === "draft" && view.lint.length > 0 ? (
        <div className="rounded-2xl bg-surface-raised p-4 text-sm">
          <p className="text-text-primary">{view.lint.length} things to fix before publishing</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">
            {view.lint.slice(0, 8).map((issue, index) => (
              <li key={index}>
                Frame {issue.frame + 1}: {issue.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {view.frames.map((frame, f) => (
        <FrameView
          key={f}
          index={f}
          headline={frame.headline}
          blocks={frame.blocks}
          refCallback={(element) => {
            frameRefs.current[f] = element;
          }}
          drillFor={(b) => openDrill(f, b)}
          onTxn={openTxn}
        />
      ))}

      <SpecEditor id={id} open={editing} onClose={() => setEditing(false)} onSaved={load} />
    </article>
  );
}

function BackLink() {
  return (
    <Link to="/stories" search={{}} className="flex items-center gap-1 text-sm text-text-secondary hover:text-text-primary">
      <ArrowLeft className="size-4" /> Stories
    </Link>
  );
}

function FrameView({
  index,
  headline,
  blocks,
  refCallback,
  drillFor,
  onTxn,
}: {
  index: number;
  headline: string;
  blocks: ReadonlyArray<RenderedBlock>;
  refCallback: (element: HTMLElement | null) => void;
  drillFor: (block: number) => Drill;
  onTxn: (txn: TxnRef) => void;
}) {
  // A [[mark:key]] phrase the reader is touching: it borrows the accent in every chart of this frame.
  const [mark, setMark] = useState<string | null>(null);
  const open = useOpenStoryLink();
  return (
    <section ref={refCallback} data-frame={index} className="flex min-w-0 scroll-mt-24 flex-col gap-5">
      <h2 className="font-display text-2xl leading-snug tracking-tight text-text-primary">
        <Inline text={headline} onMark={setMark} />
      </h2>
      {blocks.map((rendered, b) => {
        const block = rendered.block;
        if (block.type === "text") return <StoryText key={b} markdown={block.markdown} onMark={setMark} />;
        if (block.type === "callout") {
          return (
            <div
              key={b}
              className={cn(
                "rounded-xl border p-4",
                block.tone === "warn" ? "border-danger/40 bg-danger/5" : block.tone === "win" ? "border-primary/40 bg-primary/5" : "border-border bg-surface-raised",
              )}
            >
              <StoryText markdown={block.markdown} onMark={setMark} className="flex flex-col gap-2 text-sm leading-relaxed text-text-secondary" />
              {block.action !== undefined ? (
                <Button size="sm" variant="outline" className="mt-3" onClick={() => open(block.action?.href ?? "")}>
                  {block.action.label}
                </Button>
              ) : null}
            </div>
          );
        }
        const focus = "focus" in block ? (block.focus ?? []) : [];
        const accent = mark === null ? focus : [mark];
        return (
          <figure key={b} className="flex min-w-0 flex-col gap-2">
            {"takeaway" in block ? <figcaption className="text-base font-medium text-text-primary"><Inline text={block.takeaway} onMark={setMark} /></figcaption> : null}
            {rendered.error !== null ? (
              <p className="rounded-lg bg-surface-raised p-3 text-sm text-text-muted">This part could not be computed: {rendered.error}</p>
            ) : (
              <BlockChart block={block} data={rendered.data} accent={accent} drill={drillFor(b)} onTxn={onTxn} />
            )}
            {rendered.source_note !== null ? <p className="text-xs text-text-muted">{rendered.source_note}</p> : null}
          </figure>
        );
      })}
    </section>
  );
}

// ---------- spec editor: the same JSON an agent writes ----------

function SpecEditor({ id, open, onClose, onSaved }: { id: string; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { data } = useLiveQuery((q) => q.from({ storyCollection }).select(({ storyCollection }) => storyCollection));
  const row = ((data ?? []) as Story[]).find((story) => story.id === id);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open && row !== undefined) {
      setText(JSON.stringify(row.spec, null, 2));
      setProblem(null);
    }
  }, [open, row]);

  const save = async () => {
    let spec: unknown;
    try {
      spec = JSON.parse(text);
    } catch {
      setProblem("That isn't valid JSON.");
      return;
    }
    setSaving(true);
    try {
      await apiPatch("stories", id, { spec });
      onSaved();
      onClose();
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message.replace(/^PATCH \S+ failed: /, "") : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Story spec</SheetTitle>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-6">
          <Textarea value={text} onChange={(event) => setText(event.target.value)} className="min-h-[50dvh] font-mono text-xs" spellCheck={false} />
          {problem !== null ? <p className="text-sm whitespace-pre-wrap text-danger">{problem}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
