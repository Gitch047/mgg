// v6.37 — deterministic grounding flags for AI proposals.
//
// The provider is asked to cite passage ids and to quote the exact source
// wording. That instruction alone is not a guarantee, so every structured
// result is post-checked here against the passage ids the server actually
// issued. This module is deliberately free of server-only imports: the same
// labels are shown in the AI rail and computed on the server.

import type { AiClaimGrounding, AiGroundingReport } from '@/lib/mmg-api';

type Groundable = {
  claimGrounding?: AiClaimGrounding;
  rejectedCitations?: number;
};

/** Decide one row's status from the citation validator's output. */
export function groundingFor(
  citationCount: number,
  rejectedCitations = 0,
  source: 'document' | 'advice' | 'user-instruction' = 'document'
): AiClaimGrounding {
  if (source !== 'document') return 'instruction';
  if (citationCount === 0) return 'unsupported';
  if (rejectedCitations > 0) return 'mixed';
  return 'grounded';
}

/** Aggregate the row flags into one report shown above the result list. */
export function buildGroundingReport(items: Groundable[]): AiGroundingReport {
  let grounded = 0;
  let needsReview = 0;
  let unsupported = 0;
  let rejectedCitations = 0;

  for (const item of items) {
    rejectedCitations += item.rejectedCitations ?? 0;
    switch (item.claimGrounding) {
      case 'grounded': grounded += 1; break;
      case 'mixed': needsReview += 1; break;
      case 'unsupported': unsupported += 1; break;
      default: break; // advocate instructions are not file claims
    }
  }

  const checked = grounded + needsReview + unsupported;
  const status =
    checked === 0
      ? 'not-applicable'
      : unsupported > 0
        ? 'unsupported'
        : needsReview > 0 || rejectedCitations > 0
          ? 'review'
          : 'grounded';

  const warnings: string[] = [];
  if (unsupported > 0) {
    warnings.push(
      `${unsupported} row${unsupported === 1 ? '' : 's'} have no verified source passage. Treat ${unsupported === 1 ? 'it' : 'them'} as general drafting guidance, not a fact found in the matter files.`
    );
  }
  if (needsReview > 0) {
    warnings.push(
      `${needsReview} row${needsReview === 1 ? '' : 's'} included a quote that failed verification against the cited passage.`
    );
  }
  if (rejectedCitations > 0 && needsReview === 0) {
    warnings.push(`${rejectedCitations} supplied citation${rejectedCitations === 1 ? '' : 's'} were rejected by the passage check.`);
  }
  if (status === 'grounded') {
    warnings.push(`All ${checked} checked row${checked === 1 ? '' : 's'} carry at least one verified passage citation.`);
  }

  return { status, checked, grounded, needsReview, unsupported, rejectedCitations, warnings };
}

/** Attach the report to a structured result without mutating the parser output. */
export function withGrounding<T extends { grounding?: AiGroundingReport }>(result: T, items: Groundable[]): T {
  return { ...result, grounding: buildGroundingReport(items) };
}

export function groundingLabel(status: AiClaimGrounding | undefined): string {
  switch (status) {
    case 'grounded': return 'Grounded in file';
    case 'mixed': return 'Quote check failed';
    case 'unsupported': return 'No verified passage';
    case 'instruction': return 'Your instruction';
    default: return 'Not checked';
  }
}

export function groundingBadgeClass(status: AiClaimGrounding | undefined): string {
  switch (status) {
    case 'grounded': return 'bg-emerald-100 text-emerald-900 hover:bg-emerald-100 text-[10px]';
    case 'mixed': return 'bg-amber-100 text-amber-900 hover:bg-amber-100 text-[10px]';
    case 'unsupported': return 'bg-red-100 text-red-900 hover:bg-red-100 text-[10px]';
    case 'instruction': return 'bg-violet-100 text-violet-900 hover:bg-violet-100 text-[10px]';
    default: return 'text-[10px]';
  }
}
