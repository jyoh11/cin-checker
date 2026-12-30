/**
 * Cloudflare Worker Proxy — data.gov.in (OGD India) MCA Master Data
 *
 * Keeps your DATA_GOV_API_KEY secret on the server side, enables CORS for your
 * GitHub Pages site, and checks format-valid CINs and LLPINs strictly against
 * data.gov.in records.
 *
 *   - Found on data.gov.in     -> registryStatus: "verified"  (returns name, status, etc.)
 *   - Not found on data.gov.in -> registryStatus: "not_found" ("Not in snapshot")
 *
 * Includes:
 *   - Edge caching (24h for verified hits, 1h for not-found; never caches errors)
 *   - Automatic retries with backoff on transient HTTP 429/500/502/503/504
 *   - Gentle concurrency (2 at a time) + 9s per-request timeout
 *
 * Secrets (set via `wrangler.cmd secret put DATA_GOV_API_KEY`):
 *   - DATA_GOV_API_KEY         Your API key from https://data.gov.in
 *
 * Environment Variables (wrangler.toml):
 *   - DATA_GOV_RESOURCE_ID     MCA Company Master Data resource UUID
 *   - DATA_GOV_STATE_MAP       Optional JSON map of 2-letter state code -> resource UUID
 *   - DATA_GOV_LLP_RESOURCE_ID Optional separate data.gov.in LLP resource UUID
 *   - DATA_GOV_CIN_FIELD       Optional filter field name override
 *   - ALLOWED_ORIGIN           CORS origin (e.g. "https://jyoh11.github.io")
 */

