// LexDrive letterhead templates — Version 6.7.
//
// Law firms do not write on blank paper: every letter opens with the
// firm's banner, pleadings open with the court's caption, memos open with
// a TO/FROM/DATE/RE block. This module holds the three templates the
// editor's Insert > Letterhead submenu offers.
//
// Each template is plain HTML that TipTap parses into real document
// content — once inserted it is ordinary text the writer edits over,
// it autosaves with the document, and it prints exactly as shown.
// (The HTML lives server-side-free on purpose: templates are a writing
// convenience, not data, so nothing in the database or the API changes.)
import { format } from 'date-fns';

export interface Letterhead {
  key: string;
  name: string;
  description: string;
  build: () => string;
}

// The firm's own letterhead: banner, practice lines, the address rule,
// then the Our Ref / Your Ref / Date block every letter starts from.
const mggLetterhead = (): string =>
  [
    '<p style="text-align:center;font-size:1.4rem;font-weight:700;letter-spacing:0.12em;margin:0">MGG LLP</p>',
    '<p style="text-align:center;font-size:0.8rem;margin:0.25rem 0 0">Advocates · Commissioner for Oaths · Notary Public</p>',
    '<p style="text-align:center;font-size:0.72rem;color:#555;margin:0.4rem 0 0">Riverside Drive, Westlands Square, 5th Floor, Nairobi · P.O. Box 12345-00100, Nairobi</p>',
    '<p style="text-align:center;font-size:0.72rem;color:#555;margin:0.15rem 0 0">Tel: +254 20 123 4567 · info@mggllp.co.ke · www.mggllp.co.ke</p>',
    '<hr>',
    `<p style="font-size:0.85rem;margin:0.9rem 0 0"><em>Our Ref:</em> MGG/____/${format(new Date(), 'yyyy')}&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<em>Your Ref:</em> ________</p>`,
    `<p style="font-size:0.85rem;margin:0.35rem 0 0"><em>Date:</em> ${format(new Date(), 'd MMMM yyyy')}</p>`,
    '<p></p>',
  ].join('');

// The court caption: the numbered cause line, the party blocks, and the
// motion heading a filing opens with. Parties are underscores to fill in.
const pleadingCaption = (): string =>
  [
    '<p style="text-align:center;font-weight:700;letter-spacing:0.08em;margin:0">IN THE HIGH COURT OF KENYA</p>',
    '<p style="text-align:center;font-weight:600;margin:0.2rem 0 0">AT NAIROBI</p>',
    '<p style="text-align:center;font-size:0.8rem;margin:0.5rem 0 0">(COMMERCIAL AND TAX DIVISION)</p>',
    `<p style="text-align:center;font-size:0.85rem;margin:0.7rem 0 0">CAUSE NO. ____ OF ${format(new Date(), 'yyyy')}</p>`,
    '<hr>',
    '<p style="text-align:center;margin:0.9rem 0 0"><strong>BETWEEN</strong></p>',
    '<p style="text-align:center;margin:0.5rem 0 0">______________________________</p>',
    '<p style="text-align:center;font-size:0.78rem;margin:0.15rem 0 0">PLAINTIFF</p>',
    '<p style="text-align:center;margin:0.7rem 0 0"><strong>AND</strong></p>',
    '<p style="text-align:center;margin:0.5rem 0 0">______________________________</p>',
    '<p style="text-align:center;font-size:0.78rem;margin:0.15rem 0 0">DEFENDANT</p>',
    '<hr>',
    '<p style="margin:0.9rem 0 0"><strong>NOTICE OF MOTION</strong></p>',
    '<p style="font-size:0.85rem;margin:0.4rem 0 0"><em>(Made under …)</em></p>',
    '<p style="margin:0.5rem 0 0">BE PLEASED THAT …</p>',
  ].join('');

// The internal memo: a bordered TO / FROM / DATE / RE table, the shape
// every chambers memorandum starts from. (Real table — the Version 6.7
// table extension renders it with the same borders Word gives it.)
const memoHeader = (): string =>
  [
    '<table><tbody>',
    '<tr><th colspan="2" style="text-align:center">INTERNAL MEMORANDUM — MGG LLP</th></tr>',
    '<tr><td style="width:22%"><strong>TO</strong></td><td></td></tr>',
    '<tr><td><strong>FROM</strong></td><td></td></tr>',
    `<tr><td><strong>DATE</strong></td><td>${format(new Date(), 'd MMMM yyyy')}</td></tr>`,
    '<tr><td><strong>RE</strong></td><td></td></tr>',
    '</tbody></table>',
    '<p></p>',
  ].join('');

export const LETTERHEADS: Letterhead[] = [
  {
    key: 'mgg-letterhead',
    name: 'MGG LLP letterhead',
    description: 'Firm banner, address rule, Our Ref / Date block — for client letters.',
    build: mggLetterhead,
  },
  {
    key: 'pleading-caption',
    name: 'Court pleading caption',
    description: 'High Court caption with cause number and party blocks — for filings.',
    build: pleadingCaption,
  },
  {
    key: 'memo-header',
    name: 'Internal memo',
    description: 'Bordered TO / FROM / DATE / RE table — for chambers memoranda.',
    build: memoHeader,
  },
];
