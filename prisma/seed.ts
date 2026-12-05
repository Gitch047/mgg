// MGG Drive seed — idempotent: wipes all tables, then recreates the demo universe.
// Run with: npm run db:seed (DEVELOPMENT / EVALUATION ONLY)
//
// All names, facts, figures and documents below are SYNTHETIC training data.
// They are written to look like a real litigation file, not to describe a real
// client or a real court record.
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../src/lib/password'

if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed demo accounts into a production database. Use the first-run /setup wizard instead.')
}

const prisma = new PrismaClient()

type DocBlock = [heading: string, body: string];

function htmlDoc(title: string, intro: string, blocks: DocBlock[]): string {
  return `<h2>${title}</h2><p>${intro}</p>` +
    blocks.map(([heading, body]) => `<h2>${heading}</h2><p>${body}</p>`).join('');
}

interface AroRuleSeed {
  code: string;
  label: string;
  category: string;
  schedule?: string | null;
  paragraph?: string | null;
  transactionType?: string | null;
  courtLevel?: string | null;
  side?: string | null;
  appliesWhen?: string;
  basis?: string;
  valueFrom?: number | null;
  valueTo?: number | null;
  fixedAmount?: number;
  ratePercent?: number | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  multiplier?: number;
  unit?: string;
  quantityKey?: string | null;
  active?: boolean;
}

// Every figure is typed in from the cited Order. Defaults keep the seed compact
// without hiding what a rule does when it is shown in the rule library.
function aroRule(rule: AroRuleSeed) {
  return {
    schedule: null,
    paragraph: null,
    transactionType: 'GENERAL',
    courtLevel: null,
    side: 'ANY',
    appliesWhen: 'ANY',
    basis: 'FIXED',
    valueFrom: null,
    valueTo: null,
    fixedAmount: 0,
    ratePercent: null,
    minAmount: null,
    maxAmount: null,
    multiplier: 1,
    unit: 'ITEM',
    quantityKey: null,
    active: true,
    ...rule,
  };
}

// The figures below are read from the Kenya Law consolidated Advocates
// (Remuneration) Order, version dated 31 December 2022, and cross-checked
// against the Law Society of Kenya copy of L.N. 35/2014, pp. 279–299. Kenya Law
// lists the 2022 consolidation as the latest version and no later amendment to
// the Order had been published at the last check. Paragraph 49A and section
// 45(1)(c) of the Advocates Act are transcribed verbatim in src/lib/aro-statute.ts.
// The court-filing placeholder stays inactive until the current Judiciary fee
// schedule is entered.
const ARO_SOURCE = 'Kenya Law consolidated Advocates (Remuneration) Order, Legal Notice 64 of 1962, version dated 31 December 2022 (revised by the 24th Annual Supplement, Legal Notice 221 of 2023) — https://new.kenyalaw.org/akn/ke/act/ln/1962/64/eng@2022-12-31 ; page references from the Law Society of Kenya copy of L.N. 35/2014, pp. 279–299 — https://lsk.or.ke/wp-content/uploads/2023/11/advocates-act-remuneration-amendment-order-2014.pdf';

