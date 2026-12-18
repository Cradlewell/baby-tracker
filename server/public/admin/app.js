// Cradlewell admin portal. Talks to /admin/api with the token from the login.
(function () {
  const API = './api';
  const TOKEN_KEY = 'cw_admin_token';
  const ME_KEY = 'cw_admin_me';
  const $ = (id) => document.getElementById(id);
  const store = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (_) { /* private mode */ } },
  };
  let token = store.get(TOKEN_KEY);

  // ---------- Helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('en-IN');
  const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const phone = (p) => (/^\+91\d{10}$/.test(p || '') ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : (p || ''));
  const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0%');
  const icon = (id, cls = 'icon') => `<svg class="${cls}"><use href="#${id}"/></svg>`;
  function ago(iso) {
    if (!iso) return 'Never';
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 2) return 'Just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24);
    return d === 1 ? 'Yesterday' : `${d} days ago`;
  }
  const initial = (name) => (String(name || 'A').trim()[0] || 'A').toUpperCase();

  async function call(path, opts = {}) {
    const res = await fetch(`${API}${path}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json().catch(() => null);
    if ((res.status === 401 || res.status === 403) && path !== '/login') showLogin(json?.error?.message || 'Please log in again.');
    if (!res.ok) {
      const err = new Error(json?.error?.message || 'Something went wrong. Please try again.');
      err.code = json?.error?.code;
      throw err;
    }
    return json;
  }

  // ---------- Login / logout ----------
  function showLogin(message) {
    token = null;
    store.set(TOKEN_KEY, null);
    $('app').hidden = true;
    $('login').hidden = false;
    $('loginErr').textContent = message || '';
  }
  // Eye button: show or hide the password while typing it.
  const showPassword = (show) => {
    $('password').type = show ? 'text' : 'password';
    $('pwToggle').setAttribute('aria-pressed', String(show));
    $('pwToggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    $('pwToggle').querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
  };
  $('pwToggle').addEventListener('click', () => showPassword($('password').type === 'password'));
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginBtn').disabled = true;
    $('loginErr').textContent = '';
    try {
      const email = $('email').value.trim();
      const r = await call('/login', { method: 'POST', body: { email, password: $('password').value } });
      token = r.token;
      store.set(TOKEN_KEY, r.token);
      store.set(ME_KEY, JSON.stringify({ name: r.name, email }));
      $('password').value = '';
      showPassword(false);
      start();
    } catch (err) {
      $('loginErr').textContent = err.message;
    } finally {
      $('loginBtn').disabled = false;
    }
  });

  // ---------- Popovers ----------
  function popover(btn, menu) {
    const set = (open) => { $(menu).hidden = !open; $(btn).setAttribute('aria-expanded', String(open)); };
    $(btn).addEventListener('click', (e) => { e.stopPropagation(); const open = $(menu).hidden; closePopovers(); set(open); });
    return set;
  }
  const setMe = popover('meBtn', 'meMenu');
  const setBell = popover('bellBtn', 'bellMenu');
  const setSide = popover('sideMeBtn', 'sideMenu');
  function closePopovers() { setMe(false); setBell(false); setSide(false); }
  document.addEventListener('click', (e) => { if (!e.target.closest('.pop')) closePopovers(); });
  $('refresh').addEventListener('click', () => { closePopovers(); load(); });
  async function logout() {
    closePopovers();
    try { await call('/logout', { method: 'POST' }); } catch (_) { /* ends locally anyway */ }
    showLogin('');
  }
  $('logout').addEventListener('click', logout);
  $('sideLogout').addEventListener('click', logout);

  // ---------- Data ----------
  const data = { overview: null, families: null, log: null, healthFlags: null };
  let page = 'overview';
  const TITLES = { overview: 'Overview', clients: 'Families', nurses: 'Nurses', family: 'Family', log: 'Activity log' };

  function bell() {
    const a = data.overview?.alerts;
    if (!a) return;
    const waiting = data.overview.pendingNurses?.length || 0;
    $('bellDot').hidden = !(a.crashes7 > 0 || waiting > 0);
    $('bellMenu').innerHTML = `
      <div class="who"><b>Alerts</b><span>Last 7 days</span></div>
      ${waiting ? `<div class="note">${icon('i-steth')}<div><b>${num(waiting)} nurse${waiting === 1 ? '' : 's'} waiting for approval</b><span>Approve or reject them on the Overview page.</span></div></div>` : ''}
      <div class="note">${icon('i-alert')}<div><b>${num(a.crashes7)} app error${a.crashes7 === 1 ? '' : 's'}</b><span>${a.crashes7 ? 'Details: npm run admin -- list-crashes (server folder).' : 'No errors reported by phones.'}</span></div></div>
      <div class="note">${icon('i-users')}<div><b>${num(a.newFamilies7)} new famil${a.newFamilies7 === 1 ? 'y' : 'ies'}</b><span>Registered this week.</span></div></div>`;
  }

  // ---------- Pieces ----------
  const tile = (mark, k, v, s) => `
    <div class="tile"><div class="k">${mark}${esc(k)}</div>
      <div class="v">${typeof v === 'number' ? num(v) : esc(v)}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  const level = (k, label) => `<span class="eng"><i class="sw b-${k}"></i>${esc(label)}</span>`;
  const head = (title, sub, actions = '') => `<div class="pagehead"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
  const carePill = (n) => (n ? '<span class="pill p-nurse">Nurse-assisted</span>' : '<span class="pill p-self">Self-tracking</span>');
  // Parent engagement, from the family's own tracking: days with entries in the last 7 days
  // (today and the 6 before) and calendar days since the last entry.
  const ENGAGE = [
    ['high', 'Highly active', '5–7 days'], ['active', 'Active', '1–4 days'], ['risk', 'At risk', '7–14 days idle'],
    ['idle', 'Inactive', '15+ days idle'], ['new', 'Not started', 'Never tracked'],
  ];
  const ENGAGE_LABEL = Object.fromEntries(ENGAGE.map(([k, label]) => [k, label]));
  function idleDays(iso) {
    const a = new Date(iso); a.setHours(0, 0, 0, 0);
    const b = new Date(); b.setHours(0, 0, 0, 0);
    return Math.max(0, Math.round((b - a) / 864e5));
  }
  const engagement = (r) => (!r.lastTracked ? 'new' : r.days7 >= 5 ? 'high' : r.days7 >= 1 ? 'active' : idleDays(r.lastTracked) <= 14 ? 'risk' : 'idle');
  const tracked = (iso) => { if (!iso) return 'Never'; const d = idleDays(iso); return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`; };
  function engageCounts(f) {
    const n = Object.fromEntries(ENGAGE.map(([k]) => [k, 0]));
    f.forEach((r) => { n[engagement(r)] += 1; });
    return n;
  }
  // Parent tracking activity: families with at least one entry per India-time day, last 30 days.
  const IST = 19800000;
  const lastDays = (count) => Array.from({ length: count }, (_, i) => new Date(Date.now() + IST - (count - 1 - i) * 864e5).toISOString().slice(0, 10));
  const dayText = (d, opts) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', opts);
  const families = (n) => `${num(n)} famil${n === 1 ? 'y' : 'ies'}`;
  let actDays = 30;
  const activityCard = () => `<div class="card act-card"><div class="cardhead"><div><h2>Parent tracking activity</h2>
      <p class="sub">Families that recorded at least one entry each day</p></div>
      <select class="select act-range" id="actRange" aria-label="Period">${[7, 14, 30, 90].map((d) => `<option value="${d}"${d === actDays ? ' selected' : ''}>Last ${d} days</option>`).join('')}</select></div>
      <div class="act" id="act"></div></div>`;
  function drawActivity() {
    const box = $('act'); const rows = data.overview?.activity;
    if (!box || !rows) return;
    const range = $('actRange'); if (range) range.onchange = () => { actDays = Number(range.value); drawActivity(); };
    const by = new Map(rows.map((r) => [r.day, r.n]));
    const days = lastDays(actDays); const vals = days.map((d) => by.get(d) || 0); const last = days.length - 1;
    const W = box.clientWidth; const H = 220; const L = 32; const R = 8; const T = 10; const B = 28;
    const step = Math.max(1, Math.ceil(Math.max(...vals, 4) / 4)); const top = step * 4;
    const x = (i) => L + (i * (W - L - R)) / last;
    const y = (v) => T + (H - T - B) * (1 - v / top);
    const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    const grid = [0, 1, 2, 3, 4].map((k) => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(k * step)}" y2="${y(k * step)}"/><text x="${L - 8}" y="${y(k * step) + 4}" text-anchor="end">${k * step}</text>`).join('');
    // A date label every `gap` days, counted back from today so the last one is today.
    const gap = { 7: 1, 14: 2, 30: 7, 90: 14 }[actDays];
    const xl = days.map((d, i) => ((last - i) % gap ? '' : `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === last ? 'end' : i === 0 ? 'start' : 'middle'}">${esc(dayText(d, { day: 'numeric', month: 'short' }))}</text>`)).join('');
    box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Families tracking per day, last ${actDays} days. Today: ${families(vals[last])}. Highest: ${families(Math.max(...vals))}.">
        ${grid}${xl}<path class="area" d="M${pts.join('L')}L${x(last)},${y(0)}L${x(0)},${y(0)}Z"/>
        <polyline class="line" points="${pts.join(' ')}"/>
        ${(W - L - R) / last >= 12 ? vals.map((v, i) => `<circle class="pt" cx="${x(i)}" cy="${y(v)}" r="3.5"/>`).join('') : ''}<circle class="end" cx="${x(last)}" cy="${y(vals[last])}" r="4.5"/>
        <g class="hover" hidden><line class="cross" y1="${T}" y2="${y(0)}"/><circle r="5"/></g></svg><div class="tip" hidden></div>`;
    const hover = box.querySelector('.hover'); const tip = box.querySelector('.tip');
    box.onmousemove = (e) => {
      const i = Math.max(0, Math.min(last, Math.round(((e.clientX - box.getBoundingClientRect().left - L) / (W - L - R)) * last)));
      hover.removeAttribute('hidden'); tip.hidden = false;
      hover.querySelector('line').setAttribute('x1', x(i)); hover.querySelector('line').setAttribute('x2', x(i));
      hover.querySelector('circle').setAttribute('cx', x(i)); hover.querySelector('circle').setAttribute('cy', y(vals[i]));
      tip.textContent = `${dayText(days[i], { weekday: 'short', day: 'numeric', month: 'short' })} · ${families(vals[i])}`;
      tip.style.left = `${Math.max(70, Math.min(W - 70, x(i)))}px`; tip.style.top = `${y(vals[i])}px`;
    };
    box.onmouseleave = () => { hover.setAttribute('hidden', ''); tip.hidden = true; };
  }
  window.addEventListener('resize', () => requestAnimationFrame(drawActivity));
  // Why a family needs a follow-up: [pill class, plain text] flags, shared by Needs attention, the
  // families table, its filter and the CSV. Higher score = more urgent; contacted ones sink.
  function followUp(r) {
    const flags = [];
    const e = engagement(r);
    if (e === 'risk' || e === 'idle') flags.push([e === 'idle' ? 'p-bad' : 'p-warn', `${ENGAGE_LABEL[e]} · no entries for ${idleDays(r.lastTracked)} days`, `Last entry on ${fmtDay(r.lastTracked)}.`]);
    const v = r.overdueVaccines || [];
    if (v.length) {
      const first = `${v[0].name}${r.babyList.length > 1 ? ` (${v[0].baby})` : ''}`;
      flags.push(['p-bad', `${v.length} vaccine${v.length === 1 ? '' : 's'} overdue · ${first}${v.length > 1 ? ` +${v.length - 1}` : ''}`,
        `${v.map((x) => `${x.name} for ${x.baby} (due ${fmtDay(x.due)})`).join(', ')}.`]);
    }
    const nr = r.vaccinesNotRecorded || [];
    if (nr.length) flags.push(['p-warn', `Vaccines not being recorded · ${nr.join(', ')}`, 'Vaccines are due but none has ever been ticked as given in the app. Ask the parent to tick the ones already given.']);
    const health = data.healthFlags?.get(r.id) || [];
    flags.push(...health);
    const done = contactedRecently(r);
    const urgent = health.filter(([c]) => c === 'p-bad').length;
    const score = flags.length ? (done ? -1e6 : 0) + urgent * 300 + (health.length - urgent) * 40 + v.length * 100 + nr.length * 10
      + (e === 'idle' ? 50 : 0) + (r.lastTracked ? idleDays(r.lastTracked) : 0) : -2e6;
    return { flags, done, score };
  }
  const pills = (flags) => flags.map(([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`).join('');
  // Today's feeding, diaper and medicine alerts per family, from the app's own health check
  // (feeds fewer than usual or 4+ hours apart, wet diapers missing, warning colours, late doses).
  const HEALTH_ROUTES = ['Feeding', 'Diaper', 'Medicine'];
  function healthFlags(list) {
    const out = new Map(); const check = window.CradlewellReport?.healthCheck;
    if (!check || !list) return out;
    const now = Date.now();
    for (const b of list) {
      let alerts = [];
      try { ({ alerts } = check({ baby: b, feeds: b.records.feeding, diapers: b.records.diaper, medicines: b.records.medicine, now })); } catch (_) { continue; }
      const seen = new Set();
      for (const a of alerts) {
        if (!HEALTH_ROUTES.includes(a.route)) continue;
        if (a.route === 'Medicine' && a.at && now - a.at > 864e5) continue; // a day late: the medicine has likely stopped
        const title = a.title.replace(/ at \d.*$/, ''); // one pill per colour warning, not one per diaper
        if (seen.has(title)) continue;
        seen.add(title);
        if (!out.has(b.clientId)) out.set(b.clientId, []);
        out.get(b.clientId).push([a.level === 'urgent' ? 'p-bad' : 'p-warn', `${b.name}: ${title}`, a.detail]);
      }
    }
    return out;
  }
  // Overview's list: only families at risk (no entries for 7–14 days), longest idle first;
  // ones contacted in the last 7 days sink to the bottom.
  // At-risk families not yet called since their last entry. Contacted ones drop off (Undo is on the
  // family page) and only come back if they track again and then go quiet again.
  function attentionItems(f) {
    return f.filter((r) => engagement(r) === 'risk' && !(r.lastContact && new Date(r.lastContact.at) > new Date(r.lastTracked)))
      .map((r) => ({ r, flags: [['p-warn', `No entries for ${idleDays(r.lastTracked)} days`]], score: idleDays(r.lastTracked) }))
      .sort((a, b) => b.score - a.score);
  }
  // A "Contacted" mark counts for 7 days, then the family comes back to the top if still idle.
  const contactedRecently = (r) => r.lastContact && Date.now() - new Date(r.lastContact.at).getTime() < 7 * 864e5;
  const contactedText = (c) => `Contacted by ${esc(c.by)} · ${esc(ago(c.at))}`;
  const ATT_MAX = 15;
  function attentionCard(f) {
    const items = attentionItems(f);
    return `<div class="card att-card"><div class="cardhead"><div><h2>At risk families</h2><p class="sub">No entries for 7–14 days. Call them, then mark them contacted to clear them from this list.</p></div>
        ${items.length ? `<span class="count">${items.length}</span>` : ''}</div>
      ${items.length ? `<input class="search" id="attSearch" type="search" placeholder="Search family or phone…" aria-label="Search at risk families">
        <div id="attList">${attentionList(items, '')}</div>`
        : `<p class="allgood">${icon('i-heart')}No families at risk right now.</p>`}</div>`;
  }
  // The most urgent 15 that match the search (name, phone or problem).
  function attentionList(items, q) {
    const digits = q.replace(/\D/g, '');
    const hits = items.filter(({ r, flags }) => !q
      || [r.name, ...flags.map((x) => x[1])].some((t) => String(t).toLowerCase().includes(q))
      || (digits.length >= 3 && String(r.phone).includes(digits)));
    if (!hits.length) return '<p class="empty">Nothing matches your search.</p>';
    return `<div class="tablewrap"><table class="att-table"><thead><tr><th class="nosort">Name</th><th class="nosort">Phone number</th><th class="nosort">Problem</th><th class="nosort"></th></tr></thead>
      <tbody>${hits.slice(0, ATT_MAX).map(({ r, flags }) => `<tr class="att-row">
          <td><button class="att-name" type="button" data-family="${r.id}"><span class="name">${esc(r.name)}</span></button></td>
          <td>${esc(phone(r.phone))}</td>
          <td><div class="att-why">${pills(flags)}</div></td>
          <td class="decide"><div class="att-act"><button class="btn sm" type="button" data-contacted="${r.id}">${icon('i-ok')}Mark contacted</button></div></td></tr>`).join('')}</tbody></table></div>
      <p class="foot">${hits.length > ATT_MAX ? `Showing the ${ATT_MAX} most urgent of ${hits.length}. Search to find the others.` : `Showing ${hits.length} of ${items.length}`}</p>`;
  }
  function wireAttention(root) {
    root.querySelectorAll('[data-family]').forEach((b) => b.addEventListener('click', () => openFamily(Number(b.dataset.family))));
    root.querySelectorAll('[data-contacted]').forEach((b) => b.addEventListener('click', () => markContacted(b, false)));
    root.querySelectorAll('[data-uncontact]').forEach((b) => b.addEventListener('click', () => markContacted(b, true)));
  }

  const loading = () => `${head(TITLES[page])}<div class="card"><p class="empty">Loading…</p></div>`;

  // ---------- Lists ----------
  const LISTS = {
    clients: {
      search: 'Search name, phone or baby…', noun: ['family', 'families'],
      rows: () => data.families && data.families.filter((r) => inFilter(r, famFilter) && (famCare === 'all' || (famCare === 'nurse') === (r.assignedNurses.length > 0))),
      total: () => data.families?.length,
      text: (r) => [r.code, r.name, r.email, r.phone, ...r.babyList.map((b) => b.name), ...r.assignedNurses.map((n) => n.name)],
      cols: [
        ['Parent', null, (r) => `<div class="who"><span class="initials" aria-hidden="true">${esc(initials(r.name))}</span><div><span class="name">${esc(r.name)}</span><span class="code">${r.babyList.length === 1 ? '1 baby' : `${r.babyList.length} babies`}</span></div></div>`],
        ['Baby / Age', null, (r) => (r.babyList.length ? `<span class="name">${esc(r.babyList.map((b) => b.name).join(', '))}</span><span class="code">${r.babyList.length > 1 ? 'Multiple baby profiles' : esc(babyAge(r.babyList[0]))}</span>` : '<span class="dim">No baby yet</span>')],
        ['Last tracked', null, (r) => (r.lastTracked ? esc(tracked(r.lastTracked)) : '<span class="dim">Never</span>')],
        ['Engagement', null, (r) => `<span class="eng t-${engagement(r)}"><i class="sw b-${engagement(r)}"></i>${esc(ENGAGE_LABEL[engagement(r)])}</span>`],
        ['', null, () => `<svg class="icon go" aria-hidden="true"><use href="#i-chev"/></svg>`, 'c go-col'],
      ],
      sort: [(r) => followUp(r).score, 'desc'],
      open: (id) => openFamily(id),
    },
    nurses: {
      search: 'Search name, email or phone…', noun: ['nurse', 'nurses'],
      rows: () => data.nurses,
      text: (r) => [r.name, r.email, r.phone, phone(r.phone), ...r.families.map((x) => x.name)],
      cols: [
        ['Nurse', (r) => r.name.toLowerCase(), (r) => `<div class="who"><span class="initials" aria-hidden="true">${esc(initials(r.name))}</span><div><span class="name">${esc(r.name)}</span><span class="code">${esc(r.email)}</span></div></div>`],
        ['Phone number', (r) => r.phone, (r) => esc(phone(r.phone))],
        ['Joined', (r) => r.joined || '', (r) => esc(fmtDay(r.joined))],
        ['Families assigned', (r) => r.families.length, (r) => (r.families.length ? `<span class="wrap">${esc(r.families.map((x) => x.name).join(', '))}</span>` : '<span class="dim">None yet</span>')],
      ],
      sort: [2, 'desc'],
    },
    log: {
      title: 'All actions', search: 'Search admin, action, nurse or family…', noun: ['action', 'actions'],
      rows: () => data.log,
      text: (r) => [r.by, ACTION_LABEL[r.action] || r.action, r.detail],
      cols: [
        ['When', (r) => r.at || '', (r) => `<span class="name">${esc(fmtDay(r.at))} ${esc(new Date(r.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</span><span class="code">${esc(ago(r.at))}</span>`],
        ['Admin', (r) => r.by],
        ['Action', (r) => ACTION_LABEL[r.action] || r.action],
        ['Details', (r) => r.detail, (r) => `<span class="wrap">${esc(r.detail)}</span>`],
      ],
      sort: [0, 'desc'],
    },
  };
  const ACTION_LABEL = {
    nurse_approved: 'Approved nurse', nurse_rejected: 'Rejected nurse', family_contacted: 'Marked contacted',
    family_contact_undone: 'Undid contacted', family_deleted: 'Deleted family',
  };

  // Nurses who signed up in the app and wait for approval. Hidden when nobody is waiting.
  function pendingCard(list, days) {
    if (!list?.length) return '';
    const left = (iso) => {
      const d = Math.ceil((new Date(iso).getTime() - Date.now()) / 864e5);
      return d <= 1 ? '<span class="pill p-warn">Last day</span>' : `${d} days left`;
    };
    return `<div class="card pending"><div class="cardhead"><h2>Nurses waiting for approval</h2><span class="count">${list.length}</span></div>
      <p class="hint">They signed up in the app and can't log in until you approve them. They get an email either way. A request not decided within ${days} days is removed, and the nurse is told they can sign up again.</p>
      <input class="search" id="pendingSearch" type="search" placeholder="Search nurse, email or phone…" aria-label="Search nurses waiting for approval">
      <div class="tablewrap"><table><thead><tr><th class="nosort">Nurse</th><th class="nosort">Phone number</th><th class="nosort">Signed up</th><th class="nosort">Removed in</th><th class="nosort"></th></tr></thead>
      <tbody id="pendingRows">${list.map((n) => `<tr data-q="${esc([n.name, n.email, n.phone, phone(n.phone)].join(' ').toLowerCase())}"><td><span class="name">${esc(n.name)}</span><span class="code">${esc(n.email)}</span></td>
        <td>${esc(phone(n.phone))}</td><td>${esc(ago(n.signedUp))}</td><td>${left(n.expires)}</td>
        <td class="decide"><button class="btn sm" type="button" data-approve="${n.id}">${icon('i-check')}Approve</button>
          <button class="btn sm ghost" type="button" data-reject="${n.id}" data-name="${esc(n.name)}">Reject</button></td></tr>`).join('')}
        <tr id="pendingNone" hidden><td class="empty" colspan="5">Nothing matches your search.</td></tr></tbody></table></div></div>`;
  }
  // Filters the waiting nurses by name, email or phone (digits match with or without spaces).
  function wirePendingSearch() {
    const box = $('pendingSearch');
    if (!box) return;
    box.addEventListener('input', () => {
      const q = box.value.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      let shown = 0;
      $('pendingRows').querySelectorAll('tr[data-q]').forEach((tr) => {
        const text = tr.dataset.q;
        const hit = !q || text.includes(q) || (digits.length >= 3 && text.replace(/\D/g, '').includes(digits));
        tr.hidden = !hit;
        if (hit) shown += 1;
      });
      $('pendingNone').hidden = shown > 0;
    });
  }
  async function decide(id, action, btn) {
    const row = btn.closest('tr');
    row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const r = await call(`/nurses/${id}/${action}`, { method: 'POST' });
      if (!r.emailed) alert(`Done, but the email to the nurse could not be sent. ${action === 'approve' ? 'They can log in now.' : ''}`);
    } catch (err) {
      alert(err.message);
    }
    await load();
  }

  // Families table: quick filters, care type and order.
  const FILTERS = [['all', 'All'], ['high', 'Highly active'], ['active', 'Active'], ['quiet', 'At risk / inactive'], ['recent', 'New registrations']];
  let famFilter = 'all'; let famCare = 'all'; let famOrder = 'default';
  const inFilter = (r, k) => k === 'all' || (k === 'quiet' ? ['risk', 'idle'].includes(engagement(r))
    : k === 'recent' ? Date.now() - new Date(r.created).getTime() < 30 * 864e5 : engagement(r) === k);
  // [label, sort value, direction]. Default puts the families who most need a follow-up first.
  const ORDERS = {
    default: ['Default order', (r) => followUp(r).score, 'desc'],
    name: ['Name A–Z', (r) => r.name.toLowerCase(), 'asc'],
    recent: ['Tracked most recently', (r) => r.lastTracked || '', 'desc'],
    quiet: ['Longest without tracking', (r) => r.lastTracked || '0', 'asc'],
    newest: ['Newest registrations', (r) => r.created || '', 'desc'],
  };
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const babyAge = (b) => { const d = b.dob && window.CradlewellReport?.parseDob(b.dob); return d ? ageText(d) : 'Birth date not set'; };
  const famToolbar = () => `<div class="ftop"><input class="search" id="search" type="search" placeholder="${esc(LISTS.clients.search)}" aria-label="Search families">
      <div class="fsel"><select class="select" id="famCare" aria-label="Care type">${[['all', 'All care types'], ['nurse', 'Nurse care'], ['self', 'Self-tracking']].map(([k, l]) => `<option value="${k}"${k === famCare ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <select class="select" id="famOrder" aria-label="Order">${Object.entries(ORDERS).map(([k, [l]]) => `<option value="${k}"${k === famOrder ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="chips" role="group" aria-label="Show families">${FILTERS.map(([k, label]) =>
    `<button class="chip sm" type="button" data-filter="${k}" aria-pressed="${k === famFilter}">${esc(label)} · ${num((data.families || []).filter((r) => inFilter(r, k)).length)}</button>`).join('')}</div>`;
  function listCard(key) {
    if (key === 'clients') return `<div class="card famcard"><div class="fbar">${famToolbar()}</div>
      <div class="tablewrap"><table id="list" class="famtable"></table></div><div class="foot" id="listFoot"></div></div>`;
    return `<div class="card"><div class="cardhead"><h2>${esc(LISTS[key].title)}</h2></div>
      <input class="search" id="search" type="search" placeholder="${esc(LISTS[key].search)}" aria-label="Search">
      <div class="tablewrap"><table id="list"></table></div><div class="foot" id="listFoot"></div></div>`;
  }
  function renderList(key) {
    const t = LISTS[key]; const rows = t.rows(); const el = $('list');
    if (!el || !rows) return;
    const q = ($('search')?.value || '').trim().toLowerCase();
    const shown = rows.filter((r) => !q || t.text(r).some((v) => String(v || '').toLowerCase().includes(q)));
    t.shown = shown;
    const [ci, dir] = t.sort; const get = typeof ci === 'function' ? ci : t.cols[ci][1];
    shown.sort((a, b) => {
      const x = get(a); const y = get(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return dir === 'asc' ? c : -c;
    });
    el.innerHTML = `<thead><tr>${t.cols.map(([label, val, , cls], i) =>
      `<th class="${cls || ''}${val ? '' : ' nosort'}" data-col="${i}" aria-sort="${i === ci ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${shown.length ? shown.map((r) => `<tr${t.open ? ` class="rowlink" tabindex="0" data-open="${r.id}" aria-label="Open ${esc(r.name)}"` : ''}>${t.cols.map(([, val, html, cls]) => `<td class="${cls || ''}">${html ? html(r) : esc(val(r))}</td>`).join('')}</tr>`).join('')
        : `<tr><td class="empty" colspan="${t.cols.length}">${q || rows.length < (t.total?.() ?? rows.length) ? 'Nothing matches.' : 'None yet.'}</td></tr>`}</tbody>`;
    el.querySelectorAll('th[data-col]').forEach((th) => {
      const i = Number(th.dataset.col);
      if (!t.cols[i][1]) return;
      th.addEventListener('click', () => { t.sort = [i, t.sort[0] === i && t.sort[1] === 'desc' ? 'asc' : 'desc']; renderList(key); });
    });
    el.querySelectorAll('tr[data-open]').forEach((tr) => {
      const go = () => t.open(Number(tr.dataset.open));
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    const all = t.total?.() ?? rows.length;
    $('listFoot').textContent = `Showing ${shown.length} of ${all} ${all === 1 ? t.noun[0] : t.noun[1]}`;
  }
  function wireList(key) {
    $('search').addEventListener('input', () => renderList(key));
    $('page').querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      famFilter = b.dataset.filter;
      $('page').querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderList(key);
    }));
    if ($('famCare')) $('famCare').addEventListener('change', (e) => { famCare = e.target.value; renderList(key); });
    if ($('famOrder')) $('famOrder').addEventListener('change', (e) => { famOrder = e.target.value; const [, get, dir] = ORDERS[famOrder]; LISTS.clients.sort = [get, dir]; renderList(key); });
    renderList(key);
  }

  // ---------- Pages ----------
  const PAGES = {
    overview() {
      const o = data.overview; const f = data.families;
      if (!o || !f) return loading();
      const t = o.totals; const care = o.care; const n = engageCounts(f);
      const dot = (k) => `<i class="sw b-${k}"></i>`;
      const self = care.selfTracking; const nurse = care.nurseAssisted; const both = self + nurse;
      return `${head('Overview', 'Monitor families, nursing care and app activity.')}
        <h2 class="sect">Platform overview</h2>
        <div class="tiles four">
          ${tile(icon('i-phone'), 'Registered users', t.appUsers, 'Parent and nurse accounts')}
          ${tile(icon('i-users'), 'Total parents', t.families, 'Registered families')}
          ${tile(icon('i-baby'), 'Total babies', t.babies, 'All baby profiles')}
          ${tile(icon('i-steth'), 'Total nurses', t.nurses, 'Approved nurses').replace('<div class="tile">', '<div class="tile tile-link" role="button" tabindex="0" data-go="nurses" aria-label="Total nurses: open the Nurses page">')}
        </div>
        <h2 class="sect">Parent engagement</h2>
        <div class="tiles four">
          ${tile(dot('high'), 'Highly active', n.high, 'Entries on 5–7 of the last 7 days')}
          ${tile(dot('active'), 'Active', n.active, 'Entries on 1–4 of the last 7 days')}
          ${tile(dot('risk'), 'At risk', n.risk, 'No entries for 7–14 days')}
          ${tile(dot('idle'), 'Inactive', n.idle, 'No entries for 15+ days')}
        </div>
        <div class="card care">
          <div><b>Tracking method</b><span>Self-tracking: ${num(self)}</span><span>Nurse-assisted: ${num(nurse)}</span></div>
          <div class="care-bar" role="img" aria-label="Self-tracking ${pct(self, both)}, nurse-assisted ${pct(nurse, both)}"><i style="width:${both ? (self / both) * 100 : 0}%"></i></div>
          <span class="care-pct">${both ? pct(self, both) : '—'} self-tracking</span>
        </div>${activityCard()}${pendingCard(o.pendingNurses, o.approvalDays)}${attentionCard(f)}`;
    },
    clients() {
      if (!data.families) return loading();
      return `${head('Families', 'Find a parent, select a baby and review tracking reports.')}${listCard('clients')}`;
    },
    nurses() {
      if (!data.nurses) return loading();
      return `${head('Nurses', 'Approved nurses and the families they can see.')}${listCard('nurses')}`;
    },
    log() {
      if (!data.log) return loading();
      return `${head('Activity log', 'Every change made in this dashboard: who, what and when.')}${listCard('log')}`;
    },
    family: () => familyPage(),
  };

  function afterRender() {
    const list = page === 'overview' ? 'clients' : page;
    if (LISTS[list] && $('list')) wireList(list);
    $('page').querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => show(b.dataset.go));
      if (b.getAttribute('role') === 'button') b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(b.dataset.go); } });
    });
    $('page').querySelectorAll('[data-baby]').forEach((b) => b.addEventListener('click', () => {
      fam.babyId = b.dataset.baby;
      $('page').querySelectorAll('[data-baby]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      loadBaby();
    }));
    if (page === 'family') loadBaby();
    drawActivity();
    wirePendingSearch();
    wireAttention($('page'));
    $('attSearch')?.addEventListener('input', (e) => {
      $('attList').innerHTML = attentionList(attentionItems(data.families), e.target.value.trim().toLowerCase());
      wireAttention($('attList'));
    });
    $('page').querySelectorAll('[data-delfam]').forEach((b) => b.addEventListener('click', () => deleteFamily(b)));
    $('page').querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', () => decide(b.dataset.approve, 'approve', b)));
    $('page').querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => {
      if (confirm(`Reject ${b.dataset.name}? They won't be able to log in, and they'll get an email saying so.`)) decide(b.dataset.reject, 'reject', b);
    }));
  }

  function show(name) {
    page = name;
    document.querySelectorAll('.side-nav button').forEach((b) => (b.dataset.page === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    $('crumb').textContent = TITLES[name];
    $('page').innerHTML = PAGES[name]();
    afterRender();
  }
  document.querySelectorAll('.side-nav button').forEach((b) => b.addEventListener('click', () => show(b.dataset.page)));

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopovers(); });

  // ---------- Family page (click a client row): baby details, daily and monthly reports ----------
  // Reports are the app's own (report.js), built in this browser from the baby's synced records.
  const recordsCache = new Map();
  const fam = { id: null, babyId: null, view: 'day', day: '', month: '', from: 'overview', detail: 'breast' };
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const monthName = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); };
  const famOf = () => (data.families || []).find((f) => f.id === fam.id);

  async function babyRecords(familyId, babyId) {
    const k = `${familyId}:${babyId}`;
    if (!recordsCache.has(k)) recordsCache.set(k, call(`/families/${familyId}/babies/${encodeURIComponent(babyId)}/records`).catch((e) => { recordsCache.delete(k); throw e; }));
    return recordsCache.get(k);
  }
  // When an entry happened, by its own time (each kind of record keeps it in its own field).
  const TIME = {
    feeding: (x) => x.startTime || x.createdAt, sleep: (x) => x.startTime, diaper: (x) => x.eventTime || x.createdAt,
    medicine: (x) => x.time || x.createdAt, growth: (x) => x.date || x.createdAt, vaccination: (x) => (x.completed ? x.completedDate : null),
    temperature: (x) => x.time, breathing: (x) => x.time, skin: (x) => x.time, milestone: (x) => x.time,
  };
  const timeOf = (kind, x) => { const v = TIME[kind]?.(x); const t = v ? new Date(v) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };
  // Reports start the day the family registered: entries dated earlier (e.g. the birth weight) are left out.
  const registeredDay = (f) => { const d = new Date(f?.created || 0); d.setHours(0, 0, 0, 0); return d; };
  function sinceRegistered(records, f) {
    const from = registeredDay(f);
    return Object.fromEntries(Object.entries(records || {}).map(([k, list]) => [k,
      Array.isArray(list) && TIME[k] ? list.filter((x) => { const t = timeOf(k, x); return !t || t >= from; }) : list]));
  }

  function openFamily(id) {
    const f = (data.families || []).find((x) => x.id === id);
    if (!f) return;
    Object.assign(fam, {
      id, babyId: f.babyList.length === 1 ? f.babyList[0].id : null, view: 'day',
      day: ymd(new Date()), month: monthKey(new Date()), from: page === 'family' ? fam.from : page, detail: 'breast', // Breastfeeding opens by default
    });
    show('family');
    window.scrollTo(0, 0);
  }

  const fact = (k, v) => `<div class="fact"><span>${esc(k)}</span><b>${v}</b></div>`;
  function familyPage() {
    if (!data.families) return loading();
    const f = famOf();
    const back = `<button class="backlink" type="button" data-go="${esc(fam.from)}">${icon('i-back')}${esc(TITLES[fam.from] || 'Back')}</button>`;
    if (!f) return `${back}${head('Family')}<div class="card"><p class="empty">This family was not found.</p></div>`;
    const nurses = f.assignedNurses.map((n) => n.name).join(', ');
    const { flags } = followUp(f);
    return `${back}${head(f.name, f.code)}
      ${flags.length ? `<div class="card fam-att"><div class="cardhead"><h2>Needs attention</h2><span class="count">${flags.length}</span>
          <div class="att-act">${contactedRecently(f)
            ? `<span class="pill p-good">${icon('i-ok')}${contactedText(f.lastContact)}</span><button class="btn sm ghost" type="button" data-uncontact="${f.lastContact.id}" data-fam="${f.id}">Undo</button>`
            : `<button class="btn sm" type="button" data-contacted="${f.id}">${icon('i-ok')}Mark contacted</button>`}</div></div>
        <ul class="alist">${flags.map(([c, t, d]) => `<li><span class="pill ${c}">${esc(t)}</span>${d ? `<span>${esc(d)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="card"><div class="facts">
        ${fact('Phone number', esc(phone(f.phone)))}
        ${fact('Email', f.email ? `<span class="clip" title="${esc(f.email)}">${esc(f.email)}</span>` : '<span class="dim">No email yet</span>')}
        ${fact('Registered on', esc(fmtDay(f.created)))}
        ${fact('Care type', carePill(f.assignedNurses.length))}
        ${fact('Last contacted', f.lastContact ? contactedText(f.lastContact) : '<span class="dim">Not yet</span>')}
      </div></div>
      <div class="card"><div class="cardhead"><h2 id="babyPickLbl">Select baby</h2></div>
        ${f.babyList.length
          ? `<div class="chips" role="radiogroup" aria-labelledby="babyPickLbl">${f.babyList.map((b) =>
            `<button class="chip" type="button" role="radio" aria-checked="${b.id === fam.babyId}" data-baby="${esc(b.id)}">${icon('i-baby')}${esc(b.name)}</button>`).join('')}</div>`
          : '<p class="empty">This family has not added a baby yet.</p>'}
        <div id="famBaby"></div>
      </div>
      <div id="famReport"></div>
      <div class="card danger"><div class="cardhead"><div><h2>Delete family</h2>
        <p class="sub">Permanently deletes this family, every baby and all their records${f.email ? ', and the parent’s account' : ''}. Nurses lose access. This can't be undone.</p></div>
        <button class="btn sm bad" type="button" data-delfam="${f.id}" data-name="${esc(f.name)}">Delete permanently</button></div></div>`;
  }

  // Up to 30 days: "12 days". Older: calendar months and the days left, e.g. "1 month 20 days".
  function ageText(dob) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.max(0, Math.round((today - dob) / 864e5));
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (days <= 30) return plural(days, 'day');
    let months = (today.getFullYear() - dob.getFullYear()) * 12 + today.getMonth() - dob.getMonth();
    if (today.getDate() < dob.getDate()) months -= 1;
    // The month-birthday, on the month's last day when it is shorter (born 31 Jan -> 28 Feb).
    const y = dob.getFullYear(); const m = dob.getMonth() + months;
    const anchor = new Date(y, m, Math.min(dob.getDate(), new Date(y, m + 1, 0).getDate()));
    const rest = Math.round((today - anchor) / 864e5);
    return rest ? `${plural(months, 'month')} ${plural(rest, 'day')}` : plural(months, 'month');
  }

  function babyFacts(baby) {
    const dob = window.CradlewellReport?.parseDob(baby.dob) || null; // stored as DD/MM/YYYY
    const age = dob ? ageText(dob) : '—';
    const gender = { girl: 'Girl', boy: 'Boy' }[baby.gender] || '—';
    return `<div class="facts babyfacts">
      ${fact('Baby name', esc(baby.name || 'Baby'))}
      ${fact('Date of birth', dob ? esc(fmtDay(dob)) : '—')}
      ${fact('Age', esc(age))}
      ${fact('Gender', esc(gender))}
      ${fact('Birth weight', baby.birthWeight ? esc(`${baby.birthWeight} ${baby.weightUnit || 'kg'}`) : '—')}
    </div>`;
  }

  async function loadBaby() {
    const f = famOf(); const box = $('famBaby'); const out = $('famReport');
    if (!f || !box) return;
    out.innerHTML = '';
    if (!fam.babyId) { box.innerHTML = '<p class="hint">Choose a baby to see their details and reports.</p>'; return; }
    const want = fam.babyId;
    box.innerHTML = '<p class="empty">Loading…</p>';
    try {
      const { baby, records } = await babyRecords(f.id, want);
      if (fam.babyId !== want || $('famBaby') !== box) return; // another baby was chosen meanwhile
      box.innerHTML = babyFacts(baby);
      out.innerHTML = reportCard(f);
      wireReport(f, baby, sinceRegistered(records, f));
    } catch (err) {
      if ($('famBaby') === box) box.innerHTML = `<p class="derr">${esc(err.message)}</p>`;
    }
  }

  function reportCard(f) {
    const today = new Date(); const reg = registeredDay(f);
    const min = ymd(reg); const max = ymd(today);
    if (fam.day < min) fam.day = min;
    if (fam.day > max) fam.day = max;
    const months = [];
    for (let d = new Date(today.getFullYear(), today.getMonth(), 1); monthKey(d) >= monthKey(reg); d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) months.push(monthKey(d));
    if (!months.includes(fam.month)) [fam.month] = months;
    const tab = (v, label) => `<button class="tab" type="button" role="tab" aria-selected="${fam.view === v}" data-view="${v}">${label}</button>`;
    return `<div class="card">
      <div class="rtabs" role="tablist" aria-label="Report type">${tab('day', 'Daily report')}${tab('month', 'Monthly report')}</div>
      <div class="rbar">
        ${fam.view === 'day'
          ? `<label class="rpick">${icon('i-cal')}<input type="date" id="repDay" min="${min}" max="${max}" value="${fam.day}" aria-label="Date"></label>`
          : `<label class="rpick">${icon('i-cal')}<select id="repMonth" aria-label="Month">${months.map((m) => `<option value="${m}" ${m === fam.month ? 'selected' : ''}>${esc(monthName(m))}</option>`).join('')}</select></label>`}
        <button class="btn sm" type="button" id="repPdf">${icon('i-down')}Download PDF</button>
      </div>
      <div id="repSum"></div>
      <p class="hint">Click Breastfeeding, Bottle feeding, Sleep or Diapers to see that chart. Download PDF saves the full ${fam.view === 'day' ? 'daily' : 'monthly'} report, with entries from the day the family registered (${esc(fmtDay(f.created))}) onwards.</p>
      <div id="repWarn"></div>
    </div>`;
  }

  // The chosen day's (or month's) totals above the report. Breastfeeding, bottle, sleep and diapers open
  // that category's hour-by-hour chart and entry table (fam.detail); the rest are plain numbers.
  const hmText = (min) => { const h = Math.floor(min / 60); const m = Math.round(min % 60); return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`; };
  const clock = (ms) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const DIAPER_LABEL = { urine: 'Wet', stool: 'Dirty', both: 'Wet + dirty', dry: 'Dry' };
  function daySumHtml(n) {
    const plural = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
    const cell = (k, v, sub, key) => (key
      ? `<button class="dsum-c dsum-btn" type="button" data-detail="${key}" aria-pressed="${fam.detail === key}" aria-controls="dDetail"><span>${k}</span><b>${v}</b><small>${sub}</small></button>`
      : `<div class="dsum-c"><span>${k}</span><b>${v}</b><small>${sub}</small></div>`);
    const month = fam.view === 'month';
    return `<div class="dsum">
      ${cell('Breastfeeding', n.breast, n.breast ? `${hmText(n.breastMin)} in all` : 'None recorded', 'breast')}
      ${cell('Bottle feeding', n.bottle, n.bottle ? `${num(n.bottleMl)} mL in all` : 'None recorded', 'bottle')}
      ${month
        ? cell('Sleep', n.sleepDays ? hmText(n.sleepSecs / 60 / n.sleepDays) : '—', n.sleepDays ? `A day, over ${plural(n.sleepDays, 'day')}` : 'Not recorded', 'sleep')
        : cell('Sleep', n.sleeps ? hmText(n.sleepSecs / 60) : '—', n.sleeps ? plural(n.sleeps, 'sleep') : 'Not recorded', 'sleep')}
      ${cell('Diapers', n.diapers, n.diapers ? `${n.wet} wet · ${n.dirty} dirty` : 'None recorded', 'diaper')}
      ${cell('Medicines', n.meds, n.skipped ? `${n.skipped} skipped` : n.meds ? 'Doses given' : 'None recorded')}
      ${cell('Temperature', n.temp != null ? `${n.temp.toFixed(1)} °C` : '—', n.temps > 1 ? `Highest of ${n.temps} readings` : n.temps ? '1 reading' : 'Not recorded')}
      ${cell('Weight', n.weight ? esc(n.weight) : '—', n.weight ? (month ? 'Latest this month' : 'Measured this day') : 'Not recorded')}
    </div><div id="dDetail"></div>`;
  }
  // [title, the daily report's section showing it, table head, table row]
  const DETAIL = {
    breast: ['Breastfeeding', 'Breastfeeding pattern', ['Time', 'Left', 'Right', 'Total'], (e) => [clock(e.at), `${e.left} min`, `${e.right} min`, `${e.left + e.right} min`]],
    bottle: ['Bottle feeding', 'Bottle feeding pattern', ['Time', 'Duration', 'Amount'], (e) => [clock(e.at), e.min ? `${e.min} min` : '—', `${e.ml} mL`]],
    sleep: ['Sleep', 'Sleep pattern', ['Fell asleep', 'Woke up', 'Duration'], (e) => [clock(e.at), clock(e.end), hmText((e.end - e.at) / 6e4)]],
    diaper: ['Diapers', 'Diaper monitoring pattern', ['Time', 'Type'], (e) => [clock(e.at), DIAPER_LABEL[e.type] || e.type]],
  };
  // The monthly view: one table row per day with that kind of entry.
  const dayName = (ms) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const MONTH_TABLE = {
    breast: [['Date', 'Feeds', 'Left', 'Right', 'Total'], (e) => [dayName(e.at), e.n, `${e.left} min`, `${e.right} min`, hmText(e.left + e.right)]],
    bottle: [['Date', 'Feeds', 'Duration', 'Amount'], (e) => [dayName(e.at), e.n, e.min ? `${e.min} min` : '—', `${e.ml} mL`]],
    sleep: [['Date', 'Sleeps', 'Total sleep'], (e) => [dayName(e.at), e.n, hmText(e.secs / 60)]],
    diaper: [['Date', 'Changes', 'Wet', 'Dirty'], (e) => [dayName(e.at), e.n, e.wet, e.dirty]],
  };
  function detailHtml(n) {
    const month = fam.view === 'month';
    const [title] = DETAIL[fam.detail];
    const [headCols, row] = month ? MONTH_TABLE[fam.detail] : DETAIL[fam.detail].slice(2);
    const list = n.lists[fam.detail];
    const [y, m, d] = (month ? `${fam.month}-1` : fam.day).split('-').map(Number);
    const when = month ? monthName(fam.month) : new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    return `<div class="dpanel">
      <div class="cardhead"><h3>${esc(title)} · ${esc(when)}</h3><button class="btn sm ghost" type="button" id="dClose">Close</button></div>
      ${list.length ? `<iframe class="dframe" id="dFrame" title="${esc(title)} chart"></iframe>` : ''}
      <div class="tablewrap"><table><thead><tr>${headCols.map((h) => `<th class="nosort">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${list.length ? list.map((e) => `<tr>${row(e).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
        : `<tr><td class="empty" colspan="${headCols.length}">No ${esc(title.toLowerCase())} recorded ${month ? 'this month' : 'on this day'}.</td></tr>`}</tbody></table></div>
    </div>`;
  }
  // The chosen category's charts, cut from the daily report itself so they look exactly like the PDF.
  function drawDetail(reportHtml) {
    const frame = $('dFrame'); if (!frame || !reportHtml) return;
    const doc = new DOMParser().parseFromString(reportHtml, 'text/html');
    const want = DETAIL[fam.detail][1].toLowerCase();
    const sec = [...doc.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent.toLowerCase().includes(want));
    if (!sec) { frame.replaceWith(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'This chart is not in the report for this day.' })); return; }
    sec.querySelector('h2').remove();
    frame.onload = () => {
      try {
        const d = frame.contentDocument;
        const fit = () => { frame.style.height = `${d.documentElement.scrollHeight}px`; };
        fit(); new ResizeObserver(fit).observe(d.body);
      } catch (_) { /* keeps its CSS height */ }
    };
    frame.srcdoc = `<!doctype html><html><head>${doc.head.innerHTML}<style>body{margin:0 auto;padding:0;max-width:720px}section{margin:0}</style></head><body>${sec.outerHTML}</body></html>`;
  }

  function wireReport(f, baby, records) {
    let current = null; let daySum = null;
    const showDetail = () => {
      const box = $('dDetail'); if (!box) return;
      $('repSum').querySelectorAll('[data-detail]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.detail === fam.detail)));
      box.innerHTML = fam.detail && daySum ? detailHtml(daySum) : '';
      if (fam.detail && daySum) { drawDetail(current?.html); $('dClose').onclick = () => { fam.detail = null; showDetail(); }; }
    };
    $('repSum').onclick = (e) => {
      const b = e.target.closest('[data-detail]'); if (!b) return;
      fam.detail = fam.detail === b.dataset.detail ? null : b.dataset.detail;
      showDetail();
    };
    const build = () => {
      const R = window.CradlewellReport;
      if (!R) return { empty: 'The report code did not load. Refresh the page.' };
      if (fam.view === 'day') {
        if (!fam.day) return { empty: 'Choose a date.' };
        const [y, m, d] = fam.day.split('-').map(Number);
        return R.buildDayReport({ baby, records, day: new Date(y, m - 1, d) });
      }
      const [y, m] = fam.month.split('-').map(Number);
      return R.buildMonthReport({ baby, records, month: new Date(y, m - 1, 15) });
    };
    const render = () => {
      try { current = build(); } catch (err) { current = { empty: `The report could not be built: ${err.message}` }; }
      let sum = ''; daySum = null;
      const R = window.CradlewellReport;
      if (current.html && R?.daySummary) {
        try {
          if (fam.view === 'day') { const [y, m, d] = fam.day.split('-').map(Number); daySum = R.daySummary({ records, day: new Date(y, m - 1, d) }); }
          else { const [y, m] = fam.month.split('-').map(Number); daySum = R.monthTotals({ records, month: new Date(y, m - 1, 15) }); }
          sum = daySumHtml(daySum);
        } catch (_) { daySum = null; /* the report below still shows */ }
      }
      $('repSum').innerHTML = sum;
      showDetail();
      // The full report is not shown on the page (only the tiles and the chosen chart); Download PDF saves all of it.
      $('repPdf').disabled = !current.html;
      $('repWarn').innerHTML = current.html ? '' : `<div class="warnbox" role="status">${icon('i-alert')}<span>${esc(current.empty || 'No data available.')} Choose another ${fam.view === 'day' ? 'date' : 'month'}.</span></div>`;
    };
    $('famReport').querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      if (fam.view === b.dataset.view) return;
      fam.view = b.dataset.view;
      $('famReport').innerHTML = reportCard(f);
      wireReport(f, baby, records);
    }));
    $('repDay')?.addEventListener('change', (e) => { fam.day = e.target.value; render(); });
    $('repMonth')?.addEventListener('change', (e) => { fam.month = e.target.value; render(); });
    $('repPdf').addEventListener('click', () => { if (current?.html) printHtml(current.html, current.name); });
    render();
  }

  function printHtml(html, name) {
    const frame = $('printFrame');
    const titled = html.replace(/<title>[^<]*<\/title>/i, '').replace(/<head>/i, `<head><title>${esc(name)}</title>`);
    frame.onload = () => {
      const w = frame.contentWindow;
      const before = document.title;
      // Chrome and Edge name the saved PDF after the page title.
      document.title = name;
      setTimeout(() => { w.focus(); w.print(); document.title = before; }, 250);
    };
    frame.srcdoc = titled;
  }

  async function markContacted(b, undo) {
    b.disabled = true;
    try {
      if (undo) await call(`/families/${b.dataset.fam}/contacted/${b.dataset.uncontact}`, { method: 'DELETE' });
      else await call(`/families/${b.dataset.contacted}/contacted`, { method: 'POST' });
    } catch (err) { alert(err.message); }
    await load();
  }

  async function deleteFamily(b) {
    const typed = prompt(`Delete ${b.dataset.name} permanently?

The family, every baby and all their records, and the parent's account are deleted for good. Nurses lose access. This can't be undone.

Type DELETE to confirm.`);
    if (typed === null) return;
    if (typed.trim() !== 'DELETE') { alert('Not deleted: you have to type DELETE.'); return; }
    b.disabled = true;
    try {
      await call(`/families/${b.dataset.delfam}/delete`, { method: 'POST', body: { confirm: 'DELETE' } });
      page = fam.from === 'family' ? 'clients' : fam.from;
      await load();
    } catch (err) { alert(err.message); b.disabled = false; }
  }

  // ---------- Loading ----------
  async function load() {
    try {
      const [o, f, l, h, n] = await Promise.all([call('/overview'), call('/families'), call('/log'), call('/health'), call('/nurses')]);
      data.overview = o; data.families = f.families; data.log = l.log; data.healthFlags = healthFlags(h.babies); data.nurses = n.nurses;
      recordsCache.clear();
      bell();
      show(page);
    } catch (err) {
      if (token) $('page').innerHTML = `${head(TITLES[page])}<div class="card"><p class="empty">${esc(err.message)}</p></div>`;
    }
  }

  function start() {
    const me = (() => { try { return JSON.parse(store.get(ME_KEY) || 'null'); } catch (_) { return null; } })();
    const name = me?.name || 'Admin';
    $('meName').textContent = name; $('meEmail').textContent = me?.email || '';
    $('sideMenuName').textContent = name; $('sideMenuEmail').textContent = me?.email || '';
    $('topName').textContent = name.split(' ')[0]; $('sideName').textContent = name;
    $('topAvatar').textContent = initial(name); $('sideAvatar').textContent = initial(name);
    $('today').textContent = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    $('login').hidden = true;
    $('app').hidden = false;
    show(page);
    load();
  }

  if (token) start(); else showLogin('');
}());
