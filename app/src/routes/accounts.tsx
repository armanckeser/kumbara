import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { localIsoDate } from "@/lib/calendar";
import { PageHeader } from "@/app/page-header";
import { HeroMoney, Money } from "@/components/money";
import { wealthSplit } from "@/features/home/home-summary";
import { useLiveQuery } from "@tanstack/react-db";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { accountCollection, institutionCollection, institutionLabel, type Account } from "../lib/collections";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { ApiError, apiGet, apiPost } from "../lib/api";
import {
  type AccountItem,
  type AccountJoins,
  getAccountRowId,
  toAccountItem,
} from "../features/accounts/account-item";
import { createAccountColumns } from "../features/accounts/columns";
import {
  ACCOUNT_TYPE_LABELS,
  SETTABLE_ACCOUNT_TYPES,
  toAccountType,
  type AccountType,
} from "../features/accounts/account-types";
import {
  DEFAULT_GROUP_BY,
  DEFAULT_SORT,
  buildAccountRegistry,
  searchSchema,
} from "../features/accounts/registry";
import { AccountEditDrawer } from "../features/accounts/account-edit-drawer";
import { CsvImportDialog } from "../features/accounts/csv-import-dialog";
import { AccountBulkCommands } from "../features/accounts/account-bulk-commands";
import {
  DataTable,
  DataTableToolbar,
  FilterProvider,
  parseUrlToViewState,
  serializeViewStateToUrl,
  type ViewState,
} from "../components/views/data-table";

export const Route = createFileRoute("/accounts")({
  component: AccountsPage,
  validateSearch: searchSchema,
});

const isDemo = import.meta.env.VITE_DEMO === "1";

function AccountsPage() {
  const navigate = useNavigate({ from: Route.fullPath });
  // Unbound navigate for cross-route jumps (row click -> that account's transactions ledger).
  const navigateTo = useNavigate();
  const searchParams = Route.useSearch();

  const { data } = useLiveQuery((q) =>
    q.from({ accountCollection }).select(({ accountCollection }) => accountCollection),
  );
  const accounts = (data ?? []) as Account[];

  const { data: institutionData } = useLiveQuery((q) =>
    q.from({ institutionCollection }).select(({ institutionCollection }) => institutionCollection),
  );

  // Map institution id -> display label ("Chase" / "www.chase.com" instead of the useless "SimpleFIN"),
  // via the one shared institutionLabel projection.
  const joins = useMemo<AccountJoins>(() => {
    const institutionNameById = new Map<string, string>();
    const institutionDomainById = new Map<string, string>();
    for (const institution of institutionData ?? []) {
      institutionNameById.set(institution.id, institutionLabel(institution));
      if (institution.domain !== null && institution.domain.length > 0) {
        institutionDomainById.set(institution.id, institution.domain);
      }
    }
    return { institutionNameById, institutionDomainById };
  }, [institutionData]);

  const items = useMemo<AccountItem[]>(
    () => accounts.map((account) => toAccountItem(account, joins)),
    [accounts, joins],
  );

  const { registry, sortDefinitions, searchFields } = useMemo(
    () => buildAccountRegistry(items),
    [items],
  );

  const viewState = useMemo(
    () =>
      parseUrlToViewState<AccountItem, string>(
        searchParams as Record<string, string | number | undefined>,
        registry,
        DEFAULT_SORT,
        DEFAULT_GROUP_BY,
      ),
    [searchParams, registry],
  );

  const handleViewStateChange = useCallback(
    (next: ViewState<string>) => {
      const params = serializeViewStateToUrl(next, registry, DEFAULT_SORT, DEFAULT_GROUP_BY);
      navigate({ search: params as Record<string, string>, replace: true });
    },
    [navigate, registry],
  );

  const [editing, setEditing] = useState<Account | null>(null);

  // Manage mode is UI-only ephemeral state. OFF (default): a row click opens that account's transactions,
  // and no selection/bulk affordances show. ON: a row click opens the edit drawer and the selection
  // checkboxes + bulk bar appear (gated by passing renderSelectionSurface only in manage mode).
  const [manageMode, setManageMode] = useState(false);

  // The select (checkbox) column is present only in manage mode, so recompute columns when it toggles.
  const columns = useMemo(() => createAccountColumns(manageMode), [manageMode]);

  // Dialog open state for the on-demand Connect / Add-account forms (no longer always-open panels).
  const [connectOpen, setConnectOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // What the last sync could not get. Most syncs run on a schedule, so ask on load too.
  const [problems, setProblems] = useState<readonly string[]>([]);
  useEffect(() => {
    apiGet<{ problems: readonly string[] }>("connections/problems").then(
      (reply) => setProblems(reply.problems),
      () => undefined, // nothing to add to a page whose own data still streams
    );
  }, []);

  const openAccount = useCallback(
    (item: AccountItem) => {
      // Investment/stock_plan accounts open their POSITIONS (their transactions are hidden from the
      // ledger and their real content is holdings or grants); everything else opens its transactions
      // ledger.
      if (item.type === "investment" || item.type === "stock_plan") {
        navigateTo({ to: "/holdings", search: { account: item.id } });
      } else {
        navigateTo({ to: "/transactions", search: { account: item.id } });
      }
    },
    [navigateTo],
  );

  const handleRowClick = useCallback(
    (item: AccountItem) => {
      if (manageMode) setEditing(item.account);
      else openAccount(item);
    },
    [manageMode, openAccount],
  );

  return (
    <div>
      <PageHeader
        actions={
        <>
          <SyncButton onSynced={setProblems} />
          {manageMode && (
            <>
              <Button variant="outline" size="sm" onClick={() => setConnectOpen(true)}>
                Connect
              </Button>
              <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
                Add account
              </Button>
              {!isDemo && (
                <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                  Import CSV
                </Button>
              )}
            </>
          )}
          <Button
            variant={manageMode ? "default" : "outline"}
            size="sm"
            onClick={() => setManageMode((on) => !on)}
          >
            {manageMode ? "Done" : "Manage"}
          </Button>
        </>
        }
      />

      {problems.length > 0 && (
        <div role="alert" className="mb-6 flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <p className="font-medium">The last sync couldn't get everything</p>
          <ProblemList problems={problems} />
          <p className="text-text-secondary">
            If a bank needs you to sign in again, do that in your SimpleFIN account, then tap Sync now.
          </p>
        </div>
      )}

      {items.length > 0 && !manageMode && <WealthHero items={items} />}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-text-muted">
          No accounts yet. Connect a bank, import a CSV or add an account by hand from{" "}
          <span className="font-medium">Manage</span>.
        </div>
      ) : (
        <FilterProvider<AccountItem, string>
          items={items}
          registry={registry}
          sortDefinitions={sortDefinitions}
          defaultSort={DEFAULT_SORT}
          defaultGroupBy={DEFAULT_GROUP_BY}
          viewState={viewState}
          onViewStateChange={handleViewStateChange}
          searchFields={searchFields}
        >
          <DataTable
            columns={columns}
            getRowId={getAccountRowId}
            onRowClick={handleRowClick}
            // Only exceptions are marked: a disabled account dims (it's intentionally inactive); enabled and
            // discovered keep full opacity (discovered carries its own "new" cue on the name).
            rowClassName={(item) => (item.enrollment === "disabled" ? "opacity-45" : undefined)}
            // Selection is wired UNCONDITIONALLY (like transactions) so long-press-to-select works on
            // every row, not just in manage mode — passing renderSelectionSurface is what arms the shared
            // long-press machine (data-table gates on it being defined). Manage mode still changes the
            // tap behavior (edit drawer vs open transactions) via handleRowClick; long-press selects in both.
            renderSelectionSurface={({ selectedRows, clearSelection, closeCommand }) => ({
              commandBody: (
                <AccountBulkCommands
                  selected={selectedRows}
                  clearSelection={clearSelection}
                  closeCommand={closeCommand}
                />
              ),
            })}
            // A handful of accounts reads at a glance; search and filters earn their space past that.
            toolbar={items.length > SEARCH_FROM ? <DataTableToolbar /> : undefined}
          />
        </FilterProvider>
      )}

      <AccountEditDrawer
        account={editing}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />

      <ConnectDialog open={connectOpen} onOpenChange={setConnectOpen} />
      <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} />
      <CsvImportDialog accounts={accounts} open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}

