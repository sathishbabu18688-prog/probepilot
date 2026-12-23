'use strict';

const state = {
  overview: null,
  runs: [],
  selectedRun: null,
  selectedRunId: null,
  busy: false,
  active: false,
  error: null,
  refreshing: false,
  updatedAt: null,
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

const REPORT_FILES = {
  html: 'report.html',
  json: 'report.json',
  junit: 'junit.xml',
  markdown: 'summary.md',
};

const REPORT_LABELS = {
  html: 'HTML report',
  json: 'JSON',
  junit: 'JUnit XML',
  markdown: 'Markdown',
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function api(path, options) {
  let response;
  try {
    response = await fetch(path, {
      headers: { Accept: 'application/json', ...(options && options.headers ? options.headers : {}) },
      ...options,
    });
  } catch (error) {
    throw new Error('Cannot reach the ProbePilot server. Is it still running?');
  }
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `Request failed with HTTP ${response.status}.`);
  }
  return data;
}

function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value < 1000) return `${Math.max(0, Math.round(value))} ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

function formatDate(iso) {
  if (!iso) return 'Not scheduled';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatFullDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatNextRun(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function statusLabel(status) {
  switch (status) {
    case 'passed':
      return 'PASSED';
    case 'failed':
      return 'FAILED';
    case 'error':
      return 'ERROR';
    case 'skipped':
      return 'SKIPPED';
    default:
      return String(status || '').toUpperCase();
  }
}

function triggerText(run) {
  if (run.trigger === 'schedule' && run.scheduleName) return `schedule (${run.scheduleName})`;
  return run.trigger || 'manual';
}

function artifactUrl(runId, file) {
  const safePath = String(file || '')
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/artifacts/${encodeURIComponent(runId)}/${safePath}`;
}

function integrationState(integration) {
  if (!integration || !integration.enabled) return { label: 'Not configured', cls: 'off' };
  if (integration.dryRun) return { label: 'Dry run', cls: 'warn' };
  return { label: 'Connected', cls: 'on' };
}

function pointFromRun(run) {
  return { pass: Number(run.summary.passed) || 0, fail: (Number(run.summary.failed) || 0) + (Number(run.summary.error) || 0) };
}

function passRate(run) {
  if (!run) return null;
  const { pass, fail } = pointFromRun(run);
  if (pass + fail === 0) return null;
  return Math.round((pass / (pass + fail)) * 100);
}

function nextSchedule() {
  const schedules = (state.overview && state.overview.schedules) || [];
  return schedules
    .filter((item) => item.enabled && item.nextRun)
    .sort((a, b) => String(a.nextRun).localeCompare(String(b.nextRun)))[0] || null;
}

// ---------- Rendering ----------

function renderAll() {
  renderProject();
  renderUpdated();
  renderBanner();
  renderStats();
  renderRunPanel();
  renderSuites();
  renderSchedule();
  renderHistory();
  renderTests();
  renderSideIntegrations();
}

function renderProject() {
  const overview = state.overview;
  if (!overview) return;
  $('project-name').textContent = overview.project.name;
  $('project-description').textContent = overview.project.description || '';
  const counts = overview.counts.byType || {};
  $('project-counts').innerHTML = ['api', 'db', 'web', 'mobile']
    .filter((type) => Number(counts[type]) > 0)
    .map((type) => `<span class="type-count type-${type}">${Number(counts[type])} ${esc(type.toUpperCase())}</span>`)
    .join('');
}

function renderUpdated() {
  $('updated').textContent = state.updatedAt
    ? `Updated ${new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(state.updatedAt)}`
    : '';
}

function renderBanner() {
  const banner = $('banner');
  if (state.error) {
    banner.hidden = false;
    banner.className = 'banner error';
    banner.textContent = state.error;
    return;
  }
  if (state.busy) {
    banner.hidden = false;
    banner.className = 'banner info';
    banner.textContent = state.busyLabel || 'A test run is in progress...';
    return;
  }
  banner.hidden = true;
  banner.textContent = '';
}

