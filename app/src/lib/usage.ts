// The usage log's browser half (server: features/usage). Which page and sheet you open, and when, so the
// weekly /dogfood pass can see which daily jobs the app serves instead of guessing. Events carry paths and
// ids, never amounts, names or anything typed. They batch for a few seconds and flush when the tab hides.

import { apiBeacon } from "./api";

type Prop = string | number | boolean | null;

interface UsageEvent {
  readonly name: string;
  readonly at: string;
  readonly screen?: string;
  readonly subject?: string;
  readonly props?: Readonly<Record<string, Prop>>;
}

// One sitting: coming back after 30 minutes away starts a new session, so sessions count "times opened".
const AWAY_MS = 30 * 60_000;
const BATCH = 100;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

let session = newId();
let hiddenAt: number | null = null;
let screen: string | undefined;
let queue: UsageEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  while (queue.length > 0) {
    apiBeacon("usage", JSON.stringify({ session, events: queue.slice(0, BATCH) }));
    queue = queue.slice(BATCH);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt ??= Date.now();
      flush();
      return;
    }
    if (hiddenAt !== null && Date.now() - hiddenAt > AWAY_MS) session = newId();
    hiddenAt = null;
    if (screen !== undefined) track("view", { props: { resumed: true } });
  });
}

/** Record one event. Never throws, never blocks the UI. */
export function track(name: string, detail: { subject?: string; props?: Record<string, Prop> } = {}) {
  queue.push({ name, at: new Date().toISOString(), screen, subject: detail.subject, props: detail.props });
  timer ??= setTimeout(flush, 3000);
}

/** Called by the root layout when the page or the open sheet changes. */
export function trackScreen(path: string, sheet?: string) {
  screen = path;
  track("view", sheet === undefined ? {} : { subject: sheet });
}
