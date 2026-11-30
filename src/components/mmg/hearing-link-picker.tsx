'use client';

// A searchable door into the Court Directory. Staff type a magistrate/judge or
// a court such as "Milimani"; the curated links already loaded in the dialog
// do the rest. Picking a row sets both the court and the hearing URL on the
// date. Manual pasting stays in the Meeting link field beside this picker.
import { useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ChevronDown, Search, Video, X } from 'lucide-react';
import type { CourtDirectoryRow, CourtHearingLinkRow } from '@/lib/mmg-types';
import { findCourtLinks } from '@/lib/court-directory-search';
import { formatNairobiDate } from '@/lib/nairobi-date';

export type HearingLinkSelection = { courtId: string; link: CourtHearingLinkRow };

export function HearingLinkPicker({
  courts,
  selectedLinkId,
  onSelect,
  id,
  disabled = false,
  placeholder = 'Find a magistrate, judge or court',
  emptyHint = 'No saved link found. Paste the meeting link below.',
  footerHint = 'Pasting a link below changes only this date.',
}: {
  courts: CourtDirectoryRow[];
  selectedLinkId: string | null;
  onSelect: (selection: HearingLinkSelection | null) => void;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  emptyHint?: string;
  footerHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  let selected: { court: CourtDirectoryRow; link: CourtHearingLinkRow } | null = null;
  if (selectedLinkId) {
    for (const court of courts) {
      const link = court.links.find((candidate) => candidate.id === selectedLinkId);
      if (link) {
        selected = { court, link };
        break;
      }
    }
  }

  const results = findCourtLinks(courts, query);
  const grouped = new Map<string, { court: CourtDirectoryRow; links: CourtHearingLinkRow[] }>();
  for (const match of results) {
    const group = grouped.get(match.court.id) ?? { court: match.court, links: [] };
    group.links.push(match.link);
    grouped.set(match.court.id, group);
  }
  const groups = [...grouped.values()];

  const choose = (selection: HearingLinkSelection | null) => {
    onSelect(selection);
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => Math.min(current + 1, Math.max(0, results.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, current - 1));
    } else if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault();
      choose({ courtId: results[activeIndex].court.id, link: results[activeIndex].link });
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  let flatIndex = -1;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className="w-full justify-between gap-2 font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            {selected ? <Video className="h-3.5 w-3.5 shrink-0 text-primary" /> : <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate text-left">
              {selected
                ? `${selected.link.officialName} — ${selected.court.name}${selected.link.platform ? ` · ${selected.link.platform}` : ''}`
                : placeholder}
            </span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-2">
        <div className="flex items-center gap-2 rounded-md border px-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Input
            aria-label="Search magistrates, judges and courts"
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="e.g. Mwangi or Milimani"
            className="h-9 border-0 px-0 shadow-none focus-visible:ring-0"
          />
        </div>
        <div className="mt-2 max-h-64 overflow-y-auto pr-0.5 mmg-scroll">
          {groups.length === 0 ? (
            <p className="px-2 py-5 text-center text-xs text-muted-foreground">{emptyHint}</p>
          ) : (
            groups.map(({ court, links }) => (
              <div key={court.id} className="mb-1">
                <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {court.name}
                  {court.location ? ` — ${court.location}` : ''}
                </p>
                {links.map((link) => {
                  flatIndex += 1;
                  const index = flatIndex;
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose({ courtId: court.id, link })}
                      className={`flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${index === activeIndex ? 'bg-accent' : 'hover:bg-accent/60'}`}
                    >
                      <span className="font-medium">{link.officialName}</span>
                      <span className="truncate text-muted-foreground">
                        {link.platform ? `${link.platform} · ` : ''}
                        {link.url}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        Last checked: {link.lastCheckedAt ? formatNairobiDate(link.lastCheckedAt) : 'never'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
          <span>{footerHint}</span>
          {selected && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 shrink-0 gap-1 px-2 text-[11px]"
              onClick={() => choose(null)}
            >
              <X className="h-3 w-3" /> Clear
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
