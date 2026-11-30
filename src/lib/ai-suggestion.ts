// The AI-suggestion highlighter — Version 6.8, approval gate added in 6.26.
//
// When the assistant's text lands in the page, the writer must SEE that these
// words came from AI and must APPROVE them before they become real content:
//
//   • inserted text is marked PENDING. Autosave is suppressed while pending,
//     so closing the tab cannot silently save words nobody approved;
//   • the amber wash and the "Approve / Reject" chip are ProseMirror
//     DECORATIONS, not content — nothing AI-flavoured prints or ships;
//   • Approve clears the pending mark. The normal autosave then runs;
//   • Reject restores the exact previous words in ONE transaction — for a
//     Replace, the original selection is snapshotted before the swap.
//
// The extension is a factory now so EditorView can receive approve/reject and
// pending-change callbacks without turning this file into a React component.
import { Extension, getHTMLFromFragment } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

type AiSuggestionState = {
  range: { from: number; to: number } | null;
  original: string | null; // the HTML a Replace overwrote — Reject restores it
  pending: boolean; // true until the writer clicks Approve or Reject
};

export const AI_SUGGESTION_KEY = new PluginKey<AiSuggestionState>('aiSuggestion');

const EMPTY_STATE: AiSuggestionState = { range: null, original: null, pending: false };

// A tiny external-store event bus. The decoration chip lives inside TipTap's
// ProseMirror view, outside React's render tree; publishing an event lets the
// editor subscribe in an effect and run its approval handlers without any
// setState call in an effect body or any ref access during render.
export type AiChipAction = 'approve' | 'reject';
type AiChipListener = (action: AiChipAction) => void;
const aiChipListeners = new Set<AiChipListener>();

export function subscribeAiChip(listener: AiChipListener): () => void {
  aiChipListeners.add(listener);
  return () => aiChipListeners.delete(listener);
}

function publishAiChip(action: AiChipAction) {
  aiChipListeners.forEach((listener) => listener(action));
}

export type AiSuggestionCallbacks = {
  onPendingChange?: (pending: boolean) => void;
  onApprove?: () => void;
  onReject?: () => void;
};

export function createAiSuggestionExtension(callbacks: AiSuggestionCallbacks = {}) {
  const notifyPending = (next: boolean, previous: boolean) => {
    if (next === previous || !callbacks.onPendingChange) return;
    queueMicrotask(() => callbacks.onPendingChange?.(next));
  };

  return Extension.create({
    name: 'aiSuggestion',

    addCommands() {
      return {
        // Called in the same chain as the insert: tr.selection is already the
        // POST-insert cursor, so the marked range is exact with no measuring.
        markAiSuggestion:
          (originalFrom: number, original: string | null) =>
          ({ tr }) => {
            const to = tr.selection.from;
            const from = Math.min(originalFrom, to);
            if (to <= from) return true; // nothing visible landed — nothing to mark
            tr.setMeta(AI_SUGGESTION_KEY, {
              type: 'set',
              range: { from, to },
              original: original ?? null,
            });
            return true;
          },
        // Clearing the mark is the APPROVE act: the words stay, the pending
        // flag drops, and the view's normal autosave takes over from here.
        approveAiSuggestion:
          () =>
          ({ tr }) => {
            tr.setMeta(AI_SUGGESTION_KEY, { type: 'approve' });
            return true;
          },
        // Reject restores the snapshot (or deletes a plain insert) in the same
        // chained transaction, then clears the decoration.
        rejectAiSuggestion:
          () =>
          ({ state, commands }) => {
            const value = AI_SUGGESTION_KEY.getState(state);
            if (!value?.range) return true;
            if (value.original) commands.insertContentAt(value.range, value.original);
            else commands.deleteRange(value.range);
            commands.clearAiSuggestion();
            return true;
          },
        // Internal alias used by rejectAiSuggestion; also handy if another
        // extension ever needs to drop the highlight without a revert.
        clearAiSuggestion:
          () =>
          ({ tr }) => {
            tr.setMeta(AI_SUGGESTION_KEY, { type: 'approve' });
            return true;
          },
      };
    },

    addProseMirrorPlugins() {
      const buildChip = (): HTMLElement => {
        const chip = document.createElement('span');
        chip.className = 'mgg-ai-chip';
        chip.setAttribute('contenteditable', 'false');
        chip.innerHTML =
          '<span class="mgg-ai-chip-label">AI suggestion</span>' +
          '<button type="button" data-ai-act="approve">Approve</button>' +
          '<button type="button" data-ai-act="reject">Reject</button>';
        // Clicking the chip must not move the caret or steal focus from the page.
        chip.addEventListener('mousedown', (e) => e.preventDefault());
        chip.addEventListener('click', (e) => {
          const button = e.target instanceof HTMLElement ? e.target.closest('button') : null;
          if (!button) return;
          const act = button.getAttribute('data-ai-act');
          // The view owns the approval gate (autosave, audit receipt). Let its
          // callback run the command so both the chip and the menu share one
          // code path — never let a chip accept words without the save gate.
          if (act === 'approve') {
            queueMicrotask(() => {
              callbacks.onApprove?.();
              publishAiChip('approve');
            });
          } else if (act === 'reject') {
            queueMicrotask(() => {
              callbacks.onReject?.();
              publishAiChip('reject');
            });
          }
        });
        return chip;
      };

      return [
        new Plugin<AiSuggestionState>({
          key: AI_SUGGESTION_KEY,
          state: {
            init: () => EMPTY_STATE,
            apply(tr, value) {
              const meta = tr.getMeta(AI_SUGGESTION_KEY);
              if (meta) {
                if (meta.type === 'set') {
                  const next: AiSuggestionState = {
                    range: meta.range,
                    original: meta.original ?? null,
                    pending: true,
                  };
                  notifyPending(next.pending, value.pending);
                  return next;
                }
                notifyPending(false, value.pending);
                return EMPTY_STATE;
              }
              if (!value.range) return value;
              // The highlight follows the text: if the writer types before it,
              // the range moves with the doc; if they delete it entirely, the
              // indicator honestly disappears with the words it marked.
              const from = tr.mapping.map(value.range.from, -1);
              const to = tr.mapping.map(value.range.to, 1);
              if (from >= to) {
                notifyPending(false, value.pending);
                return EMPTY_STATE;
              }
              return { ...value, range: { from, to } };
            },
          },
          props: {
            decorations(state) {
              const value = AI_SUGGESTION_KEY.getState(state);
              if (!value?.range) return null;
              const className = value.pending ? 'mgg-ai-highlight mgg-ai-pending' : 'mgg-ai-highlight';
              return DecorationSet.create(state.doc, [
                Decoration.inline(value.range.from, value.range.to, {
                  class: className,
                  'data-ai-suggestion': value.pending ? 'pending' : 'true',
                }),
                Decoration.widget(value.range.to, buildChip(), {
                  key: 'ai-suggestion-chip',
                  side: 1,
                  ignoreSelection: true,
                }),
              ]);
            },
          },
        }),
      ];
    },
  });
}

