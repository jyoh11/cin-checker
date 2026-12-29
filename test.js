'use strict';

const assert = require('assert');
const { validateIdentifier, validateBatch, toCSV, toTSV } = require('./validator.js');

const opts = { currentYear: 2026 };
let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('Valid listed PLC CIN (Reliance-style example)', () => {
  const r = validateIdentifier('L17110MH1973PLC019786', opts);
  assert.strictEqual(r.status, 'Valid');
  assert.strictEqual(r.entityKind, 'Company');
  assert.strictEqual(r.listingStatus, 'Listed');
  assert.strictEqual(r.stateCode, 'MH');
  assert.strictEqual(r.state, 'Maharashtra');
  assert.strictEqual(r.year, 1973);
  assert.strictEqual(r.companyTypeCode, 'PLC');
  assert.strictEqual(r.companyType, 'Public Limited Company');
  assert.strictEqual(r.industryCode, '17110');
  assert.strictEqual(r.registrationNumber, '019786');
  assert.deepStrictEqual(r.reasons, []);
});

test('Valid unlisted PTC CIN', () => {
  const r = validateIdentifier('U72200KA2015PTC081234', opts);
  assert.strictEqual(r.status, 'Valid');
  assert.strictEqual(r.listingStatus, 'Unlisted');
  assert.strictEqual(r.state, 'Karnataka');
  assert.strictEqual(r.year, 2015);
  assert.strictEqual(r.companyTypeCode, 'PTC');
  assert.strictEqual(r.companyType, 'Private Limited Company');
});

test('Valid OPC, GOI, SGC, NPL, FTC, ULL, ULT, GAP, GAT, FLC, FGO CINs', () => {
  const cases = [
    ['U74999DL2020OPC361234', 'OPC', 'Delhi'],
    ['U40100DL1975GOI007966', 'GOI', 'Delhi'],
    ['U40109TN1957SGC003706', 'SGC', 'Tamil Nadu'],
    ['U85100MH2018NPL312345', 'NPL', 'Maharashtra'],
    ['U72900KA2012FTC064321', 'FTC', 'Karnataka'],
    ['U65990WB2001ULL092345', 'ULL', 'West Bengal'],
    ['U65990GJ2005ULT045678', 'ULT', 'Gujarat'],
    ['U91110UP1999GAP023456', 'GAP', 'Uttar Pradesh'],
    ['U91110RJ2008GAT027890', 'GAT', 'Rajasthan'],
    ['L65910MH1995FLC088888', 'FLC', 'Maharashtra'],
    ['U65100DL1988FGO030123', 'FGO', 'Delhi'],
  ];
  for (const [cin, code, state] of cases) {
    const r = validateIdentifier(cin, opts);
    assert.strictEqual(r.status, 'Valid', `Expected ${cin} to be Valid, got ${r.reasons.join('; ')}`);
    assert.strictEqual(r.companyTypeCode, code);
    assert.strictEqual(r.state, state);
  }
});

test('Legacy/sub-ROC state codes are Valid with warning', () => {
  for (const [cin, expectedState] of [
    ['U12345OR2002PTC006543', 'Odisha'],
    ['U12345UR2004PTC028765', 'Uttarakhand'],
    ['U12345TG2013PTC089012', 'Telangana'],
    ['U12345PN2011PTC140123', 'Maharashtra'],
    ['U12345TZ2009PTC015432', 'Tamil Nadu'],
    ['U12345BH1995PTC004321', 'Bihar'],
  ]) {
    const r = validateIdentifier(cin, opts);
    assert.strictEqual(r.status, 'Valid', cin);
    assert.strictEqual(r.state, expectedState, cin);
    assert.ok(r.warnings.length >= 1, `Expected warning for legacy/sub-ROC code in ${cin}`);
  }
});

test('Valid LLPIN', () => {
  const r = validateIdentifier('AAA-1234', opts);
  assert.strictEqual(r.status, 'Valid');
  assert.strictEqual(r.entityKind, 'LLP');
  assert.strictEqual(r.listingStatus, 'N/A');
  assert.strictEqual(r.state, 'Not encoded in LLPIN');
  assert.strictEqual(r.year, null);
  assert.strictEqual(r.companyType, 'Limited Liability Partnership');
  assert.deepStrictEqual(r.reasons, []);
});

test('Lowercase normalization warns instead of failing', () => {
  const cin = validateIdentifier('  l17110mh1973plc019786  ', opts);
  assert.strictEqual(cin.status, 'Valid');
  assert.strictEqual(cin.normalized, 'L17110MH1973PLC019786');
  assert.ok(cin.warnings.some((w) => w.includes('uppercase')));

  const llp = validateIdentifier('aab-0042', opts);
  assert.strictEqual(llp.status, 'Valid');
  assert.strictEqual(llp.normalized, 'AAB-0042');
});