function renderSideIntegrations() {
  const overview = state.overview;
  const target = $('side-integrations');
  if (!overview) return;
  const jira = integrationState(overview.integrations.jira);
  const zephyr = integrationState(overview.integrations.zephyr);
  target.innerHTML = `
    <div class="side-integration"><span class="dot ${jira.cls}"></span><span>Jira bugs</span><em>${esc(jira.label)}</em></div>
    <div class="side-integration"><span class="dot ${zephyr.cls}"></span><span>Zephyr results</span><em>${esc(zephyr.label)}</em></div>
  `;
}

function renderStats() {
  const target = $('stats');
  const overview = state.overview;
  if (!overview) return;
  const run = state.selectedRun;
  const counts = overview.counts.byType || {};
  const total = Number(overview.counts.total) || 0;
  const rate = passRate(run);
  const next = nextSchedule();

  const breakdown = ['api', 'db', 'web', 'mobile']
    .filter((type) => Number(counts[type]) > 0)
    .map((type) => `${Number(counts[type])} ${type}`)
    .join(' · ');

  const rateNote = run
    ? `${run.summary.passed} passed · ${(Number(run.summary.failed) || 0) + (Number(run.summary.error) || 0)} failed · ${run.summary.skipped} skipped`
    : 'No runs yet';
  const rateClass = rate === null ? '' : rate >= 90 ? 'accent-good' : rate >= 70 ? 'accent-warn' : 'accent-bad';

  target.innerHTML = `
    <article class="stat-card">
      <p class="stat-label">Tests in project</p>
      <div class="stat-value">${total}</div>
      <p class="stat-note">${esc(breakdown || 'No tests loaded')}</p>
    </article>
    <article class="stat-card ${rateClass}">
      <p class="stat-label">Pass rate <span class="stat-scope">last run</span></p>
      <div class="stat-value">${rate === null ? '—' : `${rate}%`}</div>
      <p class="stat-note">${esc(rateNote)}</p>
    </article>
    <article class="stat-card">
      <p class="stat-label">Last run</p>
      <div class="stat-value stat-value-small">${run ? esc(formatDuration(run.durationMs)) : '—'}</div>
      <p class="stat-note">${run ? `${esc(run.suite || 'all tests')} · ${esc(formatDate(run.startedAt))}` : 'Run a suite to start'}</p>
    </article>
    <article class="stat-card">
      <p class="stat-label">Next regression</p>
      <div class="stat-value stat-value-small">${next ? esc(formatNextRun(next.nextRun)) : '—'}</div>
      <p class="stat-note">${next ? esc(next.name) : 'No active schedule'}</p>
    </article>
  `;
}