// Tell TypeScript these commands exist, so `editor.commands.approveAiSuggestion()`
// type-checks like every built-in command.
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    aiSuggestion: {
      markAiSuggestion: (originalFrom: number, original: string | null) => ReturnType;
      approveAiSuggestion: () => ReturnType;
      rejectAiSuggestion: () => ReturnType;
      clearAiSuggestion: () => ReturnType;
    };
  }
}

// ── The two doors every AI word walks through ────────────────────────────────
// The rail, the chat pane and every menu action land text here, so the pending
// approval story behaves identically everywhere.

export function insertAiIntoEditor(editor: Editor, html: string): boolean {
  const from = editor.state.selection.from;
  return editor.chain().focus().insertContent(html).markAiSuggestion(from, null).run();
}

export function replaceAiSelection(editor: Editor, html: string): boolean {
  const { from, to, empty } = editor.state.selection;
  if (empty) return insertAiIntoEditor(editor, html);
  const original = getHTMLFromFragment(editor.state.doc.slice(from, to).content, editor.schema);
  return editor.chain().focus().insertContent(html).markAiSuggestion(from, original).run();
}

// ── Version 6.27 — anchored placement ───────────────────────────────────────
// The AI anchor plugin maps the original highlight through edits that happen
// while the provider is thinking. These helpers apply the answer to that saved
// range instead of the caret's position at click time.

export function insertAiAtPosition(editor: Editor, html: string, from: number): boolean {
  const size = editor.state.doc.content.size;
  const pos = Math.max(0, Math.min(from, size));
  return editor.chain().focus().insertContentAt(pos, html).markAiSuggestion(pos, null).run();
}

export function replaceAiRange(editor: Editor, html: string, from: number, to: number): boolean {
  const size = editor.state.doc.content.size;
  const start = Math.max(0, Math.min(from, size));
  const end = Math.max(start, Math.min(to, size));
  if (start === end) return insertAiAtPosition(editor, html, start);
  const original = getHTMLFromFragment(editor.state.doc.slice(start, end).content, editor.schema);
  return editor.chain().focus().insertContentAt({ from: start, to: end }, html).markAiSuggestion(start, original).run();
}
