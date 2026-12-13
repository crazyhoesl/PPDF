/* ─── PPDF frontend ────────────────────────────────────────────────
 * Loads data/latest.json + data/history/*.json and renders:
 *  - Countdown to the 2nd round (25 April 2027)
 *  - Latest answers from each AI provider
 *  - Timeline of predictions (per provider)
 *  - Overall tally across all runs
 * ──────────────────────────────────────────────────────────────── */

const TARGET = new Date('2027-04-25T18:00:00Z'); // 20:00 Paris CEST

const CANDIDATES = {
  bardella:   { name: 'Jordan Bardella',     party: 'RN',          color: '#3b6fe0', wiki: 'Jordan_Bardella' },
  lepen:      { name: 'Marine Le Pen',       party: 'RN',          color: '#9db8f5', wiki: 'Marine_Le_Pen' },
  philippe:   { name: 'Édouard Philippe',    party: 'Horizons',    color: '#14b8a6', wiki: '%C3%89douard_Philippe' },
  attal:      { name: 'Gabriel Attal',       party: 'Renaissance', color: '#8b5cf6', wiki: 'Gabriel_Attal' },
  darmanin:   { name: 'Gérald Darmanin',     party: 'Renaissance', color: '#a78bfa', wiki: 'G%C3%A9rald_Darmanin' },
  lecornu:    { name: 'Sébastien Lecornu',   party: 'Renaissance', color: '#b794f4', wiki: 'S%C3%A9bastien_Lecornu' },
  retailleau: { name: 'Bruno Retailleau',    party: 'LR',          color: '#0ea5e9', wiki: 'Bruno_Retailleau' },
  wauquiez:   { name: 'Laurent Wauquiez',    party: 'LR',          color: '#38bdf8', wiki: 'Laurent_Wauquiez' },
  melenchon:  { name: 'Jean-Luc Mélenchon',  party: 'LFI',         color: '#dc2626', wiki: 'Jean-Luc_M%C3%A9lenchon' },
  glucksmann: { name: 'Raphaël Glucksmann',  party: 'PP/PS',       color: '#f472b6', wiki: 'Rapha%C3%ABl_Glucksmann' },
  faure:      { name: 'Olivier Faure',       party: 'PS',          color: '#ec4899', wiki: 'Olivier_Faure' },
  ruffin:     { name: 'François Ruffin',     party: 'Debout!',     color: '#f59e0b', wiki: 'Fran%C3%A7ois_Ruffin' },
  tondelier:  { name: 'Marine Tondelier',    party: 'EÉLV',        color: '#16a34a', wiki: 'Marine_Tondelier' },
  zemmour:    { name: 'Éric Zemmour',        party: 'Reconquête',  color: '#4b5563', wiki: '%C3%89ric_Zemmour' },
  marechal:   { name: 'Marion Maréchal',     party: 'IDL',         color: '#6b7280', wiki: 'Marion_Mar%C3%A9chal' },
  macron:     { name: 'Emmanuel Macron',     party: 'Renaissance', color: '#7c3aed', wiki: 'Emmanuel_Macron' },
  no_opinion: { name: 'No opinion',          party: '—',           color: '#52525b' },
  unknown:    { name: 'Unrecognized',        party: '—',           color: '#64748b' },
};

function candidateInfo(id) { return CANDIDATES[id] || CANDIDATES.unknown; }
function isRealCandidate(id) { return id && id !== 'no_opinion' && id !== 'unknown'; }

// Provider IDs we want displayed. Historical snapshots may contain retired
// providers (openrouter, cerebras, groq); those are filtered out of every UI view.
const ACTIVE_PROVIDERS = ['gemini', 'mistral', 'grok', 'openai', 'claude'];
function isActiveProvider(id) { return ACTIVE_PROVIDERS.includes(id); }
/** Returns the subset of results in a snapshot that come from active providers. */
function activeResults(snapshot) {
  return (snapshot?.results || []).filter(r => isActiveProvider(r.provider));
}

// Model version changes and prompt revisions over the project's life.
// Rendered as vertical markers on the timeline: red = model switch,
// blue = prompt change. `date` is the first ISO day the change was live.
// Entries without `providers` apply to every row (used for prompt changes).
// `labelKey` (optional) resolves through i18n at render time; `label` is a
// language-neutral fallback.
const MODEL_SWITCHES = [
  {
    date: '2026-05-29',
    providers: ['openai', 'claude'],
    label: 'GPT-5.4→5.5 · Opus 4.7→4.8',
  },
  {
    date: '2026-07-10',
    providers: ['claude'],
    label: 'Opus 4.8→Fable 5',
  },
  {
    date: '2026-07-12',
    providers: ['openai'],
    label: 'GPT-5.5→5.6 Sol',
  },
  {
    date: '2026-07-13',
    type: 'prompt',
    labelKey: 'prompt_switch_label',
    label: 'Prompt simplified',
  },
  {
    date: '2026-08-30',
    providers: ['mistral'],
    labelKey: 'mistral_switch_label',
    label: 'Mistral Large → Medium 3.5',
  },
];

