'use client';

// FIND AND REPLACE — Version 6.7, the Edit > Find and replace dialog.
//
// TipTap ships no search extension, so this does it the honest way: walk
// the document, collect every text-block's text TOGETHER WITH a map of
// where each text node sits, find the matches in that text, then translate
// each match back into real document positions the selection commands
// understand. The block-level walk means a match is found even when it
// spans bold text inside the middle of a sentence.
//
// The dialog is modal, so the document cannot change underneath the
// results; Replace all runs as ONE chain, which also means one Ctrl+Z
// undoes the whole batch.
import { useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { Node as ProseNode } from '@tiptap/pm/model';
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
import { Switch } from '@/components/ui/switch';

interface TextMatch {
  from: number;
  to: number;
}

// Where does character `offset` of the block's joined text live in the
// document? Walk the segments (one per text node) until it is found.
function charPosition(segments: { start: number; pos: number; length: number }[], offset: number): number | null {
  for (const seg of segments) {
    if (offset >= seg.start && offset < seg.start + seg.length) {
      return seg.pos + (offset - seg.start);
    }
  }
  return null;
}

function findMatches(doc: ProseNode, query: string, matchCase: boolean): TextMatch[] {
  if (!query) return [];
  const needle = matchCase ? query : query.toLowerCase();
  const out: TextMatch[] = [];
  let blockText = '';
  let segments: { start: number; pos: number; length: number }[] = [];
  let inBlock = false;

  const flushBlock = () => {
    if (!inBlock) return;
    const haystack = matchCase ? blockText : blockText.toLowerCase();
    let idx = haystack.indexOf(needle);
    while (idx !== -1) {
      const from = charPosition(segments, idx);
      if (from !== null) out.push({ from, to: from + needle.length });
      idx = haystack.indexOf(needle, idx + 1);
    }
    inBlock = false;
    blockText = '';
    segments = [];
  };

  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      flushBlock();
      inBlock = true;
    } else if (node.isText && inBlock && node.text) {
      segments.push({ start: blockText.length, pos, length: node.text.length });
      blockText += node.text;
    }
  });
  flushBlock();
  return out;
}

export function FindReplaceDialog({
  editor,
  open,
  onOpenChange,
}: {
  editor: Editor | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(-1); // last match shown, -1 = none yet
  const [version, setVersion] = useState(0); // bumped after every replace → recount

  const matches = useMemo(
    () => (editor && open ? findMatches(editor.state.doc, query, matchCase) : []),
    // `version` is never READ here — it is the recount TRIGGER. replaceCurrent
    // bumps it so this memo recomputes over the edited document (the `editor`
    // instance itself never changes identity across transactions).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, open, query, matchCase, version],
  );

  const show = (which: number) => {
    if (!matches.length || !editor) return;
    const wrapped = ((which % matches.length) + matches.length) % matches.length;
    const m = matches[wrapped];
    editor.chain().setTextSelection({ from: m.from, to: m.to }).run();
    requestAnimationFrame(() => editor.commands.scrollIntoView());
    setIndex(wrapped);
  };

  const replaceCurrent = () => {
    if (!editor || !matches.length || index < 0 || index >= matches.length) return;
    const m = matches[index];
    editor.chain().focus().insertContentAt({ from: m.from, to: m.to }, replacement).run();
    setVersion((v) => v + 1);
    setIndex(-1);
  };

  const replaceAll = () => {
    if (!editor || !matches.length) return;
    const chain = editor.chain().focus();
    // Reverse order: replacing a later match never moves an earlier one.
    for (const m of [...matches].reverse()) {
      chain.insertContentAt({ from: m.from, to: m.to }, replacement);
    }
    chain.run();
    setVersion((v) => v + 1);
    setIndex(-1);
  };

  const close = () => {
    onOpenChange(false);
    setIndex(-1);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Find and replace</DialogTitle>
          <DialogDescription>
            {query
              ? matches.length
                ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} in this document.`
                : 'No matches in this document.'
              : 'Search the whole document, including inside tables.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="find-query">Find</Label>
            <Input
              id="find-query"
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setIndex(-1);
              }}
              placeholder="Text to find"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="replace-with">Replace with</Label>
            <Input
              id="replace-with"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder="Leave empty to delete the matches"
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2">
            <Label htmlFor="match-case" className="text-sm font-normal">
              Match case
            </Label>
            <Switch id="match-case" checked={matchCase} onCheckedChange={setMatchCase} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!matches.length} onClick={() => show(index - 1)}>
              Previous
            </Button>
            <Button variant="outline" size="sm" disabled={!matches.length} onClick={() => show(index + 1)}>
              Next
            </Button>
            <Button size="sm" disabled={!matches.length || index < 0} onClick={replaceCurrent}>
              Replace
            </Button>
            <Button size="sm" disabled={!matches.length} onClick={replaceAll}>
              Replace all
            </Button>
          </div>
          {matches.length > 0 && index >= 0 && (
            <p className="text-xs text-muted-foreground">
              Showing match {index + 1} of {matches.length}.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
