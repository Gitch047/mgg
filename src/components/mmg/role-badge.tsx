'use client';

// Role badge — color coding stays in the green / stone family; Owner gets the solid primary.
import { Badge } from '@/components/ui/badge';
import { ROLE_NAMES } from '@/lib/acl';
import { cn } from '@/lib/utils';

const ROLE_STYLES: Record<number, string> = {
  1: 'bg-stone-100 text-stone-500 border-stone-200',
  2: 'bg-stone-100 text-stone-700 border-stone-200',
  3: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  4: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  5: 'bg-primary text-primary-foreground border-primary',
};

export function RoleBadge({ role, className }: { role: number; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-mono text-[10px] tracking-wide', ROLE_STYLES[role] ?? ROLE_STYLES[1], className)}>
      {ROLE_NAMES[role] ?? 'Guest'}
    </Badge>
  );
}
