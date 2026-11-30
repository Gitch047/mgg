'use client';

// EDITOR view — Version 6.7: the Google Docs make-over continues. The menu
// bar now mirrors Docs/Word (see editor-menubar.tsx), tables render with
// real borders and a controls strip, letterheads and header/footer strips
// are content nodes, page setup shapes the on-screen page AND the printed
// one, and find-and-replace is reachable with Ctrl+H. Everything that made
// the editor trustworthy stays: autosave with the baseline trick (opening a
// document never writes an audit row), the five-rung access rules, the
// access rail, and the audit trail.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { Image as TipTapImage } from '@tiptap/extension-image';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Toggle } from '@/components/ui/toggle';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  Check,
  ChevronDown,
  ChevronRight,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Lock,
  Minimize2,
  Minus,
  Pencil,
  Redo2,
  ShieldCheck,
  Strikethrough,
  Tags,
  Trash2,
  Users,
  TextQuote,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { canDeleteDocument, canEditDocument } from '@/lib/acl';
import { aiStatus, askGemini, isCancelledRequest, MmgApiError, notifyAiApplied, patchDocument, setDocumentAiOptIn, type AiAnswer, type AiDocumentKind, type AiStatus } from '@/lib/mmg-api';
import { textToHtml } from '@/lib/ai-text';
import { DocFooter, DocHeader, LineHeight } from '@/lib/editor-extensions';
import {
  DEFAULT_PAGE_SETUP,
  loadPageSetup,
  pagePaddingPx,
  pageWidthPx,
  printMargin,
  savePageSetup,
  type PageSetup,
} from '@/lib/page-setup';
import {
  clampRailWidth,
  DEFAULT_RAIL_LAYOUT,
  loadRailLayout,
  RAIL_DEFAULT_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  RAIL_WIDE_WIDTH,
  saveRailLayout,
  type RailLayout,
} from '@/lib/rail-layout';
import { AccessSummary } from '@/components/mmg/access-summary';
import { DocumentPeoplePanel } from '@/components/mmg/document-people-panel';
import { AddToCalendarDialog } from '@/components/mmg/add-to-calendar-dialog';
import { DeleteDocumentDialog } from '@/components/mmg/delete-document-dialog';
import { MoveDocumentDialog } from '@/components/mmg/move-document-dialog';
import { NewDocumentDialog } from '@/components/mmg/new-document-dialog';
import { EditorMenuBar } from '@/components/mmg/editor-menubar';
import { AiWorkbenchDialog, type AgentStepStatus } from '@/components/mmg/ai-workbench-dialog';
import { buildAgentPlan, buildQuickAgentPlan, moveAgentStep, removeAgentStep, type AgentPlan, type AgentRefineMode, type AgentStep, type AgentToolId } from '@/lib/ai-agent';
import { AI_SUGGESTION_KEY, createAiSuggestionExtension, insertAiAtPosition, insertAiIntoEditor, replaceAiRange, replaceAiSelection, subscribeAiChip } from '@/lib/ai-suggestion';
import { AI_ANCHOR_KEY, createAiAnchorExtension } from '@/lib/ai-anchor';
import type { AiResultState, AiRunMeta, EditorHandoff } from '@/lib/ai-result';
import { AiRailPanel } from '@/components/mmg/ai-rail-panel';
import { MatterFactRegister } from '@/components/mmg/matter-fact-register';
import { RailSection } from '@/components/mmg/rail-section';
import { UploadedFileView, fileSizeLabel } from '@/components/mmg/editor-file-preview';
import { RoleBadge } from '@/components/mmg/role-badge';
import type { FullDocument, LexClient, LexFolder, LexUser } from '@/lib/mmg-types';

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved';

// v6.34 — runAi now reports what happened so the agent can continue or stop.
type AiRunOutcome = { ok: true; answer: AiAnswer } | { ok: false; cancelled: boolean; error: string };

function countWords(text: string): number {
  const words = text.split(/\s+/).filter(Boolean);
  return words.length;
}

function summarizeAgentAnswer(tool: AgentStep['tool'], answer: AiAnswer): string {
  if (tool === 'review' && answer.review) {
    const r = answer.review;
    return r.parseError
      ? 'The provider returned prose instead of structured findings — review the raw answer.'
      : `${r.findings.length} cited finding${r.findings.length === 1 ? '' : 's'} across ${r.documentsReviewed} document${r.documentsReviewed === 1 ? '' : 's'}.`;
  }
  if (tool === 'facts' && answer.facts) {
    const f = answer.facts;
    return f.parseError
      ? 'The provider returned prose instead of structured facts — review the raw answer.'
      : `${f.facts.length} fact${f.facts.length === 1 ? '' : 's'} to confirm across ${f.documentsReviewed} document${f.documentsReviewed === 1 ? '' : 's'}.`;
  }
  if (tool === 'deadlines' && answer.deadlines) {
    const d = answer.deadlines;
    return d.parseError
      ? 'The provider returned prose instead of structured dates — review the raw answer.'
      : `${d.proposals.length} proposed date${d.proposals.length === 1 ? '' : 's'} across ${d.documentsReviewed} document${d.documentsReviewed === 1 ? '' : 's'}.`;
  }
  if (tool === 'draft-document' && answer.documentDraft) {
    const d = answer.documentDraft;
    return `${d.kind}: ${d.clauses.length} section${d.clauses.length === 1 ? '' : 's'}, ${d.openItems.length} open item${d.openItems.length === 1 ? '' : 's'}. Insert and approve in the rail.`;
  }
  return answer.text.trim().slice(0, 180) || 'The step finished without text.';
}

function ReadOnlyBanner({ isConfidential }: { isConfidential: boolean }) {
  if (isConfidential) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 print:hidden">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="text-sm">
          <span className="font-semibold">This document is confidential.</span> Only the person who marked it — and the administrator — can see or edit it.
        </p>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted p-3 text-foreground/80 print:hidden">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <p className="text-sm">You have view access to this document. Editing requires editor permissions.</p>
    </div>
  );
}

function ToolbarButton({
  onPressed,
  pressed,
  disabled,
  label,
  children,
}: {
  onPressed: () => void;
  pressed?: boolean;
  disabled?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Toggle
      size="sm"
      pressed={pressed ?? false}
      onPressedChange={onPressed}
      disabled={disabled}
      aria-label={label}
      className="h-8 w-8 p-0"
    >
      {children}
    </Toggle>
  );
}

function StatusChip({ state }: { state: SaveState }) {
  if (state === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2.5 py-1 text-xs text-muted-foreground print:hidden">
        <Loader2 className="h-3 w-3 animate-spin" /> Saving…
      </span>
    );
  }
  if (state === 'saved') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs text-emerald-800 print:hidden">
        <Check className="h-3 w-3" /> Saved to LexDrive
      </span>
    );
  }
  if (state === 'dirty') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2.5 py-1 text-xs text-muted-foreground print:hidden">
        Unsaved changes
      </span>
    );
  }
  return null;
}