const CIN_REGEX = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/;
const LLPIN_REGEX = /^[A-Z]{3}-\d{4}$/;
const MAX_BATCH = 40;
const CONCURRENCY = 2;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [450, 1100];
const VERIFIED_CACHE_TTL_SEC = 86400; // 24 hours
const NOT_FOUND_CACHE_TTL_SEC = 3600; // 1 hour

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCorsHeaders(request, env) {
  const configured = (env.ALLOWED_ORIGIN || '*').trim();
  const requestOrigin = request.headers.get('Origin') || '';
  let allowOrigin = '*';

  if (configured !== '*') {
    const allowedList = configured.split(',').map((s) => s.trim()).filter(Boolean);
    if (allowedList.includes(requestOrigin)) {
      allowOrigin = requestOrigin;
    } else if (allowedList.length > 0) {
      allowOrigin = allowedList[0];
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function parseStateMap(env) {
  if (!env.DATA_GOV_STATE_MAP) return {};
  try {
    const parsed = JSON.parse(env.DATA_GOV_STATE_MAP);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function pickField(record, candidates) {
  if (!record || typeof record !== 'object') return null;
  const lowerMap = {};
  for (const [k, v] of Object.entries(record)) {
    lowerMap[k.toLowerCase().replace(/[\s_-]+/g, '')] = v;
  }
  for (const candidate of candidates) {
    const key = candidate.toLowerCase().replace(/[\s_-]+/g, '');
    if (lowerMap[key] !== undefined && lowerMap[key] !== null && String(lowerMap[key]).trim() !== '') {
      return String(lowerMap[key]).trim();
    }
  }
  return null;
}

function normalizeRecord(record, fallbackId) {
  return {
    cin: pickField(record, ['CIN', 'cin', 'llpin', 'LLPIN', 'corporate_identification_number']) || fallbackId,
    companyName: pickField(record, ['CompanyName', 'company_name', 'name_of_company', 'llp_name', 'LLPName']),
    companyStatus: pickField(record, ['CompanyStatus', 'company_status', 'status', 'llp_status']),
    companyClass: pickField(record, ['CompanyClass', 'company_class', 'class']),
    companyCategory: pickField(record, ['CompanyCategory', 'company_category', 'category']),
    registrationDate: pickField(record, [
      'CompanyRegistrationdate_date',
      'date_of_registration',
      'date_of_incorporation',
      'incorporation_date',
    ]),
    state: pickField(record, ['Registered_State', 'company_state_code', 'state', 'state_code']),
    roc: pickField(record, ['CompanyROCcode', 'roc_code', 'roc', 'registrar_of_companies']),
    registeredAddress: pickField(record, ['Registered_Office_Address', 'registered_office_address', 'address']),
    authorizedCapital: pickField(record, ['AuthorizedCapital', 'authorized_capital']),
    paidUpCapital: pickField(record, ['PaidupCapital', 'paid_up_capital']),
  };
}

function getResourceIds(identifier, kind, env) {
  const ids = [];
  if (kind === 'LLP') {
    const llpId = (env.DATA_GOV_LLP_RESOURCE_ID || '').trim();
    if (llpId) ids.push(llpId);
    // Also check the default resource if no dedicated LLP UUID is set
    if (ids.length === 0 && env.DATA_GOV_RESOURCE_ID) {
      for (const id of String(env.DATA_GOV_RESOURCE_ID).split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  }

  const stateCode = identifier.slice(6, 8);
  const stateMap = parseStateMap(env);
  if (stateMap[stateCode]) ids.push(String(stateMap[stateCode]).trim());
  if (env.DATA_GOV_RESOURCE_ID) {
    for (const id of String(env.DATA_GOV_RESOURCE_ID).split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

function getCacheKey(namespace, identifier) {
  return new Request(`https://cache.cin-checker.local/v3/${encodeURIComponent(namespace)}/${encodeURIComponent(identifier)}`);
}

async function readCachedResult(namespace, identifier) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return null;
    const hit = await caches.default.match(getCacheKey(namespace, identifier));
    if (!hit) return null;
    return await hit.json();
  } catch {
    return null;
  }
}

async function writeCachedResult(namespace, identifier, result, ttlSeconds) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return;
    const resp = new Response(JSON.stringify(result), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${ttlSeconds}`,
      },
    });
    await caches.default.put(getCacheKey(namespace, identifier), resp);
  } catch {
    // Ignore cache write errors
  }
}

async function fetchWithRetry(url, init) {
  let lastResp = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const resp = await fetch(url, {
        ...init,
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
      });
      lastResp = resp;
      if (resp.ok || !RETRYABLE_STATUSES.has(resp.status) || attempt === RETRY_DELAYS_MS.length) {
        return resp;
      }
      await sleep(RETRY_DELAYS_MS[attempt]);
    } catch (err) {
      if (attempt === RETRY_DELAYS_MS.length) throw err;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  return lastResp;
}

async function verifySingle(rawIdentifier, env) {
  const identifier = String(rawIdentifier || '').trim().toUpperCase();
  const isCin = CIN_REGEX.test(identifier);
  const isLlpin = LLPIN_REGEX.test(identifier);

  if (!isCin && !isLlpin) {
    return {
      identifier,
      registryStatus: 'skipped',
      exists: null,
      message: 'Skipped registry lookup because the identifier format is invalid.',
    };
  }

  const kind = isLlpin ? 'LLP' : 'Company';
  const resourceIds = getResourceIds(identifier, kind, env);
  if (resourceIds.length === 0) {
    return {
      identifier,
      registryStatus: 'not_found',
      exists: false,
      source: 'data.gov.in',
      message: 'Not in snapshot on data.gov.in.',
    };
  }

  const cacheNs = `datagov-${resourceIds.join(',')}`;
  const cached = await readCachedResult(cacheNs, identifier);
  if (cached) return { ...cached, cached: true };

  // For LLPINs without a dedicated LLP dataset, check CIN field too inside the company snapshot
  const fieldCandidates = env.DATA_GOV_CIN_FIELD
    ? [env.DATA_GOV_CIN_FIELD.trim()]
    : kind === 'LLP'
      ? ['llpin', 'CIN']
      : ['CIN', 'cin'];

  let lastError = null;
  let checkedAtLeastOne = false;
  let snapshotDate = null;

  for (const resourceId of resourceIds) {
    for (const field of fieldCandidates) {
      try {
        const url = new URL(`https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`);
        url.searchParams.set('api-key', env.DATA_GOV_API_KEY);
        url.searchParams.set('format', 'json');
        url.searchParams.set('limit', '5');
        url.searchParams.set(`filters[${field}]`, identifier);

        const resp = await fetchWithRetry(url.toString(), { headers: { Accept: 'application/json' } });
        if (!resp.ok) {
          lastError =
            resp.status >= 500 || resp.status === 429
              ? `data.gov.in is temporarily unavailable (HTTP ${resp.status}) — please retry in a moment.`
              : `data.gov.in returned HTTP ${resp.status}`;
          continue;
        }

        const data = await resp.json().catch(() => null);
        if (!data || !Array.isArray(data.records)) {
          lastError = 'data.gov.in returned an unexpected response.';
          continue;
        }

        checkedAtLeastOne = true;
        if (data.updated_date || data.updated) snapshotDate = data.updated_date || data.updated;

        const exactMatch = data.records.find((rec) => {
          const recId = pickField(rec, ['CIN', 'cin', 'LLPIN', 'llpin', 'corporate_identification_number']);
          return recId && recId.toUpperCase() === identifier;
        });

        if (exactMatch) {
          const hit = {
            identifier,
            registryStatus: 'verified',
            exists: true,
            source: 'data.gov.in',
            snapshotDate,
            record: normalizeRecord(exactMatch, identifier),
          };
          await writeCachedResult(cacheNs, identifier, hit, VERIFIED_CACHE_TTL_SEC);
          return hit;
        }

        // First valid field returned 0 matches; no need to double-query
        break;
      } catch (err) {
        lastError = err && err.message ? err.message : 'Network error querying data.gov.in';
      }
    }
  }

  if (!checkedAtLeastOne) {
    return {
      identifier,
      registryStatus: 'error',
      exists: null,
      source: 'data.gov.in',
      message: lastError || 'Could not reach data.gov.in API.',
    };
  }

  const miss = {
    identifier,
    registryStatus: 'not_found',
    exists: false,
    source: 'data.gov.in',
    snapshotDate,
    message: 'Not in snapshot on data.gov.in.',
  };
  await writeCachedResult(cacheNs, identifier, miss, NOT_FOUND_CACHE_TTL_SEC);
  return miss;
}

async function runWithConcurrency(items, limit, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx]);
    }
  }

  const runners = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) {
    runners.push(next());
  }
  await Promise.all(runners);
  return results;
}

export default {
  async fetch(request, env) {
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/health' && request.method === 'GET') {
      const stateMap = parseStateMap(env);
      return jsonResponse(
        {
          ok: true,
          source: 'data.gov.in',
          hasApiKey: Boolean(env.DATA_GOV_API_KEY),
          hasDefaultResource: Boolean(env.DATA_GOV_RESOURCE_ID),
          configuredStates: Object.keys(stateMap),
          hasLlpResource: Boolean(env.DATA_GOV_LLP_RESOURCE_ID),
        },
        200,
        corsHeaders
      );
    }

    if (!env.DATA_GOV_API_KEY) {
      return jsonResponse(
        { error: 'Server missing DATA_GOV_API_KEY secret. Run: wrangler.cmd secret put DATA_GOV_API_KEY' },
        500,
        corsHeaders
      );
    }

    if (path === '/verify' && request.method === 'GET') {
      const id = url.searchParams.get('cin') || url.searchParams.get('llpin') || url.searchParams.get('id') || '';
      if (!id.trim()) {
        return jsonResponse({ error: 'Missing required query parameter: cin or llpin' }, 400, corsHeaders);
      }
      const result = await verifySingle(id, env);
      return jsonResponse(result, 200, corsHeaders);
    }

    if (path === '/verify-batch' && request.method === 'POST') {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse({ error: 'Request body must be valid JSON.' }, 400, corsHeaders);
      }

      const rawList = Array.isArray(payload && payload.identifiers) ? payload.identifiers : null;
      if (!rawList || rawList.length === 0) {
        return jsonResponse({ error: 'Provide a non-empty "identifiers" array.' }, 400, corsHeaders);
      }

      const unique = Array.from(
        new Set(rawList.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean))
      ).slice(0, MAX_BATCH);

      const results = await runWithConcurrency(unique, CONCURRENCY, (id) => verifySingle(id, env));
      return jsonResponse(
        {
          source: 'data.gov.in',
          checked: results.length,
          truncated: rawList.length > MAX_BATCH,
          results,
        },
        200,
        corsHeaders
      );
    }

    return jsonResponse(
      {
        error: 'Not found',
        endpoints: ['GET /health', 'GET /verify?cin=...', 'POST /verify-batch'],
      },
      404,
      corsHeaders
    );
  },
};
