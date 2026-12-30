/**
 * CIN & LLPIN Validator and Decoder (India — Ministry of Corporate Affairs)
 *
 * Zero-dependency module usable in both browsers (window.CINChecker)
 * and Node.js (const CINChecker = require('./validator.js')).
 *
 * Validates structural format and decodes embedded metadata offline:
 *   - CIN   (21 chars): [L|U][5 digits NIC][2-letter State/RoC][4-digit Year][3-letter Type][6 digits Reg No]
 *   - LLPIN (8 chars) : [3 letters]-[4 digits]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CINChecker = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_YEAR = 1850;

  /**
   * MCA State / Union Territory / sub-ROC codes (positions 7-8 of a CIN).
   * Entries with `note` are valid legacy or sub-ROC codes found in MCA records.
   */
  const STATES = {
    AN: { name: 'Andaman and Nicobar Islands' },
    AP: { name: 'Andhra Pradesh' },
    AD: { name: 'Andhra Pradesh', note: 'Alternate/legacy code for Andhra Pradesh' },
    AR: { name: 'Arunachal Pradesh' },
    AS: { name: 'Assam' },
    BR: { name: 'Bihar' },
    BH: { name: 'Bihar', note: 'Legacy code for Bihar (newer filings use BR)' },
    CH: { name: 'Chandigarh' },
    CG: { name: 'Chhattisgarh' },
    CT: { name: 'Chhattisgarh', note: 'Alternate MCA code for Chhattisgarh' },
    DD: { name: 'Dadra and Nagar Haveli and Daman and Diu', note: 'Historical code for Daman and Diu' },
    DN: { name: 'Dadra and Nagar Haveli and Daman and Diu', note: 'Historical code for Dadra and Nagar Haveli' },
    DL: { name: 'Delhi' },
    GA: { name: 'Goa' },
    GJ: { name: 'Gujarat' },
    HR: { name: 'Haryana' },
    HP: { name: 'Himachal Pradesh' },
    JK: { name: 'Jammu and Kashmir' },
    JH: { name: 'Jharkhand' },
    KA: { name: 'Karnataka' },
    KL: { name: 'Kerala' },
    LA: { name: 'Ladakh' },
    LD: { name: 'Lakshadweep' },
    MP: { name: 'Madhya Pradesh' },
    MH: { name: 'Maharashtra' },
    PN: { name: 'Maharashtra', note: 'Sub-ROC code for Pune, Maharashtra' },
    MN: { name: 'Manipur' },
    ML: { name: 'Meghalaya' },
    ME: { name: 'Meghalaya', note: 'Legacy code associated with Meghalaya/Shillong RoC' },
    MZ: { name: 'Mizoram' },
    MI: { name: 'Mizoram', note: 'Legacy code for Mizoram' },
    NL: { name: 'Nagaland' },
    OD: { name: 'Odisha' },
    OR: { name: 'Odisha', note: 'Legacy code for Odisha (newer filings use OD)' },
    PY: { name: 'Puducherry' },
    PB: { name: 'Punjab' },
    RJ: { name: 'Rajasthan' },
    SK: { name: 'Sikkim' },
    TN: { name: 'Tamil Nadu' },
    TZ: { name: 'Tamil Nadu', note: 'Sub-ROC code for Coimbatore, Tamil Nadu' },
    TS: { name: 'Telangana' },
    TG: { name: 'Telangana', note: 'Legacy code for Telangana (newer filings use TS)' },
    TR: { name: 'Tripura' },
    UP: { name: 'Uttar Pradesh' },
    UT: { name: 'Uttarakhand' },
    UR: { name: 'Uttarakhand', note: 'Legacy code for Uttarakhand (newer filings use UT)' },
    WB: { name: 'West Bengal' },
  };

  /**
   * MCA Company Type / Ownership codes (positions 13-15 of a CIN).
   */
  const COMPANY_TYPES = {
    PTC: { name: 'Private Limited Company', short: 'Private', category: 'Private', usuallyUnlisted: true },
    PLC: { name: 'Public Limited Company', short: 'Public', category: 'Public', usuallyUnlisted: false },
    OPC: { name: 'One Person Company', short: 'OPC', category: 'Private (OPC)', usuallyUnlisted: true },
    GOI: { name: 'Central Government Company (GOI)', short: 'Government (Central)', category: 'Government', usuallyUnlisted: false },
    SGC: { name: 'State Government Company', short: 'Government (State)', category: 'Government', usuallyUnlisted: false },
    NPL: { name: 'Section 8 / Not-for-Profit Company', short: 'Section 8', category: 'Not-for-Profit', usuallyUnlisted: true },
    FTC: { name: 'Subsidiary of a Foreign Company', short: 'Foreign Subsidiary', category: 'Foreign Subsidiary', usuallyUnlisted: true },
    ULT: { name: 'Private Company (Unlimited Liability)', short: 'Private (Unlimited)', category: 'Unlimited Liability', usuallyUnlisted: true },
    ULL: { name: 'Public Company (Unlimited Liability)', short: 'Public (Unlimited)', category: 'Unlimited Liability', usuallyUnlisted: false },
    GAT: { name: 'General Association (Private)', short: 'Association (Private)', category: 'Association', usuallyUnlisted: true },
    GAP: { name: 'General Association (Public)', short: 'Association (Public)', category: 'Association', usuallyUnlisted: false },
    FLC: { name: 'Financial Lease Company (Public)', short: 'Financial Lease', category: 'Financial', usuallyUnlisted: false },
    FGO: { name: 'Financial / Government-Owned Company', short: 'Financial (Govt)', category: 'Government', usuallyUnlisted: false },
  };

  const LISTING_CODES = {
    L: 'Listed',
    U: 'Unlisted',
  };

  function getCurrentYear(options) {
    if (options && typeof options.currentYear === 'number') {
      return options.currentYear;
    }
    return new Date().getFullYear();
  }

  function makeBaseResult(rawInput, normalized) {
    return {
      input: rawInput,
      normalized,
      status: 'Invalid',
      entityKind: 'Unknown',
      listingStatus: 'N/A',
      industryCode: null,
      stateCode: null,
      state: 'N/A',
      stateNote: null,
      year: null,
      companyTypeCode: null,
      companyType: 'N/A',
      companyTypeShort: 'N/A',
      registrationNumber: null,
      llpSeries: null,
      reasons: [],
      warnings: [],
      segments: [],
      registryStatus: 'skipped', // 'skipped' | 'unverified' | 'checking' | 'verified' | 'not_found' | 'unsupported' | 'error'
      registryRecord: null,
      registryMessage: null,
      registrySource: null,
      registrySnapshotDate: null,
    };
  }

  function validateLLPIN(result) {
    const val = result.normalized;
    result.entityKind = 'LLP';
    result.listingStatus = 'N/A';
    result.state = 'Not encoded in LLPIN';
    result.year = null;
    result.companyType = 'Limited Liability Partnership';
    result.companyTypeShort = 'LLP';

    // Exact missing-hyphen case: e.g. AAA1234
    if (/^[A-Z]{3}\d{4}$/.test(val)) {
      result.state = 'N/A';
      result.companyType = 'N/A';
      result.companyTypeShort = 'N/A';
      result.reasons.push(
        `Missing hyphen in LLPIN: got "${val}", expected "${val.slice(0, 3)}-${val.slice(3)}" (3 letters, hyphen, 4 digits).`
      );
      result.segments = [
        { label: 'Series', value: val.slice(0, 3), meaning: '3-letter sequential prefix', ok: true },
        { label: 'Separator', value: '(missing)', meaning: 'Expected hyphen "-"', ok: false },
        { label: 'Serial No.', value: val.slice(3), meaning: '4-digit sequential number', ok: true },
      ];
      return result;
    }

    const parts = val.split('-');
    if (parts.length !== 2) {
      if (parts.length > 2) {
        result.reasons.push(`Too many hyphens in LLPIN: expected format AAA-1234 (exactly one hyphen).`);
      } else {
        result.reasons.push(`Invalid LLPIN length/format: got ${val.length} characters, expected 8 characters in AAA-1234 format.`);
      }
      return result;
    }

    const [prefix, suffix] = parts;
    const prefixOk = /^[A-Z]{3}$/.test(prefix);
    const suffixFormatOk = /^\d{4}$/.test(suffix);
    const suffixNonZero = suffix !== '0000';

    if (!prefixOk) {
      if (prefix.length !== 3) {
        result.reasons.push(`LLPIN prefix must be exactly 3 letters (A–Z), got "${prefix}" (${prefix.length} character${prefix.length === 1 ? '' : 's'}).`);
      } else {
        result.reasons.push(`LLPIN prefix "${prefix}" must contain only letters (A–Z).`);
      }
    }

    if (!suffixFormatOk) {
      if (suffix.length !== 4) {
        result.reasons.push(`LLPIN number must be exactly 4 digits (0–9), got "${suffix}" (${suffix.length} character${suffix.length === 1 ? '' : 's'}).`);
      } else {
        result.reasons.push(`LLPIN number "${suffix}" must contain only digits (0–9).`);
      }
    } else if (!suffixNonZero) {
      result.reasons.push(`LLPIN number cannot be "0000".`);
    }

    result.llpSeries = prefix || null;
    result.registrationNumber = suffix || null;
    result.segments = [
      {
        label: 'Series',
        value: prefix || '(empty)',
        meaning: prefixOk ? 'Valid 3-letter MCA LLP sequence prefix' : 'Must be 3 letters (A–Z)',
        ok: prefixOk,
      },
      {
        label: 'Separator',
        value: '-',
        meaning: 'Mandatory hyphen',
        ok: true,
      },
      {
        label: 'Serial No.',
        value: suffix || '(empty)',
        meaning: suffixFormatOk && suffixNonZero ? 'Valid 4-digit sequence number' : 'Must be 4 digits (0001–9999)',
        ok: suffixFormatOk && suffixNonZero,
      },
    ];

    if (result.reasons.length === 0) {
      result.status = 'Valid';
      result.registryStatus = 'unverified';
    } else {
      result.companyType = 'N/A';
      result.companyTypeShort = 'N/A';
      result.state = 'N/A';
    }
    return result;
  }

  function validateCIN(result, currentYear) {
    const val = result.normalized;
    result.entityKind = 'Company';

    if (/\s/.test(val)) {
      result.reasons.push('CIN must not contain spaces.');
    }

    const illegalChars = val.match(/[^A-Z0-9]/g);
    if (illegalChars) {
      const unique = Array.from(new Set(illegalChars)).join(' ');
      result.reasons.push(`CIN contains invalid character(s): ${unique} (only letters A–Z and digits 0–9 allowed).`);
    }

    if (val.length !== 21) {
      result.reasons.push(
        `Invalid CIN length: got ${val.length} character${val.length === 1 ? '' : 's'}, expected exactly 21 characters.`
      );
      return result;
    }

    const listingChar = val.slice(0, 1);
    const nicCode = val.slice(1, 6);
    const stateCode = val.slice(6, 8);
    const yearStr = val.slice(8, 12);
    const typeCode = val.slice(12, 15);
    const regNo = val.slice(15, 21);

    // 1. Listing status (pos 1)
    const listingOk = Object.prototype.hasOwnProperty.call(LISTING_CODES, listingChar);
    if (listingOk) {
      result.listingStatus = LISTING_CODES[listingChar];
    } else {
      result.listingStatus = 'Unknown';
      result.reasons.push(
        `Position 1 (listing status): got "${listingChar}", expected "L" (Listed) or "U" (Unlisted).`
      );
    }

    // 2. Industry / NIC code (pos 2-6)
    const nicOk = /^\d{5}$/.test(nicCode);
    result.industryCode = nicCode;
    if (!nicOk) {
      result.reasons.push(
        `Positions 2–6 (industry/NIC code): got "${nicCode}", expected 5 digits (0–9).`
      );
    }

    // 3. State / RoC code (pos 7-8)
    const stateFormatOk = /^[A-Z]{2}$/.test(stateCode);
    const stateEntry = stateFormatOk ? STATES[stateCode] : null;
    result.stateCode = stateCode;
    if (!stateFormatOk) {
      result.state = 'Unknown';
      result.reasons.push(
        `Positions 7–8 (state code): got "${stateCode}", expected 2 letters (A–Z).`
      );
    } else if (!stateEntry) {
      result.state = 'Unknown';
      result.reasons.push(
        `Positions 7–8 (state code): "${stateCode}" is not a recognized Indian MCA state or RoC code.`
      );
    } else {
      result.state = stateEntry.name;
      if (stateEntry.note) {
        result.stateNote = stateEntry.note;
        result.warnings.push(`${stateCode}: ${stateEntry.note}.`);
      }
    }

    // 4. Year of incorporation (pos 9-12)
    const yearFormatOk = /^\d{4}$/.test(yearStr);
    let yearOk = false;
    if (!yearFormatOk) {
      result.reasons.push(
        `Positions 9–12 (year of incorporation): got "${yearStr}", expected a 4-digit year.`
      );
    } else {
      const yearNum = parseInt(yearStr, 10);
      result.year = yearNum;
      if (yearNum > currentYear) {
        result.reasons.push(
          `Positions 9–12 (year of incorporation): ${yearNum} is in the future (cannot exceed ${currentYear}).`
        );
      } else if (yearNum < MIN_YEAR) {
        result.reasons.push(
          `Positions 9–12 (year of incorporation): ${yearNum} is earlier than ${MIN_YEAR}.`
        );
      } else {
        yearOk = true;
      }
    }

    // 5. Company type code (pos 13-15)
    const typeFormatOk = /^[A-Z]{3}$/.test(typeCode);
    const typeEntry = typeFormatOk ? COMPANY_TYPES[typeCode] : null;
    result.companyTypeCode = typeCode;
    if (!typeFormatOk) {
      result.companyType = 'Unknown';
      result.companyTypeShort = 'Unknown';
      result.reasons.push(
        `Positions 13–15 (company type): got "${typeCode}", expected 3 letters (A–Z).`
      );
    } else if (!typeEntry) {
      result.companyType = 'Unknown';
      result.companyTypeShort = 'Unknown';
      result.reasons.push(
        `Positions 13–15 (company type): "${typeCode}" is not a recognized MCA company type code.`
      );
    } else {
      result.companyType = typeEntry.name;
      result.companyTypeShort = typeEntry.short;
      if (listingChar === 'L' && typeEntry.usuallyUnlisted) {
        result.warnings.push(
          `Unusual combination: Listed ("L") is rarely paired with ${typeCode} (${typeEntry.short}).`
        );
      }
    }

    // 6. Registration number (pos 16-21)
    const regFormatOk = /^\d{6}$/.test(regNo);
    const regNonZero = regNo !== '000000';
    result.registrationNumber = regNo;
    if (!regFormatOk) {
      result.reasons.push(
        `Positions 16–21 (registration number): got "${regNo}", expected 6 digits (0–9).`
      );
    } else if (!regNonZero) {
      result.reasons.push(
        `Positions 16–21 (registration number): "000000" cannot be all zeros.`
      );
    }

    result.segments = [
      {
        label: 'Listing',
        value: listingChar,
        meaning: listingOk ? result.listingStatus : 'Expected L or U',
        ok: listingOk,
      },
      {
        label: 'NIC Code',
        value: nicCode,
        meaning: nicOk ? '5-digit industry activity code' : 'Expected 5 digits',
        ok: nicOk,
      },
      {
        label: 'State / RoC',
        value: stateCode,
        meaning: stateEntry ? `${stateEntry.name}${stateEntry.note ? ` (${stateEntry.note})` : ''}` : 'Unrecognized state/RoC code',
        ok: Boolean(stateEntry),
      },
      {
        label: 'Year',
        value: yearStr,
        meaning: yearOk ? `Incorporated in ${result.year}` : `Expected 4-digit year (${MIN_YEAR}–${currentYear})`,
        ok: yearOk,
      },
      {
        label: 'Type',
        value: typeCode,
        meaning: typeEntry ? typeEntry.name : 'Unrecognized company type code',
        ok: Boolean(typeEntry),
      },
      {
        label: 'Reg. No.',
        value: regNo,
        meaning: regFormatOk && regNonZero ? '6-digit RoC sequential number' : 'Expected 6 digits (non-zero)',
        ok: regFormatOk && regNonZero,
      },
    ];

    if (result.reasons.length === 0) {
      result.status = 'Valid';
      result.registryStatus = 'unverified';
    }
    return result;
  }

  /**
   * Validate a single CIN or LLPIN string.
   */
  function validateIdentifier(rawInput, options) {
    const raw = rawInput == null ? '' : String(rawInput);
    const trimmed = raw.trim();
    const normalized = trimmed.toUpperCase();
    const currentYear = getCurrentYear(options);

    const result = makeBaseResult(raw, normalized);

    if (!normalized) {
      result.reasons.push('Empty input.');
      return result;
    }

    if (trimmed !== normalized) {
      result.warnings.push('Normalized lowercase letters to uppercase.');
    }

    // Decide whether this input is attempting to be an LLPIN or a CIN.
    const looksLikeLLPIN =
      (normalized.includes('-') && normalized.length <= 12) ||
      /^[A-Z]{3}\d{4}$/.test(normalized) ||
      (normalized.length >= 6 && normalized.length <= 9 && /^[A-Z]/.test(normalized) && !/^[LU]\d/.test(normalized));

    if (looksLikeLLPIN) {
      return validateLLPIN(result);
    }

    // Check if it looks like a CIN attempt
    if (normalized.length === 21 || normalized.length >= 10 || /^[LU]\d/.test(normalized)) {
      return validateCIN(result, currentYear);
    }

    // Unrecognized short/ambiguous input
    result.reasons.push(
      `Unrecognized format (${normalized.length} character${normalized.length === 1 ? '' : 's'}): expected a 21-character CIN (e.g. L17110MH1973PLC019786) or an 8-character LLPIN (e.g. AAA-1234).`
    );
    return result;
  }

  /**
   * Validate a multi-line string of CINs/LLPINs (one per line).
   */
  function validateBatch(text, options) {
    const lines = String(text == null ? '' : text).split(/\r?\n/);
    const seen = new Map();
    const results = [];

    let valid = 0;
    let invalid = 0;
    let companies = 0;
    let llps = 0;
    let listed = 0;
    let unlisted = 0;
    let duplicates = 0;

    lines.forEach((line, idx) => {
      const lineNumber = idx + 1;
      if (!line.trim()) return;

      const res = validateIdentifier(line, options);
      res.lineNumber = lineNumber;

      if (seen.has(res.normalized)) {
        res.isDuplicate = true;
        res.warnings.push(`Duplicate entry (first seen on line ${seen.get(res.normalized)}).`);
        duplicates++;
      } else {
        res.isDuplicate = false;
        seen.set(res.normalized, lineNumber);
      }

      if (res.status === 'Valid') valid++;
      else invalid++;

      if (res.entityKind === 'Company') companies++;
      if (res.entityKind === 'LLP') llps++;
      if (res.listingStatus === 'Listed') listed++;
      if (res.listingStatus === 'Unlisted') unlisted++;

      results.push(res);
    });

    return {
      results,
      summary: {
        total: results.length,
        valid,
        invalid,
        companies,
        llps,
        listed,
        unlisted,
        duplicates,
      },
    };
  }

  function csvCell(value) {
    const str = value == null ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function toCSV(results) {
    const headers = [
      'Line',
      'Input',
      'Format Status',
      'Registry Status',
      'Registered Name',
      'MCA Company Status',
      'Entity',
      'Listed/Unlisted',
      'State',
      'State Code',
      'Year of Incorporation',
      'Company Type',
      'Type Code',
      'NIC Code',
      'Reg/Serial No',
      'Reasons / Errors',
      'Warnings',
    ];
    const rows = [headers.map(csvCell).join(',')];
    for (const r of results) {
      rows.push(
        [
          r.lineNumber || '',
          r.normalized,
          r.status,
          r.registryStatus || '',
          r.registryRecord && r.registryRecord.companyName ? r.registryRecord.companyName : '',
          r.registryRecord && r.registryRecord.companyStatus ? r.registryRecord.companyStatus : '',
          r.entityKind,
          r.listingStatus,
          r.state,
          r.stateCode || '',
          r.year == null ? '' : r.year,
          r.companyType,
          r.companyTypeCode || '',
          r.industryCode || '',
          r.registrationNumber || '',
          r.reasons.join('; '),
          r.warnings.join('; '),
        ]
          .map(csvCell)
          .join(',')
      );
    }
    return rows.join('\r\n');
  }

  function toTSV(results) {
    const headers = [
      'Line',
      'Identifier',
      'Format Status',
      'Registry Status',
      'Registered Name',
      'MCA Company Status',
      'Entity',
      'Listed/Unlisted',
      'State',
      'Year',
      'Company Type',
      'Reasons / Errors',
      'Warnings',
    ];
    const sanitize = (v) => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ');
    const rows = [headers.join('\t')];
    for (const r of results) {
      rows.push(
        [
          r.lineNumber || '',
          r.normalized,
          r.status,
          r.registryStatus || '',
          r.registryRecord && r.registryRecord.companyName ? r.registryRecord.companyName : '',
          r.registryRecord && r.registryRecord.companyStatus ? r.registryRecord.companyStatus : '',
          r.entityKind,
          r.listingStatus,
          r.state,
          r.year == null ? '' : r.year,
          r.companyType,
          r.reasons.join('; '),
          r.warnings.join('; '),
        ]
          .map(sanitize)
          .join('\t')
      );
    }
    return rows.join('\n');
  }

  return {
    MIN_YEAR,
    STATES,
    COMPANY_TYPES,
    LISTING_CODES,
    validateIdentifier,
    validateBatch,
    toCSV,
    toTSV,
  };
});