function renderRunPanel() {
  const target = $('run');
  const run = state.selectedRun;

  if (!run) {
    const suites = (state.overview && state.overview.suites) || [];
    const smoke = suites.find((suite) => suite.name === 'smoke' && suite.count > 0);
    target.innerHTML = `
      <div class="panel-head">
        <div>
          <p class="eyebrow">Latest run</p>
          <h2>No test runs yet</h2>
        </div>
      </div>
      <div class="empty-state">
        <div class="empty-mark">▶</div>
        <h3>Run your first suite to fill this page</h3>
        <p>ProbePilot will test the target, save reports and history here, then send failures to Jira and results to Zephyr if they are enabled.</p>
        ${smoke ? '<button class="btn primary" type="button" data-suite="smoke" ' + (state.busy ? 'disabled' : '') + '>Run smoke suite</button>' : '<p class="panel-sub">Pick a suite from the right side to begin.</p>'}
      </div>
    `;
    return;
  }

  const summary = run.summary;
  const failedTotal = (Number(summary.failed) || 0) + (Number(summary.error) || 0);
  const links = (run.reportFormats || [])
    .filter((format) => REPORT_FILES[format])
    .map((format) => {
      const href = artifactUrl(run.id, REPORT_FILES[format]);
      const cls = format === 'html' ? 'btn small primary' : 'btn small ghost';
      return `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${esc(REPORT_LABELS[format])}</a>`;
    })
    .join('');

  const items = run.results.map((result) => renderResultItem(run, result)).join('');

  let syncHtml = '';
  if (run.sync) {
    const sync = run.sync;
    const actions = sync.actions || [];
    syncHtml = `
      <div class="sync-strip sync-${esc(sync.status)}">
        <div class="sync-line">
          <span class="sync-label">Reporting</span>
          <span class="pill ${sync.status === 'ok' ? 'passed' : sync.status === 'failed' ? 'failed' : 'skipped'}">${esc(String(sync.status).toUpperCase())}${sync.dryRun ? ' · DRY RUN' : ''}</span>
          <span class="sync-message">${esc(sync.message || 'No reporting details.')}</span>
        </div>
        ${actions.length > 0 ? `<details class="sync-actions"><summary>View ${actions.length} reporting action${actions.length === 1 ? '' : 's'}</summary><ul>${actions.map((action) => `<li><span class="tag">${esc(action.integration)}</span><strong>${esc(action.action)}</strong>${action.target ? ` <code>${esc(action.target)}</code>` : ''}${action.message ? ` <span class="muted">${esc(action.message)}</span>` : ''}</li>`).join('')}</ul></details>` : ''}
      </div>`;
  }

  target.innerHTML = `
    <div class="panel-head run-head">
      <div>
        <p class="eyebrow">Selected run</p>
        <div class="run-title-line">
          <h2>${esc(run.suite || 'All tests')}</h2>
          <span class="pill ${esc(run.status)}">${esc(statusLabel(run.status))}</span>
          ${state.active && run.id === state.selectedRunId ? '<span class="pill live">RUNNING NOW</span>' : ''}
        </div>
        <p class="run-sub"><code>${esc(run.id)}</code> · ${esc(triggerText(run))} · ${esc(formatFullDate(run.startedAt))} · ${esc(formatDuration(run.durationMs))}</p>
      </div>
      <div class="download-row">${links}</div>
    </div>
    <div class="summary-strip">
      <span class="summary-chip total">${summary.total} total</span>
      <span class="summary-chip pass">${summary.passed} passed</span>
      <span class="summary-chip fail">${failedTotal} failed</span>
      <span class="summary-chip skip">${summary.skipped} skipped</span>
    </div>
    ${syncHtml}
    <div class="result-list">${items}</div>
  `;
}

