'use client';

// EDITOR MENU BAR — Version 6.8: the menus mirror Google Docs / Word, with
// submenus where they have submenus and a real item behind every entry.
//   File     new · open · copy · rename · move · calendar · download ▸ ·
//            page setup · print · delete
//   Edit     undo · redo · cut · copy · paste without formatting ·
//            select all · find and replace
//   View     access panel · focus mode · full screen · status footer
//   Insert   image · table… · divider · link · date · letterhead ▸ ·
//            header & footer ▸ · signature line
//   Format   text ▸ (incl. sub/superscript) · paragraph style ▸ ·
//            align & indent ▸ · line spacing ▸ · lists ▸ · clear formatting
//   Tools    word count · document details
//   AI       the supervised workbench is the ONLY task launcher in v6.35;
//            the rest of this menu opens stored results, stops a run or
//            explains the safety rules — no direct provider calls
//   Help     keyboard shortcuts · about
// Every item is wired to something real, and every item the signed-in role
// may not use is disabled honestly (the server re-checks everything anyway
// — this bar only tells the truth about what will work).
import { useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { format } from 'date-fns';
import { APP_VERSION } from '@/lib/version';
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from '@/components/ui/menubar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { canDeleteDocument, canEditDocument, canEditFloor } from '@/lib/acl';
import { createDocument, MmgApiError, type AiStatus } from '@/lib/mmg-api';
import { escapeHtml } from '@/lib/ai-text';
import {
  DEFAULT_FOOTER_HTML,
  DEFAULT_HEADER_HTML,
  hasDocFooter,
  hasDocHeader,
  insertDocFooter,
  insertDocHeader,
  removeDocFooter,
  removeDocHeader,
} from '@/lib/editor-extensions';
import { LETTERHEADS } from '@/lib/letterheads';
import type { PageSetup } from '@/lib/page-setup';
import { FindReplaceDialog } from '@/components/mmg/find-replace-dialog';
import type { FullDocument, LexUser } from '@/lib/mmg-types';
import { toast } from 'sonner';
import { AlertTriangle, Bot, Check, Info, Loader2, ShieldCheck, Sparkles, Square, Tags } from 'lucide-react';

const IMAGE_LIMIT_BYTES = 300 * 1024; // pictures ride inside the 500 KB document, so they carry their own smaller cap

export function EditorMenuBar({
  user,
  doc,
  editor,
  wordCount,
  charCount,
  showRail,
  onToggleRail,
  focusMode,
  onToggleFocusMode,
  isFullscreen,
  onToggleFullscreen,
  showFooter,
  onToggleFooter,
  pageSetup,
  onPageSetupChange,
  findOpen,
  onFindReplaceOpen,
  countOpen,
  onCountOpen,
  onRenameRequest,
  onNewDocumentRequest,
  onDeleteRequest,
  onMoveRequest,
  onAddToCalendarRequest,
  onOpenDocument,
  onBackToDrive,
  onStopAi,
  aiBusy,
  aiStatusData,
  hasAiResult,
  pendingAi,
  onOpenWorkbench,
  onOpenAcceptedFacts,
  onInsertLast,
  onReviewPending,
  confidentialAiEnabled,
  onToggleConfidentialAi,
  confidentialAiBusy,
}: {
  user: LexUser;
  doc: FullDocument;
  editor: Editor | null;
  wordCount: number;
  charCount: number;
  showRail: boolean;
  onToggleRail: (v: boolean) => void;
  focusMode: boolean;
  onToggleFocusMode: (v: boolean) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  showFooter: boolean;
  onToggleFooter: (v: boolean) => void;
  pageSetup: PageSetup;
  onPageSetupChange: (next: PageSetup) => void;
  findOpen: boolean;
  onFindReplaceOpen: (v: boolean) => void;
  countOpen: boolean;
  onCountOpen: (v: boolean) => void;
  onRenameRequest: () => void;
  onNewDocumentRequest: () => void;
  onDeleteRequest: () => void;
  onMoveRequest: () => void;
  onAddToCalendarRequest: () => void;
  onOpenDocument: (id: string) => void;
  onBackToDrive: () => void;
  /** v6.35 — stops whatever step the agent is running. */
  onStopAi: () => void;
  aiBusy: boolean;
  /** Version 6.26 — one status probe, owned by EditorView. */
  aiStatusData: AiStatus | null;
  hasAiResult: boolean;
  pendingAi: boolean;
  /** v6.35 — the only door that starts an AI task. */
  onOpenWorkbench: () => void;
  /** Version 6.34.1 — opens the permanent accepted-facts rail section. */
  onOpenAcceptedFacts: () => void;
  onInsertLast: () => void;
  onReviewPending: () => void;
  /** Version 6.28 — the marker's explicit, audited AI consent. */
  confidentialAiEnabled: boolean;
  onToggleConfidentialAi: (enabled: boolean) => void;
  confidentialAiBusy: boolean;
}) {
  const canEdit = canEditDocument(user.role, doc.isConfidential);
  // Writing menus (Edit/Insert/Format) need BOTH the permission and a live
  // TipTap surface — upload previews render without one, so those items go
  // grey instead of silently doing nothing.
  const canWrite = canEdit && editor !== null;
  const canCreate = canEditFloor(user.role);
  const canDelete = canDeleteDocument(user.role);
  const isUpload = Boolean(doc.fileName);
  const written = !isUpload || Boolean(doc.content); // converted uploads are written documents too
  // Gemini is for staff who write, on text that exists: an unconverted
  // upload has nothing to summarise, and guests/commenters get grey items.
  const canAi = canEdit && written && editor !== null;

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [tableOpen, setTableOpen] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableHeader, setTableHeader] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutAiOpen, setAboutAiOpen] = useState(false);
  const [copying, setCopying] = useState(false);

  // Version 6.26 — the assistant menu is a dispatcher. The brief dialog and
  // the answer both belong to EditorView so the menu, the rail and the
  // keyboard shortcuts all operate on the same state.
  const imageInputRef = useRef<HTMLInputElement>(null);

  const chain = () => editor?.chain().focus();

  const makeCopy = async () => {
    setCopying(true);
    try {
      const res = await createDocument(user.id, {
        matterId: doc.matter.id,
        templateKey: 'blank',
        title: `${doc.title} (copy)`,
        folderId: doc.folderId,
        content: written ? doc.content : undefined,
        copyOfTitle: doc.title,
      });
      toast.success('Copy created', { description: `"${res.document.title}" now sits beside the original.` });
      onOpenDocument(res.document.id);
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'The copy could not be created.');
    } finally {
      setCopying(false);
    }
  };

  const downloadBlob = (content: string, mime: string, ext: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.title.replace(/[\\/:*?"<>|]/g, '-')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadHtml = () => {
    downloadBlob(
      [
        '<!doctype html><html><head><meta charset="utf-8">',
        `<title>${doc.title.replace(/</g, '&lt;')}</title>`,
        '</head><body>',
        `<h1>${doc.title.replace(/</g, '&lt;')}</h1>`,
        doc.content,
        '</body></html>',
      ].join(''),
      'text/html',
      'html',
    );
  };

  const downloadText = () => {
    const text = `${doc.title}\n\n${editor ? editor.getText() : doc.content.replace(/<[^>]*>/g, '')}`;
    downloadBlob(text, 'text/plain', 'txt');
  };

  const applyLink = () => {
    let url = linkUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url) && !url.startsWith('mailto:')) url = `https://${url}`;
    const safe = url.replace(/"/g, '%22');
    if (editor?.state.selection.empty) {
      editor?.chain().focus().insertContent(`<a href="${safe}">${safe.replace(/</g, '&lt;')}</a>`).run();
    } else {
      editor?.chain().focus().extendMarkRange('link').setLink({ href: safe }).run();
    }
    setLinkOpen(false);
    setLinkUrl('');
  };

  const insertTable = () => {
    const rows = Math.min(Math.max(tableRows, 1), 20);
    const cols = Math.min(Math.max(tableCols, 1), 10);
    const ok = chain()?.insertTable({ rows, cols, withHeaderRow: tableHeader }).run();
    if (ok) {
      setTableOpen(false);
      toast.success('Table inserted', { description: `${rows} × ${cols} — the table controls appear whenever the caret is inside.` });
    }
  };

  const pickImage = (file: File | undefined) => {
    if (!file || !editor) return;
    if (file.size > IMAGE_LIMIT_BYTES) {
      toast.error('That picture is too heavy for the document.', {
        description: 'Keep pictures under 300 KB — documents themselves are capped at 500 KB.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (src) editor.chain().focus().setImage({ src, alt: file.name }).run();
    };
    reader.readAsDataURL(file);
  };

  // Edit > clipboard helpers. The menu items do the same job as the
  // keyboard: copy/cut take the selection as PLAIN text (the browser owns
  // rich-text copying); paste-without-formatting inserts clipboard text as
  // clean paragraphs, which is exactly what Ctrl+Shift+V promises.
  const selectionText = (): string => {
    if (!editor) return '';
    const { from, to, empty } = editor.state.selection;
    return empty ? '' : editor.state.doc.textBetween(from, to, '\n');
  };
  const copySelection = async () => {
    const text = selectionText();
    if (!text) {
      toast.info('Select some text first.');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied as plain text.');
    } catch {
      toast.error('The browser refused clipboard access.');
    }
  };
  const cutSelection = async () => {
    const text = selectionText();
    if (!text) {
      toast.info('Select some text first.');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      editor?.chain().focus().deleteSelection().run();
    } catch {
      toast.error('The browser refused clipboard access.');
    }
  };
  const pasteWithoutFormatting = async () => {
    if (!editor) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      const paragraphs = text
        .split(/\r?\n/)
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('');
      editor.chain().focus().insertContent(paragraphs).run();
    } catch {
      toast.error('The browser refused clipboard access — press Ctrl+Shift+V instead.');
    }
  };

  const currentLineHeight = (): string | null => {
    if (!editor) return null;
    const parent = editor.state.selection.$from.parent;
    const value = parent.attrs.lineHeight;
    return typeof value === 'string' ? value : null;
  };

  const aiNotConfigured = aiStatusData?.configured === false;
  const aiStatusLabel = aiBusy
    ? 'Working…'
    : aiNotConfigured
      ? 'Not set up on this server'
      : aiStatusData
        ? `${aiStatusData.provider ?? 'ai'} · ${aiStatusData.model}`
        : 'Checking availability…';

  return (
    <>
      <Menubar className="h-9 w-fit border-none bg-transparent p-0 shadow-none print:hidden">
        {/* ── FILE ─────────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>File</MenubarTrigger>
          <MenubarContent className="w-56">
            <MenubarItem disabled={!canCreate} onSelect={() => onNewDocumentRequest()}>
              New document…
            </MenubarItem>
            <MenubarItem onSelect={onBackToDrive}>
              Open… <MenubarShortcut>Back to Drive</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={!canCreate || copying} onSelect={() => void makeCopy()}>
              {copying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Make a copy
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => onRenameRequest()}>
              Rename…
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => onMoveRequest()}>
              Move to…
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => onAddToCalendarRequest()}>
              Add date to calendar…
            </MenubarItem>
            <MenubarSeparator />
            <MenubarSub>
              <MenubarSubTrigger disabled={!isUpload && !written}>Download</MenubarSubTrigger>
              <MenubarSubContent>
                {isUpload && (
                  <MenubarItem onSelect={() => window.open(`/api/documents/${doc.id}/file`, '_blank')}>
                    Original file…
                  </MenubarItem>
                )}
                {written && <MenubarItem onSelect={downloadHtml}>Web page (.html)</MenubarItem>}
                {written && <MenubarItem onSelect={downloadText}>Plain text (.txt)</MenubarItem>}
              </MenubarSubContent>
            </MenubarSub>
            <MenubarItem disabled={!written} onSelect={() => setPageSetupOpen(true)}>
              Page setup…
            </MenubarItem>
            <MenubarItem disabled={!written} onSelect={() => window.print()}>
              Print <MenubarShortcut>Ctrl+P</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={!canDelete} variant="destructive" onSelect={() => onDeleteRequest()}>
              Move to trash
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── EDIT ─────────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>Edit</MenubarTrigger>
          <MenubarContent className="w-56">
            <MenubarItem disabled={!canWrite || !editor?.can().undo()} onSelect={() => chain()?.undo().run()}>
              Undo <MenubarShortcut>Ctrl+Z</MenubarShortcut>
            </MenubarItem>
            <MenubarItem disabled={!canWrite || !editor?.can().redo()} onSelect={() => chain()?.redo().run()}>
              Redo <MenubarShortcut>Ctrl+Y</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={!canWrite} onSelect={() => void cutSelection()}>
              Cut <MenubarShortcut>Ctrl+X</MenubarShortcut>
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => void copySelection()}>
              Copy <MenubarShortcut>Ctrl+C</MenubarShortcut>
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => void pasteWithoutFormatting()}>
              Paste without formatting <MenubarShortcut>Ctrl+Shift+V</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={!canWrite} onSelect={() => chain()?.selectAll().run()}>
              Select all <MenubarShortcut>Ctrl+A</MenubarShortcut>
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => onFindReplaceOpen(true)}>
              Find and replace… <MenubarShortcut>Ctrl+H</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── VIEW ─────────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>View</MenubarTrigger>
          <MenubarContent className="w-52">
            <MenubarCheckboxItem
              checked={showRail}
              disabled={focusMode}
              onSelect={(e) => {
                e.preventDefault();
                onToggleRail(!showRail);
              }}
            >
              Access panel
            </MenubarCheckboxItem>
            <MenubarCheckboxItem
              checked={focusMode}
              onSelect={(e) => {
                e.preventDefault();
                onToggleFocusMode(!focusMode);
              }}
            >
              Focus mode
            </MenubarCheckboxItem>
            <MenubarCheckboxItem
              checked={isFullscreen}
              onSelect={(e) => {
                e.preventDefault();
                onToggleFullscreen();
              }}
            >
              Full screen
            </MenubarCheckboxItem>
            <MenubarCheckboxItem
              checked={showFooter}
              onSelect={(e) => {
                e.preventDefault();
                onToggleFooter(!showFooter);
              }}
            >
              Status footer
            </MenubarCheckboxItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── INSERT ───────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>Insert</MenubarTrigger>
          <MenubarContent className="w-60">
            <MenubarItem disabled={!canWrite} onSelect={() => imageInputRef.current?.click()}>
              Image from computer…
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => setTableOpen(true)}>
              Table…
            </MenubarItem>
            <MenubarSeparator />
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Letterhead</MenubarSubTrigger>
              <MenubarSubContent className="w-72">
                {LETTERHEADS.map((lh) => (
                  <MenubarItem
                    key={lh.key}
                    disabled={!canWrite}
                    onSelect={() => {
                      const ok = chain()?.insertContentAt(0, lh.build()).run();
                      if (ok) toast.success(`${lh.name} inserted`, { description: 'It lands at the top of the page — edit over it freely.' });
                    }}
                  >
                    <div className="py-0.5">
                      <p className="text-sm font-medium">{lh.name}</p>
                      <p className="text-xs text-muted-foreground">{lh.description}</p>
                    </div>
                  </MenubarItem>
                ))}
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Header &amp; footer</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarItem
                  disabled={!canWrite || (editor ? hasDocHeader(editor) : false)}
                  onSelect={() => {
                    if (editor && insertDocHeader(editor, DEFAULT_HEADER_HTML)) {
                      toast.success('Header added', { description: 'It sits at the top of the page and prints there.' });
                    }
                  }}
                >
                  Insert header
                </MenubarItem>
                <MenubarItem
                  disabled={!canWrite || (editor ? hasDocFooter(editor) : false)}
                  onSelect={() => {
                    if (editor && insertDocFooter(editor, DEFAULT_FOOTER_HTML)) {
                      toast.success('Footer added', { description: 'It sits at the bottom of the page and prints there.' });
                    }
                  }}
                >
                  Insert footer
                </MenubarItem>
                <MenubarSeparator />
                <MenubarItem disabled={!canWrite || !(editor && hasDocHeader(editor))} onSelect={() => editor && removeDocHeader(editor)}>
                  Remove header
                </MenubarItem>
                <MenubarItem disabled={!canWrite || !(editor && hasDocFooter(editor))} onSelect={() => editor && removeDocFooter(editor)}>
                  Remove footer
                </MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSeparator />
            <MenubarItem disabled={!canWrite} onSelect={() => chain()?.setHorizontalRule().run()}>
              Divider
            </MenubarItem>
            <MenubarItem disabled={!canWrite} onSelect={() => setLinkOpen(true)}>
              Link…
            </MenubarItem>
            <MenubarItem
              disabled={!canWrite}
              onSelect={() => chain()?.insertContent(`<p>${format(new Date(), 'd MMMM yyyy')}</p>`).run()}
            >
              Today&apos;s date
            </MenubarItem>
            <MenubarItem
              disabled={!canWrite}
              onSelect={() =>
                chain()
                  ?.insertContent(
                    '<p></p><p>Signed: ____________________</p><p>Name: ____________________</p><p>Date: ____________________</p>',
                  )
                  .run()
              }
            >
              Signature line
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── FORMAT ───────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>Format</MenubarTrigger>
          <MenubarContent className="w-56">
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Text</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarCheckboxItem
                  checked={editor?.isActive('bold') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleBold().run();
                  }}
                >
                  Bold <MenubarShortcut>Ctrl+B</MenubarShortcut>
                </MenubarCheckboxItem>
                <MenubarCheckboxItem
                  checked={editor?.isActive('italic') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleItalic().run();
                  }}
                >
                  Italic <MenubarShortcut>Ctrl+I</MenubarShortcut>
                </MenubarCheckboxItem>
                <MenubarCheckboxItem
                  checked={editor?.isActive('underline') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleUnderline().run();
                  }}
                >
                  Underline <MenubarShortcut>Ctrl+U</MenubarShortcut>
                </MenubarCheckboxItem>
                <MenubarCheckboxItem
                  checked={editor?.isActive('strike') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleStrike().run();
                  }}
                >
                  Strikethrough
                </MenubarCheckboxItem>
                <MenubarSeparator />
                <MenubarCheckboxItem
                  checked={editor?.isActive('subscript') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleSubscript().run();
                  }}
                >
                  Subscript
                </MenubarCheckboxItem>
                <MenubarCheckboxItem
                  checked={editor?.isActive('superscript') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleSuperscript().run();
                  }}
                >
                  Superscript
                </MenubarCheckboxItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Paragraph style</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarRadioGroup
                  value={
                    editor?.isActive('heading', { level: 2 })
                      ? 'h2'
                      : editor?.isActive('heading', { level: 3 })
                        ? 'h3'
                        : editor?.isActive('blockquote')
                          ? 'quote'
                          : 'normal'
                  }
                  onValueChange={(v) => {
                    if (v === 'normal') chain()?.setParagraph().run();
                    if (v === 'h2') chain()?.toggleHeading({ level: 2 }).run();
                    if (v === 'h3') chain()?.toggleHeading({ level: 3 }).run();
                    if (v === 'quote') chain()?.toggleBlockquote().run();
                  }}
                >
                  <MenubarRadioItem value="normal" disabled={!canWrite}>
                    Normal text <MenubarShortcut>Ctrl+Shift+0</MenubarShortcut>
                  </MenubarRadioItem>
                  <MenubarRadioItem value="h2" disabled={!canWrite}>
                    Heading 2 <MenubarShortcut>Ctrl+Shift+2</MenubarShortcut>
                  </MenubarRadioItem>
                  <MenubarRadioItem value="h3" disabled={!canWrite}>
                    Heading 3 <MenubarShortcut>Ctrl+Shift+3</MenubarShortcut>
                  </MenubarRadioItem>
                  <MenubarRadioItem value="quote" disabled={!canWrite}>
                    Quote
                  </MenubarRadioItem>
                </MenubarRadioGroup>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Align &amp; indent</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarRadioGroup
                  value={
                    editor?.isActive({ textAlign: 'center' })
                      ? 'center'
                      : editor?.isActive({ textAlign: 'right' })
                        ? 'right'
                        : editor?.isActive({ textAlign: 'justify' })
                          ? 'justify'
                          : 'left'
                  }
                  onValueChange={(v) => {
                    chain()?.setTextAlign(v).run();
                  }}
                >
                  <MenubarRadioItem value="left" disabled={!canWrite}>
                    Left
                  </MenubarRadioItem>
                  <MenubarRadioItem value="center" disabled={!canWrite}>
                    Center
                  </MenubarRadioItem>
                  <MenubarRadioItem value="right" disabled={!canWrite}>
                    Right
                  </MenubarRadioItem>
                  <MenubarRadioItem value="justify" disabled={!canWrite}>
                    Justify
                  </MenubarRadioItem>
                </MenubarRadioGroup>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Line spacing</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarRadioGroup
                  value={currentLineHeight() ?? '1'}
                  onValueChange={(v) => {
                    chain()?.setLineHeight(v).run();
                  }}
                >
                  <MenubarRadioItem value="1" disabled={!canWrite}>
                    Single
                  </MenubarRadioItem>
                  <MenubarRadioItem value="1.15" disabled={!canWrite}>
                    1.15
                  </MenubarRadioItem>
                  <MenubarRadioItem value="1.5" disabled={!canWrite}>
                    1.5
                  </MenubarRadioItem>
                  <MenubarRadioItem value="2" disabled={!canWrite}>
                    Double
                  </MenubarRadioItem>
                </MenubarRadioGroup>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger disabled={!canWrite}>Bullets &amp; numbering</MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarCheckboxItem
                  checked={editor?.isActive('bulletList') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleBulletList().run();
                  }}
                >
                  Bullet list <MenubarShortcut>Ctrl+Shift+8</MenubarShortcut>
                </MenubarCheckboxItem>
                <MenubarCheckboxItem
                  checked={editor?.isActive('orderedList') ?? false}
                  disabled={!canWrite}
                  onSelect={(e) => {
                    e.preventDefault();
                    chain()?.toggleOrderedList().run();
                  }}
                >
                  Numbered list <MenubarShortcut>Ctrl+Shift+7</MenubarShortcut>
                </MenubarCheckboxItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSeparator />
            <MenubarItem disabled={!canWrite} onSelect={() => chain()?.clearNodes().unsetAllMarks().run()}>
              Clear formatting
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── TOOLS ────────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>Tools</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={() => onCountOpen(true)}>
              Word count… <MenubarShortcut>Ctrl+Shift+C</MenubarShortcut>
            </MenubarItem>
            <MenubarItem onSelect={() => setDetailsOpen(true)}>Document details</MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── AI LEGAL WORKBENCH (v6.35) ────────────────────────────────
            This menu no longer starts AI jobs. Every task — review, dates,
            facts, summarise, draft, research, refine and chat — lives in the
            workbench. Here we only open that door, stop its current step,
            handle an existing proposal, or explain the safety rules. */}
        <MenubarMenu>
          <MenubarTrigger className="gap-1">
            AI assistant <Sparkles className="h-3.5 w-3.5 text-primary" />
          </MenubarTrigger>
          <MenubarContent className="w-72">
            <div className="flex items-center gap-2 px-2 py-1.5 text-[11px] text-muted-foreground">
              {aiBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : aiNotConfigured ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              ) : (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              )}
              <span className="truncate">{aiStatusLabel}</span>
            </div>
            <MenubarSeparator />

            <MenubarLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              The only AI task door
            </MenubarLabel>
            <MenubarItem
              disabled={!canAi || aiBusy}
              title="Choose any supervised AI task here. Every save, diary entry and fact still needs your approval."
              onSelect={onOpenWorkbench}
            >
              <Bot className="mr-2 h-3.5 w-3.5 text-primary" /> AI legal workbench…
              <MenubarShortcut>Ctrl+Alt+G</MenubarShortcut>
            </MenubarItem>
            <MenubarSeparator />

            <MenubarLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Work with an agent proposal
            </MenubarLabel>
            <MenubarItem disabled={!hasAiResult || !canAi} onSelect={onInsertLast}>
              <Sparkles className="mr-2 h-3.5 w-3.5 text-primary" /> Insert last agent result
            </MenubarItem>
            <MenubarItem disabled={!aiBusy} onSelect={onStopAi}>
              <Square className="mr-2 h-3.5 w-3.5 text-destructive" /> Stop current agent step
              <MenubarShortcut>Ctrl+Alt+X</MenubarShortcut>
            </MenubarItem>
            <MenubarItem disabled={!pendingAi} onSelect={onReviewPending}>
              <AlertTriangle className="mr-2 h-3.5 w-3.5 text-blue-600" /> Review pending suggestion
            </MenubarItem>
            <MenubarItem
              title="Opens the accepted fact register for this matter — available even after you close the AI answer"
              onSelect={onOpenAcceptedFacts}
            >
              <Tags className="mr-2 h-3.5 w-3.5 text-primary" /> View accepted facts in this matter
            </MenubarItem>

            <MenubarSeparator />
            <MenubarLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Safety and information
            </MenubarLabel>
            {doc.isConfidential && (
              <MenubarCheckboxItem
                checked={confidentialAiEnabled}
                disabled={doc.confidentialById !== user.id || confidentialAiBusy}
                title={
                  doc.confidentialById !== user.id
                    ? 'Only the person who marked this document confidential may allow AI access'
                    : 'Explicitly allow this confidential document to be sent to an AI provider'
                }
                onSelect={(e) => {
                  e.preventDefault();
                  onToggleConfidentialAi(!confidentialAiEnabled);
                }}
              >
                <ShieldCheck className="mr-2 h-3.5 w-3.5 text-amber-600" />
                {confidentialAiBusy ? 'Saving AI permission…' : 'Allow AI for this confidential document'}
              </MenubarCheckboxItem>
            )}
            <MenubarItem onSelect={() => setAboutAiOpen(true)}>
              <Info className="mr-2 h-3.5 w-3.5" /> About the AI legal workbench
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>

        {/* ── HELP ─────────────────────────────────────────────────────── */}
        <MenubarMenu>
          <MenubarTrigger>Help</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={() => setShortcutsOpen(true)}>Keyboard shortcuts</MenubarItem>
            <MenubarItem onSelect={() => setAboutOpen(true)}>About LexDrive</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>

      {/* Picture picker for Insert > Image — hidden; the menu item clicks it. */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          pickImage(e.target.files?.[0]);
          e.target.value = ''; // allow picking the same file twice in a row
        }}
      />

      {/* ── the dialogs the menus open ─────────────────────────────────── */}
      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add a link</DialogTitle>
            <DialogDescription>
              {editor?.state.selection.empty
                ? 'The link is inserted at the cursor. Select text first to turn that text into the link.'
                : 'The selected text becomes the link.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="link-url">Address</Label>
            <Input
              id="link-url"
              autoFocus
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="www.example.co.ke or https://…"
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyLink();
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>
              Cancel
            </Button>
            <Button onClick={applyLink} disabled={!linkUrl.trim()}>
              Apply link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={tableOpen} onOpenChange={setTableOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Insert table</DialogTitle>
            <DialogDescription>Choose the starting size — rows and columns can be added later from the table controls.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="table-rows">Rows</Label>
              <Input
                id="table-rows"
                type="number"
                min={1}
                max={20}
                value={tableRows}
                onChange={(e) => setTableRows(Number(e.target.value) || 1)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="table-cols">Columns</Label>
              <Input
                id="table-cols"
                type="number"
                min={1}
                max={10}
                value={tableCols}
                onChange={(e) => setTableCols(Number(e.target.value) || 1)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2">
            <Label htmlFor="table-header" className="text-sm font-normal">
              First row is a header
            </Label>
            <Switch id="table-header" checked={tableHeader} onCheckedChange={setTableHeader} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTableOpen(false)}>
              Cancel
            </Button>
            <Button onClick={insertTable}>Insert table</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pageSetupOpen} onOpenChange={setPageSetupOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Page setup</DialogTitle>
            <DialogDescription>
              Shapes the page on screen and the paper the browser prints. These settings live in this browser, like Word&apos;s printer preferences.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="setup-paper">Paper</Label>
                <Select value={pageSetup.paper} onValueChange={(v) => onPageSetupChange({ ...pageSetup, paper: v as PageSetup['paper'] })}>
                  <SelectTrigger id="setup-paper">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="A4">A4 (210 × 297 mm)</SelectItem>
                    <SelectItem value="Letter">US Letter (216 × 279 mm)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-orientation">Orientation</Label>
                <Select
                  value={pageSetup.orientation}
                  onValueChange={(v) => onPageSetupChange({ ...pageSetup, orientation: v as PageSetup['orientation'] })}
                >
                  <SelectTrigger id="setup-orientation">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="portrait">Portrait</SelectItem>
                    <SelectItem value="landscape">Landscape</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="setup-margin">Margin</Label>
              <Select value={pageSetup.margin} onValueChange={(v) => onPageSetupChange({ ...pageSetup, margin: v as PageSetup['margin'] })}>
                <SelectTrigger id="setup-margin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="narrow">Narrow (12 mm)</SelectItem>
                  <SelectItem value="normal">Normal (20 mm)</SelectItem>
                  <SelectItem value="wide">Wide (28 mm)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <FindReplaceDialog editor={editor} open={findOpen} onOpenChange={onFindReplaceOpen} />

      <Dialog open={countOpen} onOpenChange={onCountOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Word and character count</DialogTitle>
            <DialogDescription>Counted live from the document text.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border bg-muted/40 p-3">
              <dt className="text-xs text-muted-foreground">Words</dt>
              <dd className="text-xl font-semibold">{wordCount.toLocaleString('en-GB')}</dd>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <dt className="text-xs text-muted-foreground">Characters</dt>
              <dd className="text-xl font-semibold">{charCount.toLocaleString('en-GB')}</dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Document details</DialogTitle>
            <DialogDescription>Where this document lives and who last touched it.</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 text-sm">
            <DetailRow label="Client" value={doc.matter.client.name} />
            <DetailRow label="Matter" value={`${doc.matter.reference} — ${doc.matter.name}`} />
            <DetailRow label="Type" value={doc.fileName ? 'Uploaded file' : 'Written in LexDrive'} />
            {doc.fileName && <DetailRow label="Original file" value={`${doc.fileName}${doc.fileSize ? ` (${doc.fileSize} bytes)` : ''}`} />}
            <DetailRow label="Last updated" value={format(new Date(doc.updatedAt), 'd MMM yyyy, HH:mm')} />
          </dl>
        </DialogContent>
      </Dialog>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>The ones this editor actually responds to.</DialogDescription>
          </DialogHeader>
          <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
            {[
              ['Bold', 'Ctrl+B'],
              ['Italic', 'Ctrl+I'],
              ['Underline', 'Ctrl+U'],
              ['Undo', 'Ctrl+Z'],
              ['Redo', 'Ctrl+Y'],
              ['Select all', 'Ctrl+A'],
              ['Numbered list', 'Ctrl+Shift+7'],
              ['Bullet list', 'Ctrl+Shift+8'],
              ['Heading 2', 'Ctrl+Shift+2'],
              ['Heading 3', 'Ctrl+Shift+3'],
              ['Normal text', 'Ctrl+Shift+0'],
              ['Find and replace', 'Ctrl+H'],
              ['Word count', 'Ctrl+Shift+C'],
              ['AI: legal workbench (all tasks)', 'Ctrl+Alt+G'],
              ['AI: stop the current agent step', 'Ctrl+Alt+X'],
            ].map(([label, keys]) => (
              <li key={label} className="flex items-center justify-between rounded-md border px-2.5 py-1.5">
                <span>{label}</span>
                <span className="font-mono text-xs text-muted-foreground">{keys}</span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={aboutAiOpen} onOpenChange={setAboutAiOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>About the AI assistant</DialogTitle>
            <DialogDescription>How the assistant reads your document and how approval works.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <p>
              Current provider: <strong className="text-foreground">{aiStatusData?.provider ?? (aiNotConfigured ? 'none configured' : 'checking…')}</strong>
              {aiStatusData?.model ? ` · ${aiStatusData.model}` : ''}. OpenRouter is tried first when configured; Gemini is the automatic fallback.
            </p>
            <p>
              Every task now starts in the <strong className="text-foreground">AI legal workbench</strong>. A matter-wide task sends the readable,
              non-confidential passages of every document in this matter, applies your access rules first, and returns findings with clickable source
              passages. The assistant answers as an experienced Kenyan advocate and refuses to invent authorities, section numbers or facts. Verify
              anything you rely on.
            </p>
            <p className="text-xs">
              Confidential documents never go to a provider unless the person who marked the document explicitly switches on the AI opt-in in this
              menu. That choice is audited.
            </p>
            <p>
              Highlight a passage before choosing a selection task in the workbench: it stays violet while the assistant works, and the answer can
              then replace that section or be inserted immediately after it — even if you click elsewhere in the meantime.
            </p>
            <p>
              Inserted or replaced text appears blue-highlighted and is <strong className="text-foreground">not saved</strong> until you click
              Approve (in the page chip or the AI rail). Reject restores the original wording.
            </p>
            <p className="text-xs">
              The route is still called <span className="font-mono">/api/ai/gemini</span> for compatibility; the menu name reflects whichever
              provider is actually answering.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>About LexDrive</DialogTitle>
            <DialogDescription>MGG Drive — document management for modern chambers.</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Version {APP_VERSION}. Every document lives in exactly one client folder, every change is autosaved and audited, and access follows the
            firm&apos;s five rungs: Guest, Commenter, Editor, Manager, Owner. The AI legal workbench is the single supervised door for every AI task
            — matter review, deadline proposals, typed matter facts, cited agreements, affidavits and other legal documents, summaries, research,
            refinement and questions about the open document. Inserted text waits for your approval, diary dates wait for your confirmation, and facts
            wait for your acceptance. External filing remains with the advocate.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b pb-2 last:border-b-0">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}
