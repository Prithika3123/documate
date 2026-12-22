/* DOCUMATE UI Controller (Netlify static edition powered by DocuEngine) */
'use strict';

const synth = window.speechSynthesis || {
  cancel() {},
  pause() {},
  resume() {},
  paused: false,
  speak() { toast('This browser cannot read aloud. Try Chrome or Edge.'); },
};
const Utter = window.SpeechSynthesisUtterance || function () {};
const $ = (id) => document.getElementById(id);
const CATS = DocuEngine.CAT_LIST;
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

let filter = {};
let activePage = 'docs';
let folders = [];
let docs = [];
let allDocsCount = 0;
let seq = 0;
let timer;
let dueList = [];
let sent = {};
let lines = [];
let currentDeskId = null;
const textCache = {};
const blobUrls = new Set();

try { sent = JSON.parse(localStorage.getItem('documate_sent') || '{}'); } catch (_) {}

/* ---------------- Theme ---------------- */
function applyTheme(dark) {
  document.body.classList.toggle('dark', !!dark);
  try { localStorage.setItem('documate_theme', dark ? 'dark' : 'light'); } catch (_) {}
}
function toggleTheme() {
  applyTheme(!document.body.classList.contains('dark'));
}
applyTheme(localStorage.getItem('documate_theme') === 'dark');

/* ---------------- Mobile Sidebar ---------------- */
function toggleSidebar(open) {
  $('sidebar').classList.toggle('open', open);
  $('backdrop').classList.toggle('open', open);
  $('closeMenuBtn').hidden = !open;
}
$('menuBtn').onclick = () => toggleSidebar(true);
$('closeMenuBtn').onclick = () => toggleSidebar(false);
$('backdrop').onclick = () => toggleSidebar(false);
$('themeBtnMobile').onclick = toggleTheme;

/* ---------------- Toasts & Notifications ---------------- */
function toast(text) {
  let w = $('toasts');
  if (!w) {
    w = document.createElement('div');
    w.id = 'toasts';
    document.body.append(w);
  }
  const d = document.createElement('div');
  d.textContent = '🔔 ' + text;
  d.onclick = () => d.remove();
  w.append(d);
  setTimeout(() => d.remove(), 7000);
}

function notify(text) {
  toast(text);
  if (window.Notification && Notification.permission === 'granted') {
    new Notification('DOCUMATE', { body: text });
  }
}

function statusNote() {
  const txt =
    window.Notification && Notification.permission === 'granted'
      ? 'Browser notifications are on.'
      : 'Alerts show inside the app. Turn on notifications for browser alerts too.';
  document.querySelectorAll('.nstat').forEach((e) => (e.textContent = txt));
}

function testNote() {
  notify('This is a test. Your expiry alerts will look like this.');
}

async function notifyOn() {
  if (window.Notification && (await Notification.requestPermission()) === 'granted') {
    sent = {};
    statusNote();
    load();
    toast('Browser notifications enabled.');
  } else {
    toast('Notifications are blocked or not supported in this browser.');
  }
}

/* ---------------- Modal Helpers ---------------- */
function showModal({ title, bodyHTML, actions = [], narrow = false, className = '' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    if (narrow) dlg.classList.add('narrow');
    if (className) dlg.classList.add(className);
    dlg.innerHTML = `<h3>${esc(title)}</h3><div class="modal-body">${bodyHTML}</div><div class="modal-actions"></div>`;
    const actBox = dlg.querySelector('.modal-actions');
    const closeWith = (val) => {
      dlg.close();
      dlg.remove();
      resolve(val);
    };
    for (const a of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = a.label;
      if (a.className) btn.className = a.className;
      btn.onclick = () => {
        if (a.onClick) {
          const out = a.onClick(dlg, closeWith);
          if (out !== undefined) closeWith(out);
        } else {
          closeWith(a.value);
        }
      };
      actBox.append(btn);
    }
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeWith(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    const firstInput = dlg.querySelector('input,select,textarea');
    if (firstInput) firstInput.focus();
  });
}

function dupAsk(name) {
  return showModal({
    title: '⚠️ Duplicate found',
    className: 'warn',
    bodyHTML: `<p><strong>${esc(name)}</strong> is already in your documents.</p>`,
    actions: [
      { label: 'Cancel', value: false },
      { label: 'Upload anyway', value: true, className: 'primary' },
    ],
  });
}

function confirmBox(title, message, okLabel = 'Confirm', danger = false) {
  return showModal({
    title,
    narrow: true,
    bodyHTML: `<p>${esc(message)}</p>`,
    actions: [
      { label: 'Cancel', value: false },
      { label: okLabel, value: true, className: danger ? 'danger' : 'primary' },
    ],
  });
}

function promptBox(title, label, initial = '', placeholder = '') {
  return showModal({
    title,
    narrow: true,
    bodyHTML: `<div class="field"><label>${esc(label)}</label><input id="mInp" type="text" value="${esc(initial)}" placeholder="${esc(placeholder)}"></div>`,
    actions: [
      { label: 'Cancel', value: null },
      { label: 'Save', className: 'primary', onClick: (dlg) => dlg.querySelector('#mInp').value },
    ],
  });
}

