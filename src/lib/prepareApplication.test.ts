import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizePrepareInput,
  prepareFallback,
  finalizePrepared,
  isFirstPerson,
  mergePrepared,
  isConditionRequirement,
  matchDocument,
  centreStatusLabel,
  forModel,
  PrepareInput,
  PreparedDraft,
} from './prepareApplication';

const input: PrepareInput = {
  centreName: 'CareQ Demo Centre (fictional)',
  parentFirstName: 'Priya',
  childFirstName: 'Anya',
  childAgeMonths: 22,
  careType: 'Full-time',
  preferredStartDate: 'March 2027',
  parentNotes: '',
  documents: [
    { fileName: 'anya_patel_birth_certificate.pdf', attachedTo: "Child's Birth Certificate" },
    { fileName: 'anya_ispa_yellow_card_scan.pdf', attachedTo: '' },
  ],
  requirements: [
    { requirement: "Child's Birth Certificate", sourceSentence: 'Applications must include a copy of the birth certificate.' },
    { requirement: 'Immunization History', sourceSentence: "Please attach your child's immunization history." },
    { requirement: 'Emergency Contact Authorization', sourceSentence: 'An emergency contact authorization is required.' },
    { requirement: 'Residence in the Annex catchment area', sourceSentence: 'Applicants must live within the catchment area.' },
  ],
};

test('sanitizePrepareInput keeps only allowed fields and first names', () => {
  const s = sanitizePrepareInput({
    ...input,
    parentFirstName: 'Priya Patel',
    email: 'priya@example.ca',
    dateOfBirth: '2025-01-01',
  })!;
  assert.equal(s.parentFirstName, 'Priya');
  assert.equal((s as any).email, undefined);
  assert.equal((s as any).dateOfBirth, undefined);
  assert.equal(sanitizePrepareInput({ ...input, requirements: [] }), null);
});

test('condition vs document requirements', () => {
  assert.ok(isConditionRequirement('Residence in the Annex catchment area'));
  assert.ok(isConditionRequirement('Child must be toilet trained'));
  assert.ok(!isConditionRequirement('Proof of Toronto Residency'));
  assert.ok(!isConditionRequirement('Emergency Contact & Medical Consent Form'));
});

test('matchDocument: attached first, then clear keyword match only', () => {
  assert.equal(matchDocument("Child's Birth Certificate", input.documents), 'anya_patel_birth_certificate.pdf');
  assert.equal(matchDocument('Immunization History', input.documents), 'anya_ispa_yellow_card_scan.pdf');
  assert.equal(matchDocument('Emergency Contact Authorization', input.documents), undefined);
});

/** Harmony Child Care Centre's confirmed requirements (seed data, on-03394), and the eval's file names. */
const HARMONY: PrepareInput = {
  ...input,
  centreName: 'Harmony Child Care Centre',
  documents: [
    { fileName: 'registration-forms-including-the-medical.pdf', attachedTo: '' },
    { fileName: 'family-vacation-photo.jpg', attachedTo: '' },
  ],
  requirements: [
    'Registration forms, including the medical',
    'First payment of care',
    'Immunization Information Form & copy of Yellow Immunization Card',
    'Emergency Contact Information Form',
    'Medical and Health Care Information Form',
  ].map((requirement) => ({ requirement, sourceSentence: `${requirement}.` })),
};

test('fallback, Harmony: a file name that fits two requirements is never "ready", only a possible match to confirm', () => {
  // "medical" is in the file name and in both requirements: before, both items were "ready" from one file
  const r = prepareFallback(HARMONY);
  assert.deepEqual(
    r.checklist.map((c) => [c.requirement, c.status, c.matchedDocument ?? null]),
    [
      ['Registration forms, including the medical', 'needs parent check', 'registration-forms-including-the-medical.pdf'],
      ['First payment of care', 'missing', null],
      ['Immunization Information Form & copy of Yellow Immunization Card', 'missing', null],
      ['Emergency Contact Information Form', 'missing', null],
      ['Medical and Health Care Information Form', 'needs parent check', 'registration-forms-including-the-medical.pdf'],
    ]
  );
  assert.ok(r.missingItems.includes('Confirm: Medical and Health Care Information Form'));
  assert.equal(centreStatusLabel(r.checklist[4]), 'Needs parent check · not confirmed by parent');
});

