/**
 * Cloudflare Worker Proxy — FileSure API (CIN & LLPIN) + data.gov.in fallback
 *
 * Keeps API keys secret on the server side, enables CORS for your GitHub Pages
 * site, and verifies format-valid CINs and LLPINs against authorized MCA data.
 *
 * Provider selection:
 *   - If FILESURE_API_KEY is set: uses FileSure API for BOTH CINs and LLPINs
 *     (unless CIN_PROVIDER="data.gov.in" is set, in which case CINs use
 *     data.gov.in and LLPINs use FileSure).
 *   - Otherwise: falls back to data.gov.in for CINs (requires DATA_GOV_API_KEY).
 *
 * Secrets (set via `wrangler.cmd secret put <NAME>` — never commit keys!):
 *   - FILESURE_API_KEY         Your FileSure key (fsk_test_... or fsk_live_...)
 *   - DATA_GOV_API_KEY         Your data.gov.in API key (fallback / CIN-only)
 *
 * Environment Variables (wrangler.toml):
 *   - FILESURE_BASE_URL        Optional override (default: https://api.filesure.in)
 *   - CIN_PROVIDER             "auto" | "filesure" | "data.gov.in" (default: "auto")
 *   - DATA_GOV_RESOURCE_ID     Nationwide MCA Company Master Data UUID
 *   - DATA_GOV_STATE_MAP       Optional JSON map of state code -> resource UUID
 *   - DATA_GOV_LLP_RESOURCE_ID Optional data.gov.in LLP Master Data UUID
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

function normalizeDataGovRecord(record, fallbackId) {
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

function normalizeFileSureRecord(payload, fallbackId) {
  const data = (payload && payload.data) || payload || {};
  const master = data.masterData || data.master_data || {};
  const entity = master.companyData || master.llpData || master.entityData || data.companyData || data.llpData || data;

  const directors = Array.isArray(master.directors)
    ? master.directors
    : Array.isArray(master.partners)
      ? master.partners
      : [];

  return {
    cin: pickField(entity, ['cin', 'llpin', 'fcin']) || pickField(data, ['cin', 'llpin', 'fcin']) || fallbackId,
    companyName:
      pickField(entity, ['companyName', 'llpName', 'name', 'company']) ||
      pickField(data, ['company', 'companyName', 'llpName', 'name']),
    companyStatus: pickField(entity, ['status', 'companyStatus', 'llpStatus']),
    companyClass: pickField(entity, ['class', 'companyClass']),
    companyCategory: pickField(entity, ['category', 'companyCategory']),
    registrationDate: pickField(entity, ['incorporationDate', 'registrationDate', 'dateOfIncorporation']),
    state: pickField(entity, ['state', 'registeredState', 'rocState']),
    roc: pickField(entity, ['roc', 'rocCode', 'rocName', 'registrarOfCompanies']),
    registeredAddress: pickField(entity, ['registeredAddress', 'address', 'registeredOfficeAddress']),
    authorizedCapital: pickField(entity, ['authorizedCapital', 'obligationOfContribution']),
    paidUpCapital: pickField(entity, ['paidUpCapital']),
    listingStatus: pickField(entity, ['listedState', 'listingStatus', 'listed']),
    directorCount: directors.length || null,
  };
}

function getCacheKey(namespace, identifier) {
  return new Request(`https://cache.cin-checker.local/v2/${encodeURIComponent(namespace)}/${encodeURIComponent(identifier)}`);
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

async function verifyWithFileSure(identifier, kind, env, options = {}) {
  const baseUrl = String(env.FILESURE_BASE_URL || 'https://api.filesure.in').trim().replace(/\/+$/, '');
  const idType = kind === 'LLP' ? 'llpin' : 'cin';
  const isTestKey = env.FILESURE_API_KEY.startsWith('fsk_test_');
  const cacheNs = `filesure-${isTestKey ? 'test' : 'live'}`;
  const allowPaidLlp = Boolean(options.allowPaidLlp);

  // Always return a cached result for free if we already verified it
  const cached = await readCachedResult(cacheNs, identifier);
  if (cached) return { ...cached, cached: true };

  // With a live (billed) key, only call FileSure for LLPINs when explicitly requested
  if (kind === 'LLP' && !isTestKey && !allowPaidLlp) {
    return {
      identifier,
      registryStatus: 'paid_required',
      exists: null,
      source: 'FileSure API',
      canVerifyLive: true,
      message: 'Live LLPIN check is on-demand to avoid unnecessary API charges.',
    };
  }

  const url = new URL(`${baseUrl}/v1/companies/${encodeURIComponent(identifier)}`);
  url.searchParams.set('idType', idType);

  let resp;
  try {
    resp = await fetchWithRetry(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-api-key': env.FILESURE_API_KEY,
      },
    });
  } catch (err) {
    return {
      identifier,
      registryStatus: 'error',
      exists: null,
      source: 'FileSure API',
      message: err && err.message ? err.message : 'Network error calling FileSure API.',
    };
  }

  const body = await resp.json().catch(() => null);

  if (resp.ok && body) {
    const hit = {
      identifier,
      registryStatus: 'verified',
      exists: true,
      source: 'FileSure API',
      record: normalizeFileSureRecord(body, identifier),
    };
    await writeCachedResult(cacheNs, identifier, hit, VERIFIED_CACHE_TTL_SEC);
    return hit;
  }

  const apiError =
    (body && (body.error?.message || body.message || (typeof body.error === 'string' ? body.error : null))) || null;

  if (resp.status === 404) {
    const miss = {
      identifier,
      registryStatus: 'not_found',
      exists: false,
      source: 'FileSure API',
      message: apiError || 'Not found in the MCA registry via FileSure.',
    };
    // Don't cache 404s for sandbox test keys since test keys only cover sample IDs
    if (!env.FILESURE_API_KEY.startsWith('fsk_test_')) {
      await writeCachedResult(cacheNs, identifier, miss, NOT_FOUND_CACHE_TTL_SEC);
    }
    return miss;
  }

  if (resp.status === 401 || resp.status === 403) {
    // If a FileSure sandbox test key (fsk_test_*) hits SANDBOX_ONLY for a real CIN,
    // gracefully fall back to data.gov.in when DATA_GOV_API_KEY is available.
    if (resp.status === 403 && isTestKey) {
      if (kind === 'Company' && env.DATA_GOV_API_KEY) {
        return verifyWithDataGov(identifier, kind, env);
      }
      if (kind === 'LLP') {
        return {
          identifier,
          registryStatus: 'sandbox_only',
          exists: null,
          source: 'FileSure API',
          canVerifyLive: true,
          message: allowPaidLlp
            ? 'Still on a sandbox test key (fsk_test_...). Add a live FileSure key (fsk_live_...) in Cloudflare to verify this LLPIN.'
            : 'Outside FileSure sandbox (requires a live key to verify).',
        };
      }
    }
    return {
      identifier,
      registryStatus: 'error',
      exists: null,
      source: 'FileSure API',
      message: apiError || `FileSure API authorization error (HTTP ${resp.status}). Check your FILESURE_API_KEY.`,
    };
  }

  if (resp.status === 402) {
    return {
      identifier,
      registryStatus: 'error',
      exists: null,
      source: 'FileSure API',
      message: apiError || 'FileSure API credits exhausted — please top up your wallet.',
    };
  }

  return {
    identifier,
    registryStatus: 'error',
    exists: null,
    source: 'FileSure API',
    message: apiError || `FileSure API returned HTTP ${resp.status}.`,
  };
}

function getDataGovResourceIds(identifier, kind, env) {
  if (kind === 'LLP') {
    const llpId = (env.DATA_GOV_LLP_RESOURCE_ID || '').trim();
    return llpId ? [llpId] : [];
  }

  const stateCode = identifier.slice(6, 8);
  const stateMap = parseStateMap(env);
  const ids = [];

  if (stateMap[stateCode]) ids.push(String(stateMap[stateCode]).trim());
  if (env.DATA_GOV_RESOURCE_ID) {
    for (const id of String(env.DATA_GOV_RESOURCE_ID).split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

async function verifyWithDataGov(identifier, kind, env) {
  if (!env.DATA_GOV_API_KEY) {
    return {
      identifier,
      registryStatus: 'unsupported',
      exists: null,
      message: 'No registry API key configured on this server.',
    };
  }

  const resourceIds = getDataGovResourceIds(identifier, kind, env);
  if (resourceIds.length === 0) {
    return {
      identifier,
      registryStatus: 'unsupported',
      exists: null,
      message:
        kind === 'LLP'
          ? 'The public data.gov.in Company Master Data API only covers companies (CINs), not LLPs.'
          : 'No data.gov.in resource ID is configured for this CIN / state code.',
    };
  }

  const cacheNs = `datagov-${resourceIds.join(',')}`;
  const cached = await readCachedResult(cacheNs, identifier);
  if (cached) return { ...cached, cached: true };

  const fieldCandidates = env.DATA_GOV_CIN_FIELD
    ? [env.DATA_GOV_CIN_FIELD.trim()]
    : kind === 'LLP'
      ? ['llpin', 'LLPIN']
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
          lastError = `data.gov.in returned an unexpected response.`;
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
            record: normalizeDataGovRecord(exactMatch, identifier),
          };
          await writeCachedResult(cacheNs, identifier, hit, VERIFIED_CACHE_TTL_SEC);
          return hit;
        }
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
    message:
      'Not found in the authorized data.gov.in MCA snapshot (may not exist, or may be newer than the latest snapshot).',
  };
  await writeCachedResult(cacheNs, identifier, miss, NOT_FOUND_CACHE_TTL_SEC);
  return miss;
}

function chooseProvider(kind, env) {
  const hasFileSure = Boolean(env.FILESURE_API_KEY);
  const cinMode = String(env.CIN_PROVIDER || 'auto').trim().toLowerCase();

  if (kind === 'LLP') {
    if (hasFileSure) return 'filesure';
    return 'data.gov.in';
  }

  if (cinMode === 'filesure' && hasFileSure) return 'filesure';
  if (cinMode === 'data.gov.in' && env.DATA_GOV_API_KEY) return 'data.gov.in';
  return hasFileSure ? 'filesure' : 'data.gov.in';
}

async function verifySingle(rawIdentifier, env, options = {}) {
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
  const provider = chooseProvider(kind, env);
  if (provider === 'filesure') {
    return verifyWithFileSure(identifier, kind, env, options);
  }
  return verifyWithDataGov(identifier, kind, env);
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
          cinProvider: chooseProvider('Company', env),
          llpProvider: chooseProvider('LLP', env),
          hasFileSureKey: Boolean(env.FILESURE_API_KEY),
          fileSureMode: env.FILESURE_API_KEY
            ? env.FILESURE_API_KEY.startsWith('fsk_test_')
              ? 'sandbox'
              : 'live'
            : null,
          hasDataGovKey: Boolean(env.DATA_GOV_API_KEY),
          hasDefaultResource: Boolean(env.DATA_GOV_RESOURCE_ID),
          configuredStates: Object.keys(stateMap),
          hasLlpResource: Boolean(env.DATA_GOV_LLP_RESOURCE_ID),
        },
        200,
        corsHeaders
      );
    }

    if (!env.FILESURE_API_KEY && !env.DATA_GOV_API_KEY) {
      return jsonResponse(
        {
          error:
            'Server missing API key secret. Run: wrangler.cmd secret put FILESURE_API_KEY',
        },
        500,
        corsHeaders
      );
    }

    if (path === '/verify' && request.method === 'GET') {
      const id = url.searchParams.get('cin') || url.searchParams.get('llpin') || url.searchParams.get('id') || '';
      if (!id.trim()) {
        return jsonResponse({ error: 'Missing required query parameter: cin or llpin' }, 400, corsHeaders);
      }
      const allowPaidLlp = url.searchParams.get('allowPaid') === 'true' || url.searchParams.get('allowPaid') === '1';
      const result = await verifySingle(id, env, { allowPaidLlp });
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

      const allowPaidLlp = Boolean(payload && payload.allowPaidLlp);
      const unique = Array.from(
        new Set(rawList.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean))
      ).slice(0, MAX_BATCH);

      const results = await runWithConcurrency(unique, CONCURRENCY, (id) =>
        verifySingle(id, env, { allowPaidLlp })
      );
      return jsonResponse(
        {
          checked: results.length,
          truncated: rawList.length > MAX_BATCH,
          cinProvider: chooseProvider('Company', env),
          llpProvider: chooseProvider('LLP', env),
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
