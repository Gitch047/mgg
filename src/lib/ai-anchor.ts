// AI ANCHOR — Version 6.27.
//
// A job can take several seconds. If we only send the highlighted *text* to the
// provider, by the time the answer returns the writer may have clicked elsewhere:
// "Insert at cursor" then lands in the wrong paragraph. This extension keeps a
// ProseMirror decoration over the exact range the lawyer highlighted when the
// job started. Because the plugin maps its range through every transaction,
// the anchor follows the passage through edits made while the assistant works.
//
// The anchor is a VIEW concern only — a decoration, never saved HTML. It is a
// different colour from the pending AI suggestion so "what AI is working on"
// and "AI text waiting for approval" remain visually distinct.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export type AiAnchorState = { from: number; to: number; text: string } | null;

export const AI_ANCHOR_KEY = new PluginKey<AiAnchorState>('aiAnchor');

export function createAiAnchorExtension() {
  return Extension.create({
    name: 'aiAnchor',

    addCommands() {
      return {
        setAiAnchor:
          (from: number, to: number) =>
          ({ state, tr }) => {
            const size = state.doc.content.size;
            const start = Math.max(0, Math.min(from, size));
            const end = Math.max(start, Math.min(to, size));
            if (start === end) return false;
            tr.setMeta(AI_ANCHOR_KEY, {
              type: 'set',
              from: start,
              to: end,
              text: state.doc.textBetween(start, end, '\n'),
            });
            return true;
          },
        clearAiAnchor:
          () =>
          ({ tr }) => {
            tr.setMeta(AI_ANCHOR_KEY, { type: 'clear' });
            return true;
          },
      };
    },

    addProseMirrorPlugins() {
      return [
        new Plugin<AiAnchorState>({
          key: AI_ANCHOR_KEY,
          state: {
            init: () => null,
            apply(tr, value) {
              const meta = tr.getMeta(AI_ANCHOR_KEY);
              if (meta?.type === 'set') {
                return { from: meta.from as number, to: meta.to as number, text: meta.text as string };
              }
              if (meta?.type === 'clear') return null;
              if (!value) return value;
              const from = tr.mapping.map(value.from, -1);
              const to = tr.mapping.map(value.to, 1);
              if (from >= to) return null;
              return from === value.from && to === value.to ? value : { ...value, from, to };
            },
          },
          props: {
            decorations(state) {
              const anchor = AI_ANCHOR_KEY.getState(state);
              if (!anchor) return null;
              return DecorationSet.create(state.doc, [
                Decoration.inline(
                  anchor.from,
                  anchor.to,
                  { class: 'mgg-ai-anchor', 'data-ai-anchor': 'true' },
                  { inclusiveStart: false, inclusiveEnd: false }
                ),
              ]);
            },
          },
        }),
      ];
    },
  });
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    aiAnchor: {
      setAiAnchor: (from: number, to: number) => ReturnType;
      clearAiAnchor: () => ReturnType;
    };
  }
}
