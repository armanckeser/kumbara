// Import a bank's CSV into a manual account. The server reads the file (R2): every change here asks it for a
// fresh preview, and this only shows what it answers.

import { useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { CsvImportSummary, CsvMapping, CsvPreview, CsvRowError } from "../../../domain/csv-import";
import { Flow } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError, apiPost } from "@/lib/api";
import type { Account } from "@/lib/collections";
import { cn } from "@/lib/utils";
import {
  ACCOUNT_TYPE_LABELS,
  SETTABLE_ACCOUNT_TYPES,
  isAccountProviderOwned,
  toAccountType,
  type AccountType,
} from "./account-types";

const NEW_ACCOUNT = "new";
const holdsTransactions = (type: string): boolean => type !== "investment" && type !== "stock_plan";
const count = (n: number, noun: string): string => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
const FULL_DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const day = (iso: string): string => FULL_DATE.format(new Date(iso));

/** Banks still export in the old Windows encoding, where é is not valid UTF-8. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

interface Failure {
  readonly message: string;
  readonly errors: ReadonlyArray<CsvRowError>;
}
const failureOf = (cause: unknown, unanswered: string): Failure => {
  const body = cause instanceof ApiError ? (cause.body as { error?: string; errors?: ReadonlyArray<CsvRowError> } | null) : null;
  return { message: body?.error ?? unanswered, errors: body?.errors ?? [] };
};

export function CsvImportDialog({
  accounts,
  open,
  onOpenChange,
}: {
  accounts: readonly Account[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-x-hidden overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import a CSV</DialogTitle>
          <DialogDescription>Transactions you downloaded from your bank, for an account that doesn't sync.</DialogDescription>
        </DialogHeader>
        {/* Unmounted on close, so the next import starts empty. */}
        {open && <CsvImportForm accounts={accounts} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CsvImportForm({ accounts, onClose }: { accounts: readonly Account[]; onClose: () => void }) {
  const targets = accounts.filter((account) => !isAccountProviderOwned(account) && holdsTransactions(account.type));
  const [target, setTarget] = useState(targets.length === 0 ? NEW_ACCOUNT : "");
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("checking");
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [working, setWorking] = useState<"idle" | "reading" | "importing">("idle");
  const [leaveOut, setLeaveOut] = useState(false);
  const [done, setDone] = useState<CsvImportSummary | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  async function load(csv: string, account: string, mapping?: CsvMapping) {
    const request = ++latest.current;
    setWorking("reading");
    setFailure(null);
    setLeaveOut(false); // agreed to for the lines on screen only
    try {
      const next = await apiPost<CsvPreview>("csv/preview", {
        csv,
        ...(account === NEW_ACCOUNT ? {} : { account_id: account }),
        ...(mapping === undefined ? {} : { mapping }),
      });
      if (request === latest.current) setPreview(next);
    } catch (cause) {
      if (request !== latest.current) return;
      setPreview(null);
      setFailure(failureOf(cause, "Kumbara didn't answer. Try again."));
    } finally {
      if (request === latest.current) setWorking("idle");
    }
  }

  async function choose(picked: File | undefined) {
    if (picked === undefined) return;
    const csv = await readText(picked);
    setFile({ name: picked.name, csv });
    await load(csv, target);
  }

  function retarget(next: string) {
    setTarget(next);
    if (file !== null) void load(file.csv, next); // each account remembers its own columns
  }

  async function submit(mapping: CsvMapping) {
    if (file === null) return;
    setWorking("importing");
    setFailure(null);
    try {
      const account = target === NEW_ACCOUNT ? { name: name.trim(), type } : { id: target };
      setDone(await apiPost<CsvImportSummary>("csv/import", {
        csv: file.csv,
        account,
        mapping,
        ...(leaveOut && preview !== null ? { leave_out: preview.error_count } : {}),
      }));
    } catch (cause) {
      // The import may still have gone through, and a retry into a new account would make a second one.
      setFailure(failureOf(cause, "Kumbara didn't answer. Look for the transactions before you try again."));
    } finally {
      setWorking("idle");
    }
  }

  if (done !== null) {
    return (
      <div className="flex flex-col gap-3">
        <p>
          {done.imported === 0 ? "Nothing new in this file." : `Imported ${count(done.imported, "transaction")}.`}
          {done.already_imported > 0 && ` ${count(done.already_imported, "transaction")} from it had been imported before.`}
          {done.left_out > 0 && ` ${count(done.left_out, "line")} left out.`}
        </p>
        <p className="text-text-muted">An import doesn't change the account's balance. Set the balance under Manage.</p>
        <div className="flex flex-wrap gap-2">
          <Button render={<Link to="/transactions" search={{ account: done.account_id }} />} nativeButton={false} onClick={onClose}>
            See transactions
          </Button>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  const fresh = preview === null ? 0 : preview.row_count - preview.already_imported;
  const blocked =
    preview === null || (preview.error_count > 0 && !leaveOut) || fresh === 0 || working !== "idle" || (target === NEW_ACCOUNT && name.trim() === "");

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Pick label="Account" value={target} onChange={retarget}>
        {target === "" && (
          <option value="" disabled>
            Choose an account
          </option>
        )}
        {targets.map((account) => (
          <option key={account.id} value={account.id}>
            {account.name}
          </option>
        ))}
        <option value={NEW_ACCOUNT}>New account…</option>
      </Pick>
      {target === NEW_ACCOUNT && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Account name</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} className="h-9" />
          </label>
          <Pick label="Type" value={type} onChange={(value) => setType(toAccountType(value))}>
            {SETTABLE_ACCOUNT_TYPES.filter(holdsTransactions).map((option) => (
              <option key={option} value={option}>
                {ACCOUNT_TYPE_LABELS[option]}
              </option>
            ))}
          </Pick>
        </div>
      )}

      <div className="flex min-w-0 items-center gap-3">
        <input
          ref={picker}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          aria-label="CSV file"
          onChange={(event) => {
            void choose(event.target.files?.[0]);
            event.target.value = ""; // so the same file can be chosen again after a fix
          }}
        />
        <Button variant="outline" disabled={target === "" || working === "importing"} onClick={() => picker.current?.click()}>
          {file === null ? "Choose a CSV file" : "Choose again"}
        </Button>
        {file !== null && <span className="truncate text-text-muted">{working === "reading" ? "Reading…" : file.name}</span>}
      </div>

      {failure !== null && <Problem message={failure.message} errors={failure.errors} total={failure.errors.length} />}

      {preview !== null && file !== null && (
        <>
          <Columns
            preview={preview}
            onChange={(mapping) => {
              setPreview({ ...preview, mapping }); // the choice shows at once; the rows follow
              void load(file.csv, target, mapping);
            }}
          />
          {preview.error_count > 0 && (
            <>
              <Problem
                message={`${count(preview.error_count, "line")} can't be read. If ${preview.error_count === 1 ? "it's" : "they're"} not a transaction, like a balance or a total, leave ${preview.error_count === 1 ? "it" : "them"} out. Otherwise fix the file and choose it again.`}
                errors={preview.errors}
                total={preview.error_count}
              />
              {preview.row_count > 0 && (
                <label className="flex items-center gap-2">
                  <Checkbox checked={leaveOut} onCheckedChange={(checked) => setLeaveOut(checked === true)} />
                  Leave out {preview.error_count === 1 ? "this line" : `these ${preview.error_count.toLocaleString("en-US")} lines`} and import the rest
                </label>
              )}
            </>
          )}
          {preview.first_date !== null && preview.last_date !== null && (
            <p className="text-text-secondary">
              {count(preview.row_count, "transaction")}, {day(preview.first_date)} to {day(preview.last_date)}.
              {preview.already_imported > 0 && ` ${count(preview.already_imported, "transaction")} already imported, so skipped.`}
              {preview.skipped_lines > 0 && ` ${count(preview.skipped_lines, "line")} above the column names left out.`}
            </p>
          )}
          {preview.rows.length > 0 && <Rows preview={preview} />}
          <Button disabled={blocked} onClick={() => void submit(preview.mapping)}>
            {working === "importing"
              ? "Importing… a long file can take a minute"
              : preview.mapping.date_order === null
                ? "Choose month or day first"
                : fresh === 0 && preview.row_count > 0
                  ? "Nothing new to import"
                  : `Import ${count(fresh, "transaction")}`}
          </Button>
        </>
      )}
    </div>
  );
}

