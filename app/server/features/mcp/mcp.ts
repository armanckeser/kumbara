// Read-only MCP server (Model Context Protocol, Streamable HTTP, stateless JSON responses) so a self-hoster's
// own AI client (Claude Desktop via mcp-remote, Claude Code, Cursor, VS Code, Codex) can answer money questions.
// Mounted at POST /mcp behind the same guard as /api/*: the agent token from More -> Agent access, or nothing
// when sign-in is off. Every tool is a read: the budget tools reuse BudgetStore (the numbers the app shows), the
// rest are plain SELECTs. Nothing here writes, so a client can't change the ledger through MCP.

import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import type { SqlError } from "effect/unstable/sql/SqlError";
import { type HttpResult, result } from "../../http";
import { BudgetStore } from "../budget/budget-store";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_INFO = { name: "kumbara", version: "1.0.0" };
const INSTRUCTIONS =
  "Kumbara is the user's self-hosted budget. Amounts are in the account currency. On transactions, negative " +
  "amounts are money out. In budget summaries, spending is positive. Months are YYYY-MM.";

const JsonRpcRequest = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
  method: Schema.String,
  params: Schema.optional(Schema.Unknown),
});
const InitializeParams = Schema.Struct({ protocolVersion: Schema.optional(Schema.String) });
const ToolCall = Schema.Struct({ name: Schema.String, arguments: Schema.optional(Schema.Unknown) });
const Month = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/));
const MonthArgs = Schema.Struct({ month: Schema.optional(Month) });
const HistoryArgs = Schema.Struct({ month: Schema.optional(Month), months: Schema.optional(Schema.Number) });
const CategoryArgs = Schema.Struct({ month: Schema.optional(Month), category: Schema.String });
const SearchArgs = Schema.Struct({
  merchant: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
  only: Schema.optional(Schema.Literals(["all", "uncategorized"])),
  limit: Schema.optional(Schema.Number),
});

const monthProperty = { type: "string", description: "YYYY-MM. Defaults to the current month." };
const readOnly = { readOnlyHint: true, openWorldHint: false };
const TOOLS = [
  {
    name: "get_month_summary",
    description:
      "The month's budget as the app shows it: spent per bucket (needs, wants, savings) and per category, " +
      "income, savings rate, and how many transactions are still uncategorized. Start here for 'where did my money go'.",
    inputSchema: { type: "object", properties: { month: monthProperty } },
    annotations: readOnly,
  },
  {
    name: "get_spending_history",
    description: "The same summary for each of the last N months (default 6, at most 24), oldest first. Use it to compare months.",
    inputSchema: { type: "object", properties: { month: monthProperty, months: { type: "number" } } },
    annotations: readOnly,
  },
  {
    name: "get_category_transactions",
    description: "The transactions behind one category's total for a month. `category` is the category name, like Groceries.",
    inputSchema: { type: "object", properties: { month: monthProperty, category: { type: "string" } }, required: ["category"] },
    annotations: readOnly,
  },
  {
    name: "search_transactions",
    description:
      "Transactions, newest first, with category and account. Filter by merchant text, a date range (YYYY-MM-DD), " +
      "or only='uncategorized'. Leaves out voided rows. Rows with exclusion='excluded' are transfers between the " +
      "user's own accounts: leave them out of spending totals.",
    inputSchema: {
      type: "object",
      properties: {
        merchant: { type: "string" },
        from: { type: "string", description: "YYYY-MM-DD, inclusive" },
        to: { type: "string", description: "YYYY-MM-DD, inclusive" },
        only: { type: "string", enum: ["all", "uncategorized"] },
        limit: { type: "number", description: "Default 100, at most 500" },
      },
    },
    annotations: readOnly,
  },
  {
    name: "list_subscriptions",
    description: "Recurring charges Kumbara found in the transactions (subscriptions, bills): merchant, cadence, typical amount, next expected date.",
    inputSchema: { type: "object", properties: {} },
    annotations: readOnly,
  },
  {
    name: "list_accounts",
    description: "The user's accounts: name, type and institution.",
    inputSchema: { type: "object", properties: {} },
    annotations: readOnly,
  },
];

const currentMonth = (now: string) => now.slice(0, 7);
const clamp = (value: number | undefined, fallback: number, max: number) =>
  Math.max(1, Math.min(max, Math.floor(value ?? fallback)));