/** SimpleFIN's own messages, which name the bank. */
function ProblemList({ problems }: { problems: readonly string[] }) {
  return (
    <ul className="list-disc pl-5 wrap-anywhere">
      {problems.map((problem, index) => (
        <li key={index}>{problem}</li>
      ))}
    </ul>
  );
}

/** Pull every enabled connected account, then reconcile links, in one tap. New rows stream in via Electric
 *  (no manual refetch). Reports how many accounts synced / failed, and hands the page what SimpleFIN
 *  said went wrong, so the user knows which bank needs attention. */
function SyncButton({ onSynced }: { onSynced: (problems: readonly string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const sync = useCallback(async () => {
    setBusy(true);
    setNote(null);
    try {
      const summary = await apiPost<{ synced: number; failed: number; problems: readonly string[] }>("sync", {});
      onSynced(summary.problems);
      setNote(
        summary.failed > 0
          ? `Synced ${summary.synced}, ${summary.failed} failed`
          : summary.synced === 0
            ? summary.problems.length > 0
              ? "Nothing synced"
              : "Nothing to sync"
            : `Synced ${summary.synced} account${summary.synced === 1 ? "" : "s"}`,
      );
    } catch (cause) {
      setNote(`Sync failed: ${String(cause)}`);
    } finally {
      setBusy(false);
    }
  }, [onSynced]);

  return (
    <div className="flex items-center gap-2">
      {note !== null && <span className="text-xs text-text-muted">{note}</span>}
      <Button variant="outline" size="sm" onClick={() => void sync()} disabled={busy} aria-label="Sync now">
        <RefreshCw className={cn("size-4", busy && "animate-spin")} />
        <span className="hidden sm:inline">{busy ? "Syncing…" : "Sync now"}</span>
      </Button>
    </div>
  );
}

/** Paste a base64 SimpleFIN setup token to claim a connection and discover its accounts. The discovered
 *  accounts stream in via Electric as 'discovered' — none are auto-enabled. */
/** The earliest day the first sync can reach: SimpleFIN cuts one request to its last ~90 days, and the first
 *  sync is one request. YYYY-MM-DD for an <input type="date">. */
function earliestFirstSync(): string {
  const now = new Date();
  return localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89));
}

