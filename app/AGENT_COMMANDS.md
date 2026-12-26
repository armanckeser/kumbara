# Agent commands for Kumbara

The agent READS via the read-only Postgres role and WRITES via the API (R6). Real SimpleFIN feed data
is off-limits unless this session is personal Claude (R9) — these commands operate on the local Postgres,
which in dev contains only synthetic fixture data unless the user has run the real layer themselves.

## Read data (psql, read-only role)
```bash
# Accounts, transactions, categories, merchants, links, etc.
PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app \
  -c "SELECT id, name, type, sync_status FROM account;"

PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app \
  -c "SELECT id, amount, status, payee, category_id FROM transaction ORDER BY posted_at DESC LIMIT 20;"

# Uncategorized transactions (the triage queue)
PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app \
  -c "SELECT id, amount, payee FROM transaction WHERE category_id IS NULL AND status != 'void';"
```

## Read the actual inbox (not just "category_id IS NULL")
The `/inbox` page's anomaly set is NOT `category_id IS NULL` — it's `isInboxAnomaly`
(`domain/disposition.ts`): uncategorized-with-no-explaining-link OR an uncertain transfer/refund link
candidate, then cohorted one-card-per-merchant/per-link-candidate (`inbox-questions.ts`). `server/scripts/inbox.ts`
imports those real functions (not a re-derived query) so it can never drift from what the UI shows:
```bash
npm run inbox                          # local dev DB (localhost:5433)
npm run inbox -- --source=prod         # the Pi via ssh+docker exec — R9: personal Claude only
npm run inbox -- --json                # full TransactionGroupItem dump per question, for follow-up questions
npm run inbox -- --limit=20            # cap the printed list (default: all)
```

## Card credits left this period
Monthly and half-yearly card perks (a dining credit) and how much of the current period is unused:
```bash
curl http://localhost:4000/api/recurring/card-credits
```

## Write a data story (the Stories page)

