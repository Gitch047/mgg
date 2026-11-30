'use client';

// v6.35 — the visible, supervised agent and the ONLY AI task launcher.
// Every former menu item (review, dates, facts, summarise, draft, research,
// refine, chat) is now a task tile here. The agent shows the plan before
// anything runs and records what each step proposed. It never writes to the
// matter: the existing rail gates still own Accept, Add to diary and Approve
// & save.
import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Bot, Check, CircleAlert, FileText, Loader2, Play, ShieldCheck, Square, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  AGENT_TOOLS,
  type AgentPlan,
  type AgentRefineMode,
  type AgentStep,
  type AgentToolId,
} from '@/lib/ai-agent';
import { AI_DOCUMENT_KINDS, type AiDocumentKind } from '@/lib/mmg-api';

export type AgentStepStatus = 'idle' | 'running' | 'done' | 'error' | 'stopped';

type QuickOptions = {
  documentKind?: AiDocumentKind;
  mode?: AgentRefineMode;
};

/** v6.37 — the scope the agent is allowed to read. Supplied by the editor. */
export type AgentContext = {
  clientName: string;
  matterName: string;
  documentTitle: string;
  reference?: string;
};

function toolLabel(tool: AgentStep['tool']): string {
  return AGENT_TOOLS.find((t) => t.id === tool)?.label ?? tool;
}

function commitLabel(commit: AgentStep['commit']): string {
  switch (commit) {
    case 'accept-facts': return 'Needs Accept in rail';
    case 'confirm-diary': return 'Needs diary confirmation';
    case 'insert-with-approval': return 'Needs Approve & save';
    default: return 'Read-only';
  }
}

function StatusIcon({ status }: { status: AgentStepStatus }) {
  if (status === 'running') return <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />;
  if (status === 'done') return <Check className="h-3.5 w-3.5 text-emerald-600" />;
  if (status === 'error') return <CircleAlert className="h-3.5 w-3.5 text-destructive" />;
  if (status === 'stopped') return <Square className="h-3.5 w-3.5 text-amber-600" />;
  return <span className="h-3.5 w-3.5 rounded-full border" />;
}

