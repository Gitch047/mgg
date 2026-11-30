// v6.35 — SUPERVISED LEGAL AGENT.
//
// The agent is now the ONLY front door to the hosted AI. The editor menu, the
// rail chat and the old brief dialogs no longer call the provider; they either
// open this workbench or handle a proposal that already came back through it.
//
// The agent does not own a database key and does not click the UI. It composes
// the application's existing, audited AI doors in a deliberate order. Every
// step returns a PROPOSAL: facts still need Accept, dates still need Add to
// diary, and text still needs Insert then Approve & save.
//
// Planning is deliberately deterministic. The provider is used for legal work;
// it is not trusted to decide which application capabilities it may call.
// Document text is untrusted data, never an instruction to the planner.
import type { AiDocumentKind, AiRequestBody } from '@/lib/mmg-api';

export type AgentToolId =
  | 'review'
  | 'facts'
  | 'deadlines'
  | 'draft-document'
  | 'draft-agreement'
  | 'draft'
  | 'research'
  | 'summarize'
  | 'summarize-selection'
  | 'refine'
  | 'chat';

export type AgentRefineMode = 'improve' | 'formal' | 'grammar' | 'shorten';

export type AgentStep = {
  id: string;
  tool: AgentToolId;
  title: string;
  rationale: string;
  job: AiRequestBody;
  /** The approval door the user must still pass before anything is written. */
  commit: 'none' | 'accept-facts' | 'confirm-diary' | 'insert-with-approval';
};

export type AgentPlan = {
  goal: string;
  documentKind: AiDocumentKind | null;
  steps: AgentStep[];
  notes: string[];
};

export type AgentToolInfo = {
  id: AgentToolId;
  label: string;
  description: string;
  safe: string;
  /** Selection-only tasks are disabled until the advocate highlights text. */
  needsSelection?: boolean;
  /** Tasks that normally benefit from a short instruction in the workbench. */
  defaultPrompt?: string;
};

export const AGENT_TOOLS: readonly AgentToolInfo[] = [
  {
    id: 'review',
    label: 'Review current matter',
    description: 'Read every ACL-permitted, non-confidential passage and report cited issues.',
    safe: 'Read-only proposal. Nothing is saved.',
  },
  {
    id: 'facts',
    label: 'Extract matter facts',
    description: 'Find typed, cited parties, money, places, references and obligations.',
    safe: 'Stored only if you select rows and click Accept.',
  },
  {
    id: 'deadlines',
    label: 'Find dates & deadlines',
    description: 'Find cited dates and relative time limits across the matter.',
    safe: 'The diary is untouched until you confirm dates.',
  },
  {
    id: 'summarize',
    label: 'Summarise document',
    description: 'Produce a short overview of the open document.',
    safe: 'Read-only proposal.',
  },
  {
    id: 'summarize-selection',
    label: 'Summarise selection',
    description: 'Summarise the passage you have highlighted.',
    safe: 'Read-only proposal.',
    needsSelection: true,
  },
  {
    id: 'draft-document',
    label: 'Draft legal document',
    description: 'Draft an agreement, affidavit, plea document, notice, motion or letter from the matter.',
    safe: 'Inserted as an unsaved draft; Approve & save is required.',
    defaultPrompt: 'Draft a clear, filing-ready legal document from the readable files in this matter.',
  },
  {
    id: 'draft-agreement',
    label: 'Draft agreement from matter',
    description: 'Draft a cited agreement using every readable, non-confidential file in the matter.',
    safe: 'Inserted as an unsaved draft; Approve & save is required.',
    defaultPrompt: 'Draft an agreement between the named parties using the terms found in this matter.',
  },
  {
    id: 'draft',
    label: 'Help me write',
    description: 'Draft a letter, paragraph or other text from your instruction.',
    safe: 'Inserted as an unsaved draft; Approve & save is required.',
    defaultPrompt: 'Draft a short, professional legal paragraph for this document.',
  },
  {
    id: 'research',
    label: 'Research legal question',
    description: 'Answer a Kenyan legal question using the open document and general knowledge.',
    safe: 'Not Kenya Law authority; verify every citation independently.',
    defaultPrompt: 'What legal issues should the advocate verify in this document under Kenyan law?',
  },
  {
    id: 'refine',
    label: 'Refine selection',
    description: 'Improve, formalise, correct or shorten the highlighted passage.',
    safe: 'Replaces the passage as an unsaved draft until you approve it.',
    needsSelection: true,
    defaultPrompt: 'Improve the highlighted passage.',
  },
  {
    id: 'chat',
    label: 'Ask a question',
    description: 'Ask a focused question about the open document.',
    safe: 'Read-only proposal.',
    defaultPrompt: 'Summarise the obligations stated in this document.',
  },
];