const runTool = Effect.fn("Mcp.runTool")(function* (name: string, args: unknown, now: string) {
  const budget = yield* BudgetStore;
  const sql = yield* SqlClient;
  switch (name) {
    case "get_month_summary": {
      const { month } = yield* Schema.decodeUnknownEffect(MonthArgs)(args ?? {});
      return yield* budget.read({ month: month ?? currentMonth(now), now });
    }
    case "get_spending_history": {
      const { month, months } = yield* Schema.decodeUnknownEffect(HistoryArgs)(args ?? {});
      return yield* budget.history({ month: month ?? currentMonth(now), months: clamp(months, 6, 24), now });
    }
    case "get_category_transactions": {
      const { month, category } = yield* Schema.decodeUnknownEffect(CategoryArgs)(args ?? {});
      const matches = yield* sql<{ id: string; name: string }>`
        SELECT id, name FROM category WHERE lower(name) = lower(${category}) OR id::text = ${category}`;
      if (matches.length === 0) {
        const names = yield* sql<{ name: string }>`SELECT name FROM category ORDER BY name`;
        return { error: `No category named ${category}.`, categories: names.map((row) => row.name) };
      }
      const lines = yield* budget.categoryLines({ month: month ?? currentMonth(now), category_id: matches[0].id, now });
      return { category: matches[0].name, ...lines };
    }
    case "search_transactions": {
      const { merchant, from, to, only, limit } = yield* Schema.decodeUnknownEffect(SearchArgs)(args ?? {});
      return yield* sql`
        SELECT to_char(COALESCE(t.posted_at, t.transacted_at), 'YYYY-MM-DD') AS date, t.amount, t.payee, c.name AS category, a.name AS account, t.exclusion, t.note
        FROM transaction t
        LEFT JOIN category c ON c.id = t.category_id
        LEFT JOIN account a ON a.id = t.account_id
        WHERE t.status <> 'void'
          AND (${merchant ?? null}::text IS NULL OR t.payee ILIKE '%' || ${merchant ?? null} || '%' OR t.description_raw ILIKE '%' || ${merchant ?? null} || '%')
          AND (${from ?? null}::date IS NULL OR COALESCE(t.posted_at, t.transacted_at)::date >= ${from ?? null}::date)
          AND (${to ?? null}::date IS NULL OR COALESCE(t.posted_at, t.transacted_at)::date <= ${to ?? null}::date)
          AND (${only ?? "all"} = 'all' OR (t.category_id IS NULL AND t.exclusion = 'included'))
        ORDER BY COALESCE(t.posted_at, t.transacted_at) DESC NULLS LAST
        LIMIT ${clamp(limit, 100, 500)}`;
    }
    case "list_subscriptions":
      return yield* sql`
        SELECT merchant_key AS merchant, cadence, med_amount AS typical_amount, last_amount, to_char(last_seen, 'YYYY-MM-DD') AS last_seen, to_char(next_expected, 'YYYY-MM-DD') AS next_expected, confidence
        FROM recurring_series WHERE visibility = 'shown' ORDER BY med_amount DESC`;
    case "list_accounts":
      return yield* sql`
        SELECT a.name, a.type, i.name AS institution
        FROM account a LEFT JOIN institution i ON i.id = a.institution_id ORDER BY a.name`;
    default:
      return { error: `Unknown tool ${name}.` };
  }
});

const reply = (id: string | number | undefined, body: Record<string, unknown>) =>
  result(200, { jsonrpc: "2.0", id: id ?? null, ...body });
const rpcError = (id: string | number | undefined, code: number, message: string) =>
  reply(id, { error: { code, message } });

/** Handle one MCP JSON-RPC message. Notifications get 202 with no body, per the Streamable HTTP transport. */
export const mcpRequest = (
  body: unknown,
  now: string,
): Effect.Effect<HttpResult, SqlError, BudgetStore | SqlClient> =>
  Effect.gen(function* () {
    const message = yield* Schema.decodeUnknownEffect(JsonRpcRequest)(body);
    if (message.id === undefined) return result(202, null);
    switch (message.method) {
      case "initialize": {
        const asked = Option.getOrUndefined(Schema.decodeUnknownOption(InitializeParams)(message.params ?? {}))?.protocolVersion;
        const protocolVersion = asked !== undefined && SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0];
        return reply(message.id, {
          result: { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS },
        });
      }
      case "ping":
        return reply(message.id, { result: {} });
      case "tools/list":
        return reply(message.id, { result: { tools: TOOLS } });
      case "tools/call": {
        const call = yield* Schema.decodeUnknownEffect(ToolCall)(message.params);
        const output = yield* runTool(call.name, call.arguments, now).pipe(
          Effect.catchTag("SchemaError", (error) => Effect.succeed({ error: `Bad arguments: ${error.message}` })),
        );
        const failed = typeof output === "object" && output !== null && "error" in output;
        return reply(message.id, {
          result: { content: [{ type: "text", text: JSON.stringify(output) }], isError: failed },
        });
      }
      default:
        return rpcError(message.id, -32601, `Method not found: ${message.method}`);
    }
  }).pipe(
    Effect.catchTag("SchemaError", () => Effect.succeed(rpcError(undefined, -32600, "Invalid request"))),
  );