function renderResultItem(run, result) {
  const failedCount = (result.assertions || []).filter((assertion) => !assertion.passed).length;
  const assertions = (result.assertions || [])
    .map((assertion) => {
      const failed = !assertion.passed;
      return `<li class="${failed ? 'bad' : 'ok'}">
        <span class="assert-mark">${failed ? 'FAIL' : 'PASS'}</span>
        <span class="assert-body"><strong>${esc(assertion.description)}</strong>${failed ? `<span class="assert-values">Expected ${esc(assertion.expected)} · Got ${esc(assertion.actual)}</span>` : ''}</span>
      </li>`;
    })
    .join('');

  const steps = (result.steps || [])
    .map(
      (step, index) => `<li class="${step.status === 'failed' ? 'bad' : 'ok'}">
        <span class="step-number">${index + 1}</span>
        <span class="step-body"><strong>${esc(step.name)}</strong><span class="step-state">${step.status === 'failed' ? 'FAILED' : 'passed'} · ${esc(formatDuration(step.durationMs))}</span>${step.error ? `<pre class="error-box">${esc(step.error)}</pre>` : ''}</span>
      </li>`,
    )
    .join('');

  const shots = (result.artifacts || [])
    .map(
      (artifact) => `<figure class="shot">
        <a href="${esc(artifactUrl(run.id, artifact.file))}" target="_blank" rel="noopener"><img src="${esc(artifactUrl(run.id, artifact.file))}" alt="${esc(artifact.name)}" loading="lazy"></a>
        <figcaption>${esc(artifact.name)}</figcaption>
      </figure>`,
    )
    .join('');

  const detailBlocks = [
    result.error ? `<pre class="error-box">${esc(result.error)}</pre>` : '',
    result.skipReason ? `<p class="skip-reason">${esc(result.skipReason)}</p>` : '',
    assertions ? `<div class="detail-block"><h4>Assertions</h4><ul class="assertions">${assertions}</ul></div>` : '',
    steps ? `<div class="detail-block"><h4>Steps</h4><ol class="steps-list">${steps}</ol></div>` : '',
    shots ? `<div class="detail-block"><h4>Screenshots</h4><div class="shots">${shots}</div></div>` : '',
  ].join('');

  const open = result.status === 'failed' || result.status === 'error' ? ' open' : '';

  return `<details class="result-item ${esc(result.status)}"${open}>
    <summary class="result-summary">
      <span class="pill ${esc(result.status)}">${esc(statusLabel(result.status))}</span>
      <span class="result-title"><strong>${esc(result.id)}</strong><span>${esc(result.name)}</span></span>
      <span class="result-meta">${esc(result.type)} · ${esc(result.severity)}${failedCount > 0 ? ` · ${failedCount} failed check${failedCount === 1 ? '' : 's'}` : ''}</span>
      <span class="result-time">${esc(formatDuration(result.durationMs))}</span>
      <span class="result-chevron" aria-hidden="true"></span>
    </summary>
    <div class="result-detail">${detailBlocks || '<p class="muted-line">No extra details were recorded for this test.</p>'}</div>
  </details>`;
}

function renderSuites() {
  const target = $('suites');
  const overview = state.overview;
  if (!overview) return;
  const suites = overview.suites || [];
  const allCount = Number(overview.counts.total) || 0;
  const buttons = [];

  buttons.push(`<button class="suite-button suite-all" type="button" data-suite="" ${state.busy || allCount === 0 ? 'disabled' : ''}>
    <span class="suite-run-icon" aria-hidden="true">▶</span>
    <span class="suite-text"><strong>All tests</strong><small>${allCount} test${allCount === 1 ? '' : 's'} across every suite</small></span>
    <span class="suite-go">${state.busy ? 'Running' : 'Run'}</span>
  </button>`);

  for (const suite of suites) {
    const detail = suite.tags && suite.tags.length > 0
      ? `tag: ${suite.tags.join(', ')}`
      : suite.types && suite.types.length > 0
        ? `type: ${suite.types.join(', ')}`
        : 'custom selection';
    buttons.push(`<button class="suite-button" type="button" data-suite="${esc(suite.name)}" ${state.busy || suite.count === 0 ? 'disabled' : ''}>
      <span class="suite-run-icon" aria-hidden="true">▶</span>
      <span class="suite-text"><strong>${esc(suite.name)}</strong><small>${suite.count} test${suite.count === 1 ? '' : 's'} · ${esc(detail)}</small></span>
      <span class="suite-go">${state.busy ? 'Running' : 'Run'}</span>
    </button>`);
  }

  target.innerHTML = buttons.join('');
}

