// LexDrive editor extensions — Version 6.7.
//
// Three small pieces that give the editor its law-firm features, built as
// proper TipTap extensions so they behave exactly like the built-in ones
// (they save with the document, undo works, and the API guard sees them):
//
//   LineHeight  — the muscle behind Format > Line spacing (1.0 / 1.15 / 1.5 / 2.0).
//   DocHeader   — the letterhead strip at the very TOP of the document.
//   DocFooter   — the footer strip at the very BOTTOM of the document.
//
// The header/footer strips are ordinary content blocks, not a separate
// storage field. That is the honest browser model: a web page has no true
// "pages" while you write, so there is no hidden second header — what you
// see at the top IS the header, it prints exactly there, and it needs no
// database change. (True repeat-on-every-page headers need a pager, which
// no browser text editor has.)
import { Extension, Node, mergeAttributes } from '@tiptap/core';
import type { Editor } from '@tiptap/core';

// ── Line spacing ─────────────────────────────────────────────────────────────
// A GLOBAL attribute: it hangs off paragraph AND heading nodes, so a chosen
// spacing survives a switch between Normal text and a Heading.
export const LineHeight = Extension.create({
  name: 'lineHeight',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => element.style.lineHeight || null,
            renderHTML: (attributes) => {
              if (!attributes.lineHeight) return {};
              return { style: `line-height: ${attributes.lineHeight}` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLineHeight:
        (value: string) =>
        ({ editor, commands }) => {
          // updateAttributes targets the node of that type around the
          // selection — ask for the one the caret is actually inside.
          if (editor.isActive('heading')) {
            return commands.updateAttributes('heading', { lineHeight: value });
          }
          return commands.updateAttributes('paragraph', { lineHeight: value });
        },
      unsetLineHeight:
        () =>
        ({ editor, commands }) => {
          if (editor.isActive('heading')) {
            return commands.updateAttributes('heading', { lineHeight: null });
          }
          return commands.updateAttributes('paragraph', { lineHeight: null });
        },
    };
  },
});

// Tell TypeScript these commands exist, so `editor.commands.setLineHeight('1.5')`
// type-checks like every built-in command.
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    lineHeight: {
      setLineHeight: (value: string) => ReturnType;
      unsetLineHeight: () => ReturnType;
    };
  }
}

// ── Document header / footer strips ─────────────────────────────────────────
export const DocHeader = Node.create({
  name: 'docHeader',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-doc-header]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-doc-header': '', class: 'mmg-doc-header' }), 0];
  },
});

export const DocFooter = Node.create({
  name: 'docFooter',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-doc-footer]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-doc-footer': '', class: 'mmg-doc-footer' }), 0];
  },
});

// The four strip helpers the Insert > Header & footer submenu calls.
// Each returns false (and changes nothing) when the action makes no sense,
// so the menu can grey the item out with the same answer the editor gives.
export const hasDocHeader = (editor: Editor): boolean =>
  editor.state.doc.firstChild?.type.name === 'docHeader';

export const hasDocFooter = (editor: Editor): boolean =>
  editor.state.doc.lastChild?.type.name === 'docFooter';

export function insertDocHeader(editor: Editor, html: string): boolean {
  if (hasDocHeader(editor)) return false;
  return editor.chain().focus().insertContentAt(0, `<div data-doc-header>${html}</div>`).run();
}

export function insertDocFooter(editor: Editor, html: string): boolean {
  if (hasDocFooter(editor)) return false;
  const end = editor.state.doc.content.size;
  return editor.chain().focus().insertContentAt(end, `<div data-doc-footer>${html}</div>`).run();
}

export function removeDocHeader(editor: Editor): boolean {
  const first = editor.state.doc.firstChild;
  if (!first || first.type.name !== 'docHeader') return false;
  return editor.chain().focus().deleteRange({ from: 0, to: first.nodeSize }).run();
}

export function removeDocFooter(editor: Editor): boolean {
  const last = editor.state.doc.lastChild;
  if (!last || last.type.name !== 'docFooter') return false;
  const end = editor.state.doc.content.size;
  return editor.chain().focus().deleteRange({ from: end - last.nodeSize, to: end }).run();
}

// Default strip contents — a starting point the writer edits over.
export const DEFAULT_HEADER_HTML =
  '<p style="text-align:center;font-size:0.8rem;color:#444;margin:0"><strong>MGG LLP</strong> · Riverside Drive, Westlands Square, Nairobi · +254 20 123 4567</p>';
export const DEFAULT_FOOTER_HTML =
  '<p style="text-align:center;font-size:0.75rem;color:#666;margin:0">MGG LLP — private and confidential</p>';
