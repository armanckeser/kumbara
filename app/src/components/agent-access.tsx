import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/api";

type AgentAccess = { signIn: "off" } | { signIn: "on"; token: string | null };

/**
 * What a self-hoster needs to point their own agent (the Kumbara skill, an MCP client) at this instance.
 * The server hands the token only to a signed-in browser (agentAccessHandler), so this sheet is the one
 * place it shows. Lives in the More menu's "Agent access" sheet (pill-nav.tsx).
 */
export function AgentAccessPanel() {
  const [access, setAccess] = useState<AgentAccess | "loading" | "failed">("loading");
  const [copied, setCopied] = useState<"token" | "setup" | null>(null);

  useEffect(() => {
    apiGet<AgentAccess>("agent-access").then(setAccess, () => setAccess("failed"));
  }, []);

  const copy = (what: "token" | "setup", text: string) =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });

  if (access === "loading") return <p className="text-sm text-text-secondary">Loading…</p>;
  if (access === "failed") return <p className="text-sm text-destructive">Couldn’t load agent access.</p>;

  const code = "rounded bg-surface-overlay px-1 py-0.5 text-xs";
  const install = (
    <div className="flex flex-col gap-1 text-sm text-text-secondary">
      <p>
        MCP address for Claude Desktop or Cursor: <code className={code}>{window.location.origin}/api/mcp</code>
      </p>
      <p>
        Skill for Claude Code or Codex: <code className={code}>npx skills add armanckeser/kumbara</code>
      </p>
    </div>
  );

  if (access.signIn === "off") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-secondary">
          Sign-in is off, so an agent needs no token: point your agent at {window.location.origin}. Anyone who can reach that
          address can read your accounts the same way.
        </p>
        {install}
      </div>
    );
  }

  if (access.token === null) {
    return <p className="text-sm text-text-secondary">No agent token is set. Set AGENT_API_TOKEN and restart Kumbara.</p>;
  }

  const setup = `KUMBARA_URL=${window.location.origin}\nKUMBARA_TOKEN=${access.token}`;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-secondary">
        Your agent sends this token to read Kumbara. The token can read every transaction, so guard the token like your password.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="w-fit" onClick={() => copy("setup", setup)}>
          {copied === "setup" ? <Check className="size-4" /> : <Copy className="size-4" />}
          Copy setup
        </Button>
        <Button variant="outline" className="w-fit" onClick={() => copy("token", access.token ?? "")}>
          {copied === "token" ? <Check className="size-4" /> : <Copy className="size-4" />}
          Copy token
        </Button>
      </div>
      {install}
    </div>
  );
}
