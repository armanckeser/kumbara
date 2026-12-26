// How the browser asks Electric for changes.
//
// Electric's client holds one request open per table until something changes. HTTP/2 shares one connection
// between them. Over HTTP/1.1 (any plain http:// address, and an https proxy without HTTP/2) a browser opens
// six connections per server, and the app syncs more tables than that, so every other request queued behind
// them for 13 to 33 seconds. There, ask for changes on a timer instead, with requests that answer at once.

/** Under the 5 seconds a write waits to see itself arrive over the sync. */
const POLL_MS = 2000;

export function limitsConnections(): boolean {
  const [page] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const protocol = page?.nextHopProtocol;
  // Empty when a service worker answered. Browsers speak HTTP/2 only over https.
  if (!protocol) return window.location.protocol === "http:";
  return protocol.startsWith("http/1");
}

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** `fetch` for Electric's client: the session cookie on every request, and polling where connections are scarce. */
export async function shapeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const withCookie: RequestInit = { ...init, credentials: "include" };
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.searchParams.get("live") !== "true" || !limitsConnections()) return fetch(input, withCookie);

  await wait(POLL_MS, init?.signal);
  url.searchParams.delete("live");
  // Without `live`, Electric lets the answer be cached for a minute.
  const response = await fetch(url, { ...withCookie, cache: "no-store" });
  // The client requires this header on an answer to a live request.
  const headers = new Headers(response.headers);
  if (!headers.has("electric-cursor")) headers.set("electric-cursor", String(Date.now()));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