A story is JSON: frames, each with a one-sentence headline and up to 3 blocks (stat, chart, compare,
breakdown, ranking, distribution, calendar, flow, scenario, evidence, text, callout). Every number comes from a
`source` (`metric` over the budget's own lines, one read-only `sql` SELECT, or a `snapshot` with provenance),
so the server computes the values. Story `groups` define one-off slices ("quick / casual / big night").

```bash
curl http://localhost:4000/api/stories/catalog          # guide, measures, dimensions, windows, ids to use
curl -X POST http://localhost:4000/api/stories/preview -H 'content-type: application/json' -d '{"spec": {...}}'
curl -X POST http://localhost:4000/api/stories -H 'content-type: application/json' -d '{"spec": {...}, "state": "draft"}'
curl -X PATCH http://localhost:4000/api/stories/<id> -H 'content-type: application/json' -d '{"state": "published"}'
curl http://localhost:4000/api/stories/<id>/data         # computed frames + lint
curl "http://localhost:4000/api/stories/<id>/rows?frame=0&block=1&key=2030-03"   # rows behind one value
curl http://localhost:4000/api/transactions/trips          # transactions that were on a trip: { trips: { <txn id>: "Aspen, CO" } }
```

Preview first: it returns every value plus lint (prose that disagrees with the data, topic titles, crowded
frames, broken links). A bad spec is a 422 listing each problem with its JSON path. MCP clients get the same
through `story_catalog`, `story_preview`, `story_create`, `story_update` and `story_view`.

## Write data (curl -> API server)
> **Dev** (`npm run dev`, `localhost:4000`): auth is off — no header needed, the commands below work as-is.
> **Prod** (auth on): add `-H "Authorization: Bearer $AGENT_API_TOKEN"` to every `/api/*` call and point at the
> deployed URL. See DEPLOY.md "Auth". `/api/health` needs no token.
```bash
# Account CRUD
curl -X POST http://localhost:4000/api/accounts/create \
  -H "Content-Type: application/json" \
  -d '{"name":"Checking","type":"checking"}'

curl -X PATCH http://localhost:4000/api/accounts/<id> \
  -H "Content-Type: application/json" -d '{"on_budget":true}'

curl -X DELETE http://localhost:4000/api/accounts/<id>
```

## CSV import and export
```bash
# What an import would do; writes nothing. Leave account_id out for a new account, and mapping out to use the
# remembered or guessed columns. The reply's `mapping` is what to send to import.
curl -X POST http://localhost:4000/api/csv/preview -H "Content-Type: application/json" \
  -d '{"csv":"Date,Description,Amount\n2026-03-04,CORNER CAFE,-4.50\n"}'

# account is {"id"} for an existing manual account or {"name","type"} for a new one. All or nothing: one
# unreadable line refuses the file (422) unless "leave_out" gives the exact number of them, and an account that
# syncs from a bank is refused (409).
curl -X POST http://localhost:4000/api/csv/import -H "Content-Type: application/json" \
  -d '{"csv":"Date,Description,Amount\n2026-03-04,CORNER CAFE,-4.50\n","account":{"name":"Old card","type":"credit_card"},
       "mapping":{"date":0,"description":1,"amount":{"_tag":"Signed","column":2,"spending":"negative"},"date_order":"month_first"}}'

curl http://localhost:4000/api/csv/export > transactions.csv
```

## Ingest synthetic fixtures (never the real feed)
```bash
# Runs the FixtureSource through the real reconciliation pipeline into Postgres.
curl -X POST http://localhost:4000/api/ingest/run \
  -H "Content-Type: application/json" \
  -d '{"fixture":"pending-then-posted-dateshift"}'
```
The real SimpleFIN feed is NOT reachable through any agent command. The user runs the real layer
(`server/features/ingestion/real-run.ts`) themselves; its output is gitignored and never read by the
agent (R9).

## Merchants with more than one category (rule questions)
One merchant can mean several categories (a card issuer's portal books rent, dining and travel under one
payee). `set-category` and `transactions/disposition` never re-learn a merchant from an answer that
contradicts what it already means; they return `rule_questions` instead, each with suggested narrowings.
```bash
# Answer one: a narrowed rule next to the merchant's existing meaning …
curl -X POST http://localhost:4000/api/categorization/answer-rule-question \
  -H "Content-Type: application/json" \
  -d '{"merchant_key":"<key>","category_id":"<id>","person_id":null,
       "answer":{"_tag":"Narrow","account_id":null,"direction":"either","amount_min":null,"amount_max":null,"text_match":"dining"}}'
# … or {"_tag":"Replace"} (the merchant now means this category) / {"_tag":"Varies"} (no single meaning).

# Mark a merchant as varying (or back to one category) directly:
curl -X POST http://localhost:4000/api/categorization/merchant-category-policy \
  -H "Content-Type: application/json" -d '{"merchant_key":"<key>","policy":"varies"}'

# Edit a categorize rule in place (applies to new rows):
curl -X POST http://localhost:4000/api/rules/categorize/<rule id> \
  -H "Content-Type: application/json" \
  -d '{"account_id":null,"direction":"either","amount_min":null,"amount_max":"500.00","text_match":null,"category_id":"<id>"}'
```
`merchant.category_policy` (`single` | `varies`) is readable via agent_reader.

## Merchant logos (website domains)
A merchant's logo is its site's favicon, drawn from `merchant.domain`. The feed has no URL field. After each
scheduled sync the server fills what it can by itself (`POST /api/merchants/auto-domain` runs it on demand):
the site a bank printed in a descriptor, a bundled KB domain, or a "<name>.com" whose title names the
merchant and whose page mentions the city the bank printed (`DOMAIN_GUESS=off` disables the guess;
`?recheck=1` redoes the lookup's own results, never yours). For the rest, look merchants up (name + city
from the descriptor, never amounts) and write what you find. A pasted URL is reduced to its host; a non-host fails
the whole batch with a 400.
```bash
# Merchants seen in the last 90 days that have no domain yet, busiest first:
PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app -c "
  SELECT m.merchant_key, m.canonical_name, count(*) AS txns, max(t.description_raw) AS sample
  FROM merchant m JOIN transaction t ON t.merchant_id = m.id
  WHERE m.domain IS NULL AND t.status <> 'void' AND t.posted_at > now() - interval '90 days'
    AND m.kind = 'merchant'
  GROUP BY 1, 2 ORDER BY txns DESC;"

# Set (or clear with null) domains in one call:
curl -X POST http://localhost:4000/api/merchants/domain \
  -H "Content-Type: application/json" \
  -d '{"domains":[{"merchant_key":"<key>","domain":"example.com"},{"merchant_key":"<key>","domain":null}]}'
```

## Equity grants (RSU tracking for stock-plan accounts)
Reads stream over Electric / agent_reader (`equity_grant`, `equity_tranche`); writes go through the API.
The feed prices everything (account balance = sellable value; plan holding market_value = total value);
grants/tranches carry only the authored structure — see `domain/equity.ts`.
```bash
# Create a grant with a schedule (server expands it into tranches; 3 annual vests here) …
curl -X POST http://localhost:4000/api/equity/grants \
  -H "Content-Type: application/json" \
  -d '{"account_id":"<id>","symbol":"ACME","grant_date":"2026-04-01","granted_qty":300,
       "schedule":{"periods":3,"interval_months":12}}'

# … or with explicit tranches (transcribed from a statement; wins over schedule)
curl -X POST http://localhost:4000/api/equity/grants \
  -H "Content-Type: application/json" \
  -d '{"account_id":"<id>","symbol":"ACME","grant_date":"2024-04-01","granted_qty":300,
       "tranches":[{"vest_date":"2025-04-01","qty":100},{"vest_date":"2026-04-01","qty":100},{"vest_date":"2027-04-01","qty":100}]}'

# Record a vest's actuals (released/withheld travel as a pair; both null un-records)
curl -X PATCH http://localhost:4000/api/equity/tranches/<id> \
  -H "Content-Type: application/json" -d '{"released_qty":60,"withheld_qty":40}'

# Record a lot's cost basis / tax status (independent fields, no pairing)
curl -X PATCH http://localhost:4000/api/equity/tranches/<id> \
  -H "Content-Type: application/json" -d '{"cost_basis_per_share":400.00,"capital_gains_status":"long_term"}'

# Corrections
curl -X PATCH http://localhost:4000/api/equity/grants/<id> -H "Content-Type: application/json" -d '{"granted_qty":301}'
curl -X POST  http://localhost:4000/api/equity/tranches -H "Content-Type: application/json" \
  -d '{"grant_id":"<id>","vest_date":"2027-04-01","qty":10}'
curl -X DELETE http://localhost:4000/api/equity/tranches/<id>
curl -X DELETE http://localhost:4000/api/equity/grants/<id>   # tranches cascade
```

## What the user did (usage log)

One `view` row per page or sheet opened (`screen` = path, `subject` = the open sheet, e.g. `merchant/<key>`).

```bash
# Pages by opens, last 28 days
PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app -c "
  SELECT screen, count(*) AS opens, count(DISTINCT session) AS sittings FROM usage_events
  WHERE name = 'view' AND at > now() - interval '28 days' GROUP BY 1 ORDER BY 2 DESC;"
```

More queries (lapses, dead screens): the dogfood skill's `references/usage-log.md`.

## Verify Hard Rule #6 (agent_reader cannot write)
```bash
# This MUST fail with "permission denied":
PGPASSWORD=readonly psql -h localhost -p 5433 -U agent_reader -d app \
  -c "INSERT INTO account (name, type) VALUES ('should_fail', 'checking');"
```

## Health
```bash
curl http://localhost:4000/api/health
```

## Tests
```bash
npm test          # from app/ — vitest run
```

## Apply schema changes
Schema is defined by numbered Effect migrations in `server/migrations/` and applied with PgMigrator.
Run after pulling new migrations or to bootstrap a fresh DB (idempotent — re-running applies only
pending migrations):
```bash
npm run migrate    # from app/  (records applied ids in effect_sql_migrations)
```
Add a change as `server/migrations/<n>_<name>.ts` (default-export an `Effect` over `SqlClient`), then
register it in `server/migrate.ts`'s `fromRecord`.
