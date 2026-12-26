import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shapeFetch } from "./shape-fetch";

const LIVE = "http://nas:8080/api/electric/account?offset=0_inf&handle=h&live=true";
const answer = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response("[]", { headers: { "electric-offset": "0_inf" } }));

function pageLoadedOver(nextHopProtocol: string, protocol = "http:") {
  vi.stubGlobal("performance", { getEntriesByType: () => [{ nextHopProtocol }] });
  vi.stubGlobal("window", { location: { protocol } });
}
const sentUrl = () => new URL(String(answer.mock.calls[0]?.[0]));

describe("shapeFetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    answer.mockClear();
    vi.stubGlobal("fetch", answer);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("holds the request open over HTTP/2", async () => {
    pageLoadedOver("h2", "https:");
    await shapeFetch(LIVE);
    expect(sentUrl().searchParams.get("live")).toBe("true");
  });

  it.each([["http/1.1", "http:"], ["http/1.1", "https:"], ["", "http:"]])(
    "polls when the page came over %j on %s",
    async (hop, protocol) => {
      pageLoadedOver(hop, protocol);
      const pending = shapeFetch(LIVE);
      await vi.advanceTimersByTimeAsync(1000);
      expect(answer).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      const response = await pending;
      expect(sentUrl().searchParams.has("live")).toBe(false);
      expect(sentUrl().searchParams.get("handle")).toBe("h");
      expect(answer.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store", credentials: "include" });
      expect(response.headers.has("electric-cursor")).toBe(true);
    },
  );

  it("asks for the first copy of a table at once", async () => {
    pageLoadedOver("http/1.1");
    await shapeFetch("http://nas:8080/api/electric/account?offset=-1");
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("stops waiting when the client cancels", async () => {
    pageLoadedOver("http/1.1");
    const cancel = new AbortController();
    const pending = shapeFetch(LIVE, { signal: cancel.signal });
    cancel.abort(new Error("paused"));
    await expect(pending).rejects.toThrow("paused");
    await vi.advanceTimersByTimeAsync(5000);
    expect(answer).not.toHaveBeenCalled();
  });
});