async function openAiSettings() {
  const cur = DocuEngine.getGeminiKey();
  const res = await showModal({
    title: '🔑 Gemini AI Settings',
    narrow: true,
    bodyHTML: `
      <p style="color:var(--soft);font-size:13.5px;margin-top:0">Optional: paste your Google AI Studio Gemini API key to enable full AI summaries and Q&amp;A. It stays only in this browser's local storage.</p>
      <div class="field">
        <label>Gemini API Key</label>
        <input id="gKey" type="password" value="${esc(cur)}" placeholder="AIza...">
      </div>`,
    actions: [
      { label: 'Clear key', className: 'danger', onClick: () => '' },
      { label: 'Cancel', value: null },
      { label: 'Save', className: 'primary', onClick: (dlg) => dlg.querySelector('#gKey').value.trim() },
    ],
  });
  if (res !== null) {
    DocuEngine.setGeminiKey(res);
    toast(res ? 'Gemini API key saved in this browser.' : 'Gemini API key cleared.');
  }
}

/* ---------------- Auth ---------------- */
function showAuth(errMsg = '') {
  $('loginWrap').hidden = false;
  $('app').hidden = true;
  $('mobileBar').hidden = true;
  const err = $('authErr');
  if (errMsg) {
    err.textContent = errMsg;
    err.hidden = false;
  } else {
    err.hidden = true;
  }
}

function showApp() {
  $('loginWrap').hidden = true;
  $('app').hidden = false;
  $('mobileBar').hidden = false;
  $('userEmail').textContent = DocuEngine.getSessionEmail();
}

$('login').onsubmit = async (e) => {
  e.preventDefault();
  const mode = e.submitter ? e.submitter.value : 'login';
  try {
    if (mode === 'register') {
      await DocuEngine.register($('email').value, $('pw').value);
      toast('Account created! Add sample documents or upload your own.');
    } else {
      await DocuEngine.login($('email').value, $('pw').value);
    }
    showApp();
    view({});
  } catch (err) {
    showAuth(err.message);
  }
};

$('demoBtn').onclick = async () => {
  const btn = $('demoBtn');
  btn.disabled = true;
  btn.textContent = 'Preparing demo workspace…';
  try {
    await DocuEngine.enterDemo();
    showApp();
    view({});
    toast('Demo workspace ready with 6 sample PDFs!');
  } catch (err) {
    showAuth(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Try Demo with 6 Sample Documents';
  }
};

function doLogout() {
  stopAudio();
  DocuEngine.logout();
  Object.keys(textCache).forEach((k) => delete textCache[k]);
  showAuth();
}

/* ---------------- Navigation & Filters ---------------- */
function updateNavHighlight(key) {
  document.querySelectorAll('aside .nav-btn').forEach((b) => {
    const active = b.dataset.page === key || b.dataset.nav === key;
    b.classList.toggle('active', active);
  });
}

function page(p) {
  activePage = p;
  [...document.querySelector('main').children].forEach((e) => {
    if (e.id === 'uploadStatus') return;
    e.hidden = !(e.classList.contains(p) || e.classList.contains('top'));
  });
  updateNavHighlight(p === 'docs' ? (filter.fav ? 'fav' : 'all') : p);
  toggleSidebar(false);
}

function clearFilters() {
  filter = {};
  ['q', 'ext', 'category', 'since'].forEach((k) => ($(k).value = ''));
  load();
}

function view(f) {
  filter = Object.assign({}, f);
  ['q', 'ext', 'category', 'since'].forEach((k) => ($(k).value = ''));
  page('docs');
  load();
}

function go(p) {
  filter = {};
  ['q', 'ext', 'category', 'since'].forEach((k) => ($(k).value = ''));
  page(p);
  load().then(() => {
    if (p === 'radar') announce(90);
    if (p === 'reminders') announce(+$('lead').value);
  });
}

function search() {
  filter = {};
  page('search');
  load();
  smart();
}

$('q').oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if ($('q').value.trim()) search();
    else if (activePage === 'search') view({});
  }, 260);
};
$('q').onkeydown = (e) => { if (e.key === 'Enter') search(); };
['ext', 'category', 'since'].forEach((k) => ($(k).onchange = load));

/* ---------------- Radar & Reminders ---------------- */
const daysLeft = (s) =>
  Math.round((new Date(s + 'T00:00') - new Date().setHours(0, 0, 0, 0)) / 864e5);