test('fallback, Harmony: attached by the parent is "ready" for that item only; a name that fits one item only is "ready"', () => {
  const attached = prepareFallback({
    ...HARMONY,
    documents: [{ fileName: 'registration-forms-including-the-medical.pdf', attachedTo: 'Registration forms, including the medical' }],
  });
  assert.deepEqual(attached.checklist.map((c) => c.status), ['ready', 'missing', 'missing', 'missing', 'missing']); // never matched by name to another item
  const clear = prepareFallback({ ...HARMONY, documents: [{ fileName: 'yellow-immunization-card.pdf', attachedTo: '' }] });
  assert.deepEqual(clear.checklist.map((c) => c.status), ['missing', 'missing', 'ready', 'missing', 'missing']);
  assert.equal(clear.checklist[2].matchedDocument, 'yellow-immunization-card.pdf');
});

test('fallback: ready / missing / needs parent check, template note, missing items', () => {
  const r = prepareFallback(input);
  assert.deepEqual(r.checklist.map((c) => c.status), ['ready', 'ready', 'missing', 'needs parent check']);
  assert.deepEqual(r.fields.map((f) => f.label), ['Child name', 'Child age', 'Care type', 'Preferred start date']);
  assert.ok(r.fields.every((f) => f.source === 'family profile'));
  assert.deepEqual(r.missingItems, ['Upload: Emergency Contact Authorization', 'Confirm: Residence in the Annex catchment area']);
  assert.ok(r.noteToCentre.split(/\s+/).length <= 80);
  assert.match(r.noteToCentre, /Anya/);
});

test('finalizePrepared: model cannot invent docs, override conditions, change profile values or add requirements', () => {
  const r = finalizePrepared(input, {
    fields: [
      { label: 'Child name', value: 'Annie', source: 'family profile' },
      { label: 'Emergency contact', value: 'Grandma, 416-555-0100', source: 'family profile' },
    ],
    checklist: [
      { requirement: 'Emergency Contact Authorization', status: 'ready', matchedDocument: 'emergency_form.pdf' },
      { requirement: 'Residence in the Annex catchment area', status: 'ready', matchedDocument: 'anya_patel_birth_certificate.pdf' },
      { requirement: 'Invented requirement', status: 'missing' },
    ],
    noteToCentre: 'Please give us priority over other families.',
  });
  assert.equal(r.fields[0].value, 'Anya'); // profile value from code
  const ec = r.fields.find((f) => f.label === 'Emergency contact')!;
  assert.deepEqual([ec.value, ec.source], ['', 'parent to provide']); // never a model value
  assert.equal(r.checklist.length, 4);
  assert.equal(r.checklist[2].status, 'missing'); // invented document -> missing
  assert.equal(r.checklist[3].status, 'needs parent check'); // condition stays a parent check
  assert.equal(r.checklist[0].status, 'ready'); // attached document is a fact
  assert.equal(r.checklist[3].sourceSentence, 'Applicants must live within the catchment area.');
  assert.doesNotMatch(r.noteToCentre, /priority/i); // replaced with template
  assert.ok(r.missingItems.includes('Provide: Emergency contact'));
});

test('finalizePrepared: a requirement is never repeated as a field to type in', () => {
  const withSheet: PrepareInput = {
    ...input,
    requirements: [
      ...input.requirements,
      { requirement: 'Family Information & Schedule Sheet', sourceSentence: 'Families fill in an information and schedule sheet.' },
    ],
  };
  const r = finalizePrepared(withSheet, {
    fields: [
      { label: 'Immunization History' },
      { label: 'emergency contact authorization' },
      { label: 'Family information and schedule' },
      { label: 'Emergency contact' },
    ],
  });
  assert.deepEqual(
    r.fields.filter((f) => f.source === 'parent to provide').map((f) => f.label),
    ['Emergency contact']
  );
});

test('finalizePrepared: a document requirement is never a "parent check"', () => {
  const withAddress: PrepareInput = {
    ...input,
    requirements: [{ requirement: 'Proof of Ontario Address', sourceSentence: 'Proof of an Ontario address is required.' }],
  };
  const r = finalizePrepared(withAddress, {
    checklist: [{ requirement: 'Proof of Ontario Address', status: 'needs parent check' }],
  });
  assert.equal(r.checklist[0].status, 'missing');
});

