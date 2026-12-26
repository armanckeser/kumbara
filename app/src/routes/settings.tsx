import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Download, LogOut } from "lucide-react";
import { PageHeader } from "@/app/page-header";
import { NotificationSettings } from "@/components/notification-settings";
import { AgentAccessPanel } from "@/components/agent-access";
import { API_URL } from "@/lib/api";

export const Route = createFileRoute("/settings")({ component: SettingsPage });

const isDemo = import.meta.env.VITE_DEMO === "1";

function SettingsPage() {
  return (
    <div className="flex max-w-xl flex-col gap-8">
      <PageHeader />
      <Group title="Notifications">
        <NotificationSettings />
      </Group>
      {!isDemo && (
        <Group title="Your data">
          <p className="text-sm text-text-secondary">
            Every transaction with its account, category, person and note, in one CSV file.
          </p>
          <a
            href={`${API_URL}/api/csv/export`}
            download
            className="flex w-fit items-center gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
          >
            <Download className="size-4" aria-hidden />
            Export transactions
          </a>
        </Group>
      )}
      {!isDemo && (
        <Group title="Agent access">
          <AgentAccessPanel />
        </Group>
      )}
      {import.meta.env.PROD && !isDemo && (
        <a
          href="/auth/logout"
          className="flex w-fit items-center gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
        >
          <LogOut className="size-4" aria-hidden />
          Sign out
        </a>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-text-muted">{title}</h2>
      {children}
    </section>
  );
}
