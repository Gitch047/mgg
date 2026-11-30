"use client";

// The audit trail page — the firm's diary, OWNER eyes only.
// The server refuses everybody else with a full-sentence 403, and this page
// shows that sentence instead of pretending nothing happened.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, ScrollText } from "lucide-react";

type AuditEntry = {
  id: string;
  actorName: string;
  actorRole: number;
  action: string;
  targetTitle: string;
  detail: string | null;
  createdAt: string;
};

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/audit")
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) {
          setError(body.error ?? "The audit trail could not be opened.");
          return;
        }
        // The route answers { audit: [...] } — newest first.
        setEntries(body.audit ?? []);
      })
      .catch(() => setError("The audit trail could not be reached."));
  }, []);

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      <header className="flex items-center gap-3 border-b px-4 py-2.5">
        <Button variant="ghost" size="icon" aria-label="Back to the drive" asChild>
          <Link href="/"><ArrowLeft className="h-4 w-4" /></Link>
        </Button>
        <ScrollText className="h-4 w-4" />
        <h1 className="text-sm font-semibold">Audit trail</h1>
        <Badge variant="outline" className="ml-auto">OWNER only</Badge>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl">
          {error ? (
            <div className="rounded-lg border border-dashed p-8 text-center">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          ) : entries === null ? (
            <p className="text-sm text-muted-foreground">Opening the diary…</p>
          ) : entries.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center">
              <p className="text-sm text-muted-foreground">
                Nothing has happened yet. Create a folder or share a document, then come back.
              </p>
            </div>
          ) : (
            <ol className="space-y-2">
              {entries.map((entry) => (
                <li key={entry.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-xs">{entry.action}</Badge>
                    <span className="text-sm font-medium">{entry.actorName || "Someone"}</span>
                    {entry.targetTitle ? (
                      <span className="text-sm text-muted-foreground">· {entry.targetTitle}</span>
                    ) : null}
                    <span className="ml-auto text-xs text-muted-foreground">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{entry.detail ?? ""}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </main>
    </div>
  );
}
