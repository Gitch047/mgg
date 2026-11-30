// MGG Drive template library — starter HTML skeletons for "New Document".
// Each template carries realistic legal prose so a new document never starts empty.
// content is what TipTap consumes directly (plain HTML).

interface LexTemplate {
  key: string;
  name: string;
  description: string;
  icon: 'blank' | 'nda' | 'engagement' | 'memo' | 'research';
  defaultTitle: string;
  content: string;
}

const blank = `<h2>Untitled Document</h2><p></p>`;

const nda = `<h2>Non-Disclosure Agreement</h2><p>This Non-Disclosure Agreement (the "Agreement") is entered into as of the date of last signature below by and between the parties identified in the clause headed Parties, for the purpose of permitting the exchange of confidential information in connection with a prospective commercial relationship.</p>

<h2>Parties</h2><ul><li><strong>Disclosing Party:</strong> the party disclosing Confidential Information under this Agreement.</li><li><strong>Receiving Party:</strong> the party receiving Confidential Information under this Agreement.</li><li>Each may act in either capacity, and the obligations apply reciprocally where information flows both ways.</li></ul>

<h2>Definition of Confidential Information</h2><p>"Confidential Information" means any non-public information disclosed by one party to the other, whether orally, in writing, or in electronic form, that is designated as confidential or that a reasonable person would understand to be confidential given the nature of the information and the circumstances of disclosure, including business plans, client lists, fee schedules, technical data, and unpublished legal work product. Where the Confidential Information includes personal data, each party shall process that data in accordance with the Data Protection Act, 2019 and the parties shall execute a data processing addendum before any transfer takes place.</p>

<h2>Obligations</h2><p>The Receiving Party shall hold all Confidential Information in strict confidence, use it solely for the Purpose, and disclose it only to those employees and professional advisers who need to know it and who are bound by confidentiality obligations no less protective than those in this Agreement.</p><ul><li>Apply at least the same degree of care used for its own confidential information, and no less than reasonable care.</li><li>Notify the Disclosing Party promptly upon becoming aware of any unauthorised use or disclosure.</li><li>Return or destroy all Confidential Information upon written request.</li></ul>

<h2>Term</h2><p>This Agreement commences on the Effective Date and continues for three (3) years, unless terminated earlier by mutual written agreement. The confidentiality obligations survive termination for a further period of five (5) years with respect to any Confidential Information then held.</p>

<h2>Governing Law and Dispute Resolution</h2><p>This Agreement and any dispute arising out of or in connection with it shall be governed by the laws of Kenya, without regard to conflict-of-laws principles. Any dispute which is not resolved by negotiation within thirty (30) days shall be referred to a single arbitrator appointed by, and arbitration shall be administered by, the Nairobi Centre for International Arbitration in accordance with its Rules. The seat of arbitration shall be Nairobi, and the language of the arbitration shall be English.</p>`;

const engagement = `<h2>Engagement Letter</h2><p>Thank you for instructing our firm. This letter, together with the enclosed terms of business, sets out the basis on which we will act for you. Please read it carefully and sign and return the enclosed copy to confirm your agreement.</p>

<h2>Scope of Engagement</h2><p>We will provide legal services in connection with the matter described in the accompanying matter summary. Our services are limited to that matter as scoped; any further work will require a separate engagement. The scope includes: <em>legal research, document drafting, negotiation support, and attendance at meetings reasonably required to progress the matter.</em></p>

<h2>Fees and Billing</h2><ul><li>Our fees are charged on an hourly basis at the rates set out in the schedule, quoted and payable in Kenya Shillings, calculated in six-minute increments.</li><li>We will issue invoices monthly, payable within thirty (30) days of the date of the invoice. Invoices are subject to value added tax where applicable.</li><li>Disbursements, including court fees, registration and search fees, stamp duty payable under the Stamp Duty Act on transaction documents, and courier charges, will be recharged at cost with supporting receipts.</li><li>We may require a retainer before commencing work, to be held in our client account.</li></ul>

<h2>Responsibilities</h2><p>You agree to provide us promptly with all information and documents reasonably required for us to perform the services, to keep us informed of developments relevant to the matter, and to review our work product in a timely manner. We will keep you informed of material progress and will seek your instructions before taking significant steps on your behalf.</p>

<h2>Termination</h2><p>Either party may terminate this engagement by written notice at any time. You will remain liable for fees and disbursements incurred up to the date of termination. Upon termination, we will deliver your file to you or as you direct, subject to any lien for unpaid fees, and will retain records in accordance with our regulatory obligations under the Law Society of Kenya.</p>

<h2>Governing Law</h2><p>This engagement is governed by the laws of Kenya, and the courts of Kenya have non-exclusive jurisdiction over any dispute arising from it.</p>`;