function radar(list) {
  const items = list
    .map((x) => ({ ...x, days: daysLeft(x.expiry) }))
    .sort((a, b) => a.days - b.days);
  const tone = (n) =>
    n < 0
      ? ['#e5484d', `Expired ${-n} day${-n === 1 ? '' : 's'} ago`]
      : n === 0
      ? ['#e5484d', 'Expires today']
      : n <= 30
      ? ['#f76b15', `${n} day${n === 1 ? '' : 's'} left`]
      : n <= 90
      ? ['#e2a400', `${n} days left`]
      : ['#30a46c', `${n} days left`];

  if (!items.length) {
    $('radar').innerHTML =
      '<div class="empty-state"><h4>No expiry dates detected yet</h4><p>Upload a certificate, ID card, or policy—or click “Expiry date” on any document.</p></div>';
    return;
  }
  const dots = items
    .map((x, i) => {
      const r = 14 + (Math.min(Math.max(x.days, 0), 365) / 365) * 76;
      const a = i * 2.4;
      return `<circle cx="${(100 + r * Math.cos(a)).toFixed(1)}" cy="${(100 + r * Math.sin(a)).toFixed(1)}" r="6" fill="${tone(x.days)[0]}"><title>${esc(x.name)} — ${tone(x.days)[1]}</title></circle>`;
    })
    .join('');

  $('radar').innerHTML = `<div class="radar-wrap">
    <svg viewBox="0 0 200 200" width="220" role="img" aria-label="Expiry radar: dots nearer the centre expire sooner" fill="none" stroke="var(--line)" stroke-width="1.5">
      ${[20, 40, 65, 92].map((r) => `<circle cx="100" cy="100" r="${r}"/>`).join('')}
      <line x1="100" y1="8" x2="100" y2="192" opacity="0.5"/>
      <line x1="8" y1="100" x2="192" y2="100" opacity="0.5"/>
      <g stroke="none">${dots}</g>
    </svg>
    <div style="flex:1;min-width:220px">
      ${items
        .map(
          (x) =>
            `<p style="margin:0 0 12px"><b style="color:${tone(x.days)[0]}">●</b> <strong>${esc(x.name)}</strong><br><small style="color:var(--soft)">${x.expiry} · ${tone(x.days)[1]}</small></p>`
        )
        .join('')}
    </div>
  </div>`;
}

function alertDue() {
  const today = new Date().toDateString();
  dueList.forEach((x) => {
    const k = x.id + ':' + x.expiry;
    if (sent[k] === today) return;
    sent[k] = today;
    const n = daysLeft(x.expiry);
    notify(x.name + (n < 0 ? ' has expired.' : n === 0 ? ' expires today.' : ` expires in ${n} days.`));
  });
  try { localStorage.setItem('documate_sent', JSON.stringify(sent)); } catch (_) {}
}

function announce(days) {
  const l = docs.filter((x) => x.expiry && daysLeft(x.expiry) <= days);
  if (!l.length) return toast(`Nothing expires in the next ${days} days.`);
  l.forEach((x) => {
    const n = daysLeft(x.expiry);
    notify(x.name + (n < 0 ? ' has expired.' : ` expires in ${n} days.`));
  });
}

function remind(list) {
  const lead = +$('lead').value;
  dueList = list
    .filter((x) => daysLeft(x.expiry) <= lead)
    .sort((a, b) => daysLeft(a.expiry) - daysLeft(b.expiry));
  $('due').innerHTML = dueList.length
    ? dueList
        .map((x) => {
          const n = daysLeft(x.expiry);
          const msg = n < 0 ? `expired ${-n} days ago` : n === 0 ? 'expires today' : `expires in ${n} days`;
          return `<div class="doc doc-head"><div>🔔 <strong>${esc(x.name)}</strong><br><small style="color:var(--soft)">${x.expiry} · ${msg}</small></div><button class="btn-sm" onclick="calendar(${x.id})">📅 Add to calendar</button></div>`;
        })
        .join('')
    : '<div class="empty-state"><h4>All clear</h4><p>Nothing is due in this period.</p></div>';
  alertDue();
}

$('lead').onchange = load;