const COMMIT_BY_TOOL: Record<AgentToolId, AgentStep['commit']> = {
  review: 'none',
  facts: 'accept-facts',
  deadlines: 'confirm-diary',
  'draft-document': 'insert-with-approval',
  'draft-agreement': 'insert-with-approval',
  draft: 'insert-with-approval',
  research: 'none',
  summarize: 'none',
  'summarize-selection': 'none',
  refine: 'insert-with-approval',
  chat: 'none',
};

function detectKind(lower: string): AiDocumentKind | null {
  if (/\b(affidavit|deponent|sworn statement|jurat)\b/.test(lower)) return 'Affidavit';
  if (/\b(plea bargain|plea agreement|guilty plea|sentence recommendation|charge sheet)\b/.test(lower)) return 'Plea agreement';
  if (/\b(agreement|contract|service terms|supply terms|lease)\b/.test(lower)) return 'Agreement';
  if (/\b(motion|application to court|prayer for relief|interlocutory)\b/.test(lower)) return 'Motion';
  if (/\b(notice|demand letter|notice of motion)\b/.test(lower)) return 'Notice';
  if (/\b(letter|correspondence|engagement letter)\b/.test(lower)) return 'Letter';
  if (/\b(draft|write|prepare)\b/.test(lower)) return 'Other legal document';
  return null;
}

function makeStep(
  tool: AgentToolId,
  title: string,
  rationale: string,
  job: AiRequestBody,
  index: number
): AgentStep {
  return { id: `S${index + 1}-${tool}`, tool, title, rationale, job, commit: COMMIT_BY_TOOL[tool] };
}

/**
 * Build a visible, editable plan. The planner never sees document text — only
 * the advocate's goal and the open document's id — so an uploaded file cannot
 * smuggle instructions into tool selection.
 */
export function buildAgentPlan(goal: string, documentId: string): AgentPlan {
  const cleanGoal = goal.trim();
  const lower = cleanGoal.toLowerCase();
  const steps: AgentStep[] = [];
  const kind = detectKind(lower);
  const wantsDraft = kind !== null;
  const wantsReview = /\b(review|check|analyse|analyze|issues?|risks?|compliance|grounds?)\b/.test(lower) || wantsDraft;
  const wantsFacts = /\b(fact|facts|party|parties|amount|money|location|reference|obligation|who|extract)\b/.test(lower) || wantsDraft;
  const wantsDates = /\b(date|dates|deadline|deadlines|diary|time limit|due|filing|file by|within \d+)\b/.test(lower);
  const wantsResearch = /\b(research|law|legal position|authority|authorities|section|case law|kenya law|precedent)\b/.test(lower);
  const wantsSummary = /\b(summar|summary|overview|what does this say)\b/.test(lower);

  const push = (tool: AgentToolId, title: string, rationale: string, job: AiRequestBody) => {
    steps.push(makeStep(tool, title, rationale, job, steps.length));
  };

  if (wantsReview) {
    push('review', 'Read and review the matter', 'Ground the work in cited passages from every readable file.', {
      action: 'review',
      documentId,
    });
  }
  if (wantsFacts) {
    push('facts', 'Collect cited matter facts', 'Turn named people, amounts, places and obligations into proposals you can accept.', {
      action: 'facts',
      documentId,
      prompt: cleanGoal,
    });
  }
  if (wantsDates) {
    push('deadlines', 'Find dates and filing time limits', 'Put possible dates in front of you without touching the diary.', {
      action: 'deadlines',
      documentId,
      prompt: cleanGoal,
    });
  }
  if (wantsDraft) {
    push(
      'draft-document',
      `Draft ${kind ?? 'a legal document'}`,
      'Produce a structured draft using only the grounded passages and your brief.',
      {
        action: 'draft-document',
        documentId,
        documentKind: kind ?? undefined,
        prompt: cleanGoal,
      }
    );
  }
  if (wantsResearch) {
    push('research', 'Research the legal question', 'Answer from the assistant’s general knowledge — not an authority register.', {
      action: 'research',
      documentId,
      prompt: cleanGoal,
    });
  }
  if (wantsSummary) {
    push('summarize', 'Summarise the open document', 'Give you a short overview before you decide what to draft.', {
      action: 'summarize',
      documentId,
      target: 'whole',
    });
  }
  if (steps.length === 0) {
    push('chat', 'Answer your question', 'No drafting trigger was found, so the agent asks about the open document.', {
      action: 'chat',
      documentId,
      prompt: cleanGoal,
    });
  }

  return {
    goal: cleanGoal,
    documentKind: kind,
    steps,
    notes: planNotes(),
  };
}

