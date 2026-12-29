# CIN & LLPIN Checker

A lightweight, zero-dependency tool to batch-validate and decode Indian **Corporate Identification Numbers (CIN)** and **Limited Liability Partnership Identification Numbers (LLPIN)** offline.

## Quick Start

1. Open [index.html](index.html) in any modern browser.
2. Paste one CIN or LLPIN per line (for example `L17110MH1973PLC019786` or `AAA-1234`).
3. Click **Check Identifiers** (or press `Ctrl + Enter`).
4. Click any row to view a character-by-character segment breakdown.
5. Filter, search, **Copy TSV** (paste straight into Excel/Google Sheets), or **Download CSV**.

## What It Checks

### CIN (21 characters)
Format: `[L|U][5 digits NIC][2-letter State/RoC][4-digit Year][3-letter Company Type][6 digits Reg No]`

- **Listing status (pos. 1):** `L` (Listed) or `U` (Unlisted)
- **NIC industry code (pos. 2–6):** 5 numeric digits
- **State / RoC code (pos. 7–8):** All Indian states, union territories, plus valid legacy/sub-ROC codes (`OR`, `UR`, `TG`, `BH`, `PN`, `TZ`, etc.) flagged with a non-fatal note
- **Year of incorporation (pos. 9–12):** 4 digits between `1850` and the current year
- **Company type (pos. 13–15):** `PTC` (Private), `PLC` (Public), `OPC` (One Person Company), `GOI` (Central Govt), `SGC` (State Govt), `NPL` (Section 8 / Not-for-Profit), `FTC` (Foreign Subsidiary), `ULT`, `ULL`, `GAT`, `GAP`, `FLC`, `FGO`
- **Registration number (pos. 16–21):** 6 numeric digits (cannot be `000000`)

### LLPIN (8 characters)
Format: `[3 letters]-[4 digits]` (e.g. `AAA-1234`, serial cannot be `0000`).

Note: LLPINs are sequential IDs assigned by the MCA — they do not encode state, listing status, or incorporation year.

### Important Limitation
Validation runs **offline** against MCA structural rules and code tables. It does **not** query the live MCA portal for the registered company name, directors, or active/struck-off status.

## Reusing `validator.js` in Your Project

`validator.js` works in both browsers and Node.js with zero dependencies.

### Browser
```html
<script src="validator.js"></script>
<script>
  const result = window.CINChecker.validateIdentifier('L17110MH1973PLC019786');
  console.log(result.status, result.entityKind, result.state, result.year, result.companyType);
</script>
```

### Node.js
```js
const { validateIdentifier, validateBatch, toCSV, toTSV } = require('./validator.js');

const single = validateIdentifier('AAA-1234');
const batch = validateBatch('L17110MH1973PLC019786\nAAA1234');
console.log(batch.summary);
console.log(batch.results);
```

### Running Unit Tests (with Node.js)
```bash
node test.js
```