function renderSchedule() {
  const target = $('schedule');
  const overview = state.overview;
  if (!overview) return;
  const schedules = overview.schedules || [];

  const scheduleHtml = schedules.length === 0
    ? '<p class="empty-inline">No scheduled runs in the config.</p>'
    : `<ul class="schedule-list">${schedules
        .map(
          (item) => `<li>
            <div class="schedule-top"><strong>${esc(item.name)}</strong><span class="pill ${item.enabled ? 'passed' : 'skipped'}">${item.enabled ? 'ACTIVE' : 'OFF'}</span></div>
            <div class="schedule-meta"><code>${esc(item.cron)}</code> · suite ${esc(item.suite)}</div>
            <div class="schedule-next">${item.enabled ? (item.nextRun ? `Next run: ${esc(formatDate(item.nextRun))} (${esc(item.timezone || 'local time')})` : 'Next run: waiting for the scheduler') : 'Enable SCHEDULE_ENABLED to activate this job.'}</div>
          </li>`,
        )
        .join('')}</ul>`;

  const jira = overview.integrations.jira;
  const zephyr = overview.integrations.zephyr;
  const jiraState = integrationState(jira);
  const zephyrState = integrationState(zephyr);
  const reportingHtml = `
    <div class="reporting-list">
      <div class="reporting-row">
        <div><strong>Jira bugs</strong><small>${jira.enabled ? (jira.dryRun ? 'Payloads are built but not sent.' : jira.dedupe ? 'Creates or comments on open bugs.' : 'Creates a new bug for each failure.') : 'Set JIRA_ENABLED=true to report failures.'}</small></div>
        <span class="pill ${jiraState.cls === 'on' ? 'passed' : jiraState.cls === 'warn' ? 'warn' : 'skipped'}">${esc(jiraState.label)}</span>
      </div>
      <div class="reporting-row">
        <div><strong>Zephyr results</strong><small>${zephyr.enabled ? (zephyr.dryRun ? 'Payloads are built but not sent.' : 'Uploads each result to a test cycle.') : 'Set ZEPHYR_ENABLED=true to publish results.'}</small></div>
        <span class="pill ${zephyrState.cls === 'on' ? 'passed' : zephyrState.cls === 'warn' ? 'warn' : 'skipped'}">${esc(zephyrState.label)}</span>
      </div>
    </div>
    ${overview.integrations.sync ? '' : '<p class="inline-warning">SYNC_ENABLED is off. Runs will not send anything to Jira or Zephyr.</p>'}
  `;

  target.innerHTML = `${scheduleHtml}<div class="schedule-divider"></div>${reportingHtml}`;
}

function renderHistory() {
  const target = $('history-body');
  const runs = state.runs || [];
  $('history-count').textContent = runs.length === 0 ? 'No runs yet' : `${runs.length} run${runs.length === 1 ? '' : 's'} kept on this machine`;

  if (runs.length === 0) {
    target.innerHTML = '<p class="empty-inline">No run history yet. Start a suite and it will appear here.</p>';
    return;
  }

  target.innerHTML = `<div class="table-wrap"><table class="data-table history-table">
    <thead><tr><th>Run</th><th>Suite</th><th>Trigger</th><th>Result</th><th>Sync</th><th>When</th></tr></thead>
    <tbody>${runs
      .map((run) => {
        const failed = (Number(run.summary.failed) || 0) + (Number(run.summary.error) || 0);
        const selected = run.id === state.selectedRunId;
        const sync = run.sync;
        return `<tr class="${selected ? 'selected' : ''}">
          <td><button class="run-link" type="button" data-run-id="${esc(run.id)}">${esc(run.id)}</button></td>
          <td>${esc(run.suite || 'all tests')}</td>
          <td>${esc(triggerText(run))}</td>
          <td><span class="pill ${esc(run.status)}">${esc(statusLabel(run.status))}</span><span class="result-count">${run.summary.passed} passed${failed > 0 ? ` · ${failed} failed` : ''}${run.summary.skipped > 0 ? ` · ${run.summary.skipped} skipped` : ''}</span></td>
          <td>${sync ? `<span class="sync-badge ${esc(sync.status)}">${esc(String(sync.status).toUpperCase())}${sync.dryRun ? ' DRY' : ''}</span>` : '<span class="muted-line">—</span>'}</td>
          <td class="nowrap">${esc(formatDate(run.startedAt))}</td>
        </tr>`;
      })
      .join('')}</tbody>
  </table></div>`;
}

