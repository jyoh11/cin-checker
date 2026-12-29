(function () {
  'use strict';

  const checker = window.CINChecker;

  const SAMPLE_DATA = [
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
    'L72200KA2020PTC081234',
    'L17110MH1973PLC019786',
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
  const searchInput = document.getElementById('searchInput');
  const copyTsvBtn = document.getElementById('copyTsvBtn');
  const downloadCsvBtn = document.getElementById('downloadCsvBtn');
  const toastEl = document.getElementById('toast');
  const filterChips = Array.from(document.querySelectorAll('.chip'));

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
  const kpiCompanies = document.getElementById('kpiCompanies');
  const kpiLlps = document.getElementById('kpiLlps');
  const kpiListed = document.getElementById('kpiListed');

  let currentResults = [];
  let activeFilter = 'all';
  let expandedIndex = null;
  let toastTimer = null;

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
    }, 2400);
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

  function getFilteredResults() {
    const q = searchInput.value.trim().toLowerCase();
    return currentResults
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (activeFilter === 'valid' && row.status !== 'Valid') return false;
        if (activeFilter === 'invalid' && row.status !== 'Invalid') return false;
        if (activeFilter === 'company' && row.entityKind !== 'Company') return false;
        if (activeFilter === 'llp' && row.entityKind !== 'LLP') return false;
        if (activeFilter === 'listed' && row.listingStatus !== 'Listed') return false;

        if (!q) return true;
        const haystack = [
          row.normalized,
          row.status,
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
      const statusBadge =
        row.status === 'Valid'
          ? '<span class="badge badge-valid">Valid</span>'
          : '<span class="badge badge-invalid">Invalid</span>';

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

      let notesHtml = '<span class="muted">OK</span>';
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
      }

      htmlParts.push(`
        <tr class="result-row ${row.status === 'Invalid' ? 'is-invalid' : ''} ${
        isExpanded ? 'expanded' : ''
      }" data-idx="${idx}" title="Click to toggle segment breakdown">
          <td class="col-line">${row.lineNumber}</td>
          <td class="col-id">${formatIdentifierHtml(row)}</td>
          <td class="col-status">${statusBadge}</td>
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
            <td colspan="9">
              <div class="detail-panel">
                <p class="detail-title">Segment breakdown — ${escapeHtml(row.normalized)}</p>
                <div class="segment-cards">${segCards}</div>
              </div>
            </td>
          </tr>
        `);
      }
    }

    resultsBody.innerHTML = htmlParts.join('');
  }

  function runCheck() {
    switchTab('checker');
    const batch = checker.validateBatch(inputText.value);
    currentResults = batch.results;
    expandedIndex = null;

    if (currentResults.length === 0) {
      resultsSection.hidden = true;
      introChecks.hidden = false;
      inputText.focus();
      showToast('Paste at least one CIN or LLPIN to check.');
      return;
    }

    introChecks.hidden = true;
    resultsSection.hidden = false;
    kpiTotal.textContent = String(batch.summary.total);
    kpiValid.textContent = String(batch.summary.valid);
    kpiInvalid.textContent = String(batch.summary.invalid);
    kpiCompanies.textContent = String(batch.summary.companies);
    kpiLlps.textContent = String(batch.summary.llps);
    kpiListed.textContent = String(batch.summary.listed);

    renderTable();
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
  updateLineCount();
})();