test('mergePrepared never overwrites parent edits', () => {
  const first: PreparedDraft = { ...finalizePrepared(input, { fields: [{ label: 'Emergency contact' }] }), aiMode: 'gemini', modelUsed: 'm' };
  first.fields = first.fields.map((f) => (f.label === 'Emergency contact' ? { ...f, value: 'Raj, 416-555-0101', editedByParent: true } : f));
  first.checklist[2] = { ...first.checklist[2], status: 'ready', setBy: 'parent' };
  first.checklist[3] = { ...first.checklist[3], parentConfirmed: true };
  first.noteToCentre = 'My own note';
  first.noteEditedByParent = true;
  const second: PreparedDraft = { ...prepareFallback(input), aiMode: 'fallback', modelUsed: null };
  const merged = mergePrepared(first, second);
  assert.equal(merged.fields.find((f) => f.label === 'Emergency contact')?.value, 'Raj, 416-555-0101');
  assert.equal(merged.checklist[2].status, 'ready');
  assert.equal(merged.checklist[2].setBy, 'parent');
  assert.equal(merged.checklist[3].parentConfirmed, true);
  assert.equal(merged.noteToCentre, 'My own note');
  assert.ok(!merged.missingItems.some((m) => m.startsWith('Confirm:')));
});

test('centre labels show who set each status', () => {
  const base = { requirement: 'x', sourceSentence: 'y' };
  assert.equal(centreStatusLabel({ ...base, status: 'ready', matchedDocument: 'a.pdf', setBy: 'ai' }), 'Ready · document attached');
  assert.equal(centreStatusLabel({ ...base, status: 'ready', setBy: 'parent' }), 'Ready · marked by parent');
  assert.equal(centreStatusLabel({ ...base, status: 'missing', setBy: 'rules' }), 'Missing');
  assert.equal(centreStatusLabel({ ...base, status: 'needs parent check', setBy: 'rules', parentConfirmed: true }), 'Needs parent check · confirmed by parent');
});

test('Prepare with AI keeps each requirement\'s quote, citation and link from the centre (never from the model)', () => {
  const cited = sanitizePrepareInput({
    ...input,
    requirements: [
      { requirement: 'Child Admission Package', sourceSentence: 'review the Child Admission Package', citation: 'Parent Handbook (March 2026), PDF p.13', sourceUrl: 'https://www.toronto.ca/h.pdf' },
      { requirement: 'Immunization record', sourceSentence: 'up-to-date immunization', citation: 'Parent Handbook (March 2026), PDF p.14', sourceUrl: 'javascript:alert(1)' },
    ],
  })!;
  assert.equal(cited.requirements[1].sourceUrl, undefined); // only http(s) links
  for (const result of [
    prepareFallback(cited),
    finalizePrepared(cited, { checklist: [{ requirement: 'Child Admission Package', status: 'missing', citation: 'Invented p.99', sourceUrl: 'https://evil.example' }] }),
  ]) {
    assert.equal(result.checklist[0].citation, 'Parent Handbook (March 2026), PDF p.13');
    assert.equal(result.checklist[0].sourceUrl, 'https://www.toronto.ca/h.pdf');
    assert.equal(result.checklist[0].sourceSentence, 'review the Child Admission Package');
    assert.equal(result.checklist[1].citation, 'Parent Handbook (March 2026), PDF p.14');
  }
});

