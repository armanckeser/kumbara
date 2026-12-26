// What the production server must not expose, checked on the real route table. No request reaches a store, so
// an empty runtime is enough.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Layer, ManagedRuntime } from "effect";
import { buildApp } from "./build-app";

const runtime = ManagedRuntime.make(Layer.empty) as unknown as Parameters<typeof buildApp>[0];
const DEV_ROUTES = ["/api/anonymize", "/api/ingest/run"];

describe("buildApp", () => {
  it("leaves the developer routes out by default", async () => {
    const app = buildApp(runtime);
    for (const path of DEV_ROUTES) {
      const response = await app.request(path, { method: "POST" });
      expect(response.status, path).toBe(404);
    }
  });

  it("serves the developer routes to the dev server", () => {
    const paths = buildApp(runtime, { devRoutes: true }).routes.map((route) => route.path);
    expect(paths).toEqual(expect.arrayContaining(DEV_ROUTES));
  });

  it("refuses a write another website sends", async () => {
    const response = await buildApp(runtime).request("/api/sync", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(response.status).toBe(403);
  });
});

describe("Electric proxy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** Loads the app fresh, since it reads the environment once at import, and answers for Electric. */
  async function requestShape(secret: string | undefined, status: number) {
    vi.resetModules();
    vi.stubEnv("ELECTRIC_SECRET", secret);
    const electric = vi.fn(async (_url: string) => new Response("[]", { status }));
    vi.stubGlobal("fetch", electric);
    const fresh = await import("./build-app");
    const response = await fresh.buildApp(runtime).request("/api/electric/account?offset=-1&secret=guess");
    return { response, sent: new URL(String(electric.mock.calls[0]?.[0])).searchParams };
  }

  it("sends the server's secret, never one from the browser", async () => {
    const { response, sent } = await requestShape("real", 200);
    expect(response.status).toBe(200);
    expect(sent.getAll("secret")).toEqual(["real"]);
  });

  it("sends no secret when none is set", async () => {
    const { sent } = await requestShape(undefined, 200);
    expect(sent.has("secret")).toBe(false);
  });

  it("does not tell the browser to sign in when Electric refuses the server", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { response } = await requestShape("wrong", 401);
    expect(response.status).toBe(502);
  });
});
