// Version 6.45.1 — verbatim statutory text quoted by the fee screens.
//
// The wording below was transcribed from the primary sources on 5 December
// 2026. Keep it verbatim: the fee screens render these strings as quotations,
// so do not paraphrase, re-punctuate or "tidy" them.
//
// Sources of record
//   • Advocates (Remuneration) Order, Legal Notice 64 of 1962, consolidated
//     version dated 31 December 2022, revised by the 24th Annual Supplement
//     (Legal Notice 221 of 2023). Kenya Law lists this as the latest version;
//     no later amendment to the Order was published at the date checked.
//   • Advocates Act, Cap. 16, version dated 26 April 2024, which incorporates
//     the Statute Law (Miscellaneous Amendments) Act, 2024 (Act No. 3 of 2024).
//     Section 45(1)(c) is unchanged by that amendment.

export const ARO_CONSOLIDATED_VERSION = '31 December 2022';
export const ARO_CONSOLIDATED_SOURCE =
  'Kenya Law, The Advocates (Remuneration) Order, Legal Notice 64 of 1962, consolidated version dated 31 December 2022 (revised by the 24th Annual Supplement, Legal Notice 221 of 2023) — https://new.kenyalaw.org/akn/ke/act/ln/1962/64/eng@2022-12-31';

export const ADVOCATES_ACT_VERSION = '26 April 2024';
export const ADVOCATES_ACT_SOURCE =
  'Kenya Law, Advocates Act, Cap. 16, version dated 26 April 2024 (incorporating the Statute Law (Miscellaneous Amendments) Act, 2024) — https://kenyalaw.org/akn/ke/act/1989/18/eng@2024-04-26';

/** Paragraph 49A of the Advocates (Remuneration) Order. This is why criminal
 *  costs go to Schedule 5 whatever the court level. */
export const PARAGRAPH_49A = {
  citation: 'Advocates (Remuneration) Order, Legal Notice 64 of 1962, paragraph 49A',
  heading: 'Costs in criminal cases',
  text: 'Costs in criminal cases, whether in the High Court or subordinate courts, if not agreed or ordered, shall be taxed as between advocate and client under Schedule 5.',
  amendment: 'L.N. 73/1983, s. 5; L.N. 35/2014, s. 3.',
  source: ARO_CONSOLIDATED_SOURCE,
} as const;

/** Section 45(1)(c) of the Advocates Act. This is the written-and-signed
 *  agreement requirement for a criminal fee agreement. The introductory words
 *  of section 45(1) are included so the quotation is not read out of context. */
export const SECTION_45_1_C = {
  citation: 'Advocates Act (Cap. 16), section 45(1)(c)',
  heading: 'Agreements with respect to remuneration',
  intro:
    '(1) Subject to section 46 and whether or not an order is in force under section 44, an advocate and his client may—',
  text: "(c) before, after or in the course of any proceedings in a criminal court or a court martial, make an agreement fixing the amount of the advocate's fee for the conduct thereof, and such agreement shall be valid and binding on the parties provided it is in writing and signed by the client or his agent duly authorized in that behalf.",
  source: ADVOCATES_ACT_SOURCE,
} as const;

/** A short, auditable record of the source check that cleared the earlier
 *  "unverified" caveat. */
export const STATUTE_CHECK = {
  checkedOn: '5 December 2026',
  orderVersion: ARO_CONSOLIDATED_VERSION,
  actVersion: ADVOCATES_ACT_VERSION,
  orderIsLatest: true,
  note:
    'The 31 December 2022 consolidation is the latest version of the Order on Kenya Law and no later amendment was published at the date checked. The Act text is the 26 April 2024 version.',
} as const;