test('Invalid CIN collects multiple exact reasons', () => {
  const r = validateIdentifier('X12A45ZZ2030XYZ000000', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.strictEqual(r.entityKind, 'Company');
  assert.ok(r.reasons.some((m) => m.includes('Position 1')));
  assert.ok(r.reasons.some((m) => m.includes('Positions 2–6')));
  assert.ok(r.reasons.some((m) => m.includes('Positions 7–8') && m.includes('ZZ')));
  assert.ok(r.reasons.some((m) => m.includes('2030') && m.includes('future')));
  assert.ok(r.reasons.some((m) => m.includes('Positions 13–15') && m.includes('XYZ')));
  assert.ok(r.reasons.some((m) => m.includes('000000')));
  assert.strictEqual(r.reasons.length, 6);
});

test('Invalid CIN wrong length', () => {
  const r = validateIdentifier('L17110MH1973PLC01978', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.ok(r.reasons[0].includes('got 20 characters'));
});

test('Invalid CIN year earlier than 1850', () => {
  const r = validateIdentifier('U17110MH1800PTC019786', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.ok(r.reasons.some((m) => m.includes('1800') && m.includes('1850')));
});

test('Unusual Listed + PTC combo triggers warning but stays Valid', () => {
  const r = validateIdentifier('L72200KA2020PTC081234', opts);
  assert.strictEqual(r.status, 'Valid');
  assert.ok(r.warnings.some((w) => w.includes('Unusual combination')));
});

test('Invalid LLPIN missing hyphen', () => {
  const r = validateIdentifier('AAA1234', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.strictEqual(r.entityKind, 'LLP');
  assert.ok(r.reasons[0].includes('Missing hyphen'));
  assert.ok(r.reasons[0].includes('AAA-1234'));
});

test('Invalid LLPIN bad prefix, suffix, zero serial, and extra hyphens', () => {
  const r1 = validateIdentifier('A1-123', opts);
  assert.strictEqual(r1.status, 'Invalid');
  assert.ok(r1.reasons.some((m) => m.includes('prefix')));
  assert.ok(r1.reasons.some((m) => m.includes('number')));

  const r2 = validateIdentifier('AAA-0000', opts);
  assert.strictEqual(r2.status, 'Invalid');
  assert.ok(r2.reasons.some((m) => m.includes('0000')));

  const r3 = validateIdentifier('AA-A-1234', opts);
  assert.strictEqual(r3.status, 'Invalid');
  assert.ok(r3.reasons.some((m) => m.includes('Too many hyphens')));
});

test('CIN with accidental hyphen is classified as Company, not LLP', () => {
  const r = validateIdentifier('L17110-MH1973PLC019786', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.strictEqual(r.entityKind, 'Company');
  assert.ok(r.reasons.some((m) => m.includes('invalid character')));
  assert.ok(r.reasons.some((m) => m.includes('got 22 characters')));
});

test('Unrecognized short input', () => {
  const r = validateIdentifier('HELLO', opts);
  assert.strictEqual(r.status, 'Invalid');
  assert.strictEqual(r.entityKind, 'Unknown');
  assert.ok(r.reasons[0].includes('Unrecognized format'));
});

test('Batch validation skips blanks, tracks line numbers, and flags duplicates', () => {
  const batch = validateBatch(
    [
      'L17110MH1973PLC019786',
      '',
      'AAA-1234',
      'l17110mh1973plc019786',
      'U12345ZZ2029PTC000001',
    ].join('\n'),
    opts
  );
  assert.strictEqual(batch.summary.total, 4);
  assert.strictEqual(batch.summary.valid, 3);
  assert.strictEqual(batch.summary.invalid, 1);
  assert.strictEqual(batch.summary.companies, 3);
  assert.strictEqual(batch.summary.llps, 1);
  assert.strictEqual(batch.summary.duplicates, 1);
  assert.strictEqual(batch.results[2].lineNumber, 4);
  assert.strictEqual(batch.results[2].isDuplicate, true);
  assert.ok(batch.results[2].warnings.some((w) => w.includes('line 1')));
});

test('CSV and TSV exports escape commas and include registry headers', () => {
  const batch = validateBatch('L17110MH1973PLC019786\nU12345ZZ2029PTC000001', opts);
  assert.strictEqual(batch.results[0].registryStatus, 'unverified');
  assert.strictEqual(batch.results[1].registryStatus, 'skipped');
  const csv = toCSV(batch.results);
  assert.ok(csv.startsWith('Line,Input,Format Status,Registry Status,Registered Name,MCA Company Status,Entity,Listed/Unlisted,State'));
  assert.ok(csv.includes('Maharashtra'));
  const tsv = toTSV(batch.results);
  assert.strictEqual(tsv.split('\n').length, 3);
  assert.ok(tsv.includes('\tMaharashtra\t'));
});

test('Format-valid fabricated year CIN is still marked unverified (no check digit)', () => {
  const realShape = validateIdentifier('L32102KA1945PLC020800', opts);
  const fakeYear = validateIdentifier('L32102KA1955PLC020800', opts);
  assert.strictEqual(realShape.status, 'Valid');
  assert.strictEqual(realShape.registryStatus, 'unverified');
  assert.strictEqual(fakeYear.status, 'Valid');
  assert.strictEqual(fakeYear.registryStatus, 'unverified');
});

console.log(`\nAll ${passed} tests passed.`);