const memo = `<h2>Client Memo</h2><p><strong>Privileged and confidential attorney work product.</strong> This memorandum is prepared for the internal use of the client team and should not be circulated outside the organisation without prior consent.</p>

<h2>Question Presented</h2><p>Whether the client may terminate the supply agreement at will on thirty days' notice, and if not, what conditions must be satisfied to effect a lawful termination without exposure to a damages claim under the laws of Kenya.</p>

<h2>Short Answer</h2><p>No. The agreement does not contain a unilateral termination-for-convenience clause. Termination will be lawful only if the counterparty is in material breach that remains uncured after the contractual notice period, or if both parties execute a mutual termination deed recording the settlement terms.</p>

<h2>Background</h2><p>The supply agreement was executed in March of this year for a fixed term of twenty-four months and is governed by the laws of Kenya. Clause 9 permits termination for unremedied material breach on fourteen days' written notice. Clause 12 excludes consequential loss but does not cap the counterparty's entitlement to direct damages arising from wrongful termination.</p>

<h2>Analysis</h2><ul><li><strong>Express rights:</strong> the only express termination rights are for material breach and insolvency; neither is currently engaged on the facts as instructed.</li><li><strong>Implied terms:</strong> no term permitting convenience termination should be implied; the agreement is a complete and carefully negotiated instrument.</li><li><strong>Exposure:</strong> a wrongful termination would likely crystallise the counterparty's lost-margin claim for the remainder of the term, presently estimated at KES 18,000,000.</li></ul>

<h2>Recommendation</h2><p>We recommend opening a cure-notice dialogue to document any breach, and in parallel negotiating a mutual exit. If negotiation fails, the dispute may be referred to arbitration at the Nairobi Centre for International Arbitration in accordance with the agreement's dispute resolution clause. We should hold a call this week to align on strategy before any notice is served.</p>`;

const research = `<h2>Case Research Note</h2><p><strong>Research question:</strong> how have the Kenyan courts treated notice periods that expire on a non-business day, and what drafting language avoids the ambiguity in future precedents?</p>

<h2>Issue</h2><p>Where a contractual notice period ends on a weekend or public holiday, it is disputed whether service on the preceding business day is effective, or whether the notice lapses and must be re-served. The point is recurrent in litigation over long-termination chains and in election petitions where timelines are strictly policed.</p>

<h2>Rule</h2><p>Under the Civil Procedure Act and the rules made under it, where the computation of time prescribed by the court or by an agreement would expire on a day the registry is closed, the act may be done on the next day the registry is open, unless the contract provides otherwise. Service provisions are construed strictly, and deemed-service clauses can operate on non-business days even where physical delivery cannot.</p>

<h2>Application</h2><ul><li>In the present matter, the fourteen-day notice period expires on a Sunday; the operative clause is silent on extension, so the default rule applies and expiry rolls to Monday.</li><li>The counterparty's deemed-service clause does not override the computation rule, because it governs when notice takes effect, not how time is counted.</li><li>Drafting for future precedents: specify expressly that "if any period would expire on a non-business day, it shall be extended to the next business day".</li></ul>

<h2>Conclusion</h2><p>Notice served today remains effective, with expiry rolling to Monday. If the counterparty disputes the computation, the point is suitable for determination as a preliminary issue before the trial court, with appeal lying to the Court of Appeal. The precedent bank should be updated with the express-extension language before the next round of contracting.</p>`;

export const TEMPLATES: LexTemplate[] = [
  { key: 'blank', name: 'Blank Document', description: 'A clean page with a title heading. Start from scratch.', icon: 'blank', defaultTitle: 'Untitled Document', content: blank },
  { key: 'nda', name: 'Non-Disclosure Agreement', description: 'Mutual NDA skeleton: parties, definitions, obligations, term, Kenyan governing law.', icon: 'nda', defaultTitle: 'Non-Disclosure Agreement', content: nda },
  { key: 'engagement', name: 'Engagement Letter', description: 'Client onboarding letter: scope, fees in KES, responsibilities, termination.', icon: 'engagement', defaultTitle: 'Engagement Letter', content: engagement },
  { key: 'memo', name: 'Client Memo', description: 'Issue-driven memorandum: question, short answer, analysis, recommendation.', icon: 'memo', defaultTitle: 'Client Memo', content: memo },
  { key: 'research', name: 'Case Research Note', description: 'IRAC research note: issue, rule, application, conclusion.', icon: 'research', defaultTitle: 'Case Research Note', content: research },
];

export function getTemplate(key: string | null | undefined): LexTemplate {
  return TEMPLATES.find((t) => t.key === key) ?? TEMPLATES[0];
}
