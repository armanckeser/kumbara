// The agent token is handed to a signed-in browser so a self-hoster can connect their own agent. The two
// defects this guards: a leaked token reading itself back, and an open API pretending it needs a token.
// Black box, like password.test.ts: the real guard and handler on a minimal Hono app, re-imported per env.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Hono } from "hono";

const buildTestApp = async () => {
  const { apiAuthGuard, agentAccessHandler, agentTokenRotationRefusal } = await import("./auth");
  const { passwordLogin } = await import("./password");
  const app = new Hono();
  app.post("/auth/login", passwordLogin);
  app.use("/api/*", apiAuthGuard());
  app.get("/api/agent-access", agentAccessHandler);
  app.post("/api/agent-access/rotate", (c) => agentTokenRotationRefusal(c) ?? c.json({ rotated: "yes" }));
  return app;
};

const signIn = async (app: Hono) => {
  const response = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "correct horse" }).toString(),
  });
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
};

describe("agent access", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("AUTH_ENABLED", "0");
    vi.stubEnv("AUTH_PASSWORD", "correct horse");
    vi.stubEnv("SESSION_SECRET", "test-secret");
    vi.stubEnv("AGENT_API_TOKEN", "agent-token-1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("gives_the_token_to_a_signed_in_browser", async () => {
    const app = await buildTestApp();
    const response = await app.request("/api/agent-access", { headers: { Cookie: await signIn(app) } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ signIn: "on", token: "agent-token-1", source: "env" });
  });

  it("refuses_a_caller_holding_only_the_token", async () => {
    const app = await buildTestApp();
    const response = await app.request("/api/agent-access", { headers: { Authorization: "Bearer agent-token-1" } });
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain("agent-token-1");
  });

  it("refuses_a_signed_out_caller", async () => {
    const app = await buildTestApp();
    expect((await app.request("/api/agent-access")).status).toBe(401);
  });

  it("reports_no_token_when_sign_in_is_off", async () => {
    vi.stubEnv("AUTH_PASSWORD", "");
    const app = await buildTestApp();
    expect(await (await app.request("/api/agent-access")).json()).toEqual({ signIn: "off" });
  });

  it("lets_a_browser_rotate_only_a_token_the_app_generated", async () => {
    const fromEnv = await buildTestApp();
    const envCookie = await signIn(fromEnv);
    expect((await fromEnv.request("/api/agent-access/rotate", { method: "POST", headers: { Cookie: envCookie } })).status).toBe(409);
    vi.resetModules();
    vi.stubEnv("AGENT_API_TOKEN_SOURCE", "generated");
    const generated = await buildTestApp();
    const cookie = await signIn(generated);
    expect((await generated.request("/api/agent-access/rotate", { method: "POST", headers: { Cookie: cookie } })).status).toBe(200);
    expect((await generated.request("/api/agent-access/rotate", { method: "POST", headers: { Authorization: "Bearer agent-token-1" } })).status).toBe(403);
  });
});