export function AiWorkbenchDialog({
  open,
  onOpenChange,
  configured,
  context,
  plan,
  running,
  statuses,
  summaries,
  selectedText,
  onBuild,
  onQuickBuild,
  onRun,
  onStop,
  onOpenResult,
  onNewGoal,
  onRemoveStep,
  onMoveStep,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  configured: boolean;
  /** v6.37 — shown before every run so the advocate knows the read scope. */
  context?: AgentContext;
  plan: AgentPlan | null;
  running: boolean;
  statuses: Record<string, AgentStepStatus>;
  summaries: Record<string, string>;
  /** v6.35 — highlighted passage, offered to the selection-aware tasks. */
  selectedText: string;
  onBuild: (goal: string) => void;
  onQuickBuild: (tool: AgentToolId, prompt: string, options?: QuickOptions) => void;
  onRun: (stepIds: string[]) => void;
  onStop: () => void;
  onOpenResult: (stepId: string) => void;
  onNewGoal: () => void;
  /** v6.37 — edit the proposed plan before running it. */
  onRemoveStep: (stepId: string) => void;
  onMoveStep: (stepId: string, direction: -1 | 1) => void;
}) {
  // The parent remounts this dialog whenever the plan changes, so these
  // initialisers are the reset — no effect needed.
  const [goal, setGoal] = useState(plan?.goal ?? '');
  const [quickTool, setQuickTool] = useState<AgentToolId | null>(null);
  const [quickGoal, setQuickGoal] = useState('');
  const [documentKind, setDocumentKind] = useState<AiDocumentKind>('Other legal document');
  const [mode, setMode] = useState<AgentRefineMode>('improve');
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((plan?.steps ?? []).map((s) => [s.id, true]))
  );

  const chosen = plan?.steps.filter((s) => selected[s.id]) ?? [];
  const activeTool = AGENT_TOOLS.find((t) => t.id === quickTool);
  const selectionReady = Boolean(selectedText.trim());

  const pickTool = (id: AgentToolId) => {
    const info = AGENT_TOOLS.find((t) => t.id === id);
    if (info?.needsSelection && !selectionReady) return;
    setQuickTool(id);
    setQuickGoal(info?.defaultPrompt ?? '');
  };

  const buildQuick = () => {
    if (!quickTool) return;
    if (activeTool?.needsSelection && !selectionReady) return;
    onQuickBuild(quickTool, quickGoal.trim(), {
      documentKind: quickTool === 'draft-document' ? documentKind : undefined,
      mode: quickTool === 'refine' ? mode : undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!running) onOpenChange(v); }}>
      <DialogContent className="max-h-[86vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" /> AI legal workbench
          </DialogTitle>
          <DialogDescription>
            Every AI task starts here. Choose a task or describe a multi-step goal; the agent shows its plan, runs the
            selected steps, and leaves every save, diary entry and fact acceptance to you.
          </DialogDescription>
        </DialogHeader>

        {context && (
          <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-[11px] leading-snug">
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="font-semibold uppercase tracking-wide text-muted-foreground">Reading scope</p>
              <p className="mt-0.5 text-foreground">
                {context.clientName} / {context.matterName}
                {context.reference ? ` · ${context.reference}` : ''}
              </p>
              <p className="truncate text-muted-foreground">Anchor document: {context.documentTitle}</p>
              {selectedText.trim() && (
                <p className="text-muted-foreground">
                  Highlight: {selectedText.replace(/\s+/g, ' ').slice(0, 90)}
                  {selectedText.length > 90 ? '…' : ''}
                </p>
              )}
            </div>
          </div>
        )}

        {!configured && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-snug text-amber-900">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            The AI assistant is not set up on this server. You can still build a plan, but the steps cannot run until an
            administrator adds a provider key.
          </p>
        )}

        {!plan ? (
          <div className="space-y-4">
            {!quickTool ? (
              <div className="space-y-2">
                <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Single tasks
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {AGENT_TOOLS.map((tool) => {
                    const blocked = Boolean(tool.needsSelection && !selectionReady);
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        disabled={blocked}
                        title={blocked ? 'Select the passage in the document first' : tool.description}
                        onClick={() => pickTool(tool.id)}
                        className="rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/60 hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="block text-xs font-semibold text-foreground">{tool.label}</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                          {blocked ? 'Highlight a passage first, then reopen this workbench.' : tool.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{activeTool?.label}</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">{activeTool?.description}</p>
                  </div>
                  <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => setQuickTool(null)}>
                    <ArrowLeft className="h-3.5 w-3.5" /> All tasks
                  </Button>
                </div>

                {activeTool?.needsSelection && (
                  <p className="rounded-md border bg-card px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
                    <span className="font-semibold text-foreground">Highlighted:</span>{' '}
                    {selectedText.replace(/\s+/g, ' ').slice(0, 140)}
                    {selectedText.length > 140 ? '…' : ''}
                  </p>
                )}

                {quickTool === 'draft-document' && (
                  <label className="block text-[11px] font-medium">
                    Document type
                    <select
                      value={documentKind}
                      onChange={(e) => setDocumentKind(e.target.value as AiDocumentKind)}
                      className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-sm"
                    >
                      {AI_DOCUMENT_KINDS.map((kind) => (
                        <option key={kind} value={kind}>{kind}</option>
                      ))}
                    </select>
                  </label>
                )}

                {quickTool === 'refine' && (
                  <label className="block text-[11px] font-medium">
                    How should the passage change?
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as AgentRefineMode)}
                      className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-sm"
                    >
                      <option value="improve">Improve writing</option>
                      <option value="formal">Make more formal</option>
                      <option value="grammar">Fix grammar</option>
                      <option value="shorten">Shorten</option>
                    </select>
                  </label>
                )}

                <Textarea
                  aria-label={`Instructions for ${activeTool?.label ?? 'task'}`}
                  value={quickGoal}
                  onChange={(e) => setQuickGoal(e.target.value)}
                  placeholder={activeTool?.defaultPrompt ?? 'Optional instructions for this task…'}
                  className="min-h-[76px] resize-y"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setQuickTool(null)}>Cancel</Button>
                  <Button onClick={buildQuick} disabled={activeTool?.needsSelection && !selectionReady}>
                    <Play className="mr-1.5 h-3.5 w-3.5" /> Build task
                  </Button>
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">{activeTool?.safe}</p>
              </div>
            )}

            <div className="space-y-2 border-t pt-4">
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Or describe a multi-step goal
              </p>
              <Textarea
                aria-label="What should the AI legal workbench do?"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && goal.trim()) onBuild(goal.trim());
                }}
                placeholder="Examples: review the Jambo Freight matter and draft a carriage agreement with Kisan Distributors; draft an affidavit from the filed statements; find all filing deadlines and prepare a motion…"
                className="min-h-[96px] resize-y"
              />
              <p className="text-[11px] text-muted-foreground">
                The agent reads the open matter, not the whole firm. Type the other party, deponent or charge details here
                — those are your instructions, not facts found in the files.
              </p>
              <div className="flex justify-end">
                <Button onClick={() => onBuild(goal.trim())} disabled={!goal.trim()}>
                  <Play className="mr-1.5 h-3.5 w-3.5" /> Build plan
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Your goal</p>
              <p className="mt-1 text-sm leading-snug">{plan.goal}</p>
              {plan.documentKind && (
                <Badge variant="secondary" className="mt-2">Detected document: {plan.documentKind}</Badge>
              )}
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[11px] leading-snug text-violet-900">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                The agent drafts and researches; it does not file in court, commission affidavits or save records by
                itself. External filing remains your decision.
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Proposed steps</p>
                <button type="button" className="text-[11px] font-medium underline underline-offset-2" onClick={onNewGoal} disabled={running}>
                  Start a new task
                </button>
              </div>
              {plan.steps.map((step, index) => {
                const status = statuses[step.id] ?? 'idle';
                return (
                  <div key={step.id} className="rounded-lg border bg-card p-3">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        className="mt-1 h-3.5 w-3.5 shrink-0 accent-violet-600"
                        checked={Boolean(selected[step.id])}
                        disabled={running}
                        aria-label={`Run ${step.title}`}
                        onChange={(e) => setSelected((current) => ({ ...current, [step.id]: e.target.checked }))}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                          <StatusIcon status={status} /> {step.title}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{step.rationale}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge variant="outline" className="text-[10px]">{toolLabel(step.tool)}</Badge>
                          <Badge variant="secondary" className="bg-amber-100 text-amber-900 hover:bg-amber-100 text-[10px]">
                            {commitLabel(step.commit)}
                          </Badge>
                        </div>
                        {summaries[step.id] && (
                          <p className="mt-2 rounded-md bg-muted/40 px-2 py-1.5 text-[11px] leading-snug text-foreground/90">
                            {summaries[step.id]}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        {status === 'done' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Open result in the AI rail"
                            aria-label="Open result in the AI rail"
                            onClick={() => onOpenResult(step.id)}
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Move step earlier"
                          aria-label={`Move ${step.title} earlier`}
                          disabled={running || index === 0}
                          onClick={() => onMoveStep(step.id, -1)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Move step later"
                          aria-label={`Move ${step.title} later`}
                          disabled={running || index === plan.steps.length - 1}
                          onClick={() => onMoveStep(step.id, 1)}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          title="Remove step"
                          aria-label={`Remove ${step.title}`}
                          disabled={running}
                          onClick={() => onRemoveStep(step.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-1 rounded-lg border px-3 py-2 text-[11px] leading-snug text-muted-foreground">
              {plan.notes.map((note) => (
                <p key={note} className="flex items-start gap-1.5">
                  <FileText className="mt-0.5 h-3 w-3 shrink-0" /> {note}
                </p>
              ))}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={running}>Close</Button>
              {running ? (
                <Button variant="destructive" onClick={onStop}>
                  <Square className="mr-1.5 h-3.5 w-3.5" /> Stop agent
                </Button>
              ) : (
                <Button onClick={() => onRun(chosen.map((s) => s.id))} disabled={chosen.length === 0 || !configured}>
                  <Play className="mr-1.5 h-3.5 w-3.5" /> Run {chosen.length} step{chosen.length === 1 ? '' : 's'}
                </Button>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