export function EditorView({
  user,
  users,
  clients,
  doc,
  onBack,
  onDocUpdated,
  onDeleted,
  onOpenDocument,
  handoff,
}: {
  user: LexUser;
  // Version 6.10: users is the raw material for the People tab's invite
  // search — the DIRECTORY itself is never rendered here, only the
  // document's own audience (the server endpoint decides who that is).
  users: LexUser[];
  clients: LexClient[];
  doc: FullDocument;
  onBack: () => void;
  onDocUpdated: (doc: FullDocument) => void;
  onDeleted: (id: string, title: string) => void;
  onOpenDocument: (id: string, handoff?: EditorHandoff | null) => void;
  /** Version 6.28 — review result and source passage carried across documents. */
  handoff?: EditorHandoff | null;
}) {
  const editable = canEditDocument(user.role, doc.isConfidential);

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [wordCount, setWordCount] = useState(() => countWords(doc.content.replace(/<[^>]*>/g, ' ')));
  const [charCount, setCharCount] = useState(() => doc.content.replace(/<[^>]*>/g, '').length);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(doc.title);
  // View menu controls (Version 6.6 → 6.7).
  const [showRail, setShowRail] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFooter, setShowFooter] = useState(true);
  // Menu dialogs that need view-level wiring.
  const [newOpen, setNewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  // v6.35 — the AI answer lives HERE, above both render sites of the rail,
  // so the workbench, the menu and the sidebar always agree on what it says.
  const [aiResult, setAiResult] = useState<AiResultState | null>(handoff?.result ?? null);
  const [aiOpen, setAiOpen] = useState(Boolean(handoff));
  // v6.38 — the split between the writing surface and the AI rail is a
  // persisted browser preference. aiWide is kept as the rail's internal layout
  // flag; railLayout.width is the actual pixel width of the side pane.
  const [railLayout, setRailLayout] = useState<RailLayout>({ ...DEFAULT_RAIL_LAYOUT });
  const railLayoutRef = useRef(railLayout);
  const aiWide = railLayout.wide;
  const [railResizing, setRailResizing] = useState(false);
  // One controller and token: the agent runs steps one at a time.
  const [answerBusy, setAnswerBusy] = useState(false);
  const aiBusy = answerBusy;
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiRequestTokenRef = useRef(0);
  // Version 6.28 — the marker's explicit, audited AI consent for a marked doc.
  const [confidentialAiBusy, setConfidentialAiBusy] = useState(false);
  // Version 6.34 — the supervised agent. A run is a visible list of existing
  // AI doors, not a hidden chain of writes. Results are kept so the advocate
  // can reopen any step in the rail and pass its own approval gate.
  const [aiWorkbenchOpen, setAiWorkbenchOpen] = useState(false);
  const [agentPlan, setAgentPlan] = useState<AgentPlan | null>(null);
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentStatuses, setAgentStatuses] = useState<Record<string, AgentStepStatus>>({});
  const [agentSummaries, setAgentSummaries] = useState<Record<string, string>>({});
  const [agentResults, setAgentResults] = useState<Record<string, { title: string; job: AiResultState['job']; answer: AiAnswer }>>({});
  // Remount the dialog on every new plan so its local brief/task fields reset.
  const [agentPlanVersion, setAgentPlanVersion] = useState(0);
  const agentRunIdRef = useRef(0);
  const [aiStatusData, setAiStatusData] = useState<AiStatus | null>(null);
  // Approval gate: text sits in the page as a pending decoration and is NOT
  // saved until the writer clicks Approve. Reject restores the old wording.
  const [pendingAi, setPendingAi] = useState(false);
  const [pendingAiChars, setPendingAiChars] = useState(0);
  // The rail sections are independent and start closed — no more "one tab is
  // always expanded" surprise. The AI section opens itself when an answer lands.
  const [accessOpen, setAccessOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [deleteOpenSection, setDeleteOpenSection] = useState(false);
  // v6.34.1 — accepted facts have their own permanent rail section, so the
  // register survives closing the AI answer or reloading the editor.
  const [factsOpen, setFactsOpen] = useState(false);
  const [factRegisterRefresh, setFactRegisterRefresh] = useState(0);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  // File > Page setup — a browser preference, loaded once on the client.
  const [pageSetup, setPageSetup] = useState<PageSetup>(DEFAULT_PAGE_SETUP);
  useEffect(() => {
    // localStorage is browser-only, so it must load AFTER hydration —
    // loading during render would make the server HTML and the first client
    // HTML disagree (the exact console-error class V6.5.2 silenced).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPageSetup(loadPageSetup());
  }, []);
  const applyPageSetup = useCallback((next: PageSetup) => {
    setPageSetup(next);
    savePageSetup(next);
  }, []);

  useEffect(() => {
    // Same hydration rule as page setup: render the default first, then adopt
    // the advocate's saved split. No write during this load.
    const loaded = loadRailLayout();
    railLayoutRef.current = loaded;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRailLayout(loaded);
  }, []);
  const updateRailLayout = useCallback((patch: Partial<RailLayout>) => {
    const next = { ...railLayoutRef.current, ...patch };
    railLayoutRef.current = next;
    setRailLayout(next);
    saveRailLayout(next);
  }, []);
  const toggleRailWide = useCallback(() => {
    const current = railLayoutRef.current;
    const nextWide = !current.wide;
    // Preserve a hand-dragged width; only the two built-in presets follow the
    // wide/narrow toggle, matching the old behaviour for people who never drag.
    const usedPreset = current.width === RAIL_DEFAULT_WIDTH || current.width === RAIL_WIDE_WIDTH;
    updateRailLayout({
      wide: nextWide,
      width: usedPreset ? (nextWide ? RAIL_WIDE_WIDTH : RAIL_DEFAULT_WIDTH) : current.width,
    });
  }, [updateRailLayout]);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestHtml = useRef(doc.content);
  // TipTap normalizes whatever HTML it is given (attribute order, wrappers),
  // so its own getHTML() can differ from doc.content even with ZERO edits.
  // The first onUpdate pass is that normalization, not a user edit — we adopt
  // its output as the baseline and only save content that DIFFERS from it.
  // Without this, merely opening a document wrote an audit UPDATED row.
  const baselineHtml = useRef<string | null>(null);
  const userRef = useRef(user);
  const docIdRef = useRef(doc.id);
  useEffect(() => {
    userRef.current = user;
    docIdRef.current = doc.id;
  }, [user, doc.id]);

  const saveContent = useCallback(
    async (html: string) => {
      setSaveState('saving');
      try {
        const res = await patchDocument(userRef.current.id, docIdRef.current, { content: html });
        setSaveState('saved');
        onDocUpdated(res.document);
        setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 1600);
      } catch (err) {
        setSaveState('idle');
        if (err instanceof MmgApiError) {
          toast.error(err.errorText);
        } else {
          toast.error('Autosave failed. Check your connection and try again.');
        }
      }
    },
    [onDocUpdated]
  );
  const saveContentRef = useRef(saveContent);
  useEffect(() => {
    saveContentRef.current = saveContent;
  }, [saveContent]);

  // Before any AI words land, commit an older autosave timer if one exists.
  // Otherwise a writer who typed, inserted AI within the 900 ms window and
  // then rejected the AI would lose those earlier genuine edits with it.
  const flushSaveTimer = useCallback(() => {
    if (!saveTimer.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    baselineHtml.current = latestHtml.current;
    if (canEditDocument(userRef.current.role, doc.isConfidential)) {
      void saveContentRef.current(latestHtml.current);
    }
  }, [doc.isConfidential]);

  // The chip lives inside ProseMirror, outside React. It publishes approve /
  // reject through a tiny event bus; the subscription below runs the real
  // handlers. No refs are touched during render, and no chip can bypass the
  // approval gate.
  const aiSuggestionExtension = createAiSuggestionExtension({ onPendingChange: setPendingAi });
  // Version 6.27 — maps the lawyer's original highlight while the provider
  // answers, so the result can land back on that exact passage later.
  const aiAnchorExtension = createAiAnchorExtension();

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        // Version 6.6 — links are back (Insert > Link). They render, but a
        // click never yanks the writer out of the document.
        link: { openOnClick: false, autolink: true },
      }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({ placeholder: 'Start writing the document…' }),
      // Version 6.7 — tables (also fixes converted Word tables), pictures,
      // sub/superscript, line spacing, and the header/footer strips.
      TableKit.configure({ table: { resizable: true } }),
      TipTapImage.configure({ inline: false, allowBase64: true }),
      Subscript,
      Superscript,
      LineHeight,
      DocHeader,
      DocFooter,
      // Version 6.8 — AI text arrives highlighted with an Approve/Reject chip.
      // Version 6.26 — while pending, autosave is suppressed: approval is a
      // real save gate, not just a decoration.
      aiSuggestionExtension,
      aiAnchorExtension,
    ],
    content: doc.content,
    editable,
    editorProps: {
      attributes: {
        // The page wrapper owns the padding (File > Page setup drives it).
        class: 'mmg-prose min-h-[55vh]',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      latestHtml.current = html;
      setWordCount(countWords(ed.getText()));
      setCharCount(ed.getText().length);
      // First pass = TipTap's normalization of the stored content. Baseline it,
      // save nothing. Later passes that still match the baseline = no edit.
      if (baselineHtml.current === null) {
        baselineHtml.current = html;
        return;
      }
      if (html === baselineHtml.current) return;
      // Version 6.26 — a pending AI suggestion is a DRAFT in the page, not
      // saved content. Drop any older timer (it carried the pre-AI HTML) and
      // wait for Approve/Reject before writing anything to the database.
      if (AI_SUGGESTION_KEY.getState(ed.state)?.pending) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = null;
        setSaveState('dirty');
        return;
      }
      if (!canEditDocument(userRef.current.role, doc.isConfidential)) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      setSaveState('dirty');
      saveTimer.current = setTimeout(() => {
        void saveContentRef.current(html);
      }, 900);
    },
  });

  // ── Stop / cancellation plumbing (Version 6.30) ───────────────────────
  // Every one-shot task gets its own controller and token. Starting a new task
  // (or stopping, discarding or leaving the document) invalidates the old
  // token, so a late provider answer can never overwrite the new state.
  const cancelAiTask = useCallback(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    aiRequestTokenRef.current += 1;
  }, []);

  const beginAiTask = useCallback(() => {
    cancelAiTask();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    return { controller, token: aiRequestTokenRef.current };
  }, [cancelAiTask]);

  const stopAi = useCallback(() => {
    if (!aiAbortRef.current) return;
    cancelAiTask();
    setAnswerBusy(false);
    setAiResult((current) =>
      current?.loading
        ? { ...current, text: '', error: null, stopped: true, review: undefined, deadlines: undefined, facts: undefined, agreement: undefined, documentDraft: undefined, loading: false }
        : current
    );
    toast.success('Agent step stopped', { description: 'Nothing was inserted or saved.' });
  }, [cancelAiTask]);

  // ── AI answer, now a rail pane beside the page (Version 6.25) ─────────
  // The menu bar only dispatches jobs; this view owns the result so the same
  // text can be read next to the TipTap surface. Nothing is written to the
  // document until the writer clicks Insert or Replace in the rail.
  const runAi = useCallback(
    (job: AiResultState['job'], meta: AiRunMeta): Promise<AiRunOutcome> => {
      // Capture the highlight NOW. The provider may take seconds; using the
      // caret at button-click time is what used to drop answers in the wrong
      // paragraph. The anchor plugin maps this range through later edits.
      let nextJob = job;
      // v6.35 — an agent step may already carry the exact highlighted passage
      // (summarise/refine selection). Never replace it with the caret at run
      // time. Only legacy-free jobs with no selection capture the live one.
      let anchorText = job.selection ?? '';
      if (editor && !anchorText && job.action !== 'review' && job.action !== 'deadlines' && job.action !== 'facts' && job.action !== 'draft-agreement' && job.action !== 'draft-document') {
        const { from, to, empty } = editor.state.selection;
        if (!empty) {
          anchorText = editor.state.doc.textBetween(from, to, '\n');
          editor.commands.setAiAnchor(from, to);
          nextJob = { ...job, selection: anchorText };
        } else {
          editor.commands.clearAiAnchor();
        }
      }
      setAiResult({
        job: nextJob,
        title: meta.title,
        research: Boolean(meta.research),
        hasSelection: Boolean(meta.hasSelection) || anchorText.length > 0,
        anchorText,
        text: '',
        error: null,
        loading: true,
        stopped: false,
        provider: null,
        model: null,
        review: undefined,
        deadlines: undefined,
        facts: undefined, agreement: undefined, documentDraft: undefined,
      });
      setAiOpen(true);
      setMobileRailOpen(true); // the stacked layout must reveal the answer too
      setShowRail(true);
      setFocusMode(false); // a side-by-side answer cannot live in focus mode
      const { controller, token } = beginAiTask();
      setAnswerBusy(true);
      return askGemini(user.id, nextJob, controller.signal)
        .then((answer): AiRunOutcome => {
          if (aiRequestTokenRef.current !== token) {
            return { ok: false, cancelled: true, error: 'A newer AI task replaced this one.' };
          }
          setAiResult((current) =>
            current && current.job === nextJob
              ? { ...current, text: answer.text, provider: answer.provider, model: answer.model, review: answer.review, deadlines: answer.deadlines, facts: answer.facts, agreement: answer.agreement, documentDraft: answer.documentDraft, loading: false, stopped: false }
              : current
          );
          return { ok: true, answer };
        })
        .catch((err: unknown): AiRunOutcome => {
          if (aiRequestTokenRef.current !== token) {
            return { ok: false, cancelled: true, error: 'A newer AI task replaced this one.' };
          }
          if (isCancelledRequest(err)) {
            setAiResult((current) =>
              current && current.job === nextJob
                ? { ...current, error: null, loading: false, stopped: true, text: '', review: undefined, deadlines: undefined, facts: undefined, agreement: undefined, documentDraft: undefined }
                : current
            );
            return { ok: false, cancelled: true, error: 'Stopped by you.' };
          }
          const message = err instanceof MmgApiError ? err.errorText : 'The assistant could not be reached. Try again.';
          setAiResult((current) =>
            current && current.job === nextJob
              ? { ...current, error: message, loading: false }
              : current
          );
          return { ok: false, cancelled: false, error: message };
        })
        .finally(() => {
          if (aiRequestTokenRef.current === token) setAnswerBusy(false);
        });
    },
    [beginAiTask, editor, user.id]
  );

  // ── Supervised agent orchestration (v6.34) ──────────────────────────────
  const runAgent = useCallback(
    async (stepIds: string[]) => {
      if (!agentPlan || agentRunning || stepIds.length === 0) return;
      const runId = agentRunIdRef.current + 1;
      agentRunIdRef.current = runId;
      const steps = agentPlan.steps.filter((s) => stepIds.includes(s.id));
      setAgentRunning(true);
      setAgentStatuses(Object.fromEntries(steps.map((s) => [s.id, 'idle' as AgentStepStatus])));
      setAgentSummaries({});
      for (const step of steps) {
        if (agentRunIdRef.current !== runId) break;
        setAgentStatuses((current) => ({ ...current, [step.id]: 'running' }));
        // v6.35 — the server refuses provider calls without this marker. It is
        // added here, at the only place allowed to start AI work.
        const outcome = await runAi(
          { ...step.job, viaAgent: true },
          { title: step.title, hasSelection: Boolean(step.job.selection) }
        );
        if (agentRunIdRef.current !== runId) break;
        if (outcome.ok) {
          setAgentResults((current) => ({
            ...current,
            [step.id]: { title: step.title, job: step.job, answer: outcome.answer },
          }));
          setAgentStatuses((current) => ({ ...current, [step.id]: 'done' }));
          setAgentSummaries((current) => ({ ...current, [step.id]: summarizeAgentAnswer(step.tool, outcome.answer) }));
        } else {
          setAgentStatuses((current) => ({ ...current, [step.id]: outcome.cancelled ? 'stopped' : 'error' }));
          setAgentSummaries((current) => ({ ...current, [step.id]: outcome.error }));
          if (outcome.cancelled) break;
        }
      }
      if (agentRunIdRef.current === runId) setAgentRunning(false);
    },
    [agentPlan, agentRunning, runAi]
  );

  const stopAgent = useCallback(() => {
    agentRunIdRef.current += 1;
    setAgentRunning(false);
    setAgentStatuses((current) =>
      Object.fromEntries(Object.entries(current).map(([id, status]) => [id, status === 'running' ? 'stopped' : status]))
    );
    stopAi();
    toast.success('AI agent stopped', { description: 'No further steps will run. Nothing was saved.' });
  }, [stopAi]);

  const openAgentResult = useCallback((stepId: string) => {
    const entry = agentResults[stepId];
    if (!entry) return;
    const a = entry.answer;
    setAiResult({
      job: entry.job,
      title: entry.title,
      research: entry.job.action === 'research',
      hasSelection: Boolean(entry.job.selection),
      text: a.text,
      error: null,
      loading: false,
      stopped: false,
      provider: a.provider ?? null,
      model: a.model ?? null,
      review: a.review,
      deadlines: a.deadlines,
      facts: a.facts,
      agreement: a.agreement,
      documentDraft: a.documentDraft,
    });
    setAnswerBusy(false);
    setAiOpen(true);
    setMobileRailOpen(true);
    setShowRail(true);
    setFocusMode(false);
  }, [agentResults]);

  const newAgentGoal = useCallback(() => {
    agentRunIdRef.current += 1;
    setAgentPlanVersion((n) => n + 1);
    setAgentRunning(false);
    setAgentPlan(null);
    setAgentResults({});
    setAgentStatuses({});
    setAgentSummaries({});
  }, []);

  // v6.37 — the advocate can edit the proposed plan. Removing a step also
  // prunes its archived result so a stale step cannot be reopened later.
  const removeAgentStepById = useCallback((stepId: string) => {
    setAgentPlan((current) => (current ? removeAgentStep(current, stepId) : current));
    setAgentResults((current) => {
      const next = { ...current };
      delete next[stepId];
      return next;
    });
    setAgentStatuses((current) => {
      const next = { ...current };
      delete next[stepId];
      return next;
    });
    setAgentSummaries((current) => {
      const next = { ...current };
      delete next[stepId];
      return next;
    });
  }, []);

  const moveAgentStepById = useCallback((stepId: string, direction: -1 | 1) => {
    setAgentPlan((current) => (current ? moveAgentStep(current, stepId, direction) : current));
  }, []);

  // v6.35 — a single task chosen in the workbench becomes a one-step visible
  // plan. The highlighted passage is read at build time so summarise/refine
  // never silently fall back to the caret position.
  const buildQuickPlan = useCallback(
    (
      tool: AgentToolId,
      prompt: string,
      options?: { documentKind?: AiDocumentKind; mode?: AgentRefineMode }
    ) => {
      const selection = editor && !editor.state.selection.empty
        ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n')
        : '';
      newAgentGoal();
      setAgentPlan(
        buildQuickAgentPlan(tool, {
          documentId: doc.id,
          prompt,
          selection,
          documentKind: options?.documentKind,
          mode: options?.mode,
        })
      );
    },
    [doc.id, editor, newAgentGoal]
  );

  const insertAi = useCallback(
    (text: string) => {
      if (!editor) return;
      flushSaveTimer(); // keep any genuine edits that predate this AI draft
      const ok = insertAiIntoEditor(editor, textToHtml(text));
      if (ok) {
        // No audit receipt yet: words are a PENDING draft until Approve.
        setPendingAiChars(text.length);
        toast.success('Placed at the cursor — not saved yet', {
          description: 'Approve the blue-highlighted text in the document to save it.',
        });
      }
    },
    [editor, flushSaveTimer]
  );

  const replaceAi = useCallback(
    (text: string) => {
      if (!editor) return;
      flushSaveTimer(); // keep any genuine edits that predate this AI draft
      const ok = replaceAiSelection(editor, textToHtml(text));
      if (ok) {
        setPendingAiChars(text.length);
        toast.success('Replaced — not saved yet', {
          description: 'Approve the blue-highlighted text to save, or Reject to restore your original wording.',
        });
      }
    },
    [editor, flushSaveTimer]
  );

  // ── Version 6.27 — anchored placement ─────────────────────────────────
  // The original highlight is kept as a mapped decoration. These two doors
  // use its CURRENT position rather than wherever the caret happens to be.
  const warnIfAnchorChanged = useCallback(() => {
    if (!editor || !aiResult?.anchorText) return;
    const anchor = AI_ANCHOR_KEY.getState(editor.state);
    if (!anchor) return;
    const current = editor.state.doc.textBetween(anchor.from, anchor.to, '\n');
    if (current.trim() !== aiResult.anchorText.trim()) {
      toast.info('The highlighted passage changed while the assistant was working — review the placement before approving.');
    }
  }, [aiResult, editor]);

  const insertAiAfterAnchor = useCallback(
    (text: string) => {
      if (!editor) return;
      const anchor = AI_ANCHOR_KEY.getState(editor.state);
      warnIfAnchorChanged();
      flushSaveTimer();
      const html = textToHtml(text);
      const ok = anchor
        ? insertAiAtPosition(editor, html, anchor.to)
        : insertAiIntoEditor(editor, html);
      if (ok) {
        if (anchor) editor.commands.clearAiAnchor();
        setPendingAiChars(text.length);
        toast.success(anchor ? 'Placed after the highlighted section — not saved yet' : 'Placed at the cursor — not saved yet', {
          description: 'Approve the blue-highlighted text in the document to save it.',
        });
      }
    },
    [editor, flushSaveTimer, warnIfAnchorChanged]
  );

  const replaceAiAtAnchor = useCallback(
    (text: string) => {
      if (!editor) return;
      const anchor = AI_ANCHOR_KEY.getState(editor.state);
      warnIfAnchorChanged();
      flushSaveTimer();
      const html = textToHtml(text);
      const ok = anchor
        ? replaceAiRange(editor, html, anchor.from, anchor.to)
        : replaceAiSelection(editor, html);
      if (ok) {
        if (anchor) editor.commands.clearAiAnchor();
        setPendingAiChars(text.length);
        toast.success(anchor ? 'Highlighted section replaced — not saved yet' : 'Replaced — not saved yet', {
          description: 'Approve the blue-highlighted text to save, or Reject to restore your original wording.',
        });
      }
    },
    [editor, flushSaveTimer, warnIfAnchorChanged]
  );

  // ── Version 6.26 — the approval gate ──────────────────────────────────
  // Only these two functions can turn a pending AI draft into saved content.
  // The chip in the page and the rail buttons both call them, so there is one
  // door for every AI word that enters the document.
  const approveAi = useCallback(() => {
    if (!editor || !AI_SUGGESTION_KEY.getState(editor.state)?.pending) return;
    const chars = pendingAiChars;
    editor.commands.approveAiSuggestion();
    const html = editor.getHTML();
    baselineHtml.current = html; // adopt as the new saved baseline
    latestHtml.current = html;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    setPendingAi(false);
    setPendingAiChars(0);
    notifyAiApplied(user.id, doc.id, 'approve', chars);
    void saveContent(html);
    toast.success('AI suggestion approved and saved');
  }, [doc.id, editor, pendingAiChars, saveContent, user.id]);

  const rejectAi = useCallback(() => {
    if (!editor || !AI_SUGGESTION_KEY.getState(editor.state)?.pending) return;
    const chars = pendingAiChars;
    editor.commands.rejectAiSuggestion();
    const html = editor.getHTML();
    baselineHtml.current = html;
    latestHtml.current = html;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    setPendingAi(false);
    setPendingAiChars(0);
    setSaveState('saved');
    notifyAiApplied(user.id, doc.id, 'reject', chars);
    toast.info('AI suggestion rejected — original wording restored');
  }, [doc.id, editor, pendingAiChars, user.id]);

  // Subscribe once per handler change. The listener — not the effect body —
  // calls the handlers, so React's compiler sees a normal external-store
  // subscription rather than a state update inside the effect itself.
  useEffect(
    () =>
      subscribeAiChip((action) => {
        if (action === 'approve') approveAi();
        else rejectAi();
      }),
    [approveAi, rejectAi]
  );

  const reviewPendingAi = useCallback(() => {
    setAiOpen(true);
    setMobileRailOpen(true);
    setShowRail(true);
    setFocusMode(false);
    toast.info('Look for the blue-highlighted text in the document.');
  }, []);

  // Version 6.28 — confidential material needs a live, marker-only opt-in.
  // The server repeats this check; this just gives the marker a real switch.
  const confidentialAiEnabled = Boolean(
    doc.isConfidential && doc.confidentialById === user.id && doc.aiOptInById === user.id && doc.aiOptInAt
  );
  const toggleConfidentialAi = useCallback(
    async (enabled: boolean) => {
      setConfidentialAiBusy(true);
      try {
        const res = await setDocumentAiOptIn(user.id, doc.id, enabled);
        onDocUpdated(res.document);
        toast.success(
          enabled
            ? 'AI access enabled for this confidential document. This choice is audited.'
            : 'AI access withdrawn for this confidential document.'
        );
      } catch (err) {
        toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the AI permission.');
      } finally {
        setConfidentialAiBusy(false);
      }
    },
    [doc.id, onDocUpdated, user.id]
  );

  // Version 6.28 — find a cited passage by its words, ignoring whitespace.
  // The map keeps ProseMirror positions so the violet anchor lands exactly on
  // the source text even when line breaks differ after conversion.
  const locateQuote = useCallback(
    (quote: string): { from: number; to: number } | null => {
      if (!editor) return null;
      const needle = quote.replace(/\s+/g, '').toLowerCase();
      if (!needle) return null;
      let haystack = '';
      const positions: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return;
        for (let i = 0; i < node.text.length; i += 1) {
          const ch = node.text[i];
          if (/\s/.test(ch)) continue;
          haystack += ch.toLowerCase();
          positions.push(pos + i);
        }
      });
      const at = haystack.indexOf(needle);
      if (at < 0 || positions.length <= at + needle.length - 1) return null;
      return { from: positions[at], to: positions[at + needle.length - 1] + 1 };
    },
    [editor]
  );

  const openCitation = useCallback(
    (citation: import('@/lib/mmg-api').AiReviewCitation) => {
      if (citation.documentId !== doc.id) {
        onOpenDocument(citation.documentId, { citation, result: aiResult });
        return;
      }
      const range = locateQuote(citation.quote);
      if (!range) {
        toast.error('The cited passage could not be found in this document — it may have changed since the review.');
        return;
      }
      editor?.commands.setAiAnchor(range.from, range.to);
      editor?.chain().setTextSelection(range).scrollIntoView().run();
      requestAnimationFrame(() => editor?.commands.scrollIntoView());
      toast.success(`Jumped to ${citation.label} in ${citation.documentTitle}.`);
    },
    [aiResult, doc.id, editor, locateQuote, onOpenDocument]
  );

  useEffect(() => {
    if (!handoff || !editor) return;
    const range = locateQuote(handoff.citation.quote);
    if (!range) {
      toast.error('The referenced passage could not be found in the source document.');
      return;
    }
    editor.commands.setAiAnchor(range.from, range.to);
    editor.chain().setTextSelection(range).scrollIntoView().run();
    requestAnimationFrame(() => editor.commands.scrollIntoView());
  }, [handoff, editor, locateQuote]);

  const discardAi = useCallback(() => {
    cancelAiTask(); // a discarded proposal must not keep generating upstream
    setAnswerBusy(false);
    editor?.commands.clearAiAnchor();
    setAiResult(null);
    setAiOpen(false);
    // Keep the advocate's chosen split; only the rail's internal wide layout
    // returns to normal when a proposal is discarded.
    updateRailLayout({ wide: false });
  }, [cancelAiTask, editor, updateRailLayout]);

  // Flush a pending autosave when leaving the editor.
  const flushPendingSave = useCallback(() => {
    flushSaveTimer();
  }, [flushSaveTimer]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      // Version 6.30 — leaving the document stops any in-flight AI answer.
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
      aiRequestTokenRef.current += 1;
    };
  }, []);

  // Version 6.13 (production review) — the autosave debounce is 900 ms, so a
  // refresh or tab-close inside that window used to eat the last keystrokes
  // with no warning. While edits are pending, the browser's own leave-guard
  // asks first. (The Back button path already flushes — see flushPendingSave.)
  useEffect(() => {
    if (saveState !== 'dirty') return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [saveState]);

  // One status probe for the workbench's honest "ready / not configured"
  // indicator. It belongs here and never re-runs on renders.
  useEffect(() => {
    let alive = true;
    aiStatus()
      .then((s) => {
        if (alive) setAiStatusData(s);
      })
      .catch(() => {
        if (alive) setAiStatusData(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Keep the ProseMirror editable flag in sync with the user's access.
  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // View > Full screen — the browser's own fullscreen on the editor shell.
  const shellRef = useRef<HTMLDivElement>(null);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void shellRef.current?.requestFullscreen();
    }
  }, []);
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // The two menu shortcuts the Help list promises: Ctrl+H (find and
  // replace) and Ctrl+Shift+C (word count).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'h' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setFindOpen(true);
      }
      if (key === 'c' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setCountOpen(true);
      }
      // v6.35 — only two AI shortcuts remain: open the workbench and stop its
      // current step. Every task itself is chosen inside the workbench.
      if (e.altKey && editable) {
        if (key === 'g') {
          e.preventDefault();
          setAiWorkbenchOpen(true);
        } else if (key === 'x') {
          e.preventDefault();
          stopAgent();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editable, stopAgent]);

  const handleBack = () => {
    flushPendingSave();
    onBack();
  };

  // Version 6.6 — an upload became an editable document. The TipTap instance
  // existed before the conversion (the hook runs no matter what is on
  // screen), so load the converted text into it now and adopt it as the
  // baseline: the conversion itself must not fire an autosave.
  const handleConverted = (updated: FullDocument) => {
    onDocUpdated(updated);
    if (editor) {
      editor.commands.setContent(updated.content);
      baselineHtml.current = updated.content;
      latestHtml.current = updated.content;
      setWordCount(countWords(editor.getText()));
      setCharCount(editor.getText().length);
    }
  };

  const commitTitle = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === doc.title) return;
    try {
      const res = await patchDocument(user.id, doc.id, { title: next });
      toast.success('Document renamed', { description: `Now titled "${res.document.title}".` });
      onDocUpdated(res.document);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to rename document.');
      }
    }
  };

  // An upload that has not been converted shows its preview instead of the
  // writing surface. Once content exists (written doc or converted upload),
  // the editor takes over.
  const uploadPreview = Boolean(doc.fileName) && doc.content === '';

  // File > Move to… — every folder the firm has, flattened from the clients
  // the page already holds (client → matters → folders).
  const allFolders: LexFolder[] = clients.flatMap((c) => c.matters.flatMap((m) => m.folders));

  // v6.35 — the workbench's selection-aware tasks need to know whether the
  // advocate has actually highlighted something before they are offered.
  const agentSelectedText = editor && !editor.state.selection.empty
    ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n')
    : '';

  // Version 6.27 — whether the current answer has a live anchored target.
  // The plugin maps the range through edits; this only decides which buttons
  // the rail shows and what it labels them.
  const activeAnchor = editor ? AI_ANCHOR_KEY.getState(editor.state) : null;
  const hasAnchoredTarget = Boolean(activeAnchor && aiResult?.anchorText);

  // v6.38 — drag the divider to give either card more room. The rail is on the
  // right, so dragging left makes it wider. Keyboard users get the same control
  // with arrow keys; Home/End restore the two presets.
  const railResizeStart = useRef<{ x: number; width: number } | null>(null);
  const beginRailResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    railResizeStart.current = { x: event.clientX, width: railLayoutRef.current.width };
    event.currentTarget.setPointerCapture(event.pointerId);
    setRailResizing(true);
  }, []);
  const moveRailResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const start = railResizeStart.current;
    if (!start) return;
    // Update without saving on every pixel; the final width is persisted on
    // pointer-up. The ref keeps rapid drags from fighting React state.
    const width = clampRailWidth(start.width + (start.x - event.clientX), window.innerWidth);
    railLayoutRef.current = { ...railLayoutRef.current, width };
    setRailLayout(railLayoutRef.current);
  }, []);
  const finishRailResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const start = railResizeStart.current;
    if (!start) return;
    const width = clampRailWidth(start.width + (start.x - event.clientX), window.innerWidth);
    railResizeStart.current = null;
    setRailResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    updateRailLayout({ width });
  }, [updateRailLayout]);
  const nudgeRailWidth = useCallback((amount: number) => {
    updateRailLayout({ width: clampRailWidth(railLayoutRef.current.width + amount, window.innerWidth) });
  }, [updateRailLayout]);
  const onRailResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); nudgeRailWidth(24); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); nudgeRailWidth(-24); }
    else if (event.key === 'Home') { event.preventDefault(); updateRailLayout({ width: RAIL_DEFAULT_WIDTH }); }
    else if (event.key === 'End') { event.preventDefault(); updateRailLayout({ width: RAIL_WIDE_WIDTH }); }
  }, [nudgeRailWidth, updateRailLayout]);

  // Version 6.25 — the rail is four independent, collapsed-by-default
  // sections. People still shows only the DOCUMENT's audience; Delete still
  // reads red because it is destructive. The AI pane sits BELOW them so the
  // answer can be read against the TipTap page on the left. Both render sites
  // below (wide sidebar and narrow stacked layout) share this one element.
  const rail = (
    <div className="space-y-2">
      <RailSection title="Access" icon={<ShieldCheck className="h-4 w-4 text-primary" />} open={accessOpen} onOpenChange={setAccessOpen}>
        <AccessSummary role={user.role} isConfidential={doc.isConfidential} />
      </RailSection>
      <RailSection title="People" icon={<Users className="h-4 w-4 text-primary" />} open={peopleOpen} onOpenChange={setPeopleOpen}>
        <DocumentPeoplePanel currentUser={user} docId={doc.id} users={users} />
      </RailSection>
      <RailSection
        title="Delete"
        icon={<Trash2 className="h-4 w-4" />}
        open={deleteOpenSection}
        onOpenChange={setDeleteOpenSection}
        destructive
      >
        <Card className="border-destructive/30">
          <CardContent className="p-4">
            <h3 className="text-sm font-semibold">Delete document</h3>
            <p className="mt-0.5 mb-3 text-xs text-muted-foreground">
              {canDeleteDocument(user.role)
                ? 'You can delete this document. The deletion is recorded in the audit log.'
                : 'Only managers and owners can delete documents.'}
            </p>
            {canDeleteDocument(user.role) ? (
              <DeleteDocumentDialog
                userId={user.id}
                role={user.role}
                docId={doc.id}
                docTitle={doc.title}
                onDeleted={onDeleted}
                variant="full"
              />
            ) : (
              <Button variant="outline" disabled className="w-full gap-2">
                <Lock className="h-4 w-4" />
                Delete document
              </Button>
            )}
          </CardContent>
        </Card>
      </RailSection>
      <RailSection
        title="Accepted facts"
        icon={<Tags className="h-4 w-4 text-primary" />}
        open={factsOpen}
        onOpenChange={setFactsOpen}
      >
        <MatterFactRegister
          userId={user.id}
          matterId={doc.matter.id}
          refreshSignal={factRegisterRefresh}
          onOpenCitation={openCitation}
          onChanged={() => setFactRegisterRefresh((n) => n + 1)}
          canRemove={editable}
        />
      </RailSection>
      <AiRailPanel
        result={aiResult}
        open={aiOpen}
        onOpenChange={setAiOpen}
        canInsert={editable && Boolean(doc.content)}
        wide={aiWide}
        onToggleWide={toggleRailWide}
        user={user}
        doc={doc}
        onInsert={insertAi}
        onReplace={replaceAi}
        onInsertAfterAnchor={insertAiAfterAnchor}
        onReplaceAtAnchor={replaceAiAtAnchor}
        hasAnchoredTarget={hasAnchoredTarget}
        anchorText={aiResult?.anchorText ?? ''}
        onDiscard={discardAi}
        pendingAi={pendingAi}
        pendingChars={pendingAiChars}
        onApprove={approveAi}
        onReject={rejectAi}
        onOpenCitation={openCitation}
        onStop={stopAgent}
        factRegisterRefresh={factRegisterRefresh}
        onFactsChanged={() => setFactRegisterRefresh((n) => n + 1)}
        onOpenWorkbench={() => setAiWorkbenchOpen(true)}
      />
    </div>
  );

  return (
    <div className="space-y-4" ref={shellRef}>
      {/* Breadcrumb row — hidden in focus mode and never printed */}
      {!focusMode && (
        <div className="flex items-center gap-2 print:hidden">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleBack} aria-label="Back to drive">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <span className="truncate">{doc.matter.client.name}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{doc.matter.name}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-medium text-foreground">{doc.title}</span>
          </nav>
          {doc.isConfidential && (
            <Badge className="ml-auto hidden gap-1 border-amber-300 bg-amber-100 text-amber-800 hover:bg-amber-100 sm:inline-flex">
              <Lock className="h-3 w-3" /> Confidential
            </Badge>
          )}
        </div>
      )}

      <div className={`flex flex-col gap-6 ${showRail && !focusMode ? 'xl:flex-row' : ''}`}>
        {/* Main editor column */}
        <div className="min-w-0 flex-1 space-y-3">
          {/* Title row */}
          <div className="flex items-center gap-2 print:hidden">
            {editingTitle ? (
              <>
                <Input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitTitle();
                    if (e.key === 'Escape') setEditingTitle(false);
                  }}
                  aria-label="Document title"
                  className="h-10 text-lg font-semibold"
                />
                <Button size="icon" className="h-9 w-9" onClick={() => void commitTitle()} aria-label="Save title">
                  <Check className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="outline" className="h-9 w-9" onClick={() => setEditingTitle(false)} aria-label="Cancel rename">
                  <X className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <>
                <h1 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">{doc.title}</h1>
                {editable && (
                  <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => setEditingTitle(true)} aria-label="Rename document">
                    <Pencil className="h-4 w-4" />
                  </Button>
                )}
                <RoleBadge role={user.role} className="shrink-0" />
              </>
            )}
          </div>

          {uploadPreview ? (
            /* ── UPLOAD PREVIEW — the document opens inside the editor ── */
            <UploadedFileView user={user} doc={doc} onConverted={handleConverted} />
          ) : (
            <>
              {/* Converted uploads keep their story visible */}
              {doc.fileName && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 print:hidden">
                  <span>
                    Converted from the uploaded file <span className="font-semibold">{doc.fileName}</span> — the original is preserved and still downloads exactly as the client sent it.
                  </span>
                  <a href={`/api/documents/${doc.id}/file`} download={doc.fileName ?? undefined} className="font-medium underline underline-offset-2">
                    Download original
                  </a>
                </div>
              )}

              {!editable && <ReadOnlyBanner isConfidential={doc.isConfidential} />}

              {/* Menu bar + save status */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <EditorMenuBar
                  user={user}
                  doc={doc}
                  editor={editor}
                  wordCount={wordCount}
                  charCount={charCount}
                  showRail={showRail}
                  onToggleRail={setShowRail}
                  focusMode={focusMode}
                  onToggleFocusMode={setFocusMode}
                  isFullscreen={isFullscreen}
                  onToggleFullscreen={toggleFullscreen}
                  showFooter={showFooter}
                  onToggleFooter={setShowFooter}
                  pageSetup={pageSetup}
                  onPageSetupChange={applyPageSetup}
                  findOpen={findOpen}
                  onFindReplaceOpen={setFindOpen}
                  countOpen={countOpen}
                  onCountOpen={setCountOpen}
                  onRenameRequest={() => editable && setEditingTitle(true)}
                  onNewDocumentRequest={() => setNewOpen(true)}
                  onDeleteRequest={() => setDeleteOpen(true)}
                  onMoveRequest={() => setMoveOpen(true)}
                  onAddToCalendarRequest={() => setCalendarOpen(true)}
                  onOpenDocument={onOpenDocument}
                  onBackToDrive={handleBack}
                  onStopAi={stopAgent}
                  aiBusy={aiBusy || agentRunning}
                  aiStatusData={aiStatusData}
                  hasAiResult={Boolean(aiResult && !aiResult.loading && !aiResult.error && aiResult.text)}
                  pendingAi={pendingAi}
                  onOpenWorkbench={() => setAiWorkbenchOpen(true)}
                  onOpenAcceptedFacts={() => {
                    setFactsOpen(true);
                    setShowRail(true);
                    setMobileRailOpen(true);
                    setFocusMode(false);
                  }}
                  onInsertLast={() => {
                    if (!aiResult?.text) return;
                    insertAi(aiResult.text);
                    setAiOpen(true);
                    setMobileRailOpen(true);
                    setShowRail(true);
                    setFocusMode(false);
                  }}
                  onReviewPending={reviewPendingAi}
                  confidentialAiEnabled={confidentialAiEnabled}
                  onToggleConfidentialAi={(enabled) => void toggleConfidentialAi(enabled)}
                  confidentialAiBusy={confidentialAiBusy}
                />
                <div className="flex items-center gap-2">
                  {focusMode && (
                    <Button variant="ghost" size="sm" className="gap-2 print:hidden" onClick={() => setFocusMode(false)}>
                      <Minimize2 className="h-4 w-4" />
                      Exit focus mode
                    </Button>
                  )}
                  <StatusChip state={saveState} />
                </div>
              </div>

              {/* Toolbar */}
              <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1.5 print:hidden">
                <ToolbarButton
                  label="Undo"
                  disabled={!editable || !editor?.can().undo()}
                  onPressed={() => editor?.chain().focus().undo().run()}
                >
                  <Undo2 className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton
                  label="Redo"
                  disabled={!editable || !editor?.can().redo()}
                  onPressed={() => editor?.chain().focus().redo().run()}
                >
                  <Redo2 className="h-4 w-4" />
                </ToolbarButton>

                <Separator orientation="vertical" className="mx-1 h-6" />

                <ToolbarButton label="Bold" pressed={editor?.isActive('bold')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleBold().run()}>
                  <Bold className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Italic" pressed={editor?.isActive('italic')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleItalic().run()}>
                  <Italic className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Underline" pressed={editor?.isActive('underline')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleUnderline().run()}>
                  <Underline className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Strikethrough" pressed={editor?.isActive('strike')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleStrike().run()}>
                  <Strikethrough className="h-4 w-4" />
                </ToolbarButton>

                <Separator orientation="vertical" className="mx-1 h-6" />

                <ToolbarButton label="Heading 2" pressed={editor?.isActive('heading', { level: 2 })} disabled={!editable} onPressed={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>
                  <Heading2 className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Heading 3" pressed={editor?.isActive('heading', { level: 3 })} disabled={!editable} onPressed={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}>
                  <Heading3 className="h-4 w-4" />
                </ToolbarButton>

                <Separator orientation="vertical" className="mx-1 h-6" />

                <ToolbarButton label="Bullet list" pressed={editor?.isActive('bulletList')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleBulletList().run()}>
                  <List className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Ordered list" pressed={editor?.isActive('orderedList')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleOrderedList().run()}>
                  <ListOrdered className="h-4 w-4" />
                </ToolbarButton>

                <Separator orientation="vertical" className="mx-1 h-6" />

                <ToolbarButton label="Blockquote" pressed={editor?.isActive('blockquote')} disabled={!editable} onPressed={() => editor?.chain().focus().toggleBlockquote().run()}>
                  <TextQuote className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Horizontal rule" disabled={!editable} onPressed={() => editor?.chain().focus().setHorizontalRule().run()}>
                  <Minus className="h-4 w-4" />
                </ToolbarButton>

                <Separator orientation="vertical" className="mx-1 h-6" />

                <ToolbarButton label="Align left" pressed={editor?.isActive({ textAlign: 'left' }) ?? true} disabled={!editable} onPressed={() => editor?.chain().focus().setTextAlign('left').run()}>
                  <AlignLeft className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Align center" pressed={editor?.isActive({ textAlign: 'center' })} disabled={!editable} onPressed={() => editor?.chain().focus().setTextAlign('center').run()}>
                  <AlignCenter className="h-4 w-4" />
                </ToolbarButton>
                <ToolbarButton label="Align right" pressed={editor?.isActive({ textAlign: 'right' })} disabled={!editable} onPressed={() => editor?.chain().focus().setTextAlign('right').run()}>
                  <AlignRight className="h-4 w-4" />
                </ToolbarButton>
              </div>

              {/* Table controls — appear only while the caret is inside a
                  table, exactly the honest version of Word's Table Tools
                  tab. Every button maps to one TipTap table command. */}
              {editor?.isActive('table') && editable && (
                <div className="flex flex-wrap items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/60 p-1.5 print:hidden">
                  <span className="px-2 text-xs font-semibold text-emerald-900">Table</span>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().addRowBefore().run()}>
                    Row above
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().addRowAfter().run()}>
                    Row below
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().deleteRow().run()}>
                    Delete row
                  </Button>
                  <Separator orientation="vertical" className="mx-1 h-6" />
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().addColumnBefore().run()}>
                    Column left
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().addColumnAfter().run()}>
                    Column right
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().deleteColumn().run()}>
                    Delete column
                  </Button>
                  <Separator orientation="vertical" className="mx-1 h-6" />
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
                    Header row
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().toggleHeaderColumn().run()}>
                    Header column
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => editor.chain().focus().mergeOrSplit().run()}>
                    Merge / split
                  </Button>
                  <Separator orientation="vertical" className="mx-1 h-6" />
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => editor.chain().focus().deleteTable().run()}>
                    Delete table
                  </Button>
                </div>
              )}

              {/* The page on the canvas — File > Page setup drives its width
                  and padding, and the same answers go into the @page rule
                  the browser print dialog obeys. */}
              <style
                dangerouslySetInnerHTML={{
                  __html: `@media print { @page { size: ${pageSetup.paper} ${pageSetup.orientation}; margin: ${printMargin(pageSetup)}; } }`,
                }}
              />
              <div className="rounded-xl bg-muted/60 p-3 sm:p-6 print:rounded-none print:bg-white print:p-0">
                <Card
                  className="mx-auto w-full overflow-hidden p-0 shadow-sm print:max-w-none print:border-0 print:shadow-none"
                  style={{ maxWidth: pageWidthPx(pageSetup) }}
                >
                  <div style={{ padding: pagePaddingPx(pageSetup) }}>
                    <h2 className="hidden text-2xl font-semibold tracking-tight print:block">{doc.title}</h2>
                    <EditorContent editor={editor} />
                  </div>
                </Card>
              </div>
            </>
          )}

          {/* Status footer — the View menu can hide it */}
          {showFooter && (
            <div className="flex items-center justify-between text-xs text-muted-foreground print:hidden">
              <span>
                {uploadPreview
                  ? `${doc.fileName}${fileSizeLabel(doc.fileSize) ? ` — ${fileSizeLabel(doc.fileSize)}` : ''} · preview inside LexDrive`
                  : `${wordCount} ${wordCount === 1 ? 'word' : 'words'} · ${charCount} ${charCount === 1 ? 'character' : 'characters'}`}
              </span>
              <span>Last updated {new Date(doc.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          )}

          {/* Rail below xl — hidden when the View menu says so */}
          {showRail && !focusMode && (
            <Collapsible className="xl:hidden print:hidden" open={mobileRailOpen} onOpenChange={setMobileRailOpen}>
              <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-lg border bg-card px-4 py-3 text-sm font-medium">
                <span className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-primary" />
                  Access, people, facts and AI assistant
                </span>
                <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-4">{rail}</CollapsibleContent>
            </Collapsible>
          )}
        </div>

        {/* Rail on xl — v6.38: drag (or arrow-key) the divider to resize. */}
        {showRail && !focusMode && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize AI panel"
              aria-valuemin={RAIL_MIN_WIDTH}
              aria-valuemax={RAIL_MAX_WIDTH}
              aria-valuenow={railLayout.width}
              tabIndex={0}
              title="Drag to resize · double-click to reset · arrow keys also work"
              className="hidden w-2 shrink-0 cursor-col-resize items-center justify-center self-stretch xl:flex print:hidden"
              onPointerDown={beginRailResize}
              onPointerMove={moveRailResize}
              onPointerUp={finishRailResize}
              onPointerCancel={finishRailResize}
              onDoubleClick={() => updateRailLayout({ width: RAIL_DEFAULT_WIDTH })}
              onKeyDown={onRailResizeKeyDown}
            >
              <span
                className={`h-16 w-1 rounded-full transition-colors ${railResizing ? 'bg-violet-600' : 'bg-border hover:bg-violet-400 focus-visible:bg-violet-500'}`}
              />
            </div>
            <aside
              className={`hidden shrink-0 xl:block print:hidden ${railResizing ? 'select-none' : ''}`}
              style={{ width: railLayout.width }}
            >
              {/* Sticky column; the max-height stays only as a safety net for a
                  very long People list — with tabs the usual panes fit. */}
              <div className="sticky top-[76px] flex max-h-[calc(100vh-96px)] flex-col overflow-y-auto mmg-scroll pr-1 pb-4">
                {rail}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* File-menu wiring: New document lands right here in this matter/folder. */}
      <NewDocumentDialog
        user={user}
        clients={clients}
        lockedClientId={doc.matter.client.id}
        lockedMatterId={doc.matter.id}
        lockedFolderId={doc.folderId}
        locationLabel={`${doc.matter.client.name} / ${doc.matter.name}`}
        onCreated={(created) => {
          setNewOpen(false);
          onOpenDocument(created.id);
        }}
        open={newOpen}
        onOpenChange={setNewOpen}
      />
      {/* v6.35 — the workbench is the only AI task launcher. Brief input and
          selection-aware tasks live inside it now. */}
      <AiWorkbenchDialog
        key={`workbench-${agentPlanVersion}`}
        open={aiWorkbenchOpen}
        onOpenChange={setAiWorkbenchOpen}
        configured={Boolean(aiStatusData?.configured)}
        context={{
          clientName: doc.matter.client.name,
          matterName: doc.matter.name,
          documentTitle: doc.title,
          reference: doc.matter.reference,
        }}
        plan={agentPlan}
        running={agentRunning}
        statuses={agentStatuses}
        summaries={agentSummaries}
        selectedText={agentSelectedText}
        onBuild={(goal) => {
          newAgentGoal();
          setAgentPlan(buildAgentPlan(goal, doc.id));
        }}
        onQuickBuild={(tool, prompt, options) => buildQuickPlan(tool, prompt, options)}
        onRun={(ids) => void runAgent(ids)}
        onStop={stopAgent}
        onOpenResult={openAgentResult}
        onNewGoal={newAgentGoal}
        onRemoveStep={removeAgentStepById}
        onMoveStep={moveAgentStepById}
      />
      {/* File > Delete shares the rail's dialog rules; controlled here so the
          menu item and the rail button stay two doors into the same room. */}
      <DeleteDocumentDialog
        userId={user.id}
        role={user.role}
        docId={doc.id}
        docTitle={doc.title}
        onDeleted={onDeleted}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
      />
      {/* File > Move to… — the same dialog the Drive's row menu uses. */}
      <MoveDocumentDialog
        user={user}
        doc={doc}
        clientName={doc.matter.client.name}
        folders={allFolders}
        onMoved={(updated) => {
          setMoveOpen(false);
          onDocUpdated(updated);
        }}
        open={moveOpen}
        onOpenChange={setMoveOpen}
      />
      {/* File > Add date to calendar… — same door as the Drive's row menu. */}
      <AddToCalendarDialog
        userId={user.id}
        target={{
          kind: 'document',
          id: doc.id,
          name: doc.title,
          contextLabel: `${doc.matter.client.name} · ${doc.matter.reference}`,
        }}
        variant="controlled"
        open={calendarOpen}
        onOpenChange={setCalendarOpen}
        onAdded={() => toast.success('Date added to the firm calendar.')}
      />
      {/* v6.35 — every provider call now starts in the workbench dialog above;
          this rail only displays and gates the proposal that came back. */}
    </div>
  );
}
