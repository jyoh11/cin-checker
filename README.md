# CIN & LLPIN Checker

Batch-validate and decode Indian **Corporate Identification Numbers (CIN)** and **Limited Liability Partnership Identification Numbers (LLPIN)** — with optional authorized registry cross-checking via **data.gov.in (OGD India)** through a serverless Cloudflare Worker proxy.

**Live site:** https://jyoh11.github.io/cin-checker/

## Why Two-Layer Validation Matters

Indian CINs and LLPINs **do not have a check digit / checksum**. For example:
- `L32102KA1945PLC020800` → Valid format (real company)
- `L32102KA1955PLC020800` → Valid format (fabricated year — does **not** exist)

So this tool separates:
1. **Format validation (`validator.js`):** Instant offline check for length, listing flag, NIC code, state/RoC code, incorporation year (`1850`–current year), company type, and registration number.
2. **Registry verification (`worker/index.js`):** Optional cross-check against authorized **data.gov.in** MCA Company Master Data via a Cloudflare Worker proxy (keeps your API key private and enables CORS for GitHub Pages).

## Files

| File | Purpose |
| :--- | :--- |
| `index.html`, `styles.css`, `app.js` | Single-page UI with batch check, filters, search, segment breakdown, and CSV/TSV export |
| `validator.js` | Zero-dependency CIN/LLPIN parser & validator (browser + Node.js) |
| `config.js` | Public frontend config (`registryApiUrl` — never put API keys here) |
| `worker/index.js` | Cloudflare Worker proxy for `api.data.gov.in` |
| `worker/wrangler.toml` | Cloudflare Worker config (resource UUIDs + CORS origin) |
| `test.js` | Node.js unit tests |

## Setting Up Authorized Registry Lookup (`data.gov.in` + Cloudflare Workers)

### 1. Get a free `data.gov.in` API key & resource UUID
1. Sign up / log in at [data.gov.in](https://data.gov.in) and copy your API key from your profile dashboard.
2. Search [data.gov.in](https://data.gov.in) for **Company Master Data** (Registrar of Companies / MCA).
3. Open the API tab on the dataset page and copy the resource UUID from `https://api.data.gov.in/resource/<RESOURCE_UUID>`.
   - If the dataset is split by state, copy the UUIDs you need into `DATA_GOV_STATE_MAP` (e.g. `KA`, `MH`, `DL`).
   - Optionally, also search for an **LLP Master Data** dataset and set `DATA_GOV_LLP_RESOURCE_ID`.

> **Note:** `data.gov.in` publishes periodic snapshots rather than real-time MCA filings. Very recently incorporated companies may show as `Not in snapshot` until the next dump — each row includes a direct link to double-check on the official MCA portal.

### 2. Deploy the Cloudflare Worker proxy
```bash
cd worker
npm install -g wrangler
wrangler login
```

Edit `worker/wrangler.toml` and fill in `DATA_GOV_RESOURCE_ID` (and/or `DATA_GOV_STATE_MAP` and `DATA_GOV_LLP_RESOURCE_ID`). Then store your API key as an encrypted secret and deploy:

```bash
wrangler secret put DATA_GOV_API_KEY
wrangler deploy
```

Wrangler will print your live Worker URL, e.g.:
```text
https://cin-checker-proxy.<your-subdomain>.workers.dev
```

You can verify it by opening `<worker-url>/health` in a browser.

### 3. Connect it to the website
Either:
- **Quick test (browser only):** Click **Configure proxy** in the yellow bar on the site, paste the Worker URL, and click **Save & test**.
- **Default for all visitors:** Put the Worker URL in `config.js`:
  ```js
  window.CIN_CHECKER_CONFIG = {
    registryApiUrl: 'https://cin-checker-proxy.<your-subdomain>.workers.dev',
    mcaPortalUrl: 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html',
  };
  ```
  Then push `config.js` to GitHub.

### Worker Endpoints
- `GET /health` — Confirms proxy is running and which env vars/resources are configured (never exposes your API key).
- `GET /verify?cin=L32102KA1945PLC020800` — Looks up a single CIN or LLPIN.
- `POST /verify-batch` — Body: `{ "identifiers": ["L32102KA1945PLC020800", "L32102KA1955PLC020800"] }` (up to 40 unique IDs per request).

## Running Tests (Node.js)
```bash
node test.js
```
