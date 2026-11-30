#!/usr/bin/env node
// Read every row of one Kumbara table through the app's read API (Electric shapes behind /api/electric).
// Prints a JSON array. Needs Node 18+ and no packages.
//
//   KUMBARA_URL=http://my-server:8080 KUMBARA_TOKEN=... node read.mjs transaction --where "category_id IS NULL"
//
// Options: --where "<SQL condition>"  --columns id,amount,payee  (columns must include the primary key, id)
const [table, ...rest] = process.argv.slice(2);
if (!table || table.startsWith("-")) {
  console.error("usage: node read.mjs <table> [--where \"<SQL condition>\"] [--columns id,a,b]");
  process.exit(2);
}
const option = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const base = (process.env.KUMBARA_URL ?? "http://localhost:8080").replace(/\/+$/, "");
const headers = process.env.KUMBARA_TOKEN ? { Authorization: `Bearer ${process.env.KUMBARA_TOKEN}` } : {};

const rows = new Map();
let offset = "-1";
let handle;
for (let page = 0; page < 1000; page++) {
  const url = new URL(`${base}/api/electric/${table}`);
  url.searchParams.set("offset", offset);
  if (handle) url.searchParams.set("handle", handle);
  for (const name of ["where", "columns"]) if (option(name)) url.searchParams.set(name, option(name));
  const response = await fetch(url, { headers });
  if (response.status === 401) {
    console.error("401: Kumbara has sign-in on. Set KUMBARA_TOKEN to the instance's AGENT_API_TOKEN.");
    process.exit(1);
  }
  if (!response.ok) {
    console.error(`${response.status}: ${await response.text()}`);
    process.exit(1);
  }
  for (const message of await response.json()) {
    if (message.value === undefined) continue;
    const key = message.key ?? message.value.id;
    if (message.headers?.operation === "delete") rows.delete(key);
    else rows.set(key, { ...rows.get(key), ...message.value });
  }
  handle = response.headers.get("electric-handle") ?? handle;
  offset = response.headers.get("electric-offset") ?? offset;
  if (response.headers.has("electric-up-to-date")) break;
}
console.log(JSON.stringify([...rows.values()], null, 1));