function Columns({ preview, onChange }: { preview: CsvPreview; onChange: (mapping: CsvMapping) => void }) {
  const { mapping, columns } = preview;
  const { amount } = mapping;
  const options = columns.map((column, index) => (
    <option key={index} value={index}>
      {column.sample === "" ? column.name : `${column.name} (${column.sample.slice(0, 24)})`}
    </option>
  ));
  const column = (label: string, value: number, set: (index: number) => CsvMapping) => (
    <Pick label={label} value={String(value)} onChange={(next) => onChange(set(Number(next)))}>
      {options}
    </Pick>
  );

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {column("Date", mapping.date, (date) => ({ ...mapping, date, date_order: null }))}
      {preview.date_order === "ambiguous" && (
        <Pick
          label="These dates are"
          value={mapping.date_order ?? ""}
          onChange={(value) => onChange({ ...mapping, date_order: value === "day_first" ? "day_first" : "month_first" })}
          className={mapping.date_order === null ? "border-warning" : undefined}
        >
          <option value="" disabled>
            Choose month or day first
          </option>
          <option value="month_first">Month first (12/31)</option>
          <option value="day_first">Day first (31/12)</option>
        </Pick>
      )}
      {column("Description", mapping.description, (description) => ({ ...mapping, description }))}
      <Pick
        label="Amounts are in"
        value={amount._tag}
        onChange={(value) => {
          const first = amount._tag === "Signed" ? amount.column : amount.debit;
          onChange({
            ...mapping,
            amount:
              value === "Split"
                ? { _tag: "Split", debit: first, credit: Math.min(first + 1, columns.length - 1) }
                : { _tag: "Signed", column: first, spending: "negative" },
          });
        }}
      >
        <option value="Signed">One column</option>
        <option value="Split">Two columns, out and in</option>
      </Pick>
      {amount._tag === "Signed" ? (
        <>
          {column("Amount", amount.column, (index) => ({ ...mapping, amount: { ...amount, column: index } }))}
          <Pick
            label="Money out is"
            value={amount.spending}
            onChange={(value) =>
              onChange({ ...mapping, amount: { ...amount, spending: value === "positive" ? "positive" : "negative" } })
            }
          >
            <option value="negative">Negative (-12.50)</option>
            <option value="positive">Positive (12.50)</option>
          </Pick>
        </>
      ) : (
        <>
          {column("Money out", amount.debit, (debit) => ({ ...mapping, amount: { ...amount, debit } }))}
          {column("Money in", amount.credit, (credit) => ({ ...mapping, amount: { ...amount, credit } }))}
        </>
      )}
    </div>
  );
}