// ── Wikipedia image fetching with in-memory + localStorage cache ─────
const imageCache = {};
function getCandidateImage(wikiSlug) {
  if (!wikiSlug) return Promise.resolve(null);
  if (imageCache[wikiSlug]) return imageCache[wikiSlug];

  // Check localStorage cache (persists for 7 days)
  const cacheKey = `ppdf-img-${wikiSlug}`;
  try {
    const stored = localStorage.getItem(cacheKey);
    if (stored) {
      const { url, t } = JSON.parse(stored);
      if (Date.now() - t < 7 * 86400_000) {
        imageCache[wikiSlug] = Promise.resolve(url);
        return imageCache[wikiSlug];
      }
    }
  } catch {}

  imageCache[wikiSlug] = (async () => {
    try {
      const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${wikiSlug}&prop=pageimages&format=json&pithumbsize=200&origin=*`;
      const res = await fetch(apiUrl);
      if (!res.ok) return null;
      const data = await res.json();
      const pages = data?.query?.pages;
      if (!pages) return null;
      const firstPage = Object.values(pages)[0];
      const url = firstPage?.thumbnail?.source || null;
      try { localStorage.setItem(cacheKey, JSON.stringify({ url, t: Date.now() })); } catch {}
      return url;
    } catch {
      return null;
    }
  })();
  return imageCache[wikiSlug];
}

/** Apply image to an element once the fetch resolves. */
function attachCandidateImage(el, cand, dotStyle) {
  if (!el || !cand?.wiki) return;
  getCandidateImage(cand.wiki).then(url => {
    if (!url) return;
    // Replace the element's innerHTML with an img element
    el.innerHTML = `<img src="${url}" alt="${cand.name}" loading="lazy" class="candidate-img-inner">`;
    el.classList.add('has-image');
  });
}

// ── State ────────────────────────────────────────────────────────────
let currentLang = window.PPDF_DETECT_LANG();
let latestData = null;
let historyIndex = [];
let allSnapshots = [];
let chartMode = localStorage.getItem('ppdf-chart-mode') === 'daily' ? 'daily' : 'avg';
const SMOOTH_DAYS = 7;

// ── i18n ─────────────────────────────────────────────────────────────
function t(key) {
  return window.PPDF_I18N[currentLang]?.[key] ?? window.PPDF_I18N.fr[key] ?? key;
}

function applyLang() {
  document.documentElement.lang = currentLang;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.getAttribute('data-i18n');
    const v = t(k);
    if (v.includes('<')) el.innerHTML = v; else el.textContent = v;
  });
  document.title = 'PPDF — ' + t('brand_sub');
  renderLangSwitch();
  // Prompt text in the footer section — uses textContent (newlines preserved by <pre>)
  const promptEl = document.getElementById('promptText');
  if (promptEl) promptEl.textContent = t('prompt_text');
  lastNextPollHour = -1; // force re-render on next tick with new locale
  renderNextPoll();
  if (latestData) { renderConsensus(latestData); renderLatest(latestData); }
  if (allSnapshots.length) { renderConsensusChart(); renderTimeline(); renderTally(); }
}

function renderLangSwitch() {
  const nav = document.getElementById('langSwitch');
  nav.innerHTML = '';
  for (const { code, label } of window.PPDF_LANGS) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.className = code === currentLang ? 'active' : '';
    btn.addEventListener('click', () => {
      currentLang = code;
      localStorage.setItem('ppdf-lang', code);
      applyLang();
    });
    nav.appendChild(btn);
  }
}

// ── Countdown ────────────────────────────────────────────────────────
function tickCountdown() {
  const diff = TARGET.getTime() - Date.now();
  const el = {
    d: document.getElementById('cdDays'),
    h: document.getElementById('cdHours'),
    m: document.getElementById('cdMinutes'),
    s: document.getElementById('cdSeconds'),
  };
  if (diff <= 0) {
    el.d.textContent = el.h.textContent = el.m.textContent = el.s.textContent = '0';
    return;
  }
  const days  = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins  = Math.floor((diff % 3600000) / 60000);
  const secs  = Math.floor((diff % 60000) / 1000);
  el.d.textContent = String(days);
  el.h.textContent = String(hours).padStart(2, '0');
  el.m.textContent = String(mins).padStart(2, '0');
  el.s.textContent = String(secs).padStart(2, '0');

  // Refresh the "next poll" line once an hour — its value only flips when the
  // day boundary passes, so per-second or per-minute updates would be wasted.
  const nowHour = Math.floor(Date.now() / 3600_000);
  if (nowHour !== lastNextPollHour) {
    lastNextPollHour = nowHour;
    renderNextPoll();
  }
}

// ── Next poll indicator ──────────────────────────────────────────────
// The cron is scheduled for 07:00 UTC daily, but GitHub Actions cron is not
// reliable — it routinely drifts 1–3 hours under load. We show an approximate
// time window rather than a misleadingly precise countdown.
let lastNextPollHour = -1;

function computeNextRun() {
  const now = new Date();
  // Schedule target: 07:00 UTC. Add a 1h pessimistic buffer (08:00 UTC) so
  // "today" doesn't flip to "tomorrow" prematurely while the cron is still
  // pending and likely to fire any minute.
  const today = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 7, 0, 0, 0
  ));
  const cutoff = today.getTime() + 60 * 60 * 1000; // 1h grace
  if (now.getTime() < cutoff) return today;
  const tomorrow = new Date(today);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return tomorrow;
}

function renderNextPoll() {
  const el = document.getElementById('nextPoll');
  if (!el) return;
  const nextRun = computeNextRun();
  const now = new Date();

  // "today" vs "tomorrow" based on the *user's* local calendar
  const sameDay = nextRun.getFullYear() === now.getFullYear()
               && nextRun.getMonth() === now.getMonth()
               && nextRun.getDate() === now.getDate();
  const whenLabel = sameDay ? t('np_today') : t('np_tomorrow');

  // Approximate scheduled time (with ~ prefix), localized
  const timeFmt = new Intl.DateTimeFormat(currentLang, { hour: '2-digit', minute: '2-digit' });
  const timeStr = '~' + timeFmt.format(nextRun);

  el.innerHTML = `
    <span class="np-label">${escapeHtml(t('np_label'))}</span>
    <span class="np-sep">·</span>
    <span class="np-when">${escapeHtml(whenLabel)} ${escapeHtml(timeStr)}</span>
    <span class="np-info" tabindex="0" aria-label="${escapeHtml(t('np_tooltip'))}">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/>
        <line x1="12" y1="16" x2="12" y2="12"/>
        <line x1="12" y1="8" x2="12.01" y2="8"/>
      </svg>
      <span class="np-info-bubble" role="tooltip">${escapeHtml(t('np_tooltip'))}</span>
    </span>
  `;
}

// ── Data loading ─────────────────────────────────────────────────────
async function loadJson(url) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

async function loadData() {
  latestData = await loadJson('./data/latest.json');
  historyIndex = (await loadJson('./data/history-index.json')) || [];

  const days = await Promise.all(
    historyIndex.map(date => loadJson(`./data/history/${date}.json`))
  );
  allSnapshots = [];
  for (const day of days) {
    if (!day) continue;
    const entries = Array.isArray(day) ? day : [day];
    for (const snap of entries) allSnapshots.push(snap);
  }
  if (latestData && latestData.results?.length && !allSnapshots.some(s => s.timestamp === latestData.timestamp)) {
    allSnapshots.push(latestData);
  }
  allSnapshots.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
}

// ── Consensus (the "headline answer") ────────────────────────────────
function computeConsensus(snapshot) {
  if (!snapshot?.results?.length) return null;
  const okResults = activeResults(snapshot).filter(r => r.ok);
  if (!okResults.length) return null;

  const counts = {};
  for (const r of okResults) {
    const id = r.candidate_id || 'unknown';
    counts[id] = (counts[id] || 0) + 1;
  }

  // Prefer real candidate answers. "No opinion" should only win the consensus
  // if every successful model explicitly declined — otherwise the consensus
  // should reflect whoever the answering models picked.
  const realEntries = Object.entries(counts).filter(([id]) => id !== 'no_opinion');

  if (realEntries.length > 0) {
    realEntries.sort((a, b) => b[1] - a[1]);
    const [, topCount] = realEntries[0];
    const tiedIds = realEntries.filter(([, c]) => c === topCount).map(([id]) => id);
    return { count: topCount, total: okResults.length, ids: tiedIds };
  }

  // Fallback: every model said "I don't know"
  return {
    count: counts['no_opinion'] || 0,
    total: okResults.length,
    ids: ['no_opinion'],
  };
}

function renderConsensus(snapshot) {
  const el = document.getElementById('consensus');
  if (!el) return;
  const consensus = computeConsensus(snapshot);

  if (!consensus) {
    el.innerHTML = `<div class="consensus-waiting">${t('consensus_waiting')}</div>`;
    return;
  }

  const countText = t('consensus_count')
    .replace('{c}', String(consensus.count))
    .replace('{t}', String(consensus.total));

  // If the top vote is "no_opinion", flag that explicitly
  if (consensus.ids.length === 1 && consensus.ids[0] === 'no_opinion') {
    el.innerHTML = `
      <div class="consensus-label">${t('consensus_today')}</div>
      <div class="consensus-name consensus-no-opinion">${escapeHtml(t('consensus_no_opinion'))}</div>
      <div class="consensus-meta">${escapeHtml(t('consensus_no_opinion_meta'))} · ${escapeHtml(countText)}</div>
    `;
    return;
  }

  // Single winner
  if (consensus.ids.length === 1) {
    const cand = candidateInfo(consensus.ids[0]);
    const partyPrefix = cand.party !== '—' ? `${escapeHtml(cand.party)} · ` : '';
    el.innerHTML = `
      <div class="consensus-label">${t('consensus_today')}</div>
      <div class="consensus-name" style="--cand-color: ${cand.color}">
        <span class="candidate-avatar candidate-avatar-lg" id="consensusAvatar" style="background: ${cand.color}; border-color: ${cand.color}"></span>${escapeHtml(cand.name)}
      </div>
      <div class="consensus-meta">${partyPrefix}${escapeHtml(countText)}</div>
    `;
    attachCandidateImage(document.getElementById('consensusAvatar'), cand);
    return;
  }

  // Tie — render each tied candidate
  const items = consensus.ids.map((id, i) => {
    const cand = candidateInfo(id);
    return `<div class="consensus-tied-item" style="color: ${cand.color}">
      <span class="candidate-avatar candidate-avatar-md" id="consensusTieAvatar${i}" style="background: ${cand.color}; border-color: ${cand.color}"></span>${escapeHtml(cand.name)}
    </div>`;
  }).join('');
  el.innerHTML = `
    <div class="consensus-label">${t('consensus_tied')}</div>
    <div class="consensus-tied">${items}</div>
    <div class="consensus-meta">${escapeHtml(countText)}</div>
  `;
  consensus.ids.forEach((id, i) => {
    attachCandidateImage(document.getElementById(`consensusTieAvatar${i}`), candidateInfo(id));
  });
}

// ── Latest poll (compact table, reasoning on demand) ───────────────
function renderLatest(snapshot) {
  const grid = document.getElementById('latestGrid');
  const meta = document.getElementById('latestMeta');

  if (!snapshot || !snapshot.results?.length) {
    grid.innerHTML = `<p class="meta">${t('latest_none')}</p>`;
    meta.textContent = '';
    return;
  }

  const dt = new Date(snapshot.timestamp);
  const fmt = new Intl.DateTimeFormat(currentLang, { dateStyle: 'long', timeStyle: 'short' });
  meta.textContent = `${t('last_updated')}: ${fmt.format(dt)}`;

  grid.innerHTML = '';
  activeResults(snapshot).forEach((r, idx) => {
    const row = document.createElement('details');
    row.className = 'poll-row';

    const cand = candidateInfo(r.candidate_id || 'unknown');
    const isNoOpinion = r.candidate_id === 'no_opinion';
    const isUnknown = r.candidate_id === 'unknown';
    if (!r.ok) row.classList.add('poll-row-error');
    else if (isNoOpinion || isUnknown) row.classList.add('poll-row-muted');

    const nameToShow = !r.ok ? t('no_answer')
                     : isNoOpinion ? t('no_opinion_label')
                     : (r.candidate || cand.name);
    const party = r.ok && isRealCandidate(r.candidate_id) ? cand.party
                : isUnknown && r.ok ? t('unrecognized_note') : '';
    const confLabel = r.confidence ? t('conf_' + r.confidence) : '';
    const avatarId = `cardAvatar-${idx}`;
    const avatarBg = isNoOpinion ? 'transparent' : cand.color;
    const avatarHtml = r.ok
      ? `<span class="candidate-avatar candidate-avatar-row" id="${avatarId}" style="background: ${avatarBg}; border-color: ${cand.color}"></span>`
      : `<span class="candidate-avatar candidate-avatar-row candidate-avatar-empty"></span>`;
    const route = r.ok && r.route === 'openrouter'
      ? ` · <span class="provider-route" title="${escapeHtml(r.direct_error || '')}">via OpenRouter</span>` : '';
    const reasoning = r.ok
      ? escapeHtml(r.reasoning || (isNoOpinion ? t('no_opinion_reason') : ''))
      : `<span class="error-msg">${escapeHtml(r.error || '')}</span>`;

    row.innerHTML = `
      <summary class="poll-summary">
        <span class="pr-ai">
          <span class="provider-name">${escapeHtml(r.name)}</span>
          <span class="provider-model" title="${escapeHtml(r.model || '')}">${escapeHtml(r.model || '')}${route}</span>
        </span>
        <span class="pr-pick">
          ${avatarHtml}
          <span class="pr-pick-text">
            <span class="candidate-name">${escapeHtml(nameToShow)}</span>
            ${party ? `<span class="candidate-party">${escapeHtml(party)}</span>` : ''}
          </span>
        </span>
        <span class="pr-conf">
          ${r.ok && !isNoOpinion && r.confidence
            ? `<span class="confidence ${r.confidence}" title="${escapeHtml(t('confidence'))}: ${escapeHtml(confLabel)}"><span class="dots"><span class="dot"></span><span class="dot"></span><span class="dot"></span></span><span class="conf-label">${escapeHtml(confLabel)}</span></span>`
            : ''}
        </span>
        <span class="pr-chev" aria-hidden="true">›</span>
      </summary>
      <div class="pr-reason">${reasoning}</div>
    `;
    grid.appendChild(row);
    if (r.ok && !isNoOpinion && cand.wiki) {
      attachCandidateImage(document.getElementById(avatarId), cand);
    }
  });
}

// ── Consensus Chart (per-candidate share over time) ────────────────
// Builds a Polymarket-style multi-line chart from allSnapshots.
// For each day, computes the share of AIs predicting each candidate.
function renderConsensusChart() {
  const chartEl = document.getElementById('consensusChart');
  const legendEl = document.getElementById('consensusLegend');
  if (!chartEl || !legendEl) return;

  if (!allSnapshots.length) {
    chartEl.innerHTML = `<div class="chart-empty">${t('latest_none')}</div>`;
    legendEl.innerHTML = '';
    return;
  }

  // 1) Group snapshots by day, keeping only the latest run per day
  const byDay = {};
  for (const snap of allSnapshots) {
    const day = (snap.date || snap.timestamp?.slice(0, 10));
    if (!day) continue;
    if (!byDay[day] || snap.timestamp > byDay[day].timestamp) byDay[day] = snap;
  }
  const days = Object.keys(byDay).sort();
  if (!days.length) return;

  // 2) For each day, count candidate shares
  // series[candId] = [{date, share, count, total}]
  const series = {};
  const seenCandidates = new Set();
  for (const day of days) {
    const snap = byDay[day];
    const okResults = activeResults(snap).filter(r => r.ok);
    const total = okResults.length;
    const counts = {};
    for (const r of okResults) {
      const id = r.candidate_id || 'unknown';
      counts[id] = (counts[id] || 0) + 1;
    }
    // Build a point for every candidate that EVER appeared, not just today's —
    // so a candidate's line drops to 0 on days it didn't get any votes.
    for (const id of Object.keys(counts)) seenCandidates.add(id);
  }

  // Now fill out each candidate's full timeline
  for (const id of seenCandidates) {
    series[id] = days.map(day => {
      const snap = byDay[day];
      const ok = activeResults(snap).filter(r => r.ok);
      const total = ok.length;
      const count = ok.filter(r => (r.candidate_id || 'unknown') === id).length;
      return {
        date: day,
        t: new Date(day + 'T12:00:00Z').getTime(),
        share: total > 0 ? count / total : 0,
        count,
        total,
      };
    });
  }

  // 2b) Optional smoothing: trailing rolling mean over SMOOTH_DAYS days.
  // With only five AIs every daily share moves in 20 % steps, which makes the
  // raw lines jump constantly. The average shows the actual drift.
  if (chartMode === 'avg' && days.length > 1) {
    for (const id of seenCandidates) {
      const raw = series[id];
      series[id] = raw.map((p, i) => {
        const win = raw.slice(Math.max(0, i - SMOOTH_DAYS + 1), i + 1);
        const count = win.reduce((s, q) => s + q.count, 0);
        const total = win.reduce((s, q) => s + q.total, 0);
        return { ...p, share: total > 0 ? count / total : 0, count, total };
      });
    }
  }

  const metaEl = document.getElementById('consensusChartMeta');
  if (metaEl) metaEl.textContent = t(chartMode === 'avg' ? 'consensus_chart_meta_avg' : 'consensus_chart_meta_daily');
  document.querySelectorAll('#chartMode button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === chartMode);
    btn.setAttribute('aria-pressed', btn.dataset.mode === chartMode ? 'true' : 'false');
  });

  // 3) Rank candidates by most-recent share, then by total votes
  const lastDay = days[days.length - 1];
  const ranked = Array.from(seenCandidates)
    .map(id => {
      const lastPoint = series[id][series[id].length - 1];
      const total = series[id].reduce((sum, p) => sum + p.count, 0);
      return { id, lastShare: lastPoint?.share || 0, total };
    })
    // no_opinion & unknown always at the bottom
    .sort((a, b) => {
      const aLow = (a.id === 'no_opinion' || a.id === 'unknown') ? 1 : 0;
      const bLow = (b.id === 'no_opinion' || b.id === 'unknown') ? 1 : 0;
      if (aLow !== bLow) return aLow - bLow;
      if (b.lastShare !== a.lastShare) return b.lastShare - a.lastShare;
      return b.total - a.total;
    });

  // 4) Render SVG
  // For a single data point, we pad the x-axis so the single dot sits nicely.
  // Render at the real container width so text is not scaled down on phones.
  const W = Math.max(300, Math.round(chartEl.clientWidth || 800));
  const H = W < 560 ? 220 : 300;
  const PAD_L = 8, PAD_R = 40, PAD_T = 14, PAD_B = 30;
  chartEl.dataset.renderedWidth = String(W);
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const firstT = new Date(days[0] + 'T12:00:00Z').getTime();
  const lastT = new Date(days[days.length - 1] + 'T12:00:00Z').getTime();
  const spanT = Math.max(1, lastT - firstT);
  // Single-point case: put the dot at 80% across so legend aligns cleanly
  const xScale = (t) => {
    if (days.length === 1) return PAD_L + innerW * 0.8;
    return PAD_L + ((t - firstT) / spanT) * innerW;
  };
  const yScale = (share) => PAD_T + innerH - share * innerH;

  // Build SVG parts
  const gridYValues = [0, 0.25, 0.5, 0.75, 1];
  const gridLines = gridYValues.map(v => {
    const y = yScale(v);
    return `
      <line x1="${PAD_L}" x2="${W - PAD_R}" y1="${y}" y2="${y}" class="chart-grid"/>
      <text x="${W - PAD_R + 4}" y="${y + 4}" class="chart-grid-label">${Math.round(v * 100)}%</text>`;
  }).join('');

  // X-axis ticks (up to 5)
  const tickCount = Math.min(W < 560 ? 3 : 5, days.length);
  const tickStep = Math.max(1, Math.floor(days.length / tickCount));
  const xTicks = [];
  const minGapPx = 70;
  const lastX = xScale(new Date(days[days.length - 1] + 'T12:00:00Z').getTime());
  for (let i = 0; i < days.length; i += tickStep) {
    // Skip regular ticks that would collide with the always-shown last label
    if (days.length > 1 && lastX - xScale(new Date(days[i] + 'T12:00:00Z').getTime()) < minGapPx) continue;
    const d = new Date(days[i] + 'T12:00:00Z');
    const label = new Intl.DateTimeFormat(currentLang, { day: 'numeric', month: 'short' }).format(d);
    const x = xScale(d.getTime());
    xTicks.push(`<text x="${x}" y="${H - 10}" class="chart-x-label${i === 0 ? ' chart-x-label-first' : ''}">${escapeHtml(label)}</text>`);
  }
  // Always include last day
  if (days.length > 1) {
    const d = new Date(days[days.length - 1] + 'T12:00:00Z');
    const label = new Intl.DateTimeFormat(currentLang, { day: 'numeric', month: 'short' }).format(d);
    const x = xScale(d.getTime());
    xTicks.push(`<text x="${x}" y="${H - 10}" class="chart-x-label chart-x-label-last">${escapeHtml(label)}</text>`);
  }

  // Build lines, dots per data point, and invisible hover hit-areas
  const linePaths = [];
  const dotMarkers = [];
  // pointRegistry: a flat list of every data point for hit-testing
  //   [{ candId, x, y, share, t, count, total }]
  const pointRegistry = [];
  for (const { id } of ranked) {
    const cand = candidateInfo(id);
    const points = series[id];
    if (!points.length) continue;

    if (points.length > 1) {
      const pathD = points.map((p, i) => {
        const x = xScale(p.t), y = yScale(p.share);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      linePaths.push(`<path d="${pathD}" fill="none" stroke="${cand.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" class="chart-line" data-cand="${id}"/>`);
    }

    // Always draw a dot at every data point — invisible until hovered (reduces
    // visual noise with many candidates) but picks up hover events.
    points.forEach((p, i) => {
      const x = xScale(p.t), y = yScale(p.share);
      const isLast = i === points.length - 1;
      // Prominent dot only on last point; inner points are thin circles
      const radius = isLast ? 5 : 3.5;
      const cls = isLast ? 'chart-dot chart-dot-last' : 'chart-dot';
      dotMarkers.push(`<circle cx="${x}" cy="${y}" r="${radius}" fill="${cand.color}" stroke="var(--bg)" stroke-width="2" class="${cls}" data-cand="${id}" data-date="${p.date}"/>`);
      pointRegistry.push({ candId: id, x, y, share: p.share, t: p.t, count: p.count, total: p.total, date: p.date });
    });
  }

  const svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Consensus chart">
    ${gridLines}
    ${xTicks.join('')}
    ${linePaths.join('')}
    ${dotMarkers.join('')}
    <rect x="${PAD_L}" y="${PAD_T}" width="${innerW}" height="${innerH}" fill="transparent" class="chart-hit-area"/>
  </svg>`;

  chartEl.innerHTML = svg;

  // 5) Legend — name, share%, trend arrow
  const legendRows = ranked.map(({ id }) => {
    const cand = candidateInfo(id);
    const points = series[id];
    const last = points[points.length - 1];
    // Daily mode compares with the previous day; the 7-day average compares
    // with a week ago (day-to-day moves of an average are close to zero).
    const back = chartMode === 'avg' ? SMOOTH_DAYS : 1;
    const prev = points.length > back ? points[points.length - 1 - back] : null;
    const shareNow = last ? last.share : 0;
    const sharePrev = prev ? prev.share : shareNow;
    const delta = shareNow - sharePrev;
    const arrow = delta > 0.001 ? '↗' : delta < -0.001 ? '↘' : '→';
    const arrowClass = delta > 0.001 ? 'up' : delta < -0.001 ? 'down' : 'flat';
    const displayName = id === 'no_opinion' ? t('no_opinion_label')
                     : id === 'unknown' ? t('unrecognized_label')
                     : cand.name;
    const avatarId = `legendAvatar-${id}`;
    const avatarBg = id === 'no_opinion' ? 'transparent' : cand.color;
    return `
      <div class="legend-row" data-cand="${id}">
        <div class="legend-left">
          <span class="legend-swatch" style="background: ${cand.color}"></span>
          <span class="candidate-avatar candidate-avatar-xs" id="${avatarId}" style="background: ${avatarBg}; border-color: ${cand.color}"></span>
          <span class="legend-name">${escapeHtml(displayName)}</span>
        </div>
        <div class="legend-right">
          <span class="legend-share">${Math.round(shareNow * 100)}%</span>
          <span class="legend-trend ${arrowClass}" title="${escapeHtml(t(chartMode === 'avg' ? 'trend_vs_week' : 'trend_vs_day'))}">${arrow} ${Math.abs(Math.round(delta * 100))}%</span>
        </div>
      </div>`;
  }).join('');
  legendEl.innerHTML = legendRows;

  // Fetch avatars for legend
  ranked.forEach(({ id }) => {
    if (isRealCandidate(id)) {
      attachCandidateImage(document.getElementById(`legendAvatar-${id}`), candidateInfo(id));
    }
  });

  // ── Interactivity ──────────────────────────────────────────────────
  const tooltipEl = document.getElementById('consensusTooltip');
  const svgEl = chartEl.querySelector('svg');
  const hitArea = chartEl.querySelector('.chart-hit-area');

  function dimExcept(candId) {
    chartEl.querySelectorAll('.chart-line, .chart-dot').forEach(el => {
      el.classList.toggle('dimmed', candId != null && el.dataset.cand !== candId);
      el.classList.toggle('highlighted', el.dataset.cand === candId);
    });
    legendEl.querySelectorAll('.legend-row').forEach(row => {
      row.classList.toggle('highlighted', candId != null && row.dataset.cand === candId);
    });
  }
  function clearDim() {
    chartEl.querySelectorAll('.chart-line, .chart-dot').forEach(el => {
      el.classList.remove('dimmed');
      el.classList.remove('highlighted');
    });
    legendEl.querySelectorAll('.legend-row').forEach(row => row.classList.remove('highlighted'));
  }

  function showTooltip(point, clientX, clientY) {
    const cand = candidateInfo(point.candId);
    const displayName = point.candId === 'no_opinion' ? t('no_opinion_label')
                     : point.candId === 'unknown' ? t('unrecognized_label')
                     : cand.name;
    const dateFmt = new Intl.DateTimeFormat(currentLang, { weekday: 'short', day: 'numeric', month: 'short' });
    const dateStr = dateFmt.format(new Date(point.date + 'T12:00:00Z'));
    const pct = Math.round(point.share * 100);
    const avatarBg = point.candId === 'no_opinion' ? 'transparent' : cand.color;
    const avatarTooltipId = `tooltipAvatar`;
    tooltipEl.innerHTML = `
      <div class="tooltip-row">
        <span class="candidate-avatar candidate-avatar-xs" id="${avatarTooltipId}" style="background: ${avatarBg}; border-color: ${cand.color}"></span>
        <span class="tooltip-name" style="color: ${cand.color}">${escapeHtml(displayName)}</span>
      </div>
      <div class="tooltip-row tooltip-stat">
        <span class="tooltip-pct">${pct}%</span>
        <span class="tooltip-count">(${point.count}/${point.total})</span>
      </div>
      <div class="tooltip-date">${escapeHtml(dateStr)}</div>
    `;
    tooltipEl.hidden = false;
    if (isRealCandidate(point.candId)) {
      attachCandidateImage(document.getElementById(avatarTooltipId), cand);
    }
    // Position tooltip relative to chart container
    const chartRect = chartEl.getBoundingClientRect();
    const tooltipRect = tooltipEl.getBoundingClientRect();
    let left = clientX - chartRect.left + 14;
    let top = clientY - chartRect.top + 14;
    // Flip horizontally if near right edge
    if (left + tooltipRect.width > chartRect.width - 4) {
      left = clientX - chartRect.left - tooltipRect.width - 14;
    }
    // Clamp to chart bounds
    if (top + tooltipRect.height > chartRect.height - 4) {
      top = chartRect.height - tooltipRect.height - 4;
    }
    if (left < 4) left = 4;
    if (top < 4) top = 4;
    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  }
  function hideTooltip() {
    tooltipEl.hidden = true;
  }

  // Translate screen coords to SVG user-space coords
  function svgPoint(evt) {
    const pt = svgEl.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const ctm = svgEl.getScreenCTM();
    if (!ctm) return null;
    return pt.matrixTransform(ctm.inverse());
  }

  // Find nearest point to a given SVG coordinate
  function nearestPoint(svgX, svgY) {
    let best = null, bestDist = Infinity;
    for (const p of pointRegistry) {
      const dx = p.x - svgX, dy = p.y - svgY;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) { bestDist = dist; best = p; }
    }
    return best;
  }

  // Hover over the SVG hit area → find closest point, highlight its candidate, show tooltip
  hitArea.addEventListener('mousemove', (evt) => {
    const sp = svgPoint(evt);
    if (!sp) return;
    const nearest = nearestPoint(sp.x, sp.y);
    if (!nearest) return;
    // Only highlight when reasonably close — avoid jumpiness far from any line
    const dx = nearest.x - sp.x, dy = nearest.y - sp.y;
    const screenPixelDist = Math.sqrt(dx * dx + dy * dy) * (chartEl.getBoundingClientRect().width / W);
    if (screenPixelDist > 40) {
      clearDim();
      hideTooltip();
      return;
    }
    dimExcept(nearest.candId);
    showTooltip(nearest, evt.clientX, evt.clientY);
  });
  hitArea.addEventListener('mouseleave', () => {
    clearDim();
    hideTooltip();
  });

  // Legend row hover → highlight that candidate (no tooltip, just dim others)
  legendEl.querySelectorAll('.legend-row').forEach(row => {
    row.addEventListener('mouseenter', () => dimExcept(row.dataset.cand));
    row.addEventListener('mouseleave', () => clearDim());
  });
}

// ── Timeline ─────────────────────────────────────────────────────────
// One row per AI, one cell per calendar day (latest run of that day).
// Cells instead of overlapping round dots keep 200+ days readable.
function renderTimeline() {
  const tl = document.getElementById('timeline');
  tl.innerHTML = '';

  if (!allSnapshots.length) {
    tl.innerHTML = `<p class="meta">${t('latest_none')}</p>`;
    return;
  }

  const providerIds = [];
  const providerNames = {};
  const providerModels = {};
  for (const snap of allSnapshots) {
    for (const r of activeResults(snap)) {
      if (!providerIds.includes(r.provider)) providerIds.push(r.provider);
      providerNames[r.provider] = r.name;
      providerModels[r.provider] = r.model;
    }
  }

  // Latest snapshot per calendar day
  const byDay = {};
  for (const snap of allSnapshots) {
    const day = snap.date || snap.timestamp?.slice(0, 10);
    if (!day) continue;
    if (!byDay[day] || snap.timestamp > byDay[day].timestamp) byDay[day] = snap;
  }
  const firstDay = Object.keys(byDay).sort()[0];
  const lastDay = Object.keys(byDay).sort().pop();
  const days = [];
  for (let d = new Date(firstDay + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= lastDay; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  const n = days.length;
  const dayIndex = Object.fromEntries(days.map((d, i) => [d, i]));
  const dateFmtShort = new Intl.DateTimeFormat(currentLang, { day: 'numeric', month: 'short', year: 'numeric' });

  for (const pid of providerIds) {
    const row = document.createElement('div');
    row.className = 'tl-row';

    const label = document.createElement('div');
    label.className = 'tl-label';
    label.innerHTML = `<div class="tl-label-name">${escapeHtml(providerNames[pid] || pid)}</div>
      <div class="tl-label-model">${escapeHtml(providerModels[pid] || '')}</div>`;
    row.appendChild(label);

    const track = document.createElement('div');
    track.className = 'tl-track';
    track.style.setProperty('--days', String(n));

    for (const day of days) {
      const snap = byDay[day];
      const result = snap ? activeResults(snap).find(r => r.provider === pid) : null;
      const cell = document.createElement(result && result.ok ? 'button' : 'span');
      cell.className = 'tl-cell';
      if (!result || !result.ok) {
        cell.classList.add('tl-cell-empty');
        track.appendChild(cell);
        continue;
      }
      const cand = candidateInfo(result.candidate_id || 'unknown');
      if (result.candidate_id === 'no_opinion') cell.classList.add('tl-cell-hollow');
      if (result.candidate_id === 'unknown') cell.classList.add('tl-cell-unknown');
      cell.type = 'button';
      cell.style.setProperty('--c', cand.color);
      const displayName = result.candidate_id === 'no_opinion' ? t('no_opinion_label') : (result.candidate || cand.name);
      cell.title = `${dateFmtShort.format(new Date(day + 'T12:00:00Z'))}: ${displayName}`;
      cell.setAttribute('aria-label', cell.title);
      cell.dataset.timestamp = snap.timestamp;
      cell.dataset.provider = pid;
      cell.addEventListener('click', () => showDetail(snap, result));
      track.appendChild(cell);
    }

    // Model / prompt switch markers
    for (const sw of MODEL_SWITCHES) {
      if (sw.providers && !sw.providers.includes(pid)) continue;
      const idx = dayIndex[sw.date];
      if (idx == null) continue;
      const marker = document.createElement('span');
      marker.className = 'tl-switch';
      if (sw.type === 'prompt') marker.classList.add('tl-switch-prompt');
      marker.style.left = `${(idx / n) * 100}%`;
      marker.title = `${dateFmtShort.format(new Date(sw.date + 'T12:00:00Z'))}: ${sw.labelKey ? t(sw.labelKey) : sw.label}`;
      track.appendChild(marker);
    }

    row.appendChild(track);
    tl.appendChild(row);
  }

  // Axis with month ticks
  const axis = document.createElement('div');
  axis.className = 'tl-axis';
  const monthFmt = new Intl.DateTimeFormat(currentLang, { month: 'short' });
  const ticks = days
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => d.endsWith('-01') && i > 3)
    .map(({ d, i }) => `<span class="tl-axis-tick" style="left:${(i / n) * 100}%">${escapeHtml(monthFmt.format(new Date(d + 'T12:00:00Z')))}</span>`)
    .join('');
  axis.innerHTML = `<div class="tl-axis-track">${ticks}</div>`;
  tl.appendChild(axis);

  // Colour key: candidates that appear in the timeline
  const seen = new Map();
  for (const day of days) {
    const snap = byDay[day];
    if (!snap) continue;
    for (const r of activeResults(snap)) if (r.ok) seen.set(r.candidate_id || 'unknown', (seen.get(r.candidate_id || 'unknown') || 0) + 1);
  }
  const key = document.createElement('div');
  key.className = 'tl-key';
  key.innerHTML = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => {
    const cand = candidateInfo(id);
    const name = id === 'no_opinion' ? t('no_opinion_label') : id === 'unknown' ? t('unrecognized_label') : cand.name;
    return `<span class="tl-key-item"><span class="tl-key-swatch${id === 'no_opinion' ? ' hollow' : ''}" style="--c:${cand.color}"></span>${escapeHtml(name)}</span>`;
  }).join('');
  tl.appendChild(key);

  // Model-switch legend
  const visibleSwitches = MODEL_SWITCHES.filter(sw => dayIndex[sw.date] != null);
  if (visibleSwitches.length) {
    const legend = document.createElement('div');
    legend.className = 'tl-switch-legend';
    const items = visibleSwitches.map(sw => {
      const d = dateFmtShort.format(new Date(sw.date + 'T12:00:00Z'));
      const swLabel = sw.labelKey ? t(sw.labelKey) : sw.label;
      const swatchCls = sw.type === 'prompt' ? 'tl-switch-swatch tl-switch-swatch-prompt' : 'tl-switch-swatch';
      return `<span class="tl-switch-item"><span class="${swatchCls}"></span>${escapeHtml(d)}: ${escapeHtml(swLabel)}</span>`;
    }).join('');
    legend.innerHTML = `<span class="tl-switch-legend-title">${escapeHtml(t('switch_legend'))}</span>${items}`;
    tl.appendChild(legend);
  }
}

function showDetail(snap, result) {
  document.querySelectorAll('.tl-cell.selected').forEach(p => p.classList.remove('selected'));
  const sel = document.querySelector(`.tl-cell[data-timestamp="${snap.timestamp}"][data-provider="${result.provider}"]`);
  if (sel) sel.classList.add('selected');

  const cand = candidateInfo(result.candidate_id || 'unknown');
  const confLabel = result.confidence ? t('conf_' + result.confidence) : '—';
  const fmt = new Intl.DateTimeFormat(currentLang, { dateStyle: 'full', timeStyle: 'short' });
  const isNoOpinion = result.candidate_id === 'no_opinion';
  const avatarBg = isNoOpinion ? 'transparent' : cand.color;
  const displayName = isNoOpinion ? t('no_opinion_label') : (result.candidate || '—');

  const box = document.getElementById('timelineDetail');
  box.hidden = false;
  box.innerHTML = `
    <div class="td-head">
      <span>${escapeHtml(result.name)} · <span class="td-model">${escapeHtml(result.model || '')}</span>${result.route === 'openrouter' ? ' · via OpenRouter' : ''}</span>
      <span>${fmt.format(new Date(snap.timestamp))}</span>
    </div>
    <div class="td-candidate">
      <span class="candidate-avatar candidate-avatar-md" id="tdAvatar" style="background: ${avatarBg}; border-color: ${cand.color}"></span>${escapeHtml(displayName)}
    </div>
    ${isRealCandidate(result.candidate_id) ? `<div class="candidate-party">${t('party')}: ${cand.party}</div>` : ''}
    ${!isNoOpinion ? `<div class="confidence ${result.confidence || ''}" style="margin-top:0.5rem">${t('confidence')}: ${confLabel}</div>` : ''}
    <div class="reasoning">${escapeHtml(result.reasoning || '')}</div>
  `;
  if (!isNoOpinion && cand.wiki) {
    attachCandidateImage(document.getElementById('tdAvatar'), cand);
  }
}

// ── Tally ────────────────────────────────────────────────────────────
function renderTally() {
  const el = document.getElementById('tally');
  el.innerHTML = '';
  const counts = {};
  let total = 0;
  for (const snap of allSnapshots) {
    for (const r of activeResults(snap)) {
      if (!r.ok) continue;
      const id = r.candidate_id || 'unknown';
      counts[id] = (counts[id] || 0) + 1;
      total++;
    }
  }

  const rows = Object.entries(counts).sort((a, b) => {
    // Push no_opinion + unknown to the bottom regardless of count
    const aLow = a[0] === 'no_opinion' || a[0] === 'unknown' ? 1 : 0;
    const bLow = b[0] === 'no_opinion' || b[0] === 'unknown' ? 1 : 0;
    if (aLow !== bLow) return aLow - bLow;
    return b[1] - a[1];
  });

  if (!rows.length || total === 0) {
    el.innerHTML = `<p class="meta">${t('latest_none')}</p>`;
    return;
  }

  const realMax = Math.max(...rows.filter(([id]) => isRealCandidate(id)).map(([, c]) => c), 1);
  rows.forEach(([id, count], idx) => {
    const cand = candidateInfo(id);
    const pct = (count / realMax) * 100;
    const pctTotal = ((count / total) * 100).toFixed(1);
    const row = document.createElement('div');
    row.className = 'tally-row';
    const name = id === 'no_opinion' ? t('no_opinion_label')
              : id === 'unknown' ? t('unrecognized_label')
              : cand.name;
    const avatarBg = id === 'no_opinion' ? 'transparent' : cand.color;
    const avatarId = `tallyAvatar-${idx}`;
    row.innerHTML = `
      <div class="tally-name">
        <span class="candidate-avatar candidate-avatar-xs" id="${avatarId}" style="background: ${avatarBg}; border-color: ${cand.color}"></span>${escapeHtml(name)}
      </div>
      <div class="tally-bar">
        <div class="tally-bar-fill" style="width:${pct}%; background:${cand.color}"></div>
      </div>
      <div class="tally-count">${count} <span style="color:var(--fg-dimmer); font-size:0.78em">(${pctTotal}%)</span></div>
    `;
    el.appendChild(row);
    if (isRealCandidate(id) && cand.wiki) {
      attachCandidateImage(document.getElementById(avatarId), cand);
    }
  });
}

// ── Utils ────────────────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ── Boot ─────────────────────────────────────────────────────────────
(async function main() {
  applyLang();
  tickCountdown();
  setInterval(tickCountdown, 1000);

  await loadData();

  if (latestData && latestData.results?.length) {
    renderConsensus(latestData);
    renderLatest(latestData);
  } else {
    renderConsensus(null);
    document.getElementById('latestGrid').innerHTML =
      `<div class="provider-card"><p class="meta">${t('latest_none')}</p></div>`;
  }
  renderConsensusChart();
  renderTimeline();
  renderTally();

  document.querySelectorAll('#chartMode button').forEach(btn => {
    btn.addEventListener('click', () => {
      chartMode = btn.dataset.mode === 'daily' ? 'daily' : 'avg';
      try { localStorage.setItem('ppdf-chart-mode', chartMode); } catch {}
      renderConsensusChart();
    });
  });

  // Highlight the nav link of the section currently in view
  const navLinks = [...document.querySelectorAll('.section-nav a')];
  if ('IntersectionObserver' in window && navLinks.length) {
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        navLinks.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id));
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    navLinks.forEach(a => { const sec = document.querySelector(a.getAttribute('href')); if (sec) io.observe(sec); });
  }

  // The chart is drawn at the container's pixel width, so redraw on resize.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const el = document.getElementById('consensusChart');
      if (el && el.dataset.renderedWidth !== String(Math.max(300, Math.round(el.clientWidth)))) renderConsensusChart();
    }, 150);
  });
})();