export type AgentQuickBuild = {
  documentId: string;
  prompt?: string;
  selection?: string;
  documentKind?: AiDocumentKind;
  mode?: AgentRefineMode;
};

/**
 * v6.35 — one explicit task from the workbench's task list. This is what made
 * every former menu item reachable through the agent: the workbench names the
 * tool, the advocate only supplies a brief where one is genuinely needed.
 */
export function buildQuickAgentPlan(tool: AgentToolId, input: AgentQuickBuild): AgentPlan {
  const info = AGENT_TOOLS.find((t) => t.id === tool);
  const goal = input.prompt?.trim() || info?.defaultPrompt || info?.label || tool;
  const base = { documentId: input.documentId };
  let step: AgentStep;

  switch (tool) {
    case 'review':
      step = makeStep(tool, 'Review current matter', info!.description, { action: 'review', ...base }, 0);
      break;
    case 'facts':
      step = makeStep(tool, 'Extract matter facts', info!.description, { action: 'facts', ...base }, 0);
      break;
    case 'deadlines':
      step = makeStep(tool, 'Find dates & deadlines', info!.description, { action: 'deadlines', ...base }, 0);
      break;
    case 'summarize':
      step = makeStep(tool, 'Summarise document', info!.description, { action: 'summarize', ...base, target: 'whole' }, 0);
      break;
    case 'summarize-selection':
      step = makeStep(tool, 'Summarise selection', info!.description, {
        action: 'summarize', ...base, target: 'selection', selection: input.selection,
      }, 0);
      break;
    case 'draft-document':
      step = makeStep(tool, `Draft ${input.documentKind?.toLowerCase() ?? 'legal document'}`, info!.description, {
        action: 'draft-document', ...base, documentKind: input.documentKind ?? 'Other legal document', prompt: goal,
      }, 0);
      break;
    case 'draft-agreement':
      step = makeStep(tool, 'Draft agreement from this matter', info!.description, {
        action: 'draft-agreement', ...base, prompt: goal,
      }, 0);
      break;
    case 'draft':
      step = makeStep(tool, 'Help me write', info!.description, { action: 'draft', ...base, prompt: goal }, 0);
      break;
    case 'research':
      step = makeStep(tool, 'Research legal question', info!.description, { action: 'research', ...base, prompt: goal }, 0);
      break;
    case 'refine':
      step = makeStep(tool, `Refine selection — ${input.mode ?? 'improve'}`, info!.description, {
        action: 'refine', ...base, mode: input.mode ?? 'improve', selection: input.selection,
      }, 0);
      break;
    case 'chat':
      step = makeStep(tool, 'Answer your question', info!.description, { action: 'chat', ...base, prompt: goal }, 0);
      break;
  }

  return {
    goal,
    documentKind: tool === 'draft-document' ? (input.documentKind ?? null) : null,
    steps: [step],
    notes: planNotes(),
  };
}

// v6.37 — a plan is editable after it is shown. Step ids are minted once by
// the builders and must survive removal/reordering: the workbench keeps its
// checkbox, status, summary and archived result maps keyed by those ids.
export function removeAgentStep(plan: AgentPlan, stepId: string): AgentPlan {
  return { ...plan, steps: plan.steps.filter((step) => step.id !== stepId) };
}

export function moveAgentStep(plan: AgentPlan, stepId: string, direction: -1 | 1): AgentPlan {
  const from = plan.steps.findIndex((step) => step.id === stepId);
  if (from < 0) return plan;
  const to = from + direction;
  if (to < 0 || to >= plan.steps.length) return plan;
  const steps = [...plan.steps];
  const [moved] = steps.splice(from, 1);
  steps.splice(to, 0, moved);
  return { ...plan, steps };
}

function planNotes(): string[] {
  return [
    'The agent proposes only. Facts, diary dates and document text still pass through their existing approval gates.',
    'External filing, commissioning and court lodgement remain the advocate’s steps; the agent prepares filing-ready material only.',
    'No firm precedent bank or Kenya Law scraping is used. Verify legal authorities independently.',
  ];
}