/** Why connecting failed, in the server's words. */
const connectFailure = (cause: unknown): string => {
  const body = cause instanceof ApiError ? (cause.body as { error?: string; detail?: string } | null) : null;
  // SimpleFIN takes a setup token once, and nothing was saved.
  if (body?.error === "discovery failed") {
    return `${body.detail}. This setup token can't be used again. Check the bank in your SimpleFIN account, then create a new token there.`;
  }
  return body?.detail ?? body?.error ?? "Kumbara didn't answer. Try again.";
};

function ConnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [token, setToken] = useState("");
  // Sent to SimpleFIN as start-date. Without one it returns only the last day or so, so a cleared field
  // falls back to the earliest day.
  const [backfillDate, setBackfillDate] = useState(earliestFirstSync);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ discovered: number; errors: readonly string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    if (token.trim().length === 0) return;
    setBusy(true);
    setFound(null);
    setError(null);
    try {
      // Convert the picked local date to unix SECONDS (SimpleFIN's start-date unit).
      const from = backfillDate === "" ? earliestFirstSync() : backfillDate;
      setFound(
        await apiPost<{ discovered: number; errors: readonly string[] }>("connections/claim", {
          setup_token: token.trim(),
          start_date: Math.floor(new Date(from).getTime() / 1000),
        }),
      );
      setToken("");
    } catch (cause) {
      setError(connectFailure(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect a provider</DialogTitle>
          <DialogDescription>
            Paste your SimpleFIN setup token.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Input
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="base64 setup token"
            className="font-mono text-xs"
          />
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-text-secondary">First sync starts from</span>
            <Input
              type="date"
              value={backfillDate}
              min={earliestFirstSync()}
              max={localIsoDate()}
              onChange={(event) => setBackfillDate(event.target.value)}
            />
            <span className="text-xs text-text-muted">
              The first sync reaches back about 90 days, the most SimpleFIN sends at once.
            </span>
          </label>
          <Button onClick={connect} disabled={busy || token.trim().length === 0}>
            {busy ? "Connecting…" : "Connect"}
          </Button>
        </div>
        {found !== null && (
          <div className="flex flex-col gap-1 text-xs text-text-secondary">
            <p>
              Found {found.discovered} account{found.discovered === 1 ? "" : "s"}. Enable the ones you want.
            </p>
            {found.errors.length > 0 && (
              <>
                <p>SimpleFIN couldn't reach everything:</p>
                <ProblemList problems={found.errors} />
              </>
            )}
          </div>
        )}
        {error !== null && (
          <p className="rounded-md bg-danger/10 px-3 py-2 text-xs text-danger wrap-anywhere">{error}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Add a manual (non-connected) account. It is created enabled — manual accounts are active at once. */
function AddAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("checking");

  function add() {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    const now = new Date().toISOString();
    // `class` and `on_budget` are intentionally omitted: the server derives them from `type`
    // (deriveClass/deriveOnBudget) and Electric streams them back. The browser never authors them (R8/R2).
    accountCollection.insert({
      id: crypto.randomUUID(),
      sfin_account_id: null,
      institution_id: null,
      connection_id: null,
      name: trimmed,
      type,
      enrollment: "enabled",
      currency: "USD",
      balance: "0.00",
      balance_override: null,
      available_balance: null,
      balance_date: null,
      sync_status: "ok",
      last_synced_at: null,
      last_success_at: null,
      created_at: now,
      updated_at: now,
    });
    setName("");
    setType("checking");
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a manual account</DialogTitle>
          <DialogDescription>Cash, an old card, anything without a feed.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Account name"
          />
          <select
            value={type}
            onChange={(event) => setType(toAccountType(event.target.value))}
            className="rounded-md border border-border bg-transparent px-3 py-2 text-sm text-text-primary"
          >
            {SETTABLE_ACCOUNT_TYPES.map((option) => (
              <option key={option} value={option}>
                {ACCOUNT_TYPE_LABELS[option]}
              </option>
            ))}
          </select>
          <Button onClick={add} disabled={name.trim().length === 0}>
            Add
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const SEARCH_FROM = 8;

/** Net worth, then what is spendable, invested and owed. Counts the same accounts Today does. */
function WealthHero({ items }: { items: ReadonlyArray<AccountItem> }) {
  const split = wealthSplit(items.filter((item) => item.enrollment !== "discovered"));
  return (
    <div className="mb-8 flex flex-col gap-2">
      <HeroMoney value={split.net} />
      <p>net worth</p>
      <p className="text-sm text-text-muted">
        <Money value={split.cash} whole /> cash · <Money value={split.invested} whole /> invested
        {split.owed > 0.005 && (
          <>
            {" "}
            · <Money value={split.owed} whole /> owed
          </>
        )}
      </p>
    </div>
  );
}
