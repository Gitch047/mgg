'use client';

// A click-to-open section for the editor's right rail. Version 6.25 replaces
// the old always-one-tab rail with independent, collapsed-by-default sections:
// Access, People, Delete and the AI comparison panel. Keeping the wrapper in
// one place means all four behave and look identically.
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

export function RailSection({
  title,
  icon,
  open,
  onOpenChange,
  children,
  destructive = false,
  badge,
}: {
  title: string;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  destructive?: boolean;
  badge?: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="overflow-hidden rounded-lg border">
      <CollapsibleTrigger
        className={cn(
          'group flex w-full items-center justify-between gap-2 bg-card px-3 py-2.5 text-left text-sm font-medium transition-colors hover:bg-muted/60',
          destructive && 'text-destructive'
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0">{icon}</span>
          <span className="truncate">{title}</span>
          {badge}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t bg-muted/20 p-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