function Rows({ preview }: { preview: CsvPreview }) {
  return (
    <div className="flex flex-col gap-1">
      <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border px-3">
        {preview.rows.map((row) => (
          <li key={row.line} className="flex items-baseline gap-3 py-1.5">
            <span className="shrink-0 text-xs text-text-muted tabular-nums">{row.date}</span>
            <span className="min-w-0 flex-1 truncate">{row.description}</span>
            <Flow value={Number(row.amount)} className="shrink-0" />
          </li>
        ))}
      </ul>
      {preview.row_count > preview.rows.length && (
        <p className="text-xs text-text-muted">The first {preview.rows.length} are shown.</p>
      )}
    </div>
  );
}

function Problem({ message, errors, total }: { message: string; errors: ReadonlyArray<CsvRowError>; total: number }) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md bg-danger/10 px-3 py-2 text-danger">
      <p>{message}</p>
      {errors.length > 0 && (
        <ul className="max-h-32 overflow-y-auto text-xs">
          {errors.map((error) => (
            <li key={error.line}>
              Line {error.line}: {error.message}
            </li>
          ))}
          {total > errors.length && <li>And {total - errors.length} more.</li>}
        </ul>
      )}
    </div>
  );
}

function Pick({
  label,
  value,
  onChange,
  className,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-text-secondary">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn("w-full min-w-0 rounded-md border border-border bg-transparent px-3 py-2 text-sm text-text-primary", className)}
      >
        {children}
      </select>
    </label>
  );
}
