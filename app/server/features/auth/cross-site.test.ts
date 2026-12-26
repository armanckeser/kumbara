import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { refuseCrossSiteWrites } from "./cross-site";

const app = new Hono();
app.use("*", refuseCrossSiteWrites(["http://localhost:5173"]));
app.all("*", (c) => c.text("ok"));

const status = async (method: string, headers: Record<string, string>) =>
  (await app.request("http://kumbara.lan:8080/api/x", { method, headers })).status;

describe("refuseCrossSiteWrites", () => {
  it.each<[string, string, Record<string, string>, number]>([
    ["another site, old browser or plain http", "POST", { origin: "https://evil.example" }, 403],
    ["another site, https", "POST", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, 403],
    ["a sandboxed page", "POST", { origin: "null" }, 403],
    ["another site's form", "POST", { origin: "https://evil.example", "content-type": "text/plain" }, 403],
    ["the app over plain http", "DELETE", { origin: "http://kumbara.lan:8080" }, 200],
    ["the app behind an https proxy", "DELETE", { origin: "https://money.example", "sec-fetch-site": "same-origin" }, 200],
    ["the app's JSON behind a proxy that rewrites Host", "POST", { origin: "http://money.lan", "content-type": "application/json" }, 200],
    ["the dev web server", "DELETE", { origin: "http://localhost:5173", "sec-fetch-site": "same-site" }, 200],
    ["a script with no body", "POST", {}, 200],
    ["reading from another site", "GET", { origin: "https://evil.example" }, 200],
  ])("%s", async (_name, method, headers, expected) => {
    expect(await status(method, headers)).toBe(expected);
  });
});