async function main() {
  console.log('Seeding MGG Drive...');

  // Idempotent: wipe everything first (grants point at users/folders/documents,
  // so they go FIRST; documents before folders before matters).
  await prisma.notification.deleteMany();
  await prisma.deletionRequest.deleteMany();
  await prisma.contentDeletionRequest.deleteMany();
  await prisma.calendarReminder.deleteMany();
  await prisma.ownerSummaryLog.deleteMany();
  await prisma.workMaterial.deleteMany();
  await prisma.draftCharge.deleteMany();
  await prisma.matterCostLine.deleteMany();
  await prisma.matterFeeProfile.deleteMany();
  await prisma.aroRule.deleteMany();
  await prisma.aroRuleSet.deleteMany();
  await prisma.calendarEvent.deleteMany();
  await prisma.inviteToken.deleteMany();
  await prisma.resourceGrant.deleteMany();
  await prisma.timeEntry.deleteMany();
  await prisma.matterHourlyAgreement.deleteMany();
  await prisma.clientExpense.deleteMany();
  await prisma.clientVisit.deleteMany();
  await prisma.recycleBatch.deleteMany();
  await prisma.auditEntry.deleteMany();
  await prisma.document.deleteMany();
  await prisma.folder.deleteMany();
  await prisma.matter.deleteMany();
  await prisma.client.deleteMany();
  await prisma.courtHearingLink.deleteMany();
  await prisma.court.deleteMany();
  await prisma.billingRuleSet.deleteMany();
  await prisma.billingRule.deleteMany();
  await prisma.department.deleteMany();
  await prisma.user.deleteMany();

  const now = Date.now();
  const daysAgo = (d: number, h = 0) => new Date(now - d * 24 * 60 * 60 * 1000 - h * 60 * 60 * 1000);

  // One shared demo password for the six evaluation accounts (mgg1234).
  const demoPasswordHash = hashPassword('mgg1234');

  // Version 6.43 — the seven-department firm directory. These are maintained
  // through the Department management dialog; the seed only establishes them.
  const departmentNames = [
    'Litigation',
    'Conveyancing',
    'Corporate & Commercial',
    'Employment & Labour',
    'Family',
    'Criminal',
    'Land & Environment',
  ];
  const departments = await Promise.all(
    departmentNames.map((name) => prisma.department.create({ data: { name } }))
  );
  const litigation = departments.find((department) => department.name === 'Litigation')!;
  const conveyancing = departments.find((department) => department.name === 'Conveyancing')!;

  // Only `nova` is referenced again below. ADMIN is provisioned through /setup
  // or ADMIN_SEED_EMAIL/ADMIN_SEED_PASSWORD so a reseed never invents one.
  const [_gicharuK, _kennethM, _gicharuM, _david, _catherine, nova] = await Promise.all([
    prisma.user.create({ data: { name: 'Gicharu K', email: 'gicharu.k@mgg.co.ke', role: 5, departmentId: litigation.id, passwordHash: demoPasswordHash } }),
    prisma.user.create({ data: { name: 'Kenneth M', email: 'kenneth.m@mgg.co.ke', role: 5, departmentId: litigation.id, passwordHash: demoPasswordHash } }),
    prisma.user.create({ data: { name: 'Gicharu M', email: 'gicharu.m@mgg.co.ke', role: 5, departmentId: conveyancing.id, passwordHash: demoPasswordHash } }),
    prisma.user.create({ data: { name: 'David Karanja', email: 'david.karanja@mgg.co.ke', role: 4, departmentId: litigation.id, passwordHash: demoPasswordHash } }),
    prisma.user.create({ data: { name: 'Catherine Muthoni', email: 'catherine.muthoni@mgg.co.ke', role: 3, departmentId: litigation.id, passwordHash: demoPasswordHash } }),
    prisma.user.create({ data: { name: 'Nova Ondari', email: 'nova.ondari@mgg.co.ke', role: 1, isClient: true, passwordHash: demoPasswordHash } }),
  ]);
  const seedAdminEmail = process.env.ADMIN_SEED_EMAIL?.trim().toLowerCase() ?? '';
  const seedAdminPassword = process.env.ADMIN_SEED_PASSWORD ?? '';
  const demoEmails = [_gicharuK.email, _kennethM.email, _gicharuM.email, _david.email, _catherine.email, nova.email];
  if (seedAdminEmail && seedAdminPassword.length >= 12 && !demoEmails.includes(seedAdminEmail)) {
    await prisma.user.create({
      data: {
        name: 'MGG Supreme Admin',
        email: seedAdminEmail,
        role: 6,
        isClient: false,
        passwordHash: hashPassword(seedAdminPassword),
      },
    });
  } else {
    console.warn('seed: no ADMIN created — open /setup with the server\'s SETUP_TOKEN, or set ADMIN_SEED_EMAIL/ADMIN_SEED_PASSWORD and reseed.');
  }

  // Five realistic-looking demo matters. Every fact below is invented.
  const [mary, samuel, Allan, josphine, riverbend] = await Promise.all([
    prisma.client.create({ data: { name: 'Mary Wanjiku Kamau', industry: 'Private Client — Land' } }),
    prisma.client.create({ data: { name: 'Samuel Odhiambo Onyango', industry: 'Private Client — Personal Injury' } }),
    prisma.client.create({ data: { name: 'Allan Kiptoo', industry: 'Private Client — Criminal Defence' } }),
    prisma.client.create({ data: { name: 'Josphine Atieno Omondi', industry: 'Private Client — Election Petition' } }),
    prisma.client.create({ data: { name: 'Riverbend Supplies Limited', industry: 'Manufacturing & Distribution' } }),
  ]);

  const [landMatter, civilMatter, criminalMatter, electionMatter, contractMatter] = await Promise.all([
    prisma.matter.create({
      data: {
        name: 'Kamau v. Mwangi — Title and Boundary Dispute',
        reference: 'LAND-001',
        clientId: mary.id,
        responsibleUserId: _david.id,
        createdById: _gicharuK.id,
      },
    }),
    prisma.matter.create({
      data: {
        name: 'Odhiambo v. Nairobi Metro Bus Services — Personal Injury Claim',
        reference: 'CIV-001',
        clientId: samuel.id,
        responsibleUserId: _catherine.id,
        createdById: _gicharuK.id,
      },
    }),
    prisma.matter.create({
      data: {
        name: 'Republic v. Allan Kiptoo — Fraud and False Accounting',
        reference: 'CRIM-001',
        clientId: Allan.id,
        responsibleUserId: _david.id,
        createdById: _gicharuK.id,
      },
    }),
    prisma.matter.create({
      data: {
        name: 'Omondi v. County Returning Officer & Others — Election Petition',
        reference: 'ELEC-001',
        clientId: josphine.id,
        responsibleUserId: _catherine.id,
        createdById: _gicharuK.id,
      },
    }),
    prisma.matter.create({
      data: {
        name: 'Riverbend Supplies v. Eastline Logistics — Breach of Supply Contract',
        reference: 'CONTRACT-001',
        clientId: riverbend.id,
        responsibleUserId: _david.id,
        createdById: _gicharuK.id,
      },
    }),
  ]);

  const [landPleadings, landEvidence, landCorrespondence, landOrders, civilPleadings, civilMedical, civilRecord, criminalDefence, criminalStatement, criminalRecord, criminalBail, electionPetition, electionAffidavits, electionRecords, electionJudgment, contractPleadings, contractEvidence, contractDecree] = await Promise.all([
    prisma.folder.create({ data: { name: 'Pleadings', matterId: landMatter.id } }),
    prisma.folder.create({ data: { name: 'Client Evidence', matterId: landMatter.id } }),
    prisma.folder.create({ data: { name: 'Correspondence', matterId: landMatter.id } }),
    prisma.folder.create({ data: { name: 'Court Orders', matterId: landMatter.id } }),
    prisma.folder.create({ data: { name: 'Pleadings', matterId: civilMatter.id } }),
    prisma.folder.create({ data: { name: 'Medical Evidence', matterId: civilMatter.id } }),
    prisma.folder.create({ data: { name: 'Court Record', matterId: civilMatter.id } }),
    prisma.folder.create({ data: { name: 'Defence', matterId: criminalMatter.id } }),
    prisma.folder.create({ data: { name: 'Client Statement', matterId: criminalMatter.id } }),
    prisma.folder.create({ data: { name: 'Court Record', matterId: criminalMatter.id } }),
    prisma.folder.create({ data: { name: 'Bail & Bond', matterId: criminalMatter.id } }),
    prisma.folder.create({ data: { name: 'Petition', matterId: electionMatter.id } }),
    prisma.folder.create({ data: { name: 'Affidavits', matterId: electionMatter.id } }),
    prisma.folder.create({ data: { name: 'Election Records', matterId: electionMatter.id } }),
    prisma.folder.create({ data: { name: 'Judgment', matterId: electionMatter.id } }),
    prisma.folder.create({ data: { name: 'Pleadings', matterId: contractMatter.id } }),
    prisma.folder.create({ data: { name: 'Evidence', matterId: contractMatter.id } }),
    prisma.folder.create({ data: { name: 'Decree', matterId: contractMatter.id } }),
  ]);
  // One live subfolder: Correspondence sits inside Client Evidence.
  await prisma.folder.update({ where: { id: landCorrespondence.id }, data: { parentId: landEvidence.id } });

  const demoDocs = [
    {
      title: 'Client Statement — Mary Wanjiku Kamau',
      content: htmlDoc('Client Statement — Mary Wanjiku Kamau', 'Taken at the offices of MGG Drive on 4 October 2026. The client read the note back and confirmed it was accurate.', [
        ['Background', 'The client says the family has occupied the parcel at Kib patha, Nakuru County, since 1998. The title deed was issued to the defendant in 2011. The client says the registration was made without notice to the family and without a lawful Land Control Board consent.'],
        ['Dispute and loss', 'The defendant fenced the northern boundary in August 2026 and removed two water tanks. The client estimates the value of the land at KES 18,000,000 and says the fence has blocked access to the homestead.'],
        ['Instructions', 'The client wants a declaration of ownership, an order to remove the fence and damages for interference. She can attend court on weekday mornings and can produce the older purchase receipts.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: null, days: 2, hours: 4,
    },
    {
      title: 'Affidavit in Support of Petition — Mary Wanjiku Kamau',
      content: htmlDoc('Affidavit in Support of Petition — Mary Wanjiku Kamau', 'Sworn before a commissioner for oaths at Nakuru. This is synthetic training content.', [
        ['Deponent and depositions', 'I, Mary Wanjiku Kamau, of Nakuru County, do make oath and say that I am the petitioner in this suit and that I have read the petition filed herein. The facts stated in the petition are true to the best of my knowledge.'],
        ['Possession and value', 'My family has been in continuous possession of the suit land since 1998. A valuation prepared for the family in September 2026 places the open market value at KES 18,000,000. The respondent entered the land in August 2026 and erected a fence.'],
        ['Documents exhibited', 'Exhibits MWK-1 to MWK-4 are the purchase receipts, the registry search, the photographs of the fence and the copy of the Land Control Board search. None of these documents has been filed in any other suit between the same parties.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: landPleadings.id, days: 1, hours: 6,
    },
    {
      title: 'Land Registry Search and Title Deed Copy',
      content: htmlDoc('Land Registry Search and Title Deed Copy', 'Certified copy obtained from the Nakuru registry on 29 September 2026.', [
        ['Register details', 'The search shows the parcel registered in the name of the respondent on 14 June 2011 under a transfer dated 2 June 2011. The register records no caveat or caution as at the date of search.'],
        ['Supporting receipts', 'The client produced three receipts dated between 1998 and 2004. The names on the receipts match the client’s late husband. Counsel should reconcile the receipt names before filing.'],
        ['Registry note', 'The registry file was missing pages 7 to 9 when the search was requested. A follow-up request has been filed and the response is awaited.'],
      ]),
      templateKey: 'research', matterId: landMatter.id, folderId: landEvidence.id, days: 4, hours: 2,
    },
    {
      title: 'Consent Order — Survey and Boundary Markers',
      content: htmlDoc('Consent Order — Survey and Boundary Markers', 'Draft consent order circulated to the respondent’s advocates on 12 October 2026. Not yet signed by the court.', [
        ['Terms proposed', 'The parties agree that a licensed surveyor shall visit the suit land within 14 days of the order and place temporary markers on the disputed boundary. Both parties shall be given three days’ notice of the visit.'],
        ['Preservation of the land', 'Until the petition is heard, the respondent shall not erect further structures, cut boundary trees or impede access to the homestead. The existing fence shall remain but shall not be extended.'],
        ['Costs', 'The surveyor’s fee shall be shared equally and each party shall bear its own legal costs on this application. The draft is for internal review only until counsel signs.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: landOrders.id, days: 3, hours: 5,
    },
    {
      title: 'Letter to Lands Registry — 14 October Mark-Up',
      content: htmlDoc('Letter to Lands Registry — 14 October Mark-Up', 'Internal mark-up of the letter asking the registry to produce the missing pages and certify the search.', [
        ['Requested records', 'The letter asks for certified copies of the transfer instrument, the Land Control Board consent and all filed correspondence relating to the 2011 registration. The registry is asked to respond within 14 days.'],
        ['Internal review only', 'This version is for internal review only. Do not send until the partner confirms the wording of the request for the Land Control Board consent.'],
        ['Filing note', 'Once sent, scan the stamped copy into the Client Evidence folder and add the due date to the matter calendar.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: landCorrespondence.id, days: 2, hours: 7,
    },
    {
      title: 'Client Statement — Samuel Odhiambo',
      content: htmlDoc('Client Statement — Samuel Odhiambo', 'Recorded at the client’s home on 1 October 2026 after the file was opened.', [
        ['The incident', 'The client says he was a passenger in a Nairobi Metro Bus on 12 July 2026 when the vehicle left the lane near Kenyatta Avenue and struck a tree. He was taken to Kenyatta National Hospital by ambulance.'],
        ['Injuries and treatment', 'He fractured his right leg and stayed in hospital for eleven days. He still attends physiotherapy twice a week and cannot return to his work as a warehouse assistant.'],
        ['Witnesses', 'A fellow passenger gave him a phone number and the bus conductor was named in the police abstract. The client asks that both be traced before the pre-trial conference.'],
      ]),
      templateKey: null, matterId: civilMatter.id, folderId: null, days: 3, hours: 8,
    },
    {
      title: 'Plaint and Particulars of Injury',
      content: htmlDoc('Plaint and Particulars of Injury', 'Draft plaint filed in the High Court at Nairobi, Civil Division. Synthetic claim.', [
        ['Parties and claim', 'The plaintiff claims damages for personal injury arising from the road accident of 12 July 2026. The defendant is the registered owner and operator of the bus.'],
        ['Particulars of negligence', 'The plaintiff pleads that the defendant’s driver failed to keep a proper lookout, drove at a speed unsafe for the road condition and failed to brake or steer so as to avoid the collision.'],
        ['Particulars of injury', 'Fracture of the right tibia, soft tissue injuries to the right shoulder and psychological distress. The plaintiff claims general damages, special damages of KES 214,000 and costs of the suit.'],
      ]),
      templateKey: null, matterId: civilMatter.id, folderId: civilPleadings.id, days: 2, hours: 3,
    },
    {
      title: 'Medical Report — Dr. A. O. Otieno',
      content: htmlDoc('Medical Report — Dr. A. O. Otieno', 'Report dated 20 September 2026 prepared for the personal injury claim.', [
        ['Examination', 'I examined the claimant on 18 September 2026. He walks with a mild limp and the right ankle has reduced range of movement. The fracture has united, but physiotherapy remains necessary.'],
        ['Opinion', 'The injuries are consistent with a road traffic accident of the type described. I assess permanent partial disability at twelve percent. Future physiotherapy is estimated at six further sessions.'],
        ['Fees', 'The report fee of KES 35,000 has been paid and a receipt is held with the medical evidence bundle.'],
      ]),
      templateKey: 'research', matterId: civilMatter.id, folderId: civilMedical.id, days: 5, hours: 1,
    },
    {
      title: 'Judgment on Liability and Quantum',
      content: htmlDoc('Judgment on Liability and Quantum', 'Judgment delivered in Nairobi on 9 October 2026. Synthetic training text.', [
        ['Liability', 'The court found the defendant fully liable after the driver admitted in cross-examination that he had been using a mobile phone shortly before the collision. The plaintiff’s evidence was not contradicted on the point.'],
        ['Quantum', 'General damages of KES 2,800,000 are awarded for pain, suffering and loss of amenity. Special damages of KES 214,000 are awarded as pleaded and proved. Interest runs from the date of judgment until payment.'],
        ['Orders', 'Judgment is entered for the plaintiff against the defendant with costs. The file is closed save for taxation of costs and recovery of the decretal sum.'],
      ]),
      templateKey: null, matterId: civilMatter.id, folderId: civilRecord.id, days: 6, hours: 4,
    },
    {
      title: 'Client Statement — Allan Kiptoo (Confidential)',
      content: htmlDoc('Client Statement — Allan Kiptoo (Confidential)', 'Recorded in the cells on 5 October 2026 in the presence of counsel. Confidential — do not circulate outside the defence team.', [
        ['Account of the transaction', 'The client denies authorising the two disputed journal entries. He says the finance manager gave the instructions and that he signed the batch file only after being told it was a routine month-end entry.'],
        ['Personal circumstances', 'The client is twenty-eight years old, has no previous conviction and is the primary caregiver for his younger sister. His employer has suspended him pending the case.'],
        ['Instructions', 'He pleads not guilty and asks that the bail application be pressed. He can produce the email thread and the original batch file if the court grants bail.'],
      ]),
      templateKey: null, matterId: criminalMatter.id, folderId: criminalStatement.id, days: 1, hours: 2, confidential: true,
    },
    {
      title: 'Charge Sheet and Particulars',
      content: htmlDoc('Charge Sheet and Particulars', 'Criminal Case No. 18 of 2026 at the Milimani Law Courts. Synthetic charge sheet.', [
        ['Count one', 'Stealing by a person employed, contrary to section 281 of the Penal Code. The particulars allege that on 3 August 2026 the accused stole KES 4,600,000 belonging to his employer.'],
        ['Count two', 'False accounting, contrary to section 349 of the Penal Code. The particulars allege that the accused made two false entries in the company ledger to conceal the missing amount.'],
        ['Plea', 'The accused pleaded not guilty to both counts. The matter was fixed for bail hearing and pre-trial conference.'],
      ]),
      templateKey: null, matterId: criminalMatter.id, folderId: criminalRecord.id, days: 7, hours: 3,
    },
    {
      title: 'Bail Application and Supporting Affidavit',
      content: htmlDoc('Bail Application and Supporting Affidavit', 'Filed on behalf of the accused on 7 October 2026.', [
        ['Grounds', 'The application asks for bail on the grounds that the accused has a fixed residence, has not attempted to leave the country and is likely to attend court if released.'],
        ['Proposed sureties', 'Two proposed sureties are employees of the accused’s church and a neighbour. Each offers a bond of KES 500,000 and can produce identity documents and title deeds.'],
        ['Conditions sought', 'The defence asks for reporting twice weekly at the nearest police station, surrender of the passport and a prohibition on contacting prosecution witnesses.'],
      ]),
      templateKey: null, matterId: criminalMatter.id, folderId: criminalBail.id, days: 4, hours: 6,
    },
    {
      title: 'Ruling on Bail Application',
      content: htmlDoc('Ruling on Bail Application', 'Ruling delivered at Milimani Law Courts on 15 October 2026. Synthetic training text.', [
        ['Finding', 'The court was satisfied that the accused is not a flight risk and that the proposed sureties are suitable. Bail was granted on the conditions proposed by the defence with one addition.'],
        ['Conditions', 'The accused shall report to the Kasarani police station every Monday and Thursday, deposit his passport with the court and shall not contact the complainant’s finance staff except through counsel.'],
        ['Next step', 'The matter is set down for pre-trial conference on a date to be fixed by the registry. The defence shall file witness statements within fourteen days.'],
      ]),
      templateKey: null, matterId: criminalMatter.id, folderId: criminalRecord.id, days: 2, hours: 9,
    },
    {
      title: 'Defence Witness Statements',
      content: htmlDoc('Defence Witness Statements', 'Three draft statements prepared for the defence file. None has been filed yet.', [
        ['Statement of Grace W., finance assistant', 'She says the disputed journal entries were sent by the finance manager with a note that they were corrections to an earlier batch. She did not see the accused alter the ledger.'],
        ['Statement of Peter K., colleague', 'He says the accused was on leave from 1 to 5 August 2026 and was not in the office on the date in count one. He saw the email thread the following week.'],
        ['Review note', 'Counsel should confirm the leave dates against the human resources records before any statement is filed.'],
      ]),
      templateKey: 'memo', matterId: criminalMatter.id, folderId: criminalDefence.id, days: 3, hours: 4,
    },
    {
      title: 'Election Petition — Grounds and Reliefs',
      content: htmlDoc('Election Petition — Grounds and Reliefs', 'Draft petition filed in the High Court at Nairobi, Election Petition No. 4 of 2026. Synthetic training text.', [
        ['Petitioner and respondents', 'The petitioner was a candidate for the Kondele ward seat. The respondents are the County Returning Officer, the Independent Electoral and Boundaries Commission and the declared winner.'],
        ['Grounds', 'The petition alleges that Form 76B totals were not reconciled with the polling station tally sheets, that four polling stations recorded more votes than registered voters and that agents were denied access to the tally room.'],
        ['Reliefs sought', 'A declaration that the election was void, an order for a fresh election and costs. The petitioner asks that the court inspect the ballot boxes and the electronic results transmission record.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionPetition.id, days: 1, hours: 5,
    },
    {
      title: 'Affidavit of Josphine Atieno Omondi',
      content: htmlDoc('Affidavit of Josphine Atieno Omondi', 'Sworn at Nairobi on 6 October 2026 in support of the election petition.', [
        ['Interest in the petition', 'I was a duly nominated candidate for the Kondele ward seat and was declared the runner-up. I have an interest in the result and in the accuracy of the tally.'],
        ['Irregularities observed', 'At three polling stations my agents were refused copies of the statutory forms. At two others the posted totals did not match the figures read out at the counting table.'],
        ['Exhibits', 'Annexures JA-1 to JA-6 are the agent reports, photographs of the tally sheets and my letter of complaint to the returning officer. I believe the results were affected by the irregularities.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionAffidavits.id, days: 2, hours: 2,
    },
    {
      title: 'Affidavit of Poll Agent — Kondele Ward',
      content: htmlDoc('Affidavit of Poll Agent — Kondele Ward', 'Sworn by the petitioner’s polling agent at the Kondele Primary School station.', [
        ['Role at the station', 'I was the duly appointed agent of the petitioner and was present throughout counting. I signed the station form under protest.'],
        ['Discrepancy', 'The presiding officer announced 812 votes for the declared winner, but the Form 76B posted outside the station showed 842. I raised the difference on the spot and it was not corrected.'],
        ['Request to court', 'I ask the court to call for the original Form 76B, the ballot box and the polling diary for this station.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionAffidavits.id, days: 3, hours: 7,
    },
    {
      title: 'Form 76B and Tally Records',
      content: htmlDoc('Form 76B and Tally Records', 'Certified copies obtained from the returning officer on 8 October 2026. Filed bundle index.', [
        ['Documents in the bundle', 'The bundle contains twelve Form 76B returns, the ward tally sheet, the polling diaries for four stations and the complaints register maintained at the tally centre.'],
        ['Disputed entries', 'Pages 4, 7 and 10 bear handwritten alterations that are not initialled. Counsel should seek an explanation in the returning officer’s affidavit.'],
        ['Chain of custody', 'The originals remain with the commission. An application for inspection and preservation has been drafted but not yet filed.'],
      ]),
      templateKey: 'research', matterId: electionMatter.id, folderId: electionRecords.id, days: 4, hours: 1,
    },
    {
      title: 'Judgment — Election Petition No. 4 of 2026',
      content: htmlDoc('Judgment — Election Petition No. 4 of 2026', 'Judgment delivered at Nairobi on 21 October 2026. Synthetic training text.', [
        ['Findings on the tally', 'The court found that the discrepancy at three polling stations was not explained and that the returning officer failed to produce the polling diaries for those stations. The petition succeeded on that ground alone.'],
        ['Orders', 'The election of the second respondent is declared void. A certificate is issued to the commission to guide the conduct of a fresh election within the statutory period. Each party bears its own costs.'],
        ['File note', 'The judgment is final for training purposes. Any appeal would be a separate matter and must be opened with a new reference.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionJudgment.id, days: 5, hours: 8,
    },
    {
      title: 'Secure Witness Note (Confidential)',
      content: htmlDoc('Secure Witness Note (Confidential)', 'Prepared by counsel after a protected witness interview. Confidential — Admin only unless the marker is removed.', [
        ['Witness identity withheld', 'The witness asked that their name not be recorded in the petition bundle. The note is stored here so the defence team can locate the original interview record without exposing the identity.'],
        ['Information given', 'The witness described an instruction to move tally sheets between two tables after the count had closed. The information is corroborated by one agent report already on file.'],
        ['Handling', 'Do not include this note in any filing. Any request to disclose it must be referred to the partner and the Admin.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionAffidavits.id, days: 2, hours: 6, confidential: true,
    },
    {
      title: 'Client Statement — Riverbend Supplies Ltd',
      content: htmlDoc('Client Statement — Riverbend Supplies Ltd', 'Recorded with the client’s operations director on 3 October 2026.', [
        ['Contract background', 'The company supplied packaging material to Eastline Logistics under a written supply agreement signed in February 2026. Deliveries ran until August 2026, when the buyer stopped accepting shipments.'],
        ['Breach and loss', 'The buyer has not paid three invoices totalling KES 9,450,000. The client says the buyer continued to use the material and rejected only the September shipment after a change of management.'],
        ['Instructions', 'The client wants recovery of the unpaid invoices, interest and costs. It prefers negotiation but has authorised filing if there is no payment within fourteen days.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: null, days: 2, hours: 11,
    },
    {
      title: 'Supply Agreement — Executed Copy',
      content: htmlDoc('Supply Agreement — Executed Copy', 'Signed copy of the supply agreement dated 12 February 2026. Synthetic training document.', [
        ['Scope and service credit', 'The seller shall supply corrugated packaging to the buyer’s Mombasa depot. If a delivery is more than five working days late, the buyer may claim a service credit of two percent of the invoice value for that shipment.'],
        ['Payment and liability', 'Invoices are payable within thirty days. Each party’s liability is capped at the total value of invoices in the preceding three months, except for fraud, willful misconduct and breach of confidentiality.'],
        ['Termination', 'Either party may terminate on sixty days’ written notice. Outstanding invoices become due immediately on termination.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: contractEvidence.id, days: 3, hours: 2,
    },
    {
      title: 'Statement of Claim — Breach of Supply Contract',
      content: htmlDoc('Statement of Claim — Breach of Supply Contract', 'Draft statement of claim prepared for filing in the High Court Commercial Division.', [
        ['Claim', 'The claimant claims KES 9,450,000 being the unpaid value of three invoices, interest at court rates and costs. The claimant also seeks a declaration that the respondent wrongfully rejected the September shipment.'],
        ['Breach pleaded', 'The respondent failed to pay within thirty days of invoice and, without lawful excuse, refused to accept conforming goods tendered at the Mombasa depot on 9 September 2026.'],
        ['Alternative plea', 'If the contract is found to have been terminated earlier, the claimant pleads quantum meruit for the goods accepted and used by the respondent.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: contractPleadings.id, days: 1, hours: 9,
    },
    {
      title: 'Affidavit in Support of Summary Judgment',
      content: htmlDoc('Affidavit in Support of Summary Judgment', 'Sworn by the operations director of Riverbend Supplies Limited on 10 October 2026.', [
        ['Capacity and documents', 'I am the operations director and I have authority to swear this affidavit. The exhibits are the executed agreement, the three invoices, the delivery notes and the respondent’s email of 11 September 2026.'],
        ['No defence on the papers', 'The respondent has not paid the invoices and has not raised a bona fide defence in the correspondence exhibited. The deponent asks the court to enter summary judgment.'],
        ['Prayer', 'I pray for judgment as claimed, interest from the due dates and costs of the application.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: contractPleadings.id, days: 2, hours: 5,
    },
    {
      title: 'Decree — Judgment for Damages and Costs',
      content: htmlDoc('Decree — Judgment for Damages and Costs', 'Decree issued after judgment in the commercial claim. Synthetic training text.', [
        ['Judgment sum', 'The court entered judgment for the claimant for KES 9,450,000 with interest at court rates from the respective due dates until payment in full.'],
        ['Costs', 'Costs are awarded to the claimant and are to be taxed if not agreed. The respondent shall pay the decretal sum within thirty days of service of this decree.'],
        ['Enforcement note', 'If payment is not made, the claimant may apply for a warrant of attachment. File the stamped decree and the service affidavit in this folder before issuing execution.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: contractDecree.id, days: 4, hours: 10,
    },
    {
      title: 'Judgment — Title and Boundary Dispute',
      content: htmlDoc('Judgment — Title and Boundary Dispute', 'Judgment delivered at the Environment & Land Court, Nakuru, on 24 October 2026. Synthetic training text.', [
        ['Findings', 'The court found that the 2011 registration was made without the requisite Land Control Board consent and that the petitioner’s family had remained in open possession of the northern portion since 1998. The registry file pages produced on follow-up supported the chronology in the affidavit.'],
        ['Orders', 'The court declares that the defendant holds the northern portion in trust for the petitioner, orders removal of the fence within twenty-one days and restrains further interference with the homestead access path.'],
        ['Costs', 'The defendant pays the petitioner’s costs. Any surveyor’s fee already paid under the earlier consent order is credited against those costs.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: landOrders.id, days: 3, hours: 1,
    },
    {
      title: 'Decree — Declaration and Removal of Fence',
      content: htmlDoc('Decree — Declaration and Removal of Fence', 'Decree extracted after judgment and sealed by the Nakuru registry. Synthetic training document.', [
        ['Decretal order', 'The respondent shall remove the fence on the northern boundary within twenty-one days of service and shall not obstruct the access path to the petitioner’s homestead.'],
        ['Enforcement note', 'The bailiff’s return of service and photographs of the removed fence must be filed in Client Evidence before execution is closed.'],
        ['Costs', 'Costs are assessed at KES 185,000 after taxation and are recoverable with interest at court rates from the date of taxation.'],
      ]),
      templateKey: null, matterId: landMatter.id, folderId: landOrders.id, days: 1, hours: 4,
    },
    {
      title: 'Decree — Personal Injury Damages',
      content: htmlDoc('Decree — Personal Injury Damages', 'Decree issued in Nairobi after the judgment on liability and quantum. Synthetic training document.', [
        ['Judgment sum', 'The claimant recovers KES 2,800,000 in general damages and KES 214,000 in special damages, with interest at court rates from 9 October 2026 until payment in full.'],
        ['Costs', 'Costs are awarded to the claimant and have been taxed at KES 142,000. The respondent must pay the total decretal amount within thirty days of service.'],
        ['Recovery file', 'The stamped decree, service affidavit and bank confirmation of payment belong in this folder. No warrant of attachment has been requested yet.'],
      ]),
      templateKey: null, matterId: civilMatter.id, folderId: civilRecord.id, days: 2, hours: 2,
    },
    {
      title: 'Judgment — Acquittal on Both Counts',
      content: htmlDoc('Judgment — Acquittal on Both Counts', 'Judgment delivered at the Milimani Law Courts on 12 November 2026. Synthetic training text.', [
        ['Count one', 'The court found that the prosecution had not proved that the accused personally took the KES 4,600,000. The finance manager’s evidence was contradictory and the original batch file showed that the accused was on leave on the date pleaded.'],
        ['Count two', 'On the false accounting count, the court accepted that the accused signed the batch file after being told it was a routine correction and there was no proof of intent to conceal the missing amount. He is acquitted and discharged.'],
        ['Orders', 'The passport deposited for bail is returned to the accused. The prosecution was ordered to preserve the original ledger entries for any appeal, and the accused’s employer was directed to reinstate him pending any lawful disciplinary process.'],
      ]),
      templateKey: null, matterId: criminalMatter.id, folderId: criminalRecord.id, days: 1, hours: 3,
    },
    {
      title: 'Decree — Election Petition No. 4 of 2026',
      content: htmlDoc('Decree — Election Petition No. 4 of 2026', 'Decree issued by the High Court at Nairobi after the election judgment. Synthetic training document.', [
        ['Order of the court', 'The election of the second respondent for Kondele ward is declared void and the commission is directed to conduct a fresh election within the statutory period.'],
        ['Certificate', 'The certificate issued to the commission is attached together with the certified copies of the three disputed Form 76B returns relied on by the court.'],
        ['Costs file', 'Each party bears its own costs. No taxation file has been opened; the client has been advised that any appeal would be a separate matter with a new reference.'],
      ]),
      templateKey: null, matterId: electionMatter.id, folderId: electionJudgment.id, days: 2, hours: 6,
    },
    {
      title: 'Judgment — Summary Judgment on Unpaid Invoices',
      content: htmlDoc('Judgment — Summary Judgment on Unpaid Invoices', 'Judgment delivered in the High Court Commercial Division on 6 November 2026. Synthetic training text.', [
        ['Finding', 'The respondent filed no defence and did not dispute the executed agreement, the delivery notes or the three unpaid invoices. The court found that the service-credit clause did not excuse non-payment of goods accepted and used.'],
        ['Order', 'Summary judgment is entered for KES 9,450,000 with interest from the respective invoice due dates and costs of the application.'],
        ['Next step', 'The sealed decree has been extracted. The client should file the service affidavit before any warrant of attachment is issued.'],
      ]),
      templateKey: null, matterId: contractMatter.id, folderId: contractDecree.id, days: 2, hours: 1,
    },
  ];

  const docs = await Promise.all(demoDocs.map((spec) => prisma.document.create({
    data: {
      title: spec.title,
      content: spec.content,
      templateKey: spec.templateKey,
      matterId: spec.matterId,
      folderId: spec.folderId,
      isConfidential: Boolean(spec.confidential),
      confidentialById: spec.confidential ? _gicharuK.id : null,
      updatedAt: daysAgo(spec.days, spec.hours),
    },
  })));

  // One genuine PDF file so the inline PDF reader can be shown from real
  // seeded bytes. It is a one-page synthetic training sheet, not a court record.
  const pdfDoc = await prisma.document.create({
    data: {
      title: 'Certified Title Search — Nakuru (PDF)',
      content: htmlDoc('Certified Title Search — Nakuru', 'One-page training PDF. Open the downloaded file to read the sample text.', [
        ['Register', 'Synthetic demonstration only. No real parcel or title is described here.'],
      ]),
      templateKey: null,
      matterId: landMatter.id,
      folderId: landEvidence.id,
      fileName: 'Nakuru-title-search.pdf',
      fileType: 'application/pdf',
      fileSize: 599,
      fileData: 'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMTQ0XSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggNDkgPj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiAyNCA4MCBUZCAoTUdHIERyaXZlIHRyYWluaW5nIHNhbXBsZSkgVGogRVQKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAyNDEgMDAwMDAgbiAKMDAwMDAwMDMxMSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjQxNgolJUVPRgo=',
      updatedAt: daysAgo(3, 3),
    },
  });
  docs.push(pdfDoc);

  // Nova (GUEST, client portal) starts with exactly TWO authorizations, both
  // granted by David Karanja: the land Correspondence folder (subtree included)
  // and the Riverbend client statement at matter root.
  const riverbendStatement = docs.find((d) => d.title === 'Client Statement — Riverbend Supplies Ltd')!;
  await prisma.resourceGrant.createMany({
    data: [
      { userId: nova.id, folderId: landCorrespondence.id, grantedBy: 'David Karanja' },
      { userId: nova.id, documentId: riverbendStatement.id, grantedBy: 'David Karanja' },
    ],
  });

  const auditRows = [
    ['Gicharu K', 5, 'CREATED', 'Affidavit in Support of Petition — Mary Wanjiku Kamau', 'Imported from the client bundle', 6, 9],
    ['Catherine Muthoni', 3, 'UPDATED', 'Affidavit in Support of Petition — Mary Wanjiku Kamau', 'Added the valuation figure and exhibit list', 5, 10],
    ['Gicharu K', 5, 'ROLE_CHANGED', 'David Karanja', 'David Karanja is now MANAGER', 5, 7],
    ['Kenneth M', 5, 'CREATED', 'Consent Order — Survey and Boundary Markers', 'from template blank', 4, 6],
    ['Catherine Muthoni', 3, 'UPDATED', 'Consent Order — Survey and Boundary Markers', 'Added the 14-day survey window', 3, 12],
    ['David Karanja', 4, 'CREATED', 'Plaint and Particulars of Injury', 'from template blank', 4, 2],
    ['David Karanja', 4, 'CREATED', 'Client Statement — Samuel Odhiambo', 'from template blank', 3, 8],
    ['Catherine Muthoni', 3, 'RENAMED', 'Medical Report — Dr. A. O. Otieno', 'Renamed from "Medical Report Draft"', 3, 9],
    ['Catherine Muthoni', 3, 'UPDATED', 'Judgment on Liability and Quantum', 'Added the interest order', 2, 4],
    ['Gicharu M', 5, 'CREATED', 'Client Statement — Allan Kiptoo (Confidential)', 'Registered as confidential', 7, 6],
    ['David Karanja', 4, 'CREATED', 'Bail Application and Supporting Affidavit', 'from template blank', 4, 11],
    ['David Karanja', 4, 'UPDATED', 'Ruling on Bail Application', 'Reporting days added', 2, 14],
    ['Kenneth M', 5, 'DELETED', 'Draft police abstract note (superseded)', 'Superseded by the charge sheet', 2, 9],
    ['Gicharu K', 5, 'ROLE_CHANGED', 'Nova Ondari', 'Nova Ondari is now GUEST', 4, 8],
    ['David Karanja', 4, 'VIEWED', 'Affidavit in Support of Petition — Mary Wanjiku Kamau', null, 1, 2],
    ['Catherine Muthoni', 3, 'VIEWED', 'Election Petition — Grounds and Reliefs', null, 1, 6],
    ['David Karanja', 4, 'CREATED_FOLDER', 'Pleadings', 'Folder created in LAND-001 — Kamau v. Mwangi', 6, 4],
    ['David Karanja', 4, 'CREATED_FOLDER', 'Client Evidence', 'Folder created in LAND-001 — Kamau v. Mwangi', 6, 3],
    ['Catherine Muthoni', 3, 'CREATED_FOLDER', 'Correspondence', 'Subfolder created under Client Evidence in LAND-001', 5, 8],
    ['David Karanja', 4, 'CREATED_FOLDER', 'Client Statement', 'Folder created in CRIM-001 — Republic v. Allan Kiptoo', 6, 6],
    ['David Karanja', 4, 'ACCESS_GRANTED', 'Correspondence', 'Shared with Nova Ondari (Guest) — folder includes everything filed inside it', 1, 5],
    ['David Karanja', 4, 'ACCESS_GRANTED', 'Client Statement — Riverbend Supplies Ltd', 'Shared with Nova Ondari (Guest) — single document', 1, 4],
  ] as const;

  await Promise.all(auditRows.map(([actorName, actorRole, action, targetTitle, detail, d, h]) =>
    prisma.auditEntry.create({
      data: { actorName, actorRole, action, targetTitle, detail, createdAt: daysAgo(d, h) },
    })
  ));

  // Curated virtual court directory. One-event edits never rewrite this row.
  const nakuru = await prisma.court.create({ data: { name: 'Environment & Land Court, Nakuru', location: 'Nakuru' } });
  const nakuruLink = await prisma.courtHearingLink.create({
    data: {
      courtId: nakuru.id,
      officialName: 'Hon. A. Mwangi',
      platform: 'Zoom',
      url: 'https://zoom.us/j/example-nakuru-elc',
      updatedBy: 'David Karanja',
    },
  });

  // One active, cited billing-default set with zero figures. Drafts only.
  await prisma.billingRuleSet.create({
    data: {
      name: 'MGG starter billing defaults',
      version: '2026-11-30-unverified',
      source: 'Starter framework — no verified current-law amount',
      effectiveFrom: new Date('2026-11-30T12:00:00.000Z'),
      active: true,
      approvedBy: 'System seed',
      approvedAt: new Date(),
      lastCheckedAt: new Date(),
      notes: 'Zero amounts on purpose. Managers enter figures from a primary source before a draft carries money.',
      rules: {
        create: [
          {
            departmentId: litigation.id,
            eventType: 'COURT_HEARING',
            expenseType: 'COURT_FILING',
            defaultAmount: 0,
            source: 'Unverified starter skeleton',
            citation: 'No current-law amount entered',
            approvedBy: 'System seed', approvedAt: new Date(), lastCheckedAt: new Date(),
          },
          {
            departmentId: litigation.id,
            eventType: 'REGISTRY_VISIT',
            expenseType: 'ADMINISTRATIVE',
            defaultAmount: 0,
            source: 'Unverified starter skeleton',
            citation: 'No current-law amount entered',
            approvedBy: 'System seed', approvedAt: new Date(), lastCheckedAt: new Date(),
          },
          {
            departmentId: conveyancing.id,
            eventType: 'CLIENT_MEETING',
            expenseType: 'ADMINISTRATIVE',
            defaultAmount: 0,
            source: 'Unverified starter skeleton',
            citation: 'No current-law amount entered',
            approvedBy: 'System seed', approvedAt: new Date(), lastCheckedAt: new Date(),
          },
        ],
      },
    },
  });

  // ARO guidance. Figures were checked against the Kenya Law consolidated ARO
  // version dated 31 December 2022, which Kenya Law lists as the latest version,
  // and no later amendment was published at the last check. Paragraph 49A and
  // section 45(1)(c) are transcribed verbatim in src/lib/aro-statute.ts. Only
  // the current court-fee schedule remains outside this rule set; the FILING
  // rule stays inactive until it is entered.
  const starterRuleSet = await prisma.aroRuleSet.create({
    data: {
      name: 'MGG starter scale',
      version: '2026-12-05-kenya-law-source-checked',
      source: ARO_SOURCE,
      effectiveFrom: new Date('2014-06-27T00:00:00.000Z'),
      verified: true,
      active: true,
      approvedBy: 'System seed (Kenya Law source check)',
      approvedAt: new Date(),
      notes: 'Figures transcribed from the Kenya Law consolidated Advocates (Remuneration) Order, version dated 31 December 2022, and cross-checked against the LSK copy of L.N. 35/2014, pp. 279–299. Kenya Law lists the 2022 consolidation as the latest version; no later amendment was published at the last check. Paragraph 49A and section 45(1)(c) of the Advocates Act are transcribed verbatim in the fee screens. Confirm current court fees separately; the court-filing placeholder stays inactive until entered.',
      lastCheckedAt: new Date(),
      rules: {
        create: [
          // Schedule 1 — first scale: land sales and purchases (cumulative).
          aroRule({ code: 'LAND-1-1', label: 'Land sale — value up to KES 5,000,000', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE', schedule: 'Schedule 1', paragraph: 'First Scale, item 1(i), p. 279 — 2% or KES 35,000, whichever is higher', valueFrom: 0, valueTo: 5000000, ratePercent: 2, minAmount: 35000 }),
          aroRule({ code: 'LAND-1-2', label: 'Land sale — KES 5,000,001 to 100,000,000', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE_EXCESS', schedule: 'Schedule 1', paragraph: 'First Scale, item 1(ii), p. 279 — fee in (i) plus 1.5% of the balance', valueFrom: 5000000.01, valueTo: 100000000, fixedAmount: 100000, ratePercent: 1.5 }),
          aroRule({ code: 'LAND-1-3', label: 'Land sale — KES 100,000,001 to 250,000,000', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE_EXCESS', schedule: 'Schedule 1', paragraph: 'First Scale, item 1(iii), p. 279 — fee in (ii) plus 1.25% of the balance', valueFrom: 100000000.01, valueTo: 250000000, fixedAmount: 1525000, ratePercent: 1.25 }),
          aroRule({ code: 'LAND-1-4', label: 'Land sale — KES 250,000,001 to 1,000,000,000', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE_EXCESS', schedule: 'Schedule 1', paragraph: 'First Scale, item 1(iv), p. 279 — fee in (iii) plus 1% of the balance', valueFrom: 250000000.01, valueTo: 1000000000, fixedAmount: 3400000, ratePercent: 1 }),
          aroRule({ code: 'LAND-1-5', label: 'Land sale — value above KES 1,000,000,000', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE_EXCESS', schedule: 'Schedule 1', paragraph: 'First Scale, item 1(v), p. 279 — fee in (iv) plus 0.1% of the balance', valueFrom: 1000000000.01, fixedAmount: 10900000, ratePercent: 0.1 }),

          // Schedule 1 — second scale: grantee creation of a security.
          aroRule({ code: 'SEC-1-1', label: 'Mortgage creation — value up to KES 2,500,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(i), p. 279 — 2% or KES 28,000, whichever is higher', valueFrom: 0, valueTo: 2500000, ratePercent: 2, minAmount: 28000 }),
          aroRule({ code: 'SEC-1-2', label: 'Mortgage creation — KES 2,500,001 to 5,000,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY_EXCESS', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(ii), pp. 279–280 — fee in (i) plus 1.75% of the balance', valueFrom: 2500000.01, valueTo: 5000000, fixedAmount: 50000, ratePercent: 1.75 }),
          aroRule({ code: 'SEC-1-3', label: 'Mortgage creation — KES 5,000,001 to 100,000,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY_EXCESS', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(iii), p. 280 — fee in (ii) plus 1% of the balance', valueFrom: 5000000.01, valueTo: 100000000, fixedAmount: 93750, ratePercent: 1 }),
          aroRule({ code: 'SEC-1-4', label: 'Mortgage creation — KES 100,000,001 to 250,000,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY_EXCESS', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(iv), p. 280 — fee in (iii) plus 0.75% of the balance', valueFrom: 100000000.01, valueTo: 250000000, fixedAmount: 1043750, ratePercent: 0.75 }),
          aroRule({ code: 'SEC-1-5', label: 'Mortgage creation — KES 250,000,001 to 1,000,000,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY_EXCESS', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(v), p. 280 — fee in (iv) plus 0.15% of the balance', valueFrom: 250000000.01, valueTo: 1000000000, fixedAmount: 2168750, ratePercent: 0.15 }),
          aroRule({ code: 'SEC-1-6', label: 'Mortgage creation — value above KES 1,000,000,000', category: 'INSTRUCTION', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY_EXCESS', schedule: 'Schedule 1', paragraph: 'Second Scale, item 2(b)(vi), p. 280 — fee in (v) plus 0.1% of the balance', valueFrom: 1000000000.01, fixedAmount: 3293750, ratePercent: 0.1 }),

          // Schedule 2 — leases at a rack rent.
          aroRule({ code: 'LEASE-1', label: 'Lease preparation — annual rent up to KES 500,000', category: 'INSTRUCTION', transactionType: 'LEASE', courtLevel: 'OTHER', basis: 'RENT', schedule: 'Schedule 2', paragraph: 'Item 1(a), p. 282 — 15% of annual rent or KES 20,000, whichever is higher', valueFrom: 0, valueTo: 500000, ratePercent: 15, minAmount: 20000 }),
          aroRule({ code: 'LEASE-2', label: 'Lease preparation — annual rent KES 500,001 to 3,000,000', category: 'INSTRUCTION', transactionType: 'LEASE', courtLevel: 'OTHER', basis: 'RENT_EXCESS', schedule: 'Schedule 2', paragraph: 'Item 1(b), p. 282 — fee in (a) plus 3% of the balance', valueFrom: 500000.01, valueTo: 3000000, fixedAmount: 75000, ratePercent: 3 }),
          aroRule({ code: 'LEASE-3', label: 'Lease preparation — annual rent above KES 3,000,000', category: 'INSTRUCTION', transactionType: 'LEASE', courtLevel: 'OTHER', basis: 'RENT_EXCESS', schedule: 'Schedule 2', paragraph: 'Item 1(c), p. 282 — fee in (a) plus 1% of the excess', valueFrom: 3000000.01, fixedAmount: 75000, ratePercent: 1 }),

          // Schedule 3 — company formation (agreed fee overrides the floor).
          aroRule({ code: 'COMPANY-FLOOR', label: 'Company formation — minimum fee', category: 'INSTRUCTION', transactionType: 'COMPANY', courtLevel: 'OTHER', basis: 'FIXED', schedule: 'Schedule 3', paragraph: 'Items 1–2, p. 283 — agreed fee, but not less than KES 60,000', fixedAmount: 60000, minAmount: 60000 }),

          // Schedule 5 — non-contentious debt collection.
          aroRule({ code: 'DEBT-1', label: 'Debt collection — debt up to KES 100,000', category: 'INSTRUCTION', transactionType: 'DEBT', courtLevel: 'OTHER', basis: 'DEBT', schedule: 'Schedule 5', paragraph: 'Part II, item 7, p. 289 — 10% of the debt', valueFrom: 0, valueTo: 100000, ratePercent: 10 }),
          aroRule({ code: 'DEBT-2', label: 'Debt collection — KES 100,001 to 500,000', category: 'INSTRUCTION', transactionType: 'DEBT', courtLevel: 'OTHER', basis: 'DEBT_EXCESS', schedule: 'Schedule 5', paragraph: 'Part II, item 7, p. 289 — KES 10,000 plus 5% of the amount over KES 100,000', valueFrom: 100000.01, valueTo: 500000, fixedAmount: 10000, ratePercent: 5 }),
          aroRule({ code: 'DEBT-3', label: 'Debt collection — KES 500,001 to 2,000,000', category: 'INSTRUCTION', transactionType: 'DEBT', courtLevel: 'OTHER', basis: 'DEBT_EXCESS', schedule: 'Schedule 5', paragraph: 'Part II, item 7, p. 289 — KES 50,000 plus 3% of the amount over KES 500,000', valueFrom: 500000.01, valueTo: 2000000, fixedAmount: 50000, ratePercent: 3 }),
          aroRule({ code: 'DEBT-4', label: 'Debt collection — debt above KES 2,000,000', category: 'INSTRUCTION', transactionType: 'DEBT', courtLevel: 'OTHER', basis: 'DEBT_EXCESS', schedule: 'Schedule 5', paragraph: 'Part II, item 7, p. 289 — KES 100,000 plus 1.5% of the amount over KES 2,000,000', valueFrom: 2000000.01, fixedAmount: 100000, ratePercent: 1.5 }),

          // Schedule 5 Part I is an agreed hourly rate (paragraph 2). It is not a
          // rule: the written agreement and its rates live in
          // MatterHourlyAgreement / MatterHourlyRate. Part II is the alternative
          // assessment method and every item below is separately chargeable.
          aroRule({ code: 'S5-P2-INSTRUCTION', label: 'Schedule 5 Part II instruction fee — assessed by an authorised person', category: 'INSTRUCTION', basis: 'ASSESSED', schedule: 'Schedule 5', paragraph: 'Part II, item 1, p. 287 — such fee as is fair and reasonable having regard to care and labour, papers, importance, value, party interests, complexity and all other circumstances; the figure is a human assessment and is never invented by this calculator' }),
          aroRule({ code: 'S5-P2-DRAWING', label: 'Schedule 5 Part II — drawing', category: 'DRAWING', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 2, p. 288 — KES 250 per drawing', fixedAmount: 250, quantityKey: 'drawing', unit: 'drawing' }),
          aroRule({ code: 'S5-P2-ENGROSSING', label: 'Schedule 5 Part II — engrossing', category: 'DRAWING', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 2, p. 288 — KES 50 per engrossing', fixedAmount: 50, quantityKey: 'engrossing', unit: 'engrossment' }),
          aroRule({ code: 'S5-P2-FAIR-COPYING', label: 'Schedule 5 Part II — fair copying', category: 'DRAWING', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 2, p. 288 — KES 30 per fair copy', fixedAmount: 30, quantityKey: 'fairCopying', unit: 'fair copy' }),
          aroRule({ code: 'S5-P2-PERUSING', label: 'Schedule 5 Part II — perusing', category: 'DRAWING', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 2, p. 288 — KES 70 per perusal', fixedAmount: 70, quantityKey: 'perusing', unit: 'perusal' }),
          aroRule({ code: 'S5-P2-ATTENDANCE', label: 'Schedule 5 Part II — attendance', category: 'ATTENDANCE', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 3, p. 288 — KES 1,000 per 15 minutes or part thereof in ordinary cases', fixedAmount: 1000, quantityKey: 'attendanceQuarterHours', unit: '15 minutes or part' }),
          aroRule({ code: 'S5-P2-TELEPHONE', label: 'Schedule 5 Part II — routine telephone call within Kenya', category: 'ATTENDANCE', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 3, p. 288 — KES 150 per 15 minutes or part thereof', fixedAmount: 150, quantityKey: 'telephoneQuarterHours', unit: '15 minutes or part' }),
          aroRule({ code: 'S5-P2-TIME', label: 'Schedule 5 Part II — time engaged', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 4, p. 288 — KES 7,000 per 15 minutes or part thereof where charged in lieu of an item of work', fixedAmount: 7000, quantityKey: 'timeQuarterHours', unit: '15 minutes or part' }),
          aroRule({ code: 'S5-P2-LETTERS', label: 'Schedule 5 Part II — letters written', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 5, p. 288 — KES 300 per letter', fixedAmount: 300, quantityKey: 'letters', unit: 'letter' }),
          aroRule({ code: 'S5-P2-LETTER-FOLIOS', label: 'Schedule 5 Part II — letters by folio', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 5, p. 288 — KES 200 per folio', fixedAmount: 200, quantityKey: 'letterFolios', unit: 'folio' }),
          aroRule({ code: 'S5-P2-RECEIVING-LETTERS', label: 'Schedule 5 Part II — receiving and perusing letters', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 5, p. 288 — KES 150 per letter received and perused', fixedAmount: 150, quantityKey: 'receivingLetters', unit: 'letter' }),
          aroRule({ code: 'S5-P2-RECEIVING-FOLIOS', label: 'Schedule 5 Part II — receiving and perusing letters by folio', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 5, p. 288 — KES 70 per folio', fixedAmount: 70, quantityKey: 'receivingLetterFolios', unit: 'folio' }),
          aroRule({ code: 'S5-P2-OPINION', label: 'Schedule 5 Part II — formal written opinion', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 6, p. 288 — such fee as is reasonable but not less than KES 35,000 per opinion; the statutory minimum is used until a higher reasonable figure is entered on the line', fixedAmount: 35000, quantityKey: 'formalOpinion', unit: 'opinion' }),
          aroRule({ code: 'S5-P2-JOURNEY-DAY', label: 'Schedule 5 Part II — journey from home, full day', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 6 (journey from home), p. 288 — KES 15,000 for every day of not less than seven hours employed in travelling', fixedAmount: 15000, quantityKey: 'journeyDays', unit: 'day' }),
          aroRule({ code: 'S5-P2-JOURNEY-HOUR', label: 'Schedule 5 Part II — journey from home, hourly', category: 'OTHER', basis: 'QUANTITY', schedule: 'Schedule 5', paragraph: 'Part II, item 6 (journey from home), p. 288 — KES 2,500 per hour where less than seven hours is employed in travelling', fixedAmount: 2500, quantityKey: 'journeyHours', unit: 'hour' }),

          // Schedule 6 — High Court party-and-party instruction fees.
          aroRule({ code: 'HC-INSTR-1A-FIRST-BAND', label: 'High Court instruction — undefended, value up to KES 500,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(a), p. 290 — value does not exceed KES 500,000, fee KES 45,000', valueFrom: 0, valueTo: 500000, fixedAmount: 45000 }),
          aroRule({ code: 'HC-INSTR-1A-500-750', label: 'High Court instruction — undefended, KES 500,001 to 750,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(a), p. 290 — second band, fee KES 65,000', valueFrom: 500000.01, valueTo: 750000, fixedAmount: 65000 }),
          aroRule({ code: 'HC-INSTR-1A-750-1000', label: 'High Court instruction — undefended, KES 750,001 to 1,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(a), p. 290 — third band, fee KES 75,000', valueFrom: 750000.01, valueTo: 1000000, fixedAmount: 75000 }),
          aroRule({ code: 'HC-INSTR-1A-1M-20M', label: 'High Court instruction — undefended, KES 1,000,001 to 20,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE_EXCESS', schedule: 'Schedule 6', paragraph: 'Part A, item 1(a), p. 290 — KES 75,000 plus 1.75% of the excess', valueFrom: 1000000.01, valueTo: 20000000, fixedAmount: 75000, ratePercent: 1.75 }),
          aroRule({ code: 'HC-INSTR-1A-OVER20M', label: 'High Court instruction — undefended, above KES 20,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE_EXCESS', schedule: 'Schedule 6', paragraph: 'Part A, item 1(a), p. 290 — fee for KES 20,000,000 plus 1.5% of the excess', valueFrom: 20000000.01, fixedAmount: 407500, ratePercent: 1.5 }),
          aroRule({ code: 'HC-INSTR-1B-FIRST-BAND', label: 'High Court instruction — defended, value up to KES 500,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(b), p. 290 — value does not exceed KES 500,000, fee KES 75,000', valueFrom: 0, valueTo: 500000, fixedAmount: 75000 }),
          aroRule({ code: 'HC-INSTR-1B-500-750', label: 'High Court instruction — defended, KES 500,001 to 750,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(b), p. 290 — second band, fee KES 90,000', valueFrom: 500000.01, valueTo: 750000, fixedAmount: 90000 }),
          aroRule({ code: 'HC-INSTR-1B-750-1000', label: 'High Court instruction — defended, KES 750,001 to 1,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Part A, item 1(b), p. 290 — third band, fee KES 120,000', valueFrom: 750000.01, valueTo: 1000000, fixedAmount: 120000 }),
          aroRule({ code: 'HC-INSTR-1B-1M-20M', label: 'High Court instruction — defended, KES 1,000,001 to 20,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE_EXCESS', schedule: 'Schedule 6', paragraph: 'Part A, item 1(b), p. 290 — KES 120,000 plus 2% of the excess', valueFrom: 1000000.01, valueTo: 20000000, fixedAmount: 120000, ratePercent: 2 }),
          aroRule({ code: 'HC-INSTR-1B-OVER20M', label: 'High Court instruction — defended, above KES 20,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE_EXCESS', schedule: 'Schedule 6', paragraph: 'Part A, item 1(b), p. 290 — fee for KES 20,000,000 plus 1.5% of the excess', valueFrom: 20000000.01, fixedAmount: 500000, ratePercent: 1.5 }),
          aroRule({ code: 'HC-GETTING-UP', label: 'High Court getting-up fee — one third of instruction fee', category: 'GETTING_UP', appliesWhen: 'DEFENDED', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'PROFESSIONAL_SUBTOTAL', schedule: 'Schedule 6', paragraph: 'Part A, item 2, p. 294 — not less than one third of the instruction fee, once confirmed for hearing', ratePercent: 33.333333 }),
          aroRule({ code: 'HC-ELECTION', label: 'High Court election petition — minimum fee', category: 'INSTRUCTION', transactionType: 'ELECTION', courtLevel: 'HIGH_COURT', basis: 'FIXED', schedule: 'Schedule 6', paragraph: 'Part A, item 1(i), p. 291 — such sum as may be reasonable but not less than KES 500,000', fixedAmount: 500000, minAmount: 500000 }),
          aroRule({ code: 'HC-CONST-SIMPLE', label: 'High Court constitutional application — not complex or opposed', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'CONSTITUTIONAL', courtLevel: 'HIGH_COURT', basis: 'FIXED', schedule: 'Schedule 6', paragraph: 'Part A, item 1(j), p. 292 — not less than KES 45,000', fixedAmount: 45000, minAmount: 45000 }),
          aroRule({ code: 'HC-CONST-OPPOSED', label: 'High Court constitutional application — opposed and complex', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'CONSTITUTIONAL', courtLevel: 'HIGH_COURT', basis: 'FIXED', schedule: 'Schedule 6', paragraph: 'Part A, item 1(j), p. 292 — not less than KES 100,000', fixedAmount: 100000, minAmount: 100000 }),

          // Schedule 7 — Subordinate Court lower scale (undefended matters).
          aroRule({ code: 'SUB-LOWER-0-50K', label: 'Subordinate Court instruction — lower scale, up to KES 50,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, pp. 298–299 — lower scale, KES 10,000', valueFrom: 0, valueTo: 50000, fixedAmount: 10000 }),
          aroRule({ code: 'SUB-LOWER-50K-100K', label: 'Subordinate Court instruction — lower scale, KES 50,001 to 100,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — lower scale, KES 15,000', valueFrom: 50000.01, valueTo: 100000, fixedAmount: 15000 }),
          aroRule({ code: 'SUB-LOWER-100K-200K', label: 'Subordinate Court instruction — lower scale, KES 100,001 to 200,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — lower scale, KES 30,000', valueFrom: 100000.01, valueTo: 200000, fixedAmount: 30000 }),
          aroRule({ code: 'SUB-LOWER-200K-500K', label: 'Subordinate Court instruction — lower scale, KES 200,001 to 500,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — lower scale, KES 45,000', valueFrom: 200000.01, valueTo: 500000, fixedAmount: 45000 }),
          aroRule({ code: 'SUB-LOWER-500K-1M', label: 'Subordinate Court instruction — lower scale, KES 500,001 to 1,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — lower scale, KES 65,000', valueFrom: 500000.01, valueTo: 1000000, fixedAmount: 65000 }),
          aroRule({ code: 'SUB-LOWER-1M-2M', label: 'Subordinate Court instruction — lower scale, KES 1,000,001 to 2,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — lower scale, KES 90,000', valueFrom: 1000000.01, valueTo: 2000000, fixedAmount: 90000 }),
          aroRule({ code: 'SUB-LOWER-OVER2M', label: 'Subordinate Court instruction — lower scale, above KES 2,000,000', category: 'INSTRUCTION', appliesWhen: 'UNDEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE_EXCESS', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — fee for KES 2,000,000 plus 2.5% of the excess', valueFrom: 2000000.01, fixedAmount: 90000, ratePercent: 2.5 }),

          // Schedule 7 — higher scale (defended matters or denied liability).
          aroRule({ code: 'SUB-HIGHER-0-50K', label: 'Subordinate Court instruction — higher scale, up to KES 50,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 15,000', valueFrom: 0, valueTo: 50000, fixedAmount: 15000 }),
          aroRule({ code: 'SUB-HIGHER-50K-100K', label: 'Subordinate Court instruction — higher scale, KES 50,001 to 100,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 30,000', valueFrom: 50000.01, valueTo: 100000, fixedAmount: 30000 }),
          aroRule({ code: 'SUB-HIGHER-100K-200K', label: 'Subordinate Court instruction — higher scale, KES 100,001 to 200,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 40,000', valueFrom: 100000.01, valueTo: 200000, fixedAmount: 40000 }),
          aroRule({ code: 'SUB-HIGHER-200K-500K', label: 'Subordinate Court instruction — higher scale, KES 200,001 to 500,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 65,000', valueFrom: 200000.01, valueTo: 500000, fixedAmount: 65000 }),
          aroRule({ code: 'SUB-HIGHER-500K-1M', label: 'Subordinate Court instruction — higher scale, KES 500,001 to 1,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 90,000', valueFrom: 500000.01, valueTo: 1000000, fixedAmount: 90000 }),
          aroRule({ code: 'SUB-HIGHER-1M-2M', label: 'Subordinate Court instruction — higher scale, KES 1,000,001 to 2,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — higher scale, KES 120,000', valueFrom: 1000000.01, valueTo: 2000000, fixedAmount: 120000 }),
          aroRule({ code: 'SUB-HIGHER-OVER2M', label: 'Subordinate Court instruction — higher scale, above KES 2,000,000', category: 'INSTRUCTION', appliesWhen: 'DEFENDED', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE_EXCESS', schedule: 'Schedule 7', paragraph: 'Item 1, p. 299 — fee for KES 2,000,000 plus 2.5% of the excess', valueFrom: 2000000.01, fixedAmount: 120000, ratePercent: 2.5 }),
          aroRule({ code: 'SUB-ELECTION', label: 'Subordinate Court election petition — minimum fee', category: 'INSTRUCTION', transactionType: 'ELECTION', courtLevel: 'SUBORDINATE', basis: 'FIXED', schedule: 'Schedule 7', paragraph: 'Item 3, p. 299 — not less than KES 100,000', fixedAmount: 100000, minAmount: 100000 }),
          aroRule({ code: 'SUB-ATTENDANCE', label: 'Subordinate Court hearing attendance — part day', category: 'ATTENDANCE', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'QUANTITY', schedule: 'Schedule 7', paragraph: 'Item 7(ii), p. 299 — KES 2,100 for each part after the first whole day', unit: 'part day', fixedAmount: 2100 }),

          // VAT and one deliberately empty court-fee placeholder.
          aroRule({ code: 'VAT16', label: 'VAT on professional fees', category: 'VAT', basis: 'PROFESSIONAL_SUBTOTAL', paragraph: 'Standard VAT rate used only when the VAT checkbox is switched on', ratePercent: 16 }),
          aroRule({ code: 'FILING', label: 'Court filing fee — enter from current fee schedule', category: 'FILING', basis: 'FIXED', paragraph: 'Current Judiciary fee schedule not yet entered; leave inactive until checked', active: false }),
        ],
      },
    },
  });

  // Version 6.45 — every seeded matter gets its ONE opening fee profile. The
  // four non-criminal files are left deliberately unclassified: the seed does
  // not know their court or schedule, and a blank profile that says "needs
  // configuration" is honest where a guessed schedule would not be. CRIM-001 is
  // classified from its own charge sheet (Milimani Law Courts) and defaults to
  // Schedule 5 Part II, the alternative assessment method.
  await prisma.matterFeeProfile.createMany({
    data: [
      { matterId: landMatter.id, ruleSetId: starterRuleSet.id, createdBy: 'System seed', createdById: _gicharuK.id },
      { matterId: civilMatter.id, ruleSetId: starterRuleSet.id, createdBy: 'System seed', createdById: _gicharuK.id },
      {
        matterId: criminalMatter.id,
        ruleSetId: starterRuleSet.id,
        schedule: 'Schedule 5',
        transactionType: 'CRIMINAL',
        courtName: 'Milimani Law Courts',
        basis: 'FIXED',
        billingBasis: 'SCHEDULE_5_PART_II',
        notes: 'Criminal costs are governed by paragraph 49A of the Advocates (Remuneration) Order: "Costs in criminal cases, whether in the High Court or subordinate courts, if not agreed or ordered, shall be taxed as between advocate and client under Schedule 5." Part II is the default alternative assessment; Part I is available only under a written agreement signed by the client, as required for criminal work by section 45(1)(c) of the Advocates Act.',
        createdBy: 'System seed',
        createdById: _gicharuK.id,
      },
      { matterId: electionMatter.id, ruleSetId: starterRuleSet.id, createdBy: 'System seed', createdById: _gicharuK.id },
      { matterId: contractMatter.id, ruleSetId: starterRuleSet.id, createdBy: 'System seed', createdById: _gicharuK.id },
    ],
  });

  // Three sample diary dates: one on a folder, one on a document, one on a
  // client. Dates sit at 12:00 UTC so Nairobi never shifts the displayed day.
  const inDays = (d: number) => {
    const t = new Date(now + d * 24 * 60 * 60 * 1000);
    t.setUTCHours(12, 0, 0, 0);
    return t;
  };
  const electionPetitionDoc = docs.find((d) => d.title === 'Election Petition — Grounds and Reliefs')!;
  await prisma.calendarEvent.createMany({
    data: [
      {
        title: 'Court hearing — Nakuru ELC',
        date: inDays(10),
        notes: 'Before the Environment & Land Court, Nakuru registry. Bring the title search and survey orders.',
        folderId: landPleadings.id,
        createdBy: 'David Karanja',
        kind: 'ACTUAL',
        eventType: 'COURT_HEARING',
        allDay: false,
        startTime: '09:00',
        status: 'SCHEDULED',
        assignedToId: _david.id,
        departmentId: litigation.id,
        courtId: nakuru.id,
        hearingLinkId: nakuruLink.id,
        meetingUrl: nakuruLink.url,
        requiresWorkMaterial: true,
      },
      {
        title: 'Filing deadline — petition responses',
        date: inDays(4),
        notes: 'File and serve the responses to the election petition. Filing receipt must be returned to the file.',
        documentId: electionPetitionDoc.id,
        createdBy: 'Catherine Muthoni',
        kind: 'ACTUAL',
        eventType: 'FILING',
        allDay: true,
        status: 'SCHEDULED',
        assignedToId: _catherine.id,
        departmentId: litigation.id,
      },
      {
        title: 'Client statement review — Riverbend',
        date: inDays(-3),
        notes: 'Reviewed the operations director’s statement and the three unpaid invoices.',
        clientId: riverbend.id,
        createdBy: 'David Karanja',
        kind: 'ACTUAL',
        eventType: 'CLIENT_MEETING',
        allDay: true,
        status: 'COMPLETED',
        assignedToId: _david.id,
        departmentId: litigation.id,
      },
    ],
  });

  console.log(`Seed complete:
- Users: 6 (Gicharu K, Kenneth M, Gicharu M OWNERS; David Karanja MANAGER; Catherine Muthoni EDITOR; Nova Ondari GUEST, client — sees only what is shared with her)
- Clients: 5 (Mary Wanjiku Kamau, Samuel Odhiambo Onyango, Allan Kiptoo, Josphine Atieno Omondi, Riverbend Supplies Limited)
- Matters: 5 (LAND-001, CIV-001, CRIM-001, ELEC-001, CONTRACT-001)
- Folders: 18 (incl. 1 subfolder: Correspondence > Client Evidence in LAND-001)
- Documents: ${docs.length} (client statements, affidavits, pleadings, rulings, judgments and decrees across all five matters; 2 confidential — the criminal client statement and the election witness note; ${docs.filter((d) => d.folderId).length} filed in folders, ${docs.filter((d) => !d.folderId).length} at matter root, 1 PDF)
- Guest shares: 2 (Correspondence folder + Riverbend client statement, both granted by David Karanja)
- Calendar events: 3 (one folder, one document, one client)
- ARO: figures checked on Kenya Law (version dated 31 December 2022, the latest listed), with L.N. 35/2014 page references; paragraph 49A and section 45(1)(c) transcribed verbatim; current court fees still need entering separately
- Audit entries: ${auditRows.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