function calendar(id) {
  const x = dueList.find((d) => d.id == id);
  if (!x) return;
  const day = x.expiry.replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const alarm = (n) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Document expiry', `TRIGGER:-P${n}D`, 'END:VALARM'];
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DOCUMATE//EN', 'BEGIN:VEVENT',
    `UID:doc${id}@documate`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`,
    `SUMMARY:Expires: ${x.name.replace(/[,;\\]/g, ' ')}`,
    ...alarm(+$('lead').value), ...alarm(1),
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'reminder.ics';
  a.click();
}

/* ---------------- Main Load ---------------- */
function healthPill(health) {
  const h = String(health || '');
  const cls = h === 'Good' ? 'ok' : h.includes('blurry') ? 'warn' : 'bad';
  return `<span class="pill ${cls}">${esc(h)}</span>`;
}

async function load() {
  if (!DocuEngine.getSessionUid()) {
    showAuth();
    return;
  }
  const params = Object.assign({}, filter);
  ['q', 'ext', 'category', 'since'].forEach((k) => {
    if ($(k).value) params[k] = $(k).value;
  });
  const mine = ++seq;
  let d;
  try {
    d = await DocuEngine.getData(params);
  } catch (e) {
    if (e.status === 401) {
      showAuth();
      return;
    }
    toast(e.message || 'Could not load documents.');
    return;
  }
  if (mine !== seq) return;

  showApp();
  docs = d.docs;
  folders = d.folders;
  allDocsCount = d.total;

  // Stats
  $('stats').innerHTML = Object.entries({
    Documents: d.total,
    Folders: folders.length,
    'Storage used': `${(d.used / 1048576).toFixed(1)} / ${d.quota / 1048576} MB`,
    Favourites: d.favourites,
    Duplicates: d.duplicates,
  })
    .map(([k, v]) => `<div><b>${v}</b>${k}</div>`)
    .join('');

  // Folder tree
  const tree = (parent, depth) =>
    folders
      .filter((f) => f.parent_id == parent)
      .map(
        (f) =>
          `<div style="margin-left:${depth * 12}px"><button class="nav-btn ${filter.folder_id == f.id ? 'active' : ''}" onclick="view({folder_id:${f.id}})">📁 ${esc(f.name)}</button></div>` +
          tree(f.id, depth + 1)
      )
      .join('');
  $('folders').innerHTML =
    (tree(null, 0) || '<small style="color:var(--soft);padding:2px 10px">No folders yet</small>') +
    (filter.folder_id
      ? `<div class="folder-tools">
          <button class="btn-sm" onclick="newFolder(${filter.folder_id})">+ Sub</button>
          <button class="btn-sm" onclick="editFolder()">Rename</button>
          <button class="btn-sm danger" onclick="delFolder()">Delete</button>
        </div>`
      : '');

  // Radar & Reminders
  radar(d.expiring);
  remind(d.expiring);
  statusNote();

  // Assistant dropdown
  const keepWho = $('who').value;
  $('who').innerHTML =
    '<option value="">All documents</option>' +
    docs.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  $('who').value = keepWho;

  // Classification groups
  $('groups').innerHTML = CATS.map((c) => {
    const g = docs.filter((x) => x.category === c);
    return `<div class="doc"><strong>${c} (${g.length})</strong>${
      g.length
        ? `<div class="doc-meta" style="margin-bottom:0">${g.map((x) => esc(x.name)).join(' · ')}</div>`
        : '<div class="doc-meta" style="margin-bottom:0">No files in this category yet.</div>'
    }</div>`;
  }).join('');

  // Duplicates
  $('dups').innerHTML =
    (d.dupes || [])
      .map(
        (g) =>
          `<div class="doc"><strong>Same content — ${g.length} copies</strong>${g
            .map(
              (x) =>
                `<div class="doc-head" style="margin-top:8px"><span>${esc(x.name)} <small style="color:var(--soft)">· ${x.created.slice(0, 10)}</small></span><button class="btn-sm danger" onclick="delDoc(${x.id})">Delete</button></div>`
            )
            .join('')}</div>`
      )
      .join('') ||
    '<div class="empty-state"><h4>No duplicates found</h4><p>You will be warned automatically if you upload the same file twice.</p></div>';

  // Reading Desk shelf
  $('pdfs').innerHTML =
    '<strong style="display:block;padding:4px 6px">Your shelf</strong>' +
    (docs
      .map(
        (x) =>
          `<button class="book ${currentDeskId === x.id ? 'selected' : ''}" data-doc="${x.id}" onclick="summarise(${x.id})">${esc(x.name.replace(/\.\w+$/, '').replace(/[-_]/g, ' '))}<small>${x.ext.toUpperCase()} · ${x.category}</small></button>`
      )
      .join('') || '<p style="color:var(--soft);font-size:13.5px;padding:0 6px">No files yet.</p>');

  // Document list
  $('list').innerHTML =
    (docs.length
      ? `<div class="page-head"><h3>Documents (${docs.length})</h3><small style="color:var(--soft)">Newest first</small></div>`
      : '<div class="empty-state"><h4>No documents found</h4><p>Upload a file, load the 6 sample documents, or clear your filters.</p><button class="primary" style="margin-top:8px" onclick="handleLoadSamples()">+ Add sample documents</button></div>') +
    docs
      .map((x) => {
        const tagList = x.tags ? `Tags: ${esc(x.tags)}` : '';
        const rel = x.related && x.related.length ? ` · Related: ${esc(x.related.join(', '))}` : '';
        const snip = x.snippet ? `<br><span style="color:var(--blue)">Match:</span> ${esc(x.snippet)}` : '';
        return `<div class="doc">
          <div class="doc-head">
            <div class="doc-title">
              <span>${esc(x.name)}</span>
              <span class="pill cat">${esc(x.category)}</span>
              ${healthPill(x.health)}
              ${x.expiry ? `<span class="pill warn">Exp: ${esc(x.expiry)}</span>` : ''}
            </div>
            <button class="btn-sm ghost" onclick="fav(${x.id})" title="Toggle favourite">${x.favourite ? '⭐' : '☆'}</button>
          </div>
          <div class="doc-meta">${x.ext.toUpperCase()} · ${(x.size / 1024).toFixed(1)} KB · ${x.created.slice(0, 10)}${tagList ? ' · ' + tagList : ''}${rel}${snip}</div>
          <div class="doc-actions">
            <button class="btn-sm" onclick="previewDoc(${x.id})">Preview</button>
            <button class="btn-sm" onclick="downloadDoc(${x.id})">Download</button>
            <button class="btn-sm" onclick="readDocs(${x.id})">Read</button>
            <button class="btn-sm" onclick="setExpiry(${x.id})">Expiry date</button>
            <button class="btn-sm" onclick="renameDoc(${x.id})">Rename</button>
            <button class="btn-sm" onclick="askGemini(${x.id},'')">Summarize</button>
            <button class="btn-sm" onclick="askGemini(${x.id})">Ask AI</button>
            <select aria-label="Category" onchange="patchDoc(${x.id},{category:this.value})">${CATS.map((c) => `<option ${c === x.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
            <select aria-label="Folder" onchange="patchDoc(${x.id},{folder_id:this.value?+this.value:null})"><option value="">No folder</option>${folders.map((f) => `<option value="${f.id}" ${f.id == x.folder_id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
            <button class="btn-sm danger" onclick="delDoc(${x.id})">Delete</button>
          </div>
        </div>`;
      })
      .join('');

  // Charts
  $('charts').innerHTML = d.total
    ? [
        ['File types', d.types],
        ['Categories', d.categories],
        ['Monthly uploads', d.months],
      ]
        .map(
          ([title, obj]) =>
            `<div class="chart-card"><h3>${title}</h3>${Object.entries(obj)
              .sort()
              .map(
                ([k, v]) =>
                  `<div class="bar-row"><div class="bar-label"><span>${esc(k)}</span><strong>${v}</strong></div><div class="bar-track"><div class="bar" style="width:${(v / d.total) * 100}%"></div></div></div>`
              )
              .join('')}</div>`
        )
        .join('')
    : '';
}

/* ---------------- Uploads & Samples ---------------- */
function setStatusBanner(msg) {
  const b = $('uploadStatus');
  if (!msg) {
    b.hidden = true;
    b.textContent = '';
  } else {
    b.textContent = msg;
    b.hidden = false;
  }
}

async function handleLoadSamples() {
  setStatusBanner('Loading 6 sample PDF documents…');
  try {
    const r = await DocuEngine.loadSamples();
    if (r.added) toast(`Added ${r.added} sample documents!`);
    else if (r.failed) toast(`Could not load ${r.failed} sample document(s).`);
    else toast('Sample documents are already loaded.');
    view({});
  } catch (err) {
    toast('Failed to load samples: ' + err.message);
  } finally {
    setStatusBanner('');
  }
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const file of files) {
    setStatusBanner(`Processing ${file.name}…`);
    try {
      const r = await DocuEngine.uploadFile(file, filter.folder_id || null, false, setStatusBanner);
      if (r.added) toast(`Added ${r.added} files from ${file.name}.`);
      else toast(`Uploaded ${file.name}.`);
      if (!$('pdfs').closest('.reader').hidden && r.id) await summarise(r.id);
    } catch (err) {
      if (err.status === 409) {
        if (await dupAsk(file.name)) {
          try {
            await DocuEngine.uploadFile(file, filter.folder_id || null, true, setStatusBanner);
            toast(`Uploaded duplicate copy of ${file.name}.`);
          } catch (e2) {
            toast(`${file.name}: ${e2.message}`);
          }
        }
      } else {
        toast(`${file.name}: ${err.message}`);
      }
    }
  }
  setStatusBanner('');
  $('pick').value = '';
  load();
}

$('pick').onchange = (e) => uploadFiles(e.target.files);
const drop = $('drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); uploadFiles(e.dataTransfer.files); };

/* ---------------- Document Actions ---------------- */
async function patchDoc(id, updates) {
  try {
    await DocuEngine.patchDoc(id, updates);
    delete textCache[id];
    load();
  } catch (err) {
    toast(err.message);
  }
}

const fav = (id) => patchDoc(id, { favourite: docs.find((d) => d.id == id)?.favourite ? 0 : 1 });

async function renameDoc(id) {
  const cur = docs.find((d) => d.id == id)?.name || '';
  const next = await promptBox('Rename document', 'New filename', cur);
  if (next && next.trim()) patchDoc(id, { name: next.trim() });
}

async function setExpiry(id) {
  const cur = docs.find((d) => d.id == id)?.expiry || '';
  const v = await promptBox('Set expiry date', 'Date (YYYY-MM-DD). Leave empty to remove.', cur, '2027-01-31');
  if (v !== null) patchDoc(id, { expiry: v.trim() || null });
}

async function delDoc(id) {
  if (await confirmBox('Delete document', 'Delete this document permanently?', 'Delete', true)) {
    await DocuEngine.deleteDoc(id);
    delete textCache[id];
    if (currentDeskId === id) closeDesk();
    toast('Document deleted.');
    load();
  }
}

async function previewDoc(id) {
  try {
    const { blob, name, ext } = await DocuEngine.getDocBlob(id);
    if (ext === 'doc' || ext === 'docx') {
      downloadDoc(id);
      toast('Word files download directly—use “Read” to inspect extracted text.');
      return;
    }
    const url = URL.createObjectURL(blob);
    blobUrls.add(url);
    const w = window.open(url, '_blank', 'noopener');
    if (!w) {
      await showModal({
        title: `Preview: ${name}`,
        bodyHTML: ext.match(/jpg|jpeg|png/)
          ? `<img src="${url}" style="max-width:100%;border-radius:10px">`
          : `<iframe src="${url}" style="width:100%;height:65vh;border:1px solid var(--line);border-radius:10px"></iframe>`,
        actions: [{ label: 'Close', value: true, className: 'primary' }],
      });
    }
  } catch (err) {
    toast(err.message);
  }
}

async function downloadDoc(id) {
  try {
    const { blob, name } = await DocuEngine.getDocBlob(id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  } catch (err) {
    toast(err.message);
  }
}

async function askGemini(id, presetQ) {
  let q = presetQ;
  if (q === undefined) {
    q = await promptBox('Ask AI about this document', 'Your question', '', 'e.g. What are the key dates?');
    if (!q) return;
  }
  if (!DocuEngine.getGeminiKey()) {
    await openAiSettings();
    if (!DocuEngine.getGeminiKey()) return;
  }
  if (!(await confirmBox('Send to Google Gemini', 'This document text will be sent to Google Gemini using your saved API key. Continue?', 'Send'))) {
    return;
  }
  setStatusBanner('Asking Gemini…');
  try {
    const res = await DocuEngine.askGemini(id, q);
    await showModal({
      title: '✨ Gemini Answer',
      bodyHTML: `<div class="pre-text">${esc(res.answer)}</div>`,
      actions: [{ label: 'Close', value: true, className: 'primary' }],
    });
  } catch (err) {
    toast(err.message);
  } finally {
    setStatusBanner('');
  }
}

/* ---------------- Folders ---------------- */
async function newFolder(parent = null) {
  const name = await promptBox(parent ? 'New subfolder' : 'New folder', 'Folder name', '', 'e.g. College');
  if (name && name.trim()) {
    try {
      await DocuEngine.createFolder(name.trim(), parent);
      load();
    } catch (err) { toast(err.message); }
  }
}

async function editFolder() {
  const cur = folders.find((f) => f.id == filter.folder_id)?.name || '';
  const name = await promptBox('Rename folder', 'New folder name', cur);
  if (name && name.trim()) {
    try {
      await DocuEngine.renameFolder(filter.folder_id, name.trim());
      load();
    } catch (err) { toast(err.message); }
  }
}

async function delFolder() {
  try {
    await DocuEngine.deleteFolder(filter.folder_id);
    view({});
  } catch (err) {
    toast(err.message);
  }
}

/* ---------------- Voice Input ---------------- */
function voice(target, run, btn) {
  const S = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!S) return toast('Voice search needs Chrome or Edge.');
  const r = new S();
  r.lang = 'en-IN';
  r.onresult = (e) => { $(target).value = e.results[0][0].transcript; run(); };
  r.onerror = () => { btn.classList.remove('on'); toast('Could not hear voice input.'); };
  r.onend = () => btn.classList.remove('on');
  btn.classList.add('on');
  r.start();
}

/* ---------------- Read Docs Dialog ---------------- */
async function readDocs(id) {
  const r = await DocuEngine.readDocs(id);
  const box = document.createElement('dialog');
  box.innerHTML =
    `<div class="acts" style="justify-content:center;border-bottom:1px solid var(--line);margin-bottom:14px">
      <button class="orb" data-a="say" data-label="Listen" aria-label="Read aloud">▶</button>
      <button class="orb" data-a="stop" data-label="Stop" aria-label="Stop">⏹</button>
      <button class="orb x" data-a="close" data-label="Close" aria-label="Close">✕</button>
    </div>` +
    (r.docs
      .map(
        (d) =>
          `<h3 style="margin-bottom:2px">${esc(d.name)}</h3><small style="color:var(--soft)">${d.words} words</small><p><strong>Key lines</strong></p><ul>${d.points.map((p) => `<li>${esc(p)}</li>`).join('') || '<li>No readable text.</li>'}</ul>${id ? `<p><strong>Full text</strong></p><div class="pre-text">${esc(d.text)}</div>` : ''}`
      )
      .join('') || '<p>No files uploaded yet.</p>');

  const close = () => { synth.cancel(); box.remove(); };
  box.onclick = (e) => {
    const a = e.target.dataset.a;
    if (a === 'close') close();
    if (a === 'stop') synth.cancel();
    if (a === 'say') {
      synth.cancel();
      const t = r.docs.map((d) => `${d.name}. ${id ? d.text : d.points.join('. ')}`).join('. ');
      (t.match(/[\s\S]{1,200}(\s|$)|[\s\S]{1,200}/g) || []).forEach((c) => {
        const u = new Utter(c);
        u.lang = /[\u0B80-\u0BFF]/.test(c) ? 'ta-IN' : 'en-IN';
        synth.speak(u);
      });
    }
  };
  box.oncancel = close;
  document.body.append(box);
  box.showModal();
}

/* ---------------- Instant Local Q&A ---------------- */
const norm = (t) =>
  t
    .toLowerCase()
    .replace(/mark\s*sheet/g, 'marksheet')
    .replace(/\b2nd\b/g, 'second')
    .replace(/\b1st\b/g, 'first')
    .replace(/\b3rd\b/g, 'third')
    .replace(/\bsem\b/g, 'semester');
const toks = (t) => norm(t).match(/[a-z0-9\u0B80-\u0BFF]{2,}/g) || [];
const FIELDS = [
  'cgpa', 'sgpa', 'registration number', 'register number', 'policy number',
  'receipt number', 'roll number', 'amount', 'valid', 'grade', 'name', 'date',
];

async function answer(question, id) {
  const all = (await DocuEngine.getData()).docs.filter((d) => !id || d.id == id);
  const read = await Promise.all(
    all.map(async (d) => ({
      ...d,
      text: (textCache[d.id] ??= (await DocuEngine.readDocs(d.id)).docs[0].text),
    }))
  );
  const qw = toks(question).filter(
    (w) => !['my', 'me', 'the', 'is', 'in', 'what', 'of', 'about', 'tell', 'show'].includes(w)
  );
  const score = (d) => {
    const n = toks(d.name);
    const b = toks(`${d.category} ${d.text}`);
    return qw.reduce((t, w) => t + (n.includes(w) ? 3 : b.includes(w) ? 1 : 0), 0);
  };
  const best = read.map((d) => [score(d), d]).sort((a, b) => b[0] - a[0])[0];
  if (!best || !(best[0] || id)) {
    return {
      html: '<p>No matching document found. Try adding the sample documents or asking "What is my CGPA in marksheet?"</p>',
      say: 'No matching document.',
    };
  }
  const d = best[1];
  const title = d.name.replace(/\.\w+$/, '').replace(/[-_]/g, ' ');
  const ls = d.text.split(/\n+/).map((l) => l.trim()).filter((l) => l && l !== 'SAMPLE DOCUMENT');
  const f = FIELDS.find((fld) => norm(question).includes(fld));
  let head = 'Summary of your ' + title;
  if (f) {
    const m = d.text.match(
      new RegExp(f + '[^\\n:]{0,12}?(?:\\s*[:\\-]\\s*|\\s+is\\s+|\\s+)([\\w./-]*\\d[\\w./-]*)', 'i')
    );
    const v = m ? m[1].replace(/\.$/, '') : ls.find((l) => l.toLowerCase().includes(f));
    head = v
      ? `Your ${f.toUpperCase()} is ${v.replace(new RegExp('^' + f + '\\s*:?\\s*', 'i'), '')}`
      : `I could not find ${f} in ${title}`;
  }
  const short = (ls.length > 2 ? ls.slice(1, 4) : ls).join(' ');
  return {
    say: `${head}. ${short}`,
    html: `<p class="big">${esc(head)}</p><p>${esc(short || 'No readable text.')}</p><p><small style="color:var(--soft)">From ${esc(d.name)}</small></p><details><summary style="cursor:pointer;color:var(--blue)">Show all details</summary><ul>${ls.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>`,
  };
}

function card(question, a) {
  const e = document.createElement('div');
  e.className = 'ans';
  e.innerHTML = `<small style="color:var(--soft)">${esc(question)}</small>${a.html}<div class="acts"><button class="orb" data-label="Listen">▶</button><button class="orb" data-label="Stop">⏹</button><button class="orb x" data-label="Close">✕</button></div>`;
  const [play, stop, close] = e.querySelectorAll('.orb');
  play.onclick = () => {
    synth.cancel();
    const u = new Utter(a.say);
    u.lang = 'en-IN';
    u.onend = () => play.classList.remove('on');
    play.classList.add('on');
    synth.speak(u);
  };
  stop.onclick = () => { synth.cancel(); play.classList.remove('on'); };
  close.onclick = () => { synth.cancel(); e.remove(); };
  return e;
}

async function askAll() {
  const question = $('ques').value.trim();
  if (!question) return;
  $('ques').value = '';
  $('chat').prepend(card(question, await answer(question, +$('who').value)));
}
$('ques').onkeydown = (e) => { if (e.key === 'Enter') askAll(); };

let asked = 0;
async function smart() {
  const question = $('q').value.trim();
  const mine = ++asked;
  $('found').innerHTML = '';
  if (question.length < 4) return;
  const a = await answer(question);
  if (mine === asked) $('found').replaceChildren(card(question, a));
}

function tryAsk(t) {
  $('q').value = t;
  search();
}

/* ---------------- Reading Desk ---------------- */
const EASY = {
  utilize: 'use', utilise: 'use', commence: 'start', terminate: 'end',
  purchase: 'buy', obtain: 'get', require: 'need', requires: 'needs',
  assist: 'help', prior: 'before', hence: 'so', therefore: 'so',
  approximately: 'about', sufficient: 'enough', demonstrate: 'show',
  additional: 'more', methodology: 'method', objective: 'goal', abstract: 'overview',
};
const easy = (t) =>
  t.replace(/[A-Za-z]+/g, (w) => {
    const n = EASY[w.toLowerCase()];
    return n ? (w[0] === w[0].toUpperCase() ? n[0].toUpperCase() + n.slice(1) : n) : w;
  });

function stopAudio() {
  synth.cancel();
  document.querySelectorAll('.now').forEach((e) => e.classList.remove('now'));
}

function playAudio() {
  stopAudio();
  const rate = +($('rate')?.value || 1);
  lines.forEach((t, i) => {
    const u = new Utter(t);
    u.lang = 'en-IN';
    u.rate = rate;
    u.onstart = () => $('s' + i)?.classList.add('now');
    u.onend = () => $('s' + i)?.classList.remove('now');
    synth.speak(u);
  });
}

function closeDesk() {
  stopAudio();
  currentDeskId = null;
  $('summary').innerHTML = '<p class="paper">Choose a document from your shelf to start.</p>';
  document.querySelectorAll('.book').forEach((e) => e.classList.remove('selected'));
}

async function summarise(id) {
  stopAudio();
  currentDeskId = id;
  $('summary').innerHTML = '<p class="paper">Opening document…</p>';
  $('summary').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  const d = (await DocuEngine.readDocs(id)).docs[0];
  const cat = (docs.find((x) => x.id == id) || {}).category;
  const all = String(d.text || '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.split(/\s+/).length > 2 && l !== 'SAMPLE DOCUMENT');

  document.querySelectorAll('.book').forEach((e) =>
    e.classList.toggle('selected', Number(e.dataset.doc) === id)
  );

  if (!all.length) {
    $('summary').innerHTML =
      '<p class="paper">I could not read any text in this file. It may be password protected, damaged, or an unclear scan.</p>';
    return;
  }

  const freq = {};
  (all.join(' ').toLowerCase().match(/[a-z]{4,}/g) || []).forEach((w) => (freq[w] = (freq[w] || 0) + 1));
  const score = (l) => {
    const w = l.toLowerCase().match(/[a-z]{4,}/g) || [];
    return w.reduce((n, x) => n + (freq[x] || 0), 0) / (w.length + 3);
  };
  const ABOUT = {
    Education: 'your studies, such as marks or results',
    Finance: 'money, such as a payment or a bill',
    Certificates: 'something you have completed or achieved',
    Projects: 'a project: what it does and how it works',
    Personal: 'your personal details or cover',
  };
  const clean = (l) => easy(l).replace(/^(abstract|overview|objective|goal|conclusion|methodology|method)\s*:\s*/i, '');
  const isFact = (l) => /\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}|number|amount|rs |valid|expir|grade|gpa/i.test(l);
  const facts = all.filter(isFact).slice(0, 3).map(clean);
  const rest = all.slice(1).filter((l) => !isFact(l));
  const top = [...rest].sort((a, b) => score(b) - score(a)).slice(0, 3);
  const joins = ['First, ', 'Next, ', 'Also, '];
  const points = rest.filter((l) => top.includes(l)).map((l, i) => joins[i] + clean(l));
  const about = `This document is called "${all[0].replace(/\.$/, '')}". It is about ${ABOUT[cat] || 'the topic below'}.`;
  lines = [about, 'Here is what it says, in short.', ...points];
  if (facts.length) lines.push('Please remember these details.', ...facts);

  const span = (t, i) => `<span id="s${i}">${esc(t)}</span>`;
  let i = 0;
  const head = span(lines[i], i++);
  const h1 = span(lines[i], i++);
  const listHTML = points.map((t) => `<li>${span(t, i++)}</li>`).join('');
  const h2 = facts.length ? span(lines[i], i++) : '';
  const fl = facts.map((t) => `<li>${span(t, i++)}</li>`).join('');

  $('summary').innerHTML = `
    <div class="player">
      <button class="orb" onclick="playAudio()" data-label="Read aloud" aria-label="Read aloud">▶</button>
      <button class="orb" onclick="synth.paused?synth.resume():synth.pause()" data-label="Pause" aria-label="Pause or resume">⏯</button>
      <button class="orb" onclick="stopAudio()" data-label="Stop" aria-label="Stop">⏹</button>
      <button class="orb x" onclick="closeDesk()" data-label="Close" aria-label="Close">✕</button>
      <label style="font-size:13.5px;display:inline-flex;align-items:center;gap:6px">Speed
        <select id="rate"><option value="0.8">Slow</option><option value="1" selected>Normal</option><option value="1.25">Fast</option></select>
      </label>
    </div>
    <article class="paper">
      <h2>${esc(d.name)}</h2>
      <p>${head}</p>
      <h3>${h1}</h3>
      <ul>${listHTML}</ul>
      ${facts.length ? `<h3>${h2}</h3><ul>${fl}</ul>` : ''}
      <div class="row" style="margin-top:18px;margin-bottom:0">
        <button onclick="readDocs(${id})">Read the full text</button>
        <button onclick="askGemini(${id},'Explain this whole document in very simple English with short points')">Explain with Gemini AI</button>
        <button onclick="downloadDoc(${id})">Download file</button>
      </div>
    </article>`;
}

/* ---------------- Boot ---------------- */
CATS.forEach((c) => $('category').add(new Option(c, c)));
['pdf', 'docx', 'doc', 'txt', 'jpg', 'jpeg', 'png'].forEach((c) => $('ext').add(new Option(c.toUpperCase(), c)));
load();
setInterval(() => { if (!$('app').hidden) load(); }, 3600000);
