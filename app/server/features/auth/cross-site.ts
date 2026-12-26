// Refuse writes that another website sends through the owner's browser. Without sign-in the browser's reach is
// the only credential there is, so any page the owner has open could otherwise POST to their server.
//
// Only requests a browser sends without a CORS preflight need this check: a JSON body from another origin is
// preflighted, and nothing here answers that preflight. Scripts and agents send neither header and pass.
// hono/csrf is close, but it refuses a bodyless `curl -X POST`, which is how agents call /api/sync.

import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const refuseCrossSiteWrites = (allowedOrigins: ReadonlyArray<string>): MiddlewareHandler =>
  createMiddleware(async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    if (/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return next();
    const site = c.req.header("sec-fetch-site");
    if (site === "same-origin" || site === "none") return next();
    const origin = c.req.header("origin");
    if (site === undefined && origin === undefined) return next();
    if (origin !== undefined && (origin === new URL(c.req.url).origin || allowedOrigins.includes(origin))) return next();
    return c.json({ error: "this request came from another website" }, 403);
  });
