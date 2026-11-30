// /api/court-directory/links/bulk — paste a list of hearing links and save the
// lot in one go. Every line is checked before anything is written, so one bad
// line can never half-fill the directory. Managers, owners and admins only.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageCourtDirectory } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { dateKeyToNoonUtc, isValidNairobiDateKey } from '@/lib/nairobi-date';

const MAX_ROWS = 200;

type RowError = { line: number; error: string };

type ValidatedRow = {
  courtName: string;
  officialName: string;
  platform: string | null;
  hasPlatform: boolean;
  url: string;
  lastCheckedAt: Date | null;
  hasCheckedAt: boolean;
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function validUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseCheckedAt(value: unknown): { date: Date | null } | { error: string } {
  if (value === undefined || value === null) return { date: null };
  if (typeof value !== 'string') return { error: 'The date last checked is not valid.' };
  const trimmed = value.trim();
  if (!trimmed) return { date: null };
  // A plain day from the helper text is stored at noon UTC, like every other
  // all-day date in this app, so the Nairobi day never shifts.
  if (isValidNairobiDateKey(trimmed)) return { date: dateKeyToNoonUtc(trimmed) };
  // A full ISO timestamp (what the app's date inputs send) is accepted too.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return { date: parsed };
  }
  return { error: 'The date last checked is not valid.' };
}

async function requireManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  if (!canManageCourtDirectory(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Only a manager, owner or admin can curate hearing links. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function POST(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body: unknown = await request.json().catch(() => null);
  const rawRows = asObject(body)?.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return NextResponse.json({ error: 'Paste at least one hearing link.', errors: [] }, { status: 400 });
  }
  if (rawRows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `You can add up to ${MAX_ROWS} hearing links at a time.`, errors: [] },
      { status: 400 }
    );
  }

  // Check every line first. Nothing below this point runs unless all lines pass.
  const rows: ValidatedRow[] = [];
  const errors: RowError[] = [];
  rawRows.forEach((raw: unknown, index: number) => {
    const line = index + 1;
    const row = asObject(raw);
    if (!row) {
      errors.push({ line, error: 'Fill in this line.' });
      return;
    }
    const courtName = text(row.courtName);
    if (!courtName) {
      errors.push({ line, error: 'Enter the court name.' });
      return;
    }
    const officialName = text(row.officialName);
    if (!officialName) {
      errors.push({ line, error: 'Give the magistrate or judge’s name.' });
      return;
    }
    const url = validUrl(row.url) ? row.url.trim() : null;
    if (!url) {
      errors.push({ line, error: 'Enter a full http or https hearing URL.' });
      return;
    }
    // A blank optional column means "leave the saved value alone", not "clear
    // it". Only a supplied value replaces what the directory already holds.
    const hasPlatform = text(row.platform) !== null;
    const hasCheckedAt = row.lastCheckedAt !== undefined && row.lastCheckedAt !== null && String(row.lastCheckedAt).trim().length > 0;
    const checked = parseCheckedAt(hasCheckedAt ? row.lastCheckedAt : undefined);
    if ('error' in checked) {
      errors.push({ line, error: checked.error });
      return;
    }
    rows.push({
      courtName,
      officialName,
      platform: text(row.platform),
      hasPlatform,
      url,
      lastCheckedAt: checked.date,
      hasCheckedAt,
    });
  });

  if (errors.length > 0) {
    return NextResponse.json(
      {
        error: errors.map((item) => `Line ${item.line}: ${item.error}`).join('; '),
        errors,
      },
      { status: 400 }
    );
  }

  let saved = 0;
  let createdCourts = 0;
  const courtIds = new Map<string, string>();

  // One transaction: all the courts and all the links arrive together or none do.
  // Existing calendar events are never touched — they keep their own URLs.
  await db.$transaction(async (tx) => {
    for (const row of rows) {
      let courtId = courtIds.get(row.courtName);
      if (!courtId) {
        const found = await tx.court.findUnique({ where: { name: row.courtName }, select: { id: true } });
        if (found) {
          courtId = found.id;
        } else {
          const created = await tx.court.create({ data: { name: row.courtName }, select: { id: true } });
          courtId = created.id;
          createdCourts += 1;
        }
        courtIds.set(row.courtName, courtId);
      }
      await tx.courtHearingLink.upsert({
        where: { courtId_officialName: { courtId, officialName: row.officialName } },
        create: {
          courtId,
          officialName: row.officialName,
          platform: row.platform,
          url: row.url,
          lastCheckedAt: row.lastCheckedAt,
          lastCheckedBy: row.hasCheckedAt ? user.name : null,
          updatedBy: user.name,
        },
        update: {
          ...(row.hasPlatform ? { platform: row.platform } : {}),
          url: row.url,
          ...(row.hasCheckedAt ? { lastCheckedAt: row.lastCheckedAt, lastCheckedBy: user.name } : {}),
          updatedBy: user.name,
        },
      });
      saved += 1;
    }
  });

  for (const row of rows) {
    await writeAudit(
      user.name,
      user.role,
      'COURT_DIRECTORY_LINK_SAVED',
      `${row.courtName} — ${row.officialName}`,
      row.url
    );
  }

  return NextResponse.json({ saved, createdCourts }, { status: 201 });
}