test('note to the centre is in the parent\'s own voice (first person); third person falls back to the template', () => {
  assert.match(prepareFallback(input).noteToCentre, /I'm applying for my child Anya/);
  const third = finalizePrepared(input, { fields: [], checklist: [], noteToCentre: 'Priya is applying for her child Anya and would love a spot.' });
  assert.match(third.noteToCentre, /^Hello .*I'm applying for my child Anya/);
  const own = 'Hello, I\'m applying for my child Anya for full day care from March 2027. Thank you, Priya.';
  assert.equal(finalizePrepared(input, { fields: [], checklist: [], noteToCentre: own }).noteToCentre, own);
  assert.equal(isFirstPerson('The parent would like a spot for Anya.', 'Priya'), false);
  assert.equal(isFirstPerson('Priya Patel would like to apply. I have the documents.', 'Priya'), false);
});

// ---------- Items the parent already settled (README "Known issues": N/A, due later, done) ----------

const settled: PrepareInput = {
  ...input,
  requirements: [
    ...input.requirements,
    { requirement: 'Custody documents (if applicable)', sourceSentence: 'Custody documents, if applicable.' },
    { requirement: 'Registration deposit', sourceSentence: 'A deposit is due once a space is confirmed.' },
    { requirement: 'Family Information Sheet', sourceSentence: 'Please fill in the family information sheet.' },
  ],
  completed: ['Family Information Sheet'],
  notApplicable: ['Custody documents (if applicable)'],
  dueLater: ['Registration deposit'],
};

test('sanitizePrepareInput: settled lists keep only known requirements; N/A only for "if applicable" items', () => {
  const s = sanitizePrepareInput({
    ...settled,
    completed: ['Family Information Sheet', 'Invented', 42],
    notApplicable: ['Custody documents (if applicable)', 'Immunization History'],
    dueLater: ['Registration deposit', 'Registration deposit'],
  })!;
  assert.deepEqual(s.completed, ['Family Information Sheet']);
  assert.deepEqual(s.notApplicable, ['Custody documents (if applicable)']);
  assert.deepEqual(s.dueLater, ['Registration deposit']);
  // Old callers (no lists) still work
  const old = sanitizePrepareInput(input)!;
  assert.deepEqual([old.completed, old.notApplicable, old.dueLater], [[], [], []]);
  // Gemini never sees the lists (the rules decide those items)
  assert.deepEqual(Object.keys(forModel(s)).filter((k) => ['completed', 'notApplicable', 'dueLater'].includes(k)), []);
});

test('fallback: done -> ready, N/A -> not applicable, due later -> due later; none of them is missing', () => {
  const r = prepareFallback(settled);
  assert.deepEqual(r.checklist.slice(4).map((c) => [c.status, c.setBy]), [
    ['not applicable', 'rules'],
    ['due later', 'rules'],
    ['ready', 'rules'],
  ]);
  assert.equal(r.checklist[6].matchedDocument, undefined);
  assert.deepEqual(r.missingItems, ['Upload: Emergency Contact Authorization', 'Confirm: Residence in the Annex catchment area']);
});

test('finalizePrepared: the model cannot override done, N/A or due-later items', () => {
  const r = finalizePrepared(settled, {
    checklist: [
      { requirement: 'Custody documents (if applicable)', status: 'missing' },
      { requirement: 'Registration deposit', status: 'ready', matchedDocument: 'anya_ispa_yellow_card_scan.pdf' },
      { requirement: 'Family Information Sheet', status: 'missing' },
    ],
  });
  assert.deepEqual(r.checklist.slice(4).map((c) => c.status), ['not applicable', 'due later', 'ready']);
  assert.ok(r.checklist.slice(4).every((c) => c.setBy === 'rules'));
  assert.ok(!r.missingItems.some((m) => /Custody|deposit|Family Information/.test(m)));
});

test('an attached document wins over N/A and due later (same order as src/lib/checklist.ts)', () => {
  const attached: PrepareInput = {
    ...settled,
    documents: [...settled.documents, { fileName: 'deposit_receipt.pdf', attachedTo: 'Registration deposit' }],
  };
  for (const r of [prepareFallback(attached), finalizePrepared(attached, {})]) {
    assert.deepEqual([r.checklist[5].status, r.checklist[5].matchedDocument], ['ready', 'deposit_receipt.pdf']);
  }
});

test('mergePrepared: N/A and due later from the rules win over an older choice in the draft', () => {
  const open: PrepareInput = { ...settled, completed: [], notApplicable: [], dueLater: [] };
  const first: PreparedDraft = { ...prepareFallback(open), aiMode: 'fallback', modelUsed: null };
  first.checklist[4] = { ...first.checklist[4], status: 'missing', setBy: 'parent' };
  first.checklist[5] = { ...first.checklist[5], status: 'ready', setBy: 'parent' };
  const second: PreparedDraft = { ...prepareFallback(settled), aiMode: 'fallback', modelUsed: null };
  const merged = mergePrepared(first, second);
  assert.deepEqual(merged.checklist.slice(4, 6).map((c) => [c.status, c.setBy]), [
    ['not applicable', 'rules'],
    ['due later', 'rules'],
  ]);
});

test('centre labels for done, N/A and due-later items', () => {
  const base = { requirement: 'x', sourceSentence: 'y' };
  assert.equal(centreStatusLabel({ ...base, status: 'ready', setBy: 'rules' }), 'Ready · marked by parent');
  assert.equal(centreStatusLabel({ ...base, status: 'not applicable', setBy: 'rules' }), 'Not applicable');
  assert.equal(centreStatusLabel({ ...base, status: 'due later', setBy: 'rules' }), 'Due when a space is confirmed');
});
