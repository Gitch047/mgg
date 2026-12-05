// Version 6.45 — ONE place that guarantees every matter has a fee profile.
//
// Before this file a matter was created by three different doors (the matter
// API, the public intake form and the demo seed) and only the fee dialog could
// create the profile. A matter opened through any other door therefore showed
// "no opening fee details", could not be priced by the diary, and the omission
// was invisible until someone opened the estimate.
//
// The helpers here are deliberately boring: create the ONE opening row, leave
// every legal classification blank, and report exactly what is missing. A blank
// profile is honest; a fabricated schedule is not.

import type { Prisma } from '@prisma/client';

export const SCHEDULE_5 = 'Schedule 5';
export const SCHEDULE_6 = 'Schedule 6';
export const SCHEDULE_7 = 'Schedule 7';
export const CRIMINAL_TRANSACTION_TYPE = 'CRIMINAL';

export const BILLING_BASIS_PART_I = 'SCHEDULE_5_PART_I';
export const BILLING_BASIS_PART_II = 'SCHEDULE_5_PART_II';

/** Schedules the fee dialog offers. The seed may contain more; an unknown
 *  schedule typed by a human is still stored so it can be corrected, not
 *  silently rewritten. */
export const KNOWN_SCHEDULES = [
  'Schedule 1',
  'Schedule 2',
  'Schedule 3',
  'Schedule 5',
  'Schedule 6',
  'Schedule 7',
] as const;

export const CRIMINAL_COURT_LEVELS = ['HIGH_COURT', 'SUBORDINATE'] as const;

/** The statutory Part II factors. The instruction fee is a human decision made
 *  by weighing these; the system never invents it. */
export interface PartIiWorksheet {
  /** Care and labour, number and length of papers, nature and importance,
   *  amount/value, party interests, complexity and all other circumstances. */
  careLabour: string;
  papers: string;
  importance: string;
  value: string;
  partyInterests: string;
  complexity: string;
  otherCircumstances: string;
  /** The authorised human instruction fee. Null/blank means "not assessed yet". */
  instructionFee: number | null;
  drawedBy?: string;
  assessedBy?: string;
  assessedAt?: string;
  quantities: PartIiQuantities;
}

export interface PartIiQuantities {
  drawing: number;
  engrossing: number;
  fairCopying: number;
  perusing: number;
  attendanceQuarterHours: number;
  telephoneQuarterHours: number;
  timeQuarterHours: number;
  letters: number;
  letterFolios: number;
  receivingLetters: number;
  receivingLetterFolios: number;
  formalOpinion: number | null;
  journeyDays: number;
  journeyHours: number;
}

export const EMPTY_PART_II_QUANTITIES: PartIiQuantities = {
  drawing: 0,
  engrossing: 0,
  fairCopying: 0,
  perusing: 0,
  attendanceQuarterHours: 0,
  telephoneQuarterHours: 0,
  timeQuarterHours: 0,
  letters: 0,
  letterFolios: 0,
  receivingLetters: 0,
  receivingLetterFolios: 0,
  formalOpinion: null,
  journeyDays: 0,
  journeyHours: 0,
};

export function emptyPartIiWorksheet(): PartIiWorksheet {
  return {
    careLabour: '',
    papers: '',
    importance: '',
    value: '',
    partyInterests: '',
    complexity: '',
    otherCircumstances: '',
    instructionFee: null,
    quantities: { ...EMPTY_PART_II_QUANTITIES },
  };
}

