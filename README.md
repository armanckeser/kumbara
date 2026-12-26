**Categorizing every bank transaction by hand is a chore.**
Kumbara files every charge from a merchant in one tap, so a month sorts in a few taps.

Kumbara is a free, self-hosted alternative to Copilot Money and Monarch. You run Kumbara in Docker on your own server, and Kumbara pulls US and Canadian bank data through [SimpleFIN](https://www.simplefin.org/) (about $15 a year, paid to SimpleFIN).

One install is for one household, and everyone who signs in sees the same data. Kumbara doesn't convert currencies: 100 Canadian dollars shows as $100 and counts the same as 100 US dollars.

<p align="center"><b><a href="https://kumbara-demo.armanckeser.com/">Click around the live demo →</a></b> &nbsp;<sub>fake household, runs entirely in your browser</sub></p>

<p align="center">
  <img src="img/inbox.gif" alt="Two taps clear the inbox: one confirms a transfer between your own accounts, one accepts the best guess for every merchant, then the transactions list with each merchant's logo" width="340" />
</p>

<table>
  <tr>
    <td width="60%"><img src="img/budget.png" alt="September budget: Needs and Wants each show what is left to spend per day, Savings shows how much was saved and where the paycheck went" /></td>
    <td width="20%"><img src="img/investments.png" alt="Investments: market value of six positions with a three-month chart" /></td>
    <td width="20%"><img src="img/subscriptions.png" alt="Recurring activity: the paycheck and each monthly subscription, detected from the transactions" /></td>
  </tr>
  <tr>
    <td><sub><b>Budget.</b> Each bucket shows what is left per day, and where the paycheck went.</sub></td>
    <td><sub><b>Investments.</b> Value and trend across accounts.</sub></td>
    <td><sub><b>Subscriptions.</b> Found in the transactions without any setup.</sub></td>
  </tr>
</table>

- Files the merchants Kumbara knows and asks once about each new merchant.
- Pairs transfers between your own accounts, so they never count as spending.
- Needs / Wants / Savings budget with what's left per day.
- Tracks stock grants, investments, and paychecks from gross to net.
- Imports a CSV from a bank that doesn't sync, and exports every transaction to a CSV.
- Answers questions from your own AI client: an MCP server for Claude Desktop and Cursor, and a skill for coding agents. Your assistant can also write a data story with charts for the Stories page.

### Things to try in the demo

| Open | What happens |
|---|---|
| [To sort](https://kumbara-demo.armanckeser.com/inbox) | One tap confirms a transfer between your own accounts, one tap accepts the best guess for each merchant. |
| [Budget](https://kumbara-demo.armanckeser.com/budget) | Needs, Wants and Savings each show what is left per day, and where the paycheck went. |
| [Bills](https://kumbara-demo.armanckeser.com/bills) | The paycheck and every monthly charge, found in the transactions. |
| [Rules](https://kumbara-demo.armanckeser.com/rules) | Every rule Kumbara applies automatically, grouped by merchant, so you can see why a charge got a category. |
| [Investments](https://kumbara-demo.armanckeser.com/investments) | Value and trend across every investment account. |

### Ask your agent

Install the skill with `npx skills add armanckeser/kumbara`, then ask Claude Code, Codex or any agent that runs commands:

| Ask | What the agent does |
|---|---|
| "Where did my money go this month?" | Reads the month's budget and names the biggest categories and payees. |
| "How much did I spend at Starbucks this year?" | Sums that merchant's charges, leaving out transfers between your own accounts. |
| "What's still uncategorized?" | Lists the unsorted payees with counts and totals, biggest first. |
| "Was November worse than usual?" | Compares the month with the last six and names the categories that moved. |

The skill only reads. With sign-in on, the agent needs the token from **Settings → Agent access** in the app.

### Connect Claude Desktop, Claude Code or Cursor (MCP)

Kumbara serves an MCP server at `<your Kumbara address>/api/mcp`, with tools for the month's budget, spending history, a category's transactions, transaction search, subscriptions and accounts. The only writes are the `story_*` tools, which save data stories to the Stories page; nothing through MCP can change your transactions. The token comes from **Settings → Agent access**.

Claude Code:

```sh
claude mcp add --transport http kumbara http://my-server:8080/api/mcp --header "Authorization: Bearer <token>"
```

Claude Desktop, in `claude_desktop_config.json` (`mcp-remote` bridges to a server on your home network; `--allow-http` is only for a plain-http address):

```json
{
  "mcpServers": {
    "kumbara": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://my-server:8080/api/mcp", "--allow-http", "--header", "Authorization:Bearer ${KUMBARA_TOKEN}"],
      "env": { "KUMBARA_TOKEN": "<token>" }
    }
  }
}
```

ChatGPT can't connect yet: ChatGPT needs a public address with OAuth sign-in.

If Kumbara is useful to you, starring the repo helps other people find Kumbara, and [armanckeser.com/subscribe](https://armanckeser.com/subscribe) has ways to hear about new releases.

## Install

Docker Compose 2.34 or newer, on a Raspberry Pi or any server.

```sh
echo "AUTH_PASSWORD=choose-a-password" > .env
docker compose -f oci://ghcr.io/armanckeser/kumbara-stack:latest up -d
```

Open `http://<your-server>:8080` and paste a SimpleFIN setup token in the app. Kumbara sets up the database on first start. The full list of settings is in [`app/docker-compose.selfhost.yml`](app/docker-compose.selfhost.yml), and `ghcr.io/armanckeser/kumbara:aio` runs everything in one container.

<details>
<summary>Install from your server's app store</summary>

Add the catalog once, then install Kumbara like any other app.

| Server | Where | Paste |
| --- | --- | --- |
| Cosmos | Market → Sources → Add Source | `https://armanckeser.github.io/selfhost-apps/servapps.json` |
| Umbrel | App Store → ⋯ → Community App Stores | `https://github.com/armanckeser/selfhost-apps` |
| CasaOS / ZimaOS | App Store → Add Source | `https://github.com/armanckeser/selfhost-apps/archive/refs/heads/casaos.zip` |
| Runtipi | Settings → App Stores → Add App Store | `https://github.com/armanckeser/selfhost-apps` |
| Portainer | Settings → App Templates → URL | `https://armanckeser.github.io/selfhost-apps/portainer/templates.json` |

Unraid's Community Apps doesn't list Kumbara yet; [selfhost-apps](https://github.com/armanckeser/selfhost-apps#add-the-catalog-to-your-server) has the template to add by hand.

</details>

## Security and privacy

Read this before you put bank data in Kumbara.

- **Sign-in is off by default.** With no `AUTH_PASSWORD` (or OIDC with `AUTH_ENABLED=1`), anyone who can reach port 8080 sees your accounts. Set a password, or keep Kumbara behind something that already checks who gets in (Authelia, Authentik, a VPN-only port).
- **Only the app port is published.** Postgres and Electric listen only on the stack's own Docker network. Set `DB_PASSWORD` before the first start to replace the default database password.
- **What leaves your server:**
  - SimpleFIN: Kumbara pulls your transactions once a day (`SYNC_INTERVAL_MINUTES`).
  - Merchant logos: after each sync, the server guesses `<merchant>.com` for new merchants and loads that page to check the page title. Your browser then loads logos from Google's favicon service, which sees the merchant's domain. Your banks' domains go to Google the same way. `DOMAIN_GUESS=off` stops the guessing, but logos still load from Google. To stop those too, block `www.google.com/s2/favicons` in your browser. Kumbara then shows an icon or an initial.
  - Stock prices: Kumbara asks Yahoo Finance for quotes on the tickers you hold.
  - Notifications, if you turn them on: delivered, encrypted, through the push service of your browser's maker.
- **Your SimpleFIN access URL is stored unencrypted** in Kumbara's own database. Anyone with the database or a backup can use the URL to read your bank transactions until you revoke access at SimpleFIN. Queries that agents write for Stories can't read the URL.
- **The agent token can change your data.** The skill only reads, and the MCP server only writes stories. But any program with the token from **Settings → Agent access** can also edit transactions or delete accounts. Only a signed-in browser can see the token. **New token** replaces the old token at once, unless you set the token in `.env`.
- Kumbara sends no telemetry.
- Kumbara was built with AI coding agents (Claude Code) and has a test suite that runs in CI. Report security problems privately through [SECURITY.md](SECURITY.md).

## When to pick something else

These apps overlap. Each line is a reason to start with that one.

- **[Actual](https://github.com/actualbudget/actual)**: you want envelope budgeting, or a Windows, Mac or Linux app that works without a server.
- **[Sure](https://github.com/we-promise/sure)**: you want a Mac app, or a phone app for checking balances. Sure is a community fork of Maybe Finance, which is no longer developed.
- **[Securo](https://github.com/securo-finance/securo)**: you want personal and small-business money in one app, or banks in Brazil or Europe. Securo also handles several currencies and gives each person a login and role.

<details>
<summary>Kumbara vs. Actual Budget</summary>

| | **Kumbara** | **Actual** |
|---|---|---|
| **Daily habit** | Clear an inbox of questions, grouped by merchant | Categorize the register, reconcile |
| **Budget style** | Needs / Wants / Savings with what's left per day | Zero-based envelopes |
| **Stock plans (RSUs)** | Grants, vesting schedules, value of what's still coming | Not built in |
| **AI agents** | MCP server (reads, plus data stories) and a skill for coding agents; every action is an API call | Node API for scripts |
| **Bank sync** | SimpleFIN (US/Canada) | SimpleFIN (US/Canada), Enable Banking (Europe), Pluggy (Brazil), Akahu (New Zealand) |

</details>

Developing Kumbara: see [CONTRIBUTING.md](CONTRIBUTING.md).

[![As seen on Open Source Alternatives](https://www.opensourcealternatives.to/badge-osa.svg)](https://www.opensourcealternatives.to)

## License

Released under the GNU Affero General Public License v3.0, see [LICENSE](LICENSE). If you run a modified version that other people can reach, the AGPL asks you to publish your changes too.
