---
name: kumbara
description: Answer questions about the user's own money from their self-hosted Kumbara budgeting app, read-only through the Kumbara API. Use when the user asks where their money went, how much they spent on a merchant, category or month, what is still uncategorized, how a month compares with earlier months, or what their subscriptions and recurring charges are, and they run Kumbara.
---

# Answer money questions from Kumbara

Kumbara is a self-hosted budgeting app. Kumbara pulls the user's bank transactions through
SimpleFIN and sorts them into categories and a Needs / Wants / Savings budget. This
skill only reads. To change a category or confirm a transfer, point the user to the
app's Inbox instead.

This is the user's bank data. Answer the question they asked, keep raw rows out of
your reply unless they want them, and never paste the data anywhere outside this
conversation.

## Connect

1. Ask for the address of their Kumbara, for example `http://my-server:8080`.
2. Check whether sign-in is on: `curl -s -o /dev/null -w '%{http_code}' <address>/api/budget`.
   `200` means no token is needed. `401` means Kumbara needs the instance's agent token. Ask the user to
   open Kumbara, tap the gear on Today, then **Agent access → Copy setup**, and paste the two lines (`KUMBARA_URL` and
   `KUMBARA_TOKEN`) into the terminal or wherever you keep environment variables.
   Older versions without that menu: the token is `AGENT_API_TOKEN` in Kumbara's `.env`, or with the standard
   compose stack `docker compose -p kumbara exec postgres psql -U postgres -d app -tAc "SELECT value FROM instance_secret WHERE key = 'agent_api_token'"`.
3. Use the token as `Authorization: Bearer <token>`. Keep the token in an environment
   variable, never in a command you show the user or in a file.

```bash
export KUMBARA_URL=http://my-server:8080 KUMBARA_TOKEN=...   # token only when sign-in is on
```

## Two ways to read

**Budget summaries** come from plain GETs and are the numbers the app shows:

```bash
curl -s -H "Authorization: Bearer $KUMBARA_TOKEN" "$KUMBARA_URL/api/budget?month=2026-11"
curl -s -H "Authorization: Bearer $KUMBARA_TOKEN" "$KUMBARA_URL/api/budget/history?month=2026-11&months=6"
curl -s -H "Authorization: Bearer $KUMBARA_TOKEN" "$KUMBARA_URL/api/budget/category-lines?month=2026-11&category_id=<id>"
```

- `/api/budget` returns `buckets` (needs, wants, savings, each with `actual` spent and
  `target`), `categories` (each with `name`, `bucket` and `actual` spent this month),
  `uncategorized` (`count` and net `total`), and income: `detectedIncome`,
  `afterTaxIncome`, `saved`, `savingsRateAfterTax`.
- `/api/budget/history` returns the same summary for each of the last `months` months
  (at most 24), oldest first.
- `/api/budget/category-lines` returns the transactions behind one category's number:
  `lines` (date, payee, amount) and `total`.

`month` is always `YYYY-MM`. Amounts are strings. Spending is positive in the budget
summaries and negative on transactions.

**Rows from any table** come from the read helper next to this file. The helper pages through
the API and prints a JSON array. The helper needs Node 18+ and nothing else:

```bash
node <this skill's folder>/scripts/read.mjs transaction \
  --where "posted_at >= '2026-11-01T00:00:00Z' AND payee ILIKE '%starbucks%'" \
  --columns id,amount,payee,posted_at,category_id,exclusion,status
```

`--where` is a SQL condition on that one table (no joins). Write dates as full timestamps
like `'2026-11-01T00:00:00Z'`. `--columns` must include `id`. Useful tables:

| Table | What a row is | Columns worth asking for |
|---|---|---|
| `transaction` | one bank transaction | `amount` (negative = money out), `payee`, `posted_at`, `category_id`, `exclusion`, `status`, `account_id`, `note` |
| `category` | a budget category | `id`, `name`, `bucket` (needs, wants, savings, income) |
| `account` | a bank, card or investment account | `id`, `name`, `type` |
| `recurring_series` | a subscription or other repeating charge Kumbara found | read all columns once to see them |

When you total transactions yourself, skip rows with `status = 'void'`, and skip
`exclusion = 'excluded'`: those are transfers between the user's own accounts, such
as a credit card payment, and counting them would double the spending.

## Common questions

- **Where did my money go this month?** Read `/api/budget?month=...`. Lead with total
  spent per bucket, then the top categories by `actual`. If `uncategorized.count` is
  not zero, say how many transactions are still unsorted, because the totals leave them out.
  For a category the user asks about, read `/api/budget/category-lines` and name the
  biggest payees.
- **How much did I spend on X?** For a category, use the category's `actual` in `/api/budget`
  (or across months in `/api/budget/history`). For a merchant, read `transaction` with
  `payee ILIKE '%x%'` over the dates they mean, drop void and excluded rows, and sum the
  negative amounts. Say how many transactions that was and the date range.
- **What's uncategorized?** Read `transaction` with
  `category_id IS NULL AND exclusion = 'included' AND status <> 'void'`, group by payee,
  and list payees with count and total, biggest first. The budget's `uncategorized.count`
  is the app's own number for the month. The app's Inbox can show a few rows fewer, because a row waiting
  on a possible transfer match is asked about there instead.
- **Is this month worse than usual?** Compare the month's buckets and top categories
  with `/api/budget/history`, and name the categories that moved most.

Round to whole dollars unless the user wants cents. Say which months the answer covers.