function numberField(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function textField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Accept JSON from the client but never trust its shape. Unknown keys are
 *  dropped, negative quantities become zero, and an absent worksheet stays
 *  absent rather than being replaced with invented text. */
export function normalisePartIiWorksheet(value: unknown): PartIiWorksheet | null {
  if (value === null || value === undefined) return null;
  let raw: unknown = value;
  if (typeof value === 'string') {
    if (!value.trim()) return null;
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const input = raw as Record<string, unknown>;
  const q = (input.quantities ?? {}) as Record<string, unknown>;
  const quantities: PartIiQuantities = {
    drawing: numberField(q.drawing),
    engrossing: numberField(q.engrossing),
    fairCopying: numberField(q.fairCopying),
    perusing: numberField(q.perusing),
    attendanceQuarterHours: numberField(q.attendanceQuarterHours),
    telephoneQuarterHours: numberField(q.telephoneQuarterHours),
    timeQuarterHours: numberField(q.timeQuarterHours),
    letters: numberField(q.letters),
    letterFolios: numberField(q.letterFolios),
    receivingLetters: numberField(q.receivingLetters),
    receivingLetterFolios: numberField(q.receivingLetterFolios),
    formalOpinion: input.quantities && q.formalOpinion !== null && q.formalOpinion !== undefined && q.formalOpinion !== ''
      ? numberField(q.formalOpinion)
      : null,
    journeyDays: numberField(q.journeyDays),
    journeyHours: numberField(q.journeyHours),
  };
  const instructionFeeRaw = input.instructionFee;
  const instructionFee =
    instructionFeeRaw === null || instructionFeeRaw === undefined || instructionFeeRaw === ''
      ? null
      : numberField(instructionFeeRaw);

  return {
    careLabour: textField(input.careLabour),
    papers: textField(input.papers),
    importance: textField(input.importance),
    value: textField(input.value),
    partyInterests: textField(input.partyInterests),
    complexity: textField(input.complexity),
    otherCircumstances: textField(input.otherCircumstances),
    instructionFee,
    drawedBy: textField(input.drawedBy) || undefined,
    assessedBy: textField(input.assessedBy) || undefined,
    assessedAt: textField(input.assessedAt) || undefined,
    quantities,
  };
}

export function parsePartIiWorksheet(value: string | null | undefined): PartIiWorksheet | null {
  if (!value) return null;
  return normalisePartIiWorksheet(value);
}

export function serialisePartIiWorksheet(worksheet: PartIiWorksheet | null): string | null {
  return worksheet ? JSON.stringify(worksheet) : null;
}

/** A compact view of whether the opening profile is usable. This is derived,
 *  never stored, so it can never disagree with the profile itself. */
export interface ProfileCompleteness {
  state: 'MISSING' | 'NEEDS_CONFIGURATION' | 'COMPLETE';
  missing: string[];
  schedule: string | null;
  transactionType: string | null;
  criminal: boolean;
  billingBasis: string | null;
}

interface CompletenessInput {
  schedule: string | null;
  transactionType: string | null;
  courtLevel: string | null;
  courtName: string | null;
  basis: string | null;
  subjectValue: number | null;
  annualRent: number | null;
  debtAmount: number | null;
  securedAmount: number | null;
  billingBasis: string | null;
  partIiWorksheet: string | null;
  electionInWriting: boolean;
  electionReference: string | null;
  /** Active Part I agreements for this matter. Optional so callers that only
   *  hold the profile row still get a useful answer. */
  hourlyAgreements?: Array<{
    active: boolean;
    writtenAgreement: boolean;
    signedByName: string | null;
    signedAt: Date | string | null;
    rates?: Array<unknown>;
  }>;
}

export function profileCompleteness(
  profile: CompletenessInput | null | undefined
): ProfileCompleteness {
  if (!profile) {
    return {
      state: 'MISSING',
      missing: ['Opening fee profile has not been created'],
      schedule: null,
      transactionType: null,
      criminal: false,
      billingBasis: null,
    };
  }

  const missing: string[] = [];
  const criminal = profile.transactionType === CRIMINAL_TRANSACTION_TYPE;
  if (!profile.transactionType) missing.push('Matter type is not set');
  if (!profile.schedule) missing.push('Schedule is not set');

  if (criminal) {
    if (profile.schedule !== SCHEDULE_5) missing.push('Criminal costs must be assessed under Schedule 5');
    if (!profile.courtName) missing.push('Court name is not recorded');
  } else if (profile.schedule === SCHEDULE_6 || profile.schedule === SCHEDULE_7) {
    if (!profile.courtLevel) missing.push('Court level is not set');
    if (profile.subjectValue === null) missing.push('Subject value of the claim is not set');
  } else if (profile.schedule === 'Schedule 1') {
    if (profile.subjectValue === null && profile.securedAmount === null) {
      missing.push('Consideration or secured amount is not set');
    }
  } else if (profile.schedule === 'Schedule 2') {
    if (profile.annualRent === null) missing.push('Annual rent is not set');
  }

  if (profile.schedule === SCHEDULE_5) {
    // Debt collection uses the inclusive Part II item 7 scale; it is not a
    // Part I/Part II election, so it carries no billing basis or paragraph 22
    // communication of its own.
    const debtCollection = profile.transactionType === 'DEBT';
    if (!debtCollection && !profile.billingBasis) {
      missing.push(criminal
        ? 'Choose Part I (hourly) or Part II (alternative assessment)'
        : 'Choose how Schedule 5 applies to this matter');
    } else if (profile.billingBasis === BILLING_BASIS_PART_II) {
      const worksheet = parsePartIiWorksheet(profile.partIiWorksheet);
      if (!worksheet) {
        missing.push('Part II worksheet has not been started');
      } else {
        if (worksheet.instructionFee === null || worksheet.instructionFee <= 0) {
          missing.push('Part II instruction fee has not been assessed by an authorised person');
        }
        if (!worksheet.careLabour) missing.push('Part II care and labour is not recorded');
        if (!worksheet.papers) missing.push('Part II papers (number and length) is not recorded');
        if (!worksheet.importance) missing.push('Part II nature and importance is not recorded');
        if (!worksheet.value) missing.push('Part II amount/value is not recorded');
        if (!worksheet.partyInterests) missing.push('Part II party interests is not recorded');
        if (!worksheet.complexity) missing.push('Part II complexity is not recorded');
        if (!worksheet.otherCircumstances) missing.push('Part II other circumstances is not recorded');
      }
    } else if (profile.billingBasis === BILLING_BASIS_PART_I) {
      // Part I is only lawful with a written agreement signed by the client.
      // For criminal work the specific requirement is section 45(1)(c) of the
      // Advocates Act; the same written-and-signed standard is enforced here
      // for every Schedule 5 Part I election.
      const activeAgreements = (profile.hourlyAgreements ?? []).filter((agreement) => agreement.active);
      const validAgreement = activeAgreements.find(
        (agreement) =>
          agreement.writtenAgreement &&
          Boolean(agreement.signedByName && agreement.signedByName.trim()) &&
          Boolean(agreement.signedAt) &&
          (agreement.rates?.length ?? 0) > 0
      );
      if (!validAgreement) {
        missing.push(
          criminal
            ? 'A written Schedule 5 Part I agreement signed by the client is required under section 45(1)(c) of the Advocates Act (Cap. 16)'
            : 'A written Schedule 5 Part I agreement signed by the client is required'
        );
      }
    }

    // Paragraph 22: a non-criminal election of Schedule 5 needs a written
    // communication to the client. Criminal work is governed by paragraph 49A
    // and section 45(1)(c) instead, so this safeguard does not apply to it.
    if (!criminal && !debtCollection && !profile.electionInWriting) {
      missing.push('Paragraph 22 election must be communicated to the client in writing');
    }
    if (!criminal && !debtCollection && !profile.electionReference) {
      missing.push('Paragraph 22 election reference is not recorded');
    }
  }

  return {
    state: missing.length === 0 ? 'COMPLETE' : 'NEEDS_CONFIGURATION',
    missing,
    schedule: profile.schedule,
    transactionType: profile.transactionType,
    criminal,
    billingBasis: profile.billingBasis,
  };
}

/** Apply the statutory defaults that a profile must never get wrong:
 *    • criminal work is always Schedule 5, whatever the court level;
 *    • a criminal profile with no basis defaults to Part II assessment;
 *    • a billing basis only exists for Schedule 5, and debt collection uses
 *      the inclusive item 7 scale rather than a Part I/Part II election.
 *  Returning a new object keeps the caller's form values intact. */
export function applyProfileDefaults(input: {
  schedule?: string | null;
  transactionType?: string | null;
  billingBasis?: string | null;
}) {
  const result = { ...input };
  if (result.transactionType === CRIMINAL_TRANSACTION_TYPE) {
    result.schedule = SCHEDULE_5;
    if (!result.billingBasis) result.billingBasis = BILLING_BASIS_PART_II;
  } else if (result.schedule !== SCHEDULE_5 || result.transactionType === 'DEBT') {
    // Only Schedule 5, and not its inclusive debt-collection scale, has a
    // Part I/Part II election. A stale basis on another schedule is cleared.
    result.billingBasis = null;
  }
  return result;
}

/**
 * Create the ONE opening profile for a matter if it is missing. Safe to call
 * repeatedly and safe inside a transaction: matterId is @unique, so a second
 * call can never create a duplicate.
 *
 * The actor name is required by the schema and is only an audit attribution;
 * it does not assert that the actor classified the matter.
 */
export async function ensureMatterFeeProfile(
  tx: Prisma.TransactionClient,
  matterId: string,
  actor: { name: string; id?: string | null }
) {
  return tx.matterFeeProfile.upsert({
    where: { matterId },
    update: {},
    create: {
      matterId,
      createdBy: actor.name,
      createdById: actor.id ?? null,
    },
  });
}

/** The classification a creation route may carry. Nothing is guessed: an
 *  absent value stays absent. */
export interface MatterFeeSeed {
  schedule?: string | null;
  transactionType?: string | null;
  courtLevel?: string | null;
  courtName?: string | null;
  side?: string | null;
  basis?: string | null;
  subjectValue?: number | null;
  annualRent?: number | null;
  debtAmount?: number | null;
  securedAmount?: number | null;
  termYears?: number | null;
  billingBasis?: string | null;
}

export function profileSeedData(seed: MatterFeeSeed | null | undefined) {
  if (!seed) return {};
  const merged = applyProfileDefaults({
    schedule: seed.schedule ?? null,
    transactionType: seed.transactionType ?? null,
    billingBasis: seed.billingBasis ?? null,
  });
  return {
    schedule: merged.schedule ?? null,
    transactionType: merged.transactionType ?? null,
    courtLevel: seed.courtLevel ?? null,
    courtName: seed.courtName ?? null,
    side: seed.side ?? null,
    basis: seed.basis ?? null,
    subjectValue: seed.subjectValue ?? null,
    annualRent: seed.annualRent ?? null,
    debtAmount: seed.debtAmount ?? null,
    securedAmount: seed.securedAmount ?? null,
    termYears: seed.termYears ?? null,
    billingBasis: merged.billingBasis ?? null,
  };
}