function renderTests() {
  const target = $('tests-body');
  const overview = state.overview;
  if (!overview) return;
  const tests = overview.tests || [];
  $('test-count').textContent = `${tests.length} test${tests.length === 1 ? '' : 's'} loaded`;

  if (tests.length === 0) {
    target.innerHTML = '<p class="empty-inline">No tests are loaded.</p>';
    return;
  }

  target.innerHTML = `<div class="table-wrap"><table class="data-table">
    <thead><tr><th>ID</th><th>Test</th><th>Type</th><th>Severity</th><th>Tags</th></tr></thead>
    <tbody>${tests
      .map(
        (test) => `<tr>
          <td><code>${esc(test.id)}</code></td>
          <td><strong>${esc(test.name)}</strong>${test.description ? `<span class="test-desc">${esc(test.description)}</span>` : ''}</td>
          <td><span class="type-pill type-${esc(test.type)}">${esc(String(test.type).toUpperCase())}</span></td>
          <td><span class="severity sev-${esc(test.severity)}">${esc(test.severity)}</span></td>
          <td>${(test.tags || []).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('') || '<span class="muted-line">—</span>'}</td>
        </tr>`,
      )
      .join('')}</tbody>
  </table></div>`;
}

// ---------- Data flow ----------

async function refreshAll() {
  if (state.refreshing || state.busy) return;
  state.refreshing = true;
  try {
    const [overview, runsResponse] = await Promise.all([api('/api/overview'), api('/api/runs')]);
    state.overview = overview;
    state.runs = runsResponse.runs || [];
    state.active = Boolean(runsResponse.active);
    state.error = null;

    let nextId = state.selectedRunId;
    if (!nextId || !state.runs.some((run) => run.id === nextId)) {
      nextId = state.runs[0] ? state.runs[0].id : null;
    }
    if (nextId) {
      const detail = await api(`/api/runs/${encodeURIComponent(nextId)}`);
      state.selectedRun = detail.run;
      state.selectedRunId = detail.run.id;
    } else {
      state.selectedRun = null;
      state.selectedRunId = null;
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
  } finally {
    state.updatedAt = new Date();
    state.refreshing = false;
  }
  renderAll();
  schedulePoll();
}

async function selectRun(id) {
  if (!id || state.busy) return;
  try {
    const detail = await api(`/api/runs/${encodeURIComponent(id)}`);
    state.selectedRun = detail.run;
    state.selectedRunId = detail.run.id;
    state.error = null;
    renderRunPanel();
    renderHistory();
    renderStats();
    renderBanner();
    if (state.overview) renderProject();
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    renderBanner();
  }
}

async function startRun(suite) {
  if (state.busy) return;
  state.busy = true;
  state.error = null;
  state.busyLabel = suite ? `Running the "${suite}" suite. Tests and reporting are in progress...` : 'Running all tests. Tests and reporting are in progress...';
  renderBanner();
  renderSuites();
  renderRunPanel();
  clearTimeout(state.pollTimer);

  try {
    const payload = suite ? { suite } : {};
    const response = await api('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.selectedRun = response.run;
    state.selectedRunId = response.run.id;
    state.busy = false;
    await refreshAll();
    const runPanel = $('run');
    if (runPanel) runPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    state.busy = false;
    state.error = error instanceof Error ? error.message : String(error);
    renderAll();
    schedulePoll();
  }
}

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (state.active && !state.busy) {
    state.pollTimer = setTimeout(() => {
      if (!document.hidden) refreshAll();
    }, 3000);
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const suiteButton = target.closest('[data-suite]');
  if (suiteButton && !suiteButton.disabled) {
    startRun(suiteButton.getAttribute('data-suite') || undefined);
    return;
  }

  const runButton = target.closest('[data-run-id]');
  if (runButton) {
    selectRun(runButton.getAttribute('data-run-id') || '');
    return;
  }

  if (target.closest('#refresh-button')) {
    refreshAll();
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !state.busy) refreshAll();
});

refreshAll();
setInterval(() => {
  if (!document.hidden && !state.busy) refreshAll();
}, 20000);
