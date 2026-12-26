// What the production server must not expose, checked on the real route table. No request reaches a store, so
// an empty runtime is enough.

import { describe, expect, it } from "vitest";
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
