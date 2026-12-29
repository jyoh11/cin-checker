(function () {
  'use strict';

  const checker = window.CINChecker;
  const appConfig = window.CIN_CHECKER_CONFIG || {};
  const STORAGE_KEY = 'cin_checker_proxy_url';
  const DEFAULT_MCA_PORTAL =
    appConfig.mcaPortalUrl || 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html';

  const SAMPLE_DATA = [
    'L32102KA1945PLC020800',
    'L32102KA1955PLC020800',
    'L17110MH1973PLC019786',
    'U72200KA2015PTC081234',
    'U74999DL2020OPC361234',
    'U40100DL1975GOI007966',
    'U40109TN1957SGC003706',
    'U85100MH2018NPL312345',
    'U72900KA2012FTC064321',
    'U12345OR2002PTC006543',
    'AAA-1234',
    'aab-0042',
    'AAA1234',
    'X12A45ZZ2030XYZ000000',
    'L17110MH1973PLC01978',
  ].join('\n');

  const inputText = document.getElementById('inputText');
  const lineCount = document.getElementById('lineCount');
  const checkBtn = document.getElementById('checkBtn');
  const sampleBtn = document.getElementById('sampleBtn');
  const clearBtn = document.getElementById('clearBtn');
  const resultsSection = document.getElementById('resultsSection');
  const introChecks = document.getElementById('introChecks');
  const resultsBody = document.getElementById('resultsBody');
  const emptyFilter = document.getElementById('emptyFilter');
  const showingCount = document.getElementById('showingCount');
  const footerModeNote = document.getElementById('footerModeNote');
  const searchInput = document.getElementById('searchInput');
  const copyTsvBtn = document.getElementById('copyTsvBtn');
  const downloadCsvBtn = document.getElementById('downloadCsvBtn');
  const toastEl = document.getElementById('toast');
  const filterChips = Array.from(document.querySelectorAll('.chip'));

  // Registry proxy controls
  const registryBar = document.getElementById('registryBar');
  const registryStatusText = document.getElementById('registryStatusText');
  const toggleConfigBtn = document.getElementById('toggleConfigBtn');
  const verifyRegistryBtn = document.getElementById('verifyRegistryBtn');
  const registryConfig = document.getElementById('registryConfig');
  const proxyUrlInput = document.getElementById('proxyUrlInput');
  const saveProxyBtn = document.getElementById('saveProxyBtn');
  const resetProxyBtn = document.getElementById('resetProxyBtn');
  const proxyFeedback = document.getElementById('proxyFeedback');

  // Tabs
  const tabBtnChecker = document.getElementById('tabBtnChecker');
  const tabBtnReference = document.getElementById('tabBtnReference');
  const tabChecker = document.getElementById('tabChecker');
  const tabReference = document.getElementById('tabReference');
  const navGuideBtn = document.getElementById('navGuideBtn');
  const openRefInlineBtn = document.getElementById('openRefInlineBtn');
  const homeLink = document.getElementById('homeLink');

  // KPI counters
  const kpiTotal = document.getElementById('kpiTotal');
  const kpiValid = document.getElementById('kpiValid');
  const kpiInvalid = document.getElementById('kpiInvalid');
  const kpiVerified = document.getElementById('kpiVerified');
  const kpiNotFound = document.getElementById('kpiNotFound');
  const kpiSplit = document.getElementById('kpiSplit');

  let currentResults = [];
  let activeFilter = 'all';
  let expandedIndex = null;
  let toastTimer = null;
  let isVerifying = false;

  function normalizeBaseUrl(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
  }

  function getStoredProxyUrl() {
    try {
      return normalizeBaseUrl(localStorage.getItem(STORAGE_KEY) || '');
    } catch {
      return '';
    }
  }

  function getProxyUrl() {
    return getStoredProxyUrl() || normalizeBaseUrl(appConfig.registryApiUrl || '');
  }

  function setStoredProxyUrl(url) {
    try {
      if (url) localStorage.setItem(STORAGE_KEY, url);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors (e.g. private browsing)
    }
  }

  function updateRegistryBarUi() {
    const url = getProxyUrl();
    if (url) {
      registryBar.classList.add('is-connected');
      registryStatusText.innerHTML =
        `<strong>Registry check:</strong> Connected to <code>${escapeHtml(url)}</code> (data.gov.in proxy).`;
      verifyRegistryBtn.hidden = currentResults.length === 0;
      footerModeNote.textContent = 'Registry lookups run via your configured data.gov.in proxy.';
    } else {
      registryBar.classList.remove('is-connected');
      registryStatusText.innerHTML =
        '<strong>Registry check:</strong> Not connected — showing offline format checks only.';
      verifyRegistryBtn.hidden = true;
      footerModeNote.textContent =
        'Format checks run locally; configure the proxy above to cross-check authorized data.gov.in records.';
    }
  }

  function setProxyFeedback(message, kind) {
    proxyFeedback.hidden = !message;
    proxyFeedback.textContent = message || '';
    proxyFeedback.classList.remove('ok', 'err');
    if (kind) proxyFeedback.classList.add(kind);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  function switchTab(name) {
    const isChecker = name === 'checker';
    tabBtnChecker.classList.toggle('active', isChecker);
    tabBtnChecker.setAttribute('aria-selected', String(isChecker));
    tabBtnReference.classList.toggle('active', !isChecker);
    tabBtnReference.setAttribute('aria-selected', String(!isChecker));
    tabChecker.hidden = !isChecker;
    tabReference.hidden = isChecker;
  }

  function getNonEmptyLineCount() {
    return inputText.value
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0).length;
  }

  function updateLineCount() {
    const count = getNonEmptyLineCount();
    lineCount.textContent = `${count} ${count === 1 ? 'line' : 'lines'}`;
  }

  function renderReferenceTables() {
    const typesBody = document.querySelector('#refTypesTable tbody');
    const statesBody = document.querySelector('#refStatesTable tbody');

    typesBody.innerHTML = Object.entries(checker.COMPANY_TYPES)
      .map(
        ([code, info]) =>
          `<tr><td>${escapeHtml(code)}</td><td>${escapeHtml(info.name)}</td></tr>`
      )
      .join('');

    statesBody.innerHTML = Object.entries(checker.STATES)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, info]) => {
        const note = info.note ? ` <span class="muted">(${escapeHtml(info.note)})</span>` : '';
        return `<tr><td>${escapeHtml(code)}</td><td>${escapeHtml(info.name)}${note}</td></tr>`;
      })
      .join('');
  }

  function updateKpis() {
    const total = currentResults.length;
    const valid = currentResults.filter((r) => r.status === 'Valid').length;
    const invalid = total - valid;
    const companies = currentResults.filter((r) => r.entityKind === 'Company').length;
    const llps = currentResults.filter((r) => r.entityKind === 'LLP').length;
    const verified = currentResults.filter((r) => r.registryStatus === 'verified').length;
    const notFound = currentResults.filter((r) => r.registryStatus === 'not_found').length;
    const hasAnyRegistryResult = currentResults.some(
      (r) =>
        r.registryStatus === 'verified' ||
        r.registryStatus === 'not_found' ||
        r.registryStatus === 'error'
    );

    kpiTotal.textContent = String(total);
    kpiValid.textContent = String(valid);
    kpiInvalid.textContent = String(invalid);
    kpiVerified.textContent = hasAnyRegistryResult ? String(verified) : '—';
    kpiNotFound.textContent = hasAnyRegistryResult ? String(notFound) : '—';
    kpiSplit.textContent = `${companies} / ${llps}`;
  }

  function formatIdentifierHtml(row) {
    if (row.entityKind === 'Company' && row.normalized.length === 21 && row.status === 'Valid') {
      const v = row.normalized;
      return (
        `<span class="seg-inline s-listing" title="Listing">${escapeHtml(v.slice(0, 1))}</span>` +
        `<span class="seg-inline s-nic" title="NIC Industry Code">${escapeHtml(v.slice(1, 6))}</span>` +
        `<span class="seg-inline s-state" title="State / RoC">${escapeHtml(v.slice(6, 8))}</span>` +
        `<span class="seg-inline s-year" title="Year">${escapeHtml(v.slice(8, 12))}</span>` +
        `<span class="seg-inline s-type" title="Company Type">${escapeHtml(v.slice(12, 15))}</span>` +
        `<span class="seg-inline s-reg" title="Registration No.">${escapeHtml(v.slice(15, 21))}</span>`
      );
    }
    return escapeHtml(row.normalized);
  }

  function getStatusBadgeHtml(row) {
    if (row.status === 'Invalid') {
      return '<span class="badge badge-invalid">Invalid</span>';
    }
    if (row.registryStatus === 'verified') {
      return '<span class="badge badge-verified">Verified</span>';
    }
    if (row.registryStatus === 'not_found') {
      return '<span class="badge badge-notfound">Not found</span>';
    }
    return '<span class="badge badge-format-valid">Format valid</span>';
  }

  function getRegistryCellHtml(row) {
    if (row.status === 'Invalid') {
      return '<span class="muted">Skipped</span>';
    }
    if (row.registryStatus === 'checking') {
      return '<span class="badge badge-checking">Checking...</span>';
    }
    if (row.registryStatus === 'verified' && row.registryRecord) {
      const rec = row.registryRecord;
      const nameHtml = rec.companyName
        ? `<span class="reg-company-name">${escapeHtml(rec.companyName)}</span>`
        : '<span class="badge badge-verified">Found</span>';
      const metaParts = [];
      if (rec.companyStatus) metaParts.push(rec.companyStatus);
      if (rec.registrationDate) metaParts.push(`Reg: ${rec.registrationDate}`);
      const metaHtml = metaParts.length
        ? `<span class="reg-meta">${escapeHtml(metaParts.join(' · '))}</span>`
        : '';
      return `${nameHtml}${metaHtml}`;
    }
    if (row.registryStatus === 'not_found') {
      return (
        '<span class="badge badge-notfound">Not in snapshot</span>' +
        `<a class="mca-link" href="${escapeHtml(DEFAULT_MCA_PORTAL)}" target="_blank" rel="noopener noreferrer">Check on MCA ↗</a>`
      );
    }
    if (row.registryStatus === 'unsupported') {
      return (
        '<span class="badge badge-warn">Not configured</span>' +
        `<span class="reg-meta">${escapeHtml(row.registryMessage || 'No dataset configured')}</span>`
      );
    }
    if (row.registryStatus === 'error') {
      return (
        '<span class="badge badge-warn">Lookup failed</span>' +
        `<span class="reg-meta">${escapeHtml(row.registryMessage || 'Proxy error')}</span>`
      );
    }
    return (
      '<span class="muted">Unverified</span><br />' +
      `<a class="mca-link" href="${escapeHtml(DEFAULT_MCA_PORTAL)}" target="_blank" rel="noopener noreferrer">Verify on MCA ↗</a>`
    );
  }

  function getFilteredResults() {
    const q = searchInput.value.trim().toLowerCase();
    return currentResults
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (activeFilter === 'verified' && row.registryStatus !== 'verified') return false;
        if (activeFilter === 'not_found' && row.registryStatus !== 'not_found') return false;
        if (activeFilter === 'valid' && row.status !== 'Valid') return false;
        if (activeFilter === 'invalid' && row.status !== 'Invalid') return false;
        if (activeFilter === 'company' && row.entityKind !== 'Company') return false;
        if (activeFilter === 'llp' && row.entityKind !== 'LLP') return false;
        if (activeFilter === 'listed' && row.listingStatus !== 'Listed') return false;

        if (!q) return true;
        const haystack = [
          row.normalized,
          row.status,
          row.registryStatus,
          row.registryRecord && row.registryRecord.companyName ? row.registryRecord.companyName : '',
          row.registryRecord && row.registryRecord.companyStatus ? row.registryRecord.companyStatus : '',
          row.entityKind,
          row.listingStatus,
          row.state,
          row.stateCode || '',
          row.year == null ? '' : String(row.year),
          row.companyType,
          row.companyTypeCode || '',
          row.reasons.join(' '),
          row.warnings.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
  }

  function renderDetailRegistryHtml(row) {
    if (row.registryStatus === 'verified' && row.registryRecord) {
      const r = row.registryRecord;
      const lines = [
        r.companyName ? `<strong>${escapeHtml(r.companyName)}</strong>` : '<strong>Registered entity found</strong>',
        r.companyStatus ? `Status: ${escapeHtml(r.companyStatus)}` : null,
        r.registrationDate ? `Registration date: ${escapeHtml(r.registrationDate)}` : null,
        r.roc ? `RoC: ${escapeHtml(r.roc)}` : null,
        r.companyClass || r.companyCategory
          ? `Class / Category: ${escapeHtml([r.companyClass, r.companyCategory].filter(Boolean).join(' · '))}`
          : null,
        r.registeredAddress ? `Address: ${escapeHtml(r.registeredAddress)}` : null,
        row.registrySnapshotDate ? `Source: data.gov.in (snapshot ${escapeHtml(row.registrySnapshotDate)})` : 'Source: data.gov.in',
      ].filter(Boolean);
      return `<div class="detail-registry-card">${lines.join('<br />')}</div>`;
    }
    if (row.registryStatus === 'not_found') {
      return `<div class="detail-registry-card"><strong>Not found in data.gov.in snapshot.</strong> ${escapeHtml(
        row.registryMessage || ''
      )} Double-check on the official <a class="mca-link" href="${escapeHtml(
        DEFAULT_MCA_PORTAL
      )}" target="_blank" rel="noopener noreferrer">MCA Master Data portal ↗</a>.</div>`;
    }
    if (row.registryStatus === 'error' || row.registryStatus === 'unsupported') {
      return `<div class="detail-registry-card"><strong>Registry lookup note:</strong> ${escapeHtml(
        row.registryMessage || 'Unavailable'
      )}</div>`;
    }
    return '';
  }

  function renderTable() {
    const filtered = getFilteredResults();

    if (filtered.length === 0) {
      resultsBody.innerHTML = '';
      emptyFilter.hidden = false;
      showingCount.textContent = `Showing 0 of ${currentResults.length} rows`;
      return;
    }

    emptyFilter.hidden = true;
    showingCount.textContent = `Showing ${filtered.length} of ${currentResults.length} ${
      currentResults.length === 1 ? 'row' : 'rows'
    }`;

    const htmlParts = [];
    for (const { row, idx } of filtered) {
      const isExpanded = expandedIndex === idx;
      const isProblem = row.status === 'Invalid' || row.registryStatus === 'not_found';

      const entityCell =
        row.entityKind === 'LLP'
          ? '<span class="badge badge-llp">LLP</span>'
          : row.entityKind === 'Company'
            ? 'Company'
            : '<span class="muted">Unknown</span>';

      let listingCell = '<span class="muted">N/A</span>';
      if (row.listingStatus === 'Listed') {
        listingCell = '<span class="badge badge-listed">Listed</span>';
      } else if (row.listingStatus === 'Unlisted') {
        listingCell = '<span class="badge badge-unlisted">Unlisted</span>';
      } else if (row.listingStatus === 'Unknown') {
        listingCell = '<span class="muted">Unknown</span>';
      }

      let stateCell = `<span class="muted">${escapeHtml(row.state)}</span>`;
      if (row.state && row.state !== 'N/A' && row.state !== 'Unknown' && row.state !== 'Not encoded in LLPIN') {
        stateCell =
          `${escapeHtml(row.state)}` +
          (row.stateCode ? `<span class="code-pill">${escapeHtml(row.stateCode)}</span>` : '') +
          (row.stateNote ? `<span class="cell-sub">${escapeHtml(row.stateNote)}</span>` : '');
      }

      const yearCell =
        row.year != null
          ? String(row.year)
          : row.entityKind === 'LLP' && row.status === 'Valid'
            ? '<span class="muted">N/A</span>'
            : '<span class="muted">—</span>';

      let typeCell = `<span class="muted">${escapeHtml(row.companyType)}</span>`;
      if (row.companyType && row.companyType !== 'N/A' && row.companyType !== 'Unknown') {
        typeCell =
          escapeHtml(row.companyType) +
          (row.companyTypeCode ? `<span class="code-pill">${escapeHtml(row.companyTypeCode)}</span>` : '');
      }

      let notesHtml = '<span class="muted">Format OK</span>';
      if (row.reasons.length > 0 || row.warnings.length > 0) {
        notesHtml = '';
        if (row.reasons.length > 0) {
          notesHtml +=
            '<ul class="reason-list">' +
            row.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('') +
            '</ul>';
        }
        if (row.warnings.length > 0) {
          notesHtml +=
            '<ul class="warn-list">' +
            row.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('') +
            '</ul>';
        }
      } else if (row.registryStatus === 'not_found') {
        notesHtml =
          '<ul class="reason-list"><li>Valid format, but not found in the authorized data.gov.in snapshot.</li></ul>';
      }

      htmlParts.push(`
        <tr class="result-row ${isProblem ? 'is-invalid' : ''} ${
          isExpanded ? 'expanded' : ''
        }" data-idx="${idx}" title="Click to toggle segment breakdown">
          <td class="col-line">${row.lineNumber}</td>
          <td class="col-id">${formatIdentifierHtml(row)}</td>
          <td class="col-status">${getStatusBadgeHtml(row)}</td>
          <td class="col-registry">${getRegistryCellHtml(row)}</td>
          <td class="col-entity">${entityCell}</td>
          <td class="col-listing">${listingCell}</td>
          <td class="col-state">${stateCell}</td>
          <td class="col-year">${yearCell}</td>
          <td class="col-type">${typeCell}</td>
          <td class="col-reasons">${notesHtml}</td>
        </tr>
      `);

      if (isExpanded) {
        const segCards =
          row.segments && row.segments.length > 0
            ? row.segments
                .map(
                  (seg) => `
                <div class="segment-card ${seg.ok ? '' : 'seg-error'}">
                  <div class="segment-card-label">${escapeHtml(seg.label)}</div>
                  <div class="segment-card-val">${escapeHtml(seg.value)}</div>
                  <div class="segment-card-meaning">${escapeHtml(seg.meaning)}</div>
                </div>`
                )
                .join('')
            : `<p class="muted" style="margin:0;font-size:0.84rem;">No segment breakdown available for this input format.</p>`;

        htmlParts.push(`
          <tr class="detail-row">
            <td colspan="10">
              <div class="detail-panel">
                <p class="detail-title">Segment breakdown — ${escapeHtml(row.normalized)}</p>
                <div class="segment-cards">${segCards}</div>
                ${renderDetailRegistryHtml(row)}
              </div>
            </td>
          </tr>
        `);
      }
    }

    resultsBody.innerHTML = htmlParts.join('');
  }

  async function verifyCurrentBatchAgainstRegistry() {
    const proxyUrl = getProxyUrl();
    if (!proxyUrl || isVerifying) return;

    const candidates = Array.from(
      new Set(
        currentResults
          .filter((r) => r.status === 'Valid')
          .map((r) => r.normalized)
      )
    );

    if (candidates.length === 0) return;

    isVerifying = true;
    verifyRegistryBtn.disabled = true;
    verifyRegistryBtn.textContent = 'Checking...';

    for (const row of currentResults) {
      if (row.status === 'Valid') {
        row.registryStatus = 'checking';
      }
    }
    renderTable();

    try {
      const resp = await fetch(`${proxyUrl}/verify-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifiers: candidates }),
      });

      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !Array.isArray(data.results)) {
        const msg = (data && data.error) || `Proxy returned HTTP ${resp.status}`;
        for (const row of currentResults) {
          if (row.status === 'Valid') {
            row.registryStatus = 'error';
            row.registryMessage = msg;
          }
        }
        showToast(`Registry lookup failed: ${msg}`);
      } else {
        const byId = new Map();
        for (const item of data.results) {
          byId.set(String(item.identifier || '').toUpperCase(), item);
        }

        let verifiedCount = 0;
        let notFoundCount = 0;
        for (const row of currentResults) {
          if (row.status !== 'Valid') continue;
          const match = byId.get(row.normalized);
          if (!match) {
            row.registryStatus = 'error';
            row.registryMessage = 'No response returned for this ID (batch limit may apply).';
            continue;
          }
          row.registryStatus = match.registryStatus || 'error';
          row.registryRecord = match.record || null;
          row.registryMessage = match.message || null;
          row.registrySource = match.source || 'data.gov.in';
          row.registrySnapshotDate = match.snapshotDate || null;
          if (row.registryStatus === 'verified') verifiedCount++;
          if (row.registryStatus === 'not_found') notFoundCount++;
        }

        showToast(
          `Registry check done: ${verifiedCount} verified, ${notFoundCount} not found.`
        );
      }
    } catch (err) {
      const msg = err && err.message ? err.message : 'Network or CORS error calling proxy.';
      for (const row of currentResults) {
        if (row.status === 'Valid') {
          row.registryStatus = 'error';
          row.registryMessage = msg;
        }
      }
      showToast(`Could not reach proxy: ${msg}`);
    } finally {
      isVerifying = false;
      verifyRegistryBtn.disabled = false;
      verifyRegistryBtn.textContent = 'Verify on data.gov.in';
      updateKpis();
      renderTable();
    }
  }

  function runCheck() {
    switchTab('checker');
    const batch = checker.validateBatch(inputText.value);
    currentResults = batch.results;
    expandedIndex = null;

    if (currentResults.length === 0) {
      resultsSection.hidden = true;
      introChecks.hidden = false;
      updateRegistryBarUi();
      inputText.focus();
      showToast('Paste at least one CIN or LLPIN to check.');
      return;
    }

    introChecks.hidden = true;
    resultsSection.hidden = false;
    updateRegistryBarUi();
    updateKpis();
    renderTable();

    if (getProxyUrl()) {
      verifyCurrentBatchAgainstRegistry();
    }
  }

  // Event bindings
  tabBtnChecker.addEventListener('click', () => switchTab('checker'));
  tabBtnReference.addEventListener('click', () => switchTab('reference'));
  navGuideBtn.addEventListener('click', () => switchTab('reference'));
  openRefInlineBtn.addEventListener('click', () => switchTab('reference'));
  homeLink.addEventListener('click', (e) => {
    e.preventDefault();
    switchTab('checker');
  });

  toggleConfigBtn.addEventListener('click', () => {
    registryConfig.hidden = !registryConfig.hidden;
    if (!registryConfig.hidden) {
      proxyUrlInput.value = getProxyUrl();
      proxyUrlInput.focus();
    }
  });

  saveProxyBtn.addEventListener('click', async () => {
    const cleaned = normalizeBaseUrl(proxyUrlInput.value);
    if (!cleaned || !/^https?:\/\//i.test(cleaned)) {
      setProxyFeedback('Enter a valid http(s) Worker URL (e.g. https://cin-checker-proxy.xxx.workers.dev).', 'err');
      return;
    }

    setProxyFeedback('Testing proxy connection...', '');
    try {
      const resp = await fetch(`${cleaned}/health`);
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.ok) {
        setProxyFeedback(`Health check failed (HTTP ${resp.status}). Check your Worker deployment.`, 'err');
        return;
      }
      setStoredProxyUrl(cleaned);
      updateRegistryBarUi();
      if (!data.hasApiKey) {
        setProxyFeedback('Proxy reachable, but DATA_GOV_API_KEY secret is not set yet.', 'err');
      } else if (!data.hasDefaultResource && (!data.configuredStates || data.configuredStates.length === 0)) {
        setProxyFeedback('Proxy reachable & API key set, but no DATA_GOV_RESOURCE_ID is configured yet.', 'err');
      } else {
        setProxyFeedback('Connected to data.gov.in proxy and ready to verify CINs.', 'ok');
        showToast('Registry proxy connected.');
      }
    } catch {
      setProxyFeedback('Could not reach that URL (check URL spelling and CORS ALLOWED_ORIGIN setting).', 'err');
    }
  });

  resetProxyBtn.addEventListener('click', () => {
    setStoredProxyUrl('');
    proxyUrlInput.value = '';
    setProxyFeedback('Cleared saved proxy URL.', '');
    updateRegistryBarUi();
  });

  verifyRegistryBtn.addEventListener('click', verifyCurrentBatchAgainstRegistry);

  inputText.addEventListener('input', updateLineCount);
  inputText.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runCheck();
    }
  });

  checkBtn.addEventListener('click', runCheck);

  sampleBtn.addEventListener('click', () => {
    inputText.value = SAMPLE_DATA;
    updateLineCount();
    runCheck();
  });

  clearBtn.addEventListener('click', () => {
    inputText.value = '';
    currentResults = [];
    expandedIndex = null;
    searchInput.value = '';
    activeFilter = 'all';
    filterChips.forEach((c) => c.classList.toggle('active', c.dataset.filter === 'all'));
    resultsSection.hidden = true;
    introChecks.hidden = false;
    updateRegistryBarUi();
    updateLineCount();
    inputText.focus();
  });

  filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      filterChips.forEach((c) => c.classList.toggle('active', c === chip));
      expandedIndex = null;
      renderTable();
    });
  });

  searchInput.addEventListener('input', () => {
    expandedIndex = null;
    renderTable();
  });

  resultsBody.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr.result-row');
    if (!tr) return;
    const idx = Number(tr.dataset.idx);
    expandedIndex = expandedIndex === idx ? null : idx;
    renderTable();
  });

  copyTsvBtn.addEventListener('click', async () => {
    const rows = getFilteredResults().map((x) => x.row);
    if (rows.length === 0) return;
    const tsv = checker.toTSV(rows);
    try {
      await navigator.clipboard.writeText(tsv);
      showToast(`Copied ${rows.length} rows as TSV (paste into Excel or Sheets).`);
    } catch {
      const tmp = document.createElement('textarea');
      tmp.value = tsv;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
      showToast(`Copied ${rows.length} rows as TSV.`);
    }
  });

  downloadCsvBtn.addEventListener('click', () => {
    const rows = getFilteredResults().map((x) => x.row);
    if (rows.length === 0) return;
    const csv = checker.toCSV(rows);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cin-llpin-check-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Downloaded CSV with ${rows.length} rows.`);
  });

  renderReferenceTables();
  updateRegistryBarUi();
  updateLineCount();
})();
