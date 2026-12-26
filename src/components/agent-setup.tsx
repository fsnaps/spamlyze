"use client";

import { useState } from "react";

// The MCP configuration of /ai-agents, one tab per kind of client, each with a copy button.

type Tab = { id: string; label: string; hint: string; code: string };

function Copy({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium transition hover:border-foreground/40"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {copied ? <path d="M20 6 9 17l-5-5" /> : <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>}
      </svg>
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function AgentSetup({ mcpUrl }: { mcpUrl: string }) {
  const tabs: Tab[] = [
    {
      id: "claude-code",
      label: "Claude Code",
      hint: "In a terminal, with your key in SPAMLYZE_KEY:",
      code: `claude mcp add --transport http spamlyze ${mcpUrl} \\\n  --header "Authorization: Bearer $SPAMLYZE_KEY"`,
    },
    {
      id: "json",
      label: "Cursor, Claude Desktop…",
      hint: "In your client's MCP settings (mcp.json or equivalent):",
      code: `{\n  "mcpServers": {\n    "spamlyze": {\n      "type": "http",\n      "url": "${mcpUrl}",\n      "headers": { "Authorization": "Bearer spz_live_…" }\n    }\n  }\n}`,
    },
    {
      id: "bridge",
      label: "Other clients",
      hint: "Clients that only run local (stdio) servers can use a bridge:",
      code: `npx mcp-remote ${mcpUrl} \\\n  --header "Authorization: Bearer spz_live_…"`,
    },
  ];
  const [current, setCurrent] = useState(tabs[0].id);
  const tab = tabs.find((t) => t.id === current) ?? tabs[0];
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-background">
      <div role="tablist" aria-label="MCP client" className="flex gap-1 overflow-x-auto border-b border-line bg-surface p-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={t.id === current}
            onClick={() => setCurrent(t.id)}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${t.id === current ? "bg-background text-foreground shadow-sm ring-1 ring-line" : "text-muted hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">{tab.hint}</p>
          <Copy value={tab.code} label={`Copy the ${tab.label} configuration`} />
        </div>
        <pre key={tab.id} className="agent-in mt-3 overflow-x-auto rounded-xl bg-surface p-4 text-[13px] leading-relaxed">
          <code className="font-mono">{tab.code}</code>
        </pre>
      </div>
    </div>
  );
}

/** An example request to an assistant, ready to copy. */
export function PromptChip({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          setCopied(false);
        }
      }}
      className="group inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-left text-sm transition hover:-translate-y-0.5 hover:border-accent hover:shadow-sm"
    >
      <span>&ldquo;{text}&rdquo;</span>
      <span className="text-xs text-muted transition group-hover:text-accent">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}
