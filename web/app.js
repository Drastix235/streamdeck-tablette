'use strict';
/* Stream Deck tablette — interface. Servie par le PC, affichée dans l'appli Android ou un navigateur. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const IS_APP = !!window.AndroidDeck;
const store = {
  get(k, d) { try { const v = localStorage.getItem('deck.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('deck.' + k, JSON.stringify(v)); } catch { } },
};

/* Langue : français si l'appareil est en français, anglais sinon. L(français, anglais) choisit le texte. */
const EN = !/^fr/i.test(navigator.language || 'en');
const L = (fr, en) => EN ? en : fr;
const LOCALE = !EN ? 'fr-FR' : /^en/i.test(navigator.language) ? navigator.language : 'en-US';

/* ---------- textes fixes de index.html (écrits en français) ---------- */
const STATIC_EN = {
  "Réseau": "Network",
  "Modifier les touches": "Edit keys",
  "Réglages": "Settings",
  "Connexion au PC…": "Connecting to PC…",
  "Vérifie le câble USB ou le Wi-Fi, et que le serveur Stream Deck tourne sur le PC.": "Check the USB cable or Wi-Fi, and that the Stream Deck server is running on the PC."
};
/** Traduit les textes et attributs d'une page écrite en français. */
function translateStatic(dict) {
  document.documentElement.lang = 'en';
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const en = dict[n.data.trim().replace(/\s+/g, ' ')];
    if (en) n.data = n.data.replace(/\S[\s\S]*\S|\S/, () => en);
  }
  for (const a of ['placeholder', 'title', 'aria-label']) document.querySelectorAll(`[${a}]`).forEach(e => { const en = dict[e.getAttribute(a)]; if (en) e.setAttribute(a, en); });
}
if (EN) translateStatic(STATIC_EN);
/** Messages du serveur (écrits en français dans server/). */
const SERVER_EN = {
  "adb introuvable": "adb not found",
  "aucune tablette": "no tablet",
  "non appairé": "not paired",
  "pas de pochette": "no cover",
  "Aucun code actif : affiche-en un dans les réglages sur le PC": "No active code: show one in the settings on the PC",
  "Code incorrect": "Wrong code",
  "configuration invalide": "invalid configuration",
  "Action système inconnue": "Unknown system action",
  "scrcpy introuvable": "scrcpy not found",
  "Tablette non branchée en USB": "Tablet not connected over USB",
  "Reconnexion du son…": "Reconnecting audio…",
  "Touche inconnue : ": "Unknown key: ",
  "Type d'action inconnu : ": "Unknown action type: ",
  "Impossible d'ouvrir « ": "Couldn't open “",
  " » (code ": "” (code ",
  "Élément introuvable : ": "Item not found: ",
  "GetImage a échoué": "GetImage failed",
  "erreur : ": "error: ",
  "inconnu": "unknown"
};
const srv = msg => EN && msg ? Object.entries(SERVER_EN).reduce((m, [fr, en]) => m.replace(fr, en), String(msg)) : msg;

let cfg = null;
let cfgStamp = null;
let pageIdx = 0;
const pageStack = [];
let editing = false;
let stats = {};
const hist = { cpu: [], gpu: [], ram: [], down: [], up: [] };
const HIST_N = 60;

const COLORS = ['#1e293b', '#334155', '#111827', '#7c3aed', '#4338ca', '#1d4ed8', '#0e7490', '#0f766e', '#15803d', '#4d7c0f',
  '#a16207', '#c2410c', '#b91c1c', '#be123c', '#9d174d', '#86198f'];
const ACCENTS = ['#8b7bff', '#22d3ee', '#34d399', '#a3e635', '#fbbf24', '#fb923c', '#f43f5e', '#ec4899', '#60a5fa'];

const ACTION_TYPES = [
  { t: 'hotkey', name: L('Raccourci', "Shortcut"), icon: 'keyboard' },
  { t: 'launch', name: L('Appli / jeu', "App / game"), icon: 'window' },
  { t: 'url', name: L('Site web', "Website"), icon: 'globe' },
  { t: 'text', name: L('Texte', "Text"), icon: 'text' },
  { t: 'media', name: L('Média', "Media"), icon: 'music' },
  { t: 'volume', name: 'Volume', icon: 'vol-up' },
  { t: 'mic', name: L('Micro', "Mic"), icon: 'mic' },
  { t: 'tabaudio', name: L('Son tablette', "Tablet audio"), icon: 'headphones' },
  { t: 'system', name: L('Système', "System"), icon: 'power' },
  { t: 'command', name: L('Commande', "Command"), icon: 'terminal' },
  { t: 'page', name: L('Dossier', "Folder"), icon: 'folder' },
  { t: 'back', name: L('Retour', "Back"), icon: 'back' },
  { t: 'widget', name: 'Widget', icon: 'activity' },
];
const MEDIA = [['playpause', L('Lecture / pause', "Play / pause"), 'playpause'], ['next', L('Suivant', "Next"), 'next'], ['prev', L('Précédent', "Previous"), 'prev'],
  ['stop', 'Stop', 'stop'], ['volup', 'Volume +', 'vol-up'], ['voldown', 'Volume −', 'vol-down'], ['mute', L('Muet', "Mute"), 'mute']];
const SYSTEM = [['lock', L('Verrouiller', "Lock"), 'lock'], ['sleep', L('Mettre en veille', "Sleep"), 'moon'], ['screen_off', L("Éteindre l'écran", "Turn off screen"), 'eye-off'],
  ['taskmgr', L('Gestionnaire des tâches', "Task Manager"), 'activity'], ['settings', L('Paramètres Windows', "Windows settings"), 'gear'], ['explorer', L('Explorateur', "File Explorer"), 'folder'],
  ['calc', L('Calculatrice', "Calculator"), 'grid'], ['empty_bin', L('Vider la corbeille', "Empty Recycle Bin"), 'trash']];
const WIDGETS = [['media', L('Lecture en cours', "Now playing")], ['cpu', 'CPU %'], ['gpu', 'GPU %'], ['ram', 'RAM %'], ['vram', 'VRAM %'], ['gputemp', L('Temp. GPU', "GPU temp.")], ['clock', L('Horloge', "Clock")], ['volume', L('Volume (glisser)', "Volume (drag)")]];
const TOGGLE_SOURCES = [['manual', L('À chaque appui', "On each tap")], ['muted', L('Son du PC coupé', "PC sound muted")], ['mic', L('Micro Windows coupé', "Windows mic muted")], ['tabaudio', L('Son de la tablette sur le PC', "Tablet audio on the PC")]];
const IS_USB = ['127.0.0.1', 'localhost'].includes(location.hostname);
let toggles = {};
let clockOffset = 0;
const HOTKEY_PRESETS = [['ctrl+c', L('Copier', "Copy")], ['ctrl+v', L('Coller', "Paste")], ['ctrl+z', L('Annuler', 'Undo')], ['win+shift+s', 'Capture'], ['alt+tab', 'Alt+Tab'],
  ['win+d', L('Bureau', "Desktop")], ['ctrl+shift+esc', L('Gest. tâches', "Task Mgr")], ['alt+f4', L('Fermer appli', "Close app")], ['win+g', 'Xbox Game Bar'], ['alt+z', 'GeForce overlay'],
  ['alt+f9', L('Enregistrer (NVIDIA)', "Record (NVIDIA)")], ['alt+f10', L('Replay instantané', "Instant replay")], ['ctrl+shift+m', L('Muet Discord', "Discord mute")], ['ctrl+shift+d', L('Sourdine Discord', "Discord deafen")]];

/* ================================================================== API */
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(srv(j.error) || ('HTTP ' + r.status));
  return j;
}
let saveTimer = null;
function saveConfig() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('/api/config', cfg).catch(e => toast(L('Sauvegarde impossible : ', "Couldn't save: ") + e.message, true)), 250);
}
async function loadConfig() {
  cfg = await api('/api/config');
  cfg.settings = Object.assign({ cols: 6, rows: 3, showStats: true, accent: '#8b7bff', labels: true, haptics: true, wallpaper: 'aurora', wifi: true }, cfg.settings || {});
  if (!cfg.pages || !cfg.pages.length) cfg.pages = [{ id: uid(), name: L('Accueil', "Home"), buttons: [] }];
  // identifiant stable par touche (sert à mémoriser l'état des touches à deux états)
  let added = false;
  cfg.pages.forEach(p => p.buttons.forEach(b => { if (b && !b.id) { b.id = uid(); added = true; } }));
  if (added && cfg.pages.some(p => p.buttons.some(b => b?.toggle?.source === 'manual'))) saveConfig();
  pageIdx = clamp(store.get('page', 0), 0, cfg.pages.length - 1);
  applySettings();
  render();
}
const uid = () => Math.random().toString(36).slice(2, 9);

/* ================================================================== retour haptique / toast */
function haptic(ms = 14) {
  if (!cfg?.settings.haptics) return;
  try { if (IS_APP) window.AndroidDeck.vibrate(ms); else navigator.vibrate && navigator.vibrate(ms); } catch { }
}
let toastT;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ================================================================== rendu */
function applySettings() {
  const s = cfg.settings;
  document.documentElement.style.setProperty('--accent', s.accent);
  document.body.classList.toggle('no-stats', !s.showStats);
  document.body.classList.toggle('no-labels', !s.labels);
  document.body.classList.toggle('wall-none', s.wallpaper === 'none');
}

function page() { return cfg.pages[pageIdx]; }
function cellCount() { return cfg.settings.cols * cfg.settings.rows; }

function render() {
  const grid = $('#grid');
  const { cols, rows } = cfg.settings;
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  const btns = page().buttons;
  let html = '';
  for (let i = 0; i < cellCount(); i++) {
    const b = btns[i];
    const span = spanOf(b, i);
    html += keyHtml(b, i, span);
    if (span === 2) i++; // la case suivante est recouverte par la touche large
  }
  grid.innerHTML = html;
  renderTabs();
  updateWidgets();
}

function iconHtml(b) {
  const ic = b.icon || {};
  if (ic.type === 'svg') return `<div class="k-ico">${iconSvg(ic.value)}</div>`;
  if (ic.type === 'emoji') return `<div class="k-ico"><span class="emoji">${esc(ic.value)}</span></div>`;
  if (ic.type === 'img' && ic.value) return `<div class="k-ico${ic.full ? ' full' : ''}"><img src="${esc(ic.value)}" alt=""></div>`;
  if (ic.type === 'app' && b.action?.target) return `<div class="k-ico"><img src="/api/icon?size=128&target=${encodeURIComponent(b.action.target)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{innerHTML:iconSvg('window')}))"></div>`;
  return '';
}

function spanOf(b, i) {
  if (!b || b.span !== 2 || i < 0) return b && b.span === 2 && i < 0 ? 2 : 1;
  return (i % cfg.settings.cols) < cfg.settings.cols - 1 && i + 1 < cellCount() ? 2 : 1;
}

/* ---------- touches à deux états */
function toggleOn(b) {
  const t = b?.toggle;
  if (!t) return false;
  if (t.source === 'muted') return !!stats.volume?.muted;
  if (t.source === 'mic') return !!stats.mic?.muted;
  if (t.source === 'tabaudio') return !!stats.tabaudio?.on;
  return !!toggles[b.id];
}
function shown(b) {
  if (!toggleOn(b)) return b;
  const t = b.toggle;
  return Object.assign({}, b, { label: t.label ?? b.label, icon: t.icon || b.icon, color: t.color || b.color });
}

function keyHtml(b, i, span = 1) {
  if (!b) return `<button class="key empty" data-i="${i}">${editing ? iconSvg('plus') : ''}</button>`;
  const on = toggleOn(b);
  const v = shown(b);
  const label = v.label ? `<div class="k-label">${esc(v.label)}</div>` : '';
  const style = `--k:${esc(v.color || '#1e293b')}${span === 2 ? ';grid-column:span 2' : ''}`;
  const tg = b.toggle ? ` data-tg="${on ? 1 : 0}"` : '';
  const cls = (span === 2 ? ' wide' : '') + (on ? ' state-on' : '');
  if (b.widget) return `<button class="key widget${cls}" data-i="${i}" data-w="${esc(b.widget)}" style="${style}">${widgetHtml(b, span)}${b.widget === 'media' ? '' : label}</button>`;
  const badge = b.action?.type === 'page' ? '<i class="k-badge"></i>' : b.toggle ? `<i class="k-badge${on ? ' lit' : ''}"></i>` : '';
  return `<button class="key${cls}" data-i="${i}"${tg} style="${style}">${iconHtml(v)}${label}${badge}</button>`;
}

const GAUGE_LEN = 2 * Math.PI * 40 * 0.75;
function widgetHtml(b, span) {
  const w = b.widget;
  if (w === 'media') return `<div class="w-media no-cover idle${span === 2 ? ' wide' : ''}"><div class="m-bg"></div><div class="m-cover">${iconSvg('music')}</div>
    <div class="m-info"><div class="m-title">${L("Rien en lecture", "Nothing playing")}</div><div class="m-artist"></div>
    <div class="m-bar"><i></i></div><div class="m-time"></div></div><div class="m-state"></div></div>`;
  if (w === 'clock') return `<div class="w-clock"><b data-w-time></b><span data-w-date></span></div>`;
  if (w === 'volume') return `<div class="w-vol"><div class="fill"></div><div class="v-hint">${L("glisser ↕", "drag ↕")}</div><div class="v-in">${iconSvg('vol-up')}<b data-w-val>–</b></div></div>`;
  const c = { cpu: 'var(--cpu)', gpu: 'var(--gpu)', ram: 'var(--ram)', vram: 'var(--gpu)', gputemp: '#fb923c' }[w] || 'var(--accent)';
  return `<div class="gauge" style="--c:${c}"><svg viewBox="0 0 100 100"><circle class="g-bg" cx="50" cy="50" r="40" stroke-dasharray="${GAUGE_LEN} 999"/>
    <circle class="g-fg" cx="50" cy="50" r="40" stroke-dasharray="${GAUGE_LEN} 999" stroke-dashoffset="${GAUGE_LEN}"/></svg><div class="g-val" data-w-val>–</div></div>`;
}

function renderTabs() {
  // en mode édition : une croix sur chaque onglet pour supprimer la page, et un onglet « + » pour en ajouter une
  const del = editing && cfg.pages.length > 1;
  $('#tabs').innerHTML = cfg.pages.map((p, i) => `<button class="tab${i === pageIdx ? ' on' : ''}${del ? ' can-del' : ''}" data-p="${i}">${esc(p.name)}${del ? `<span class="tab-del" data-tdel="${i}" title="${L("Supprimer la page", "Delete page")}">${iconSvg('x')}</span>` : ''}</button>`).join('')
    + (editing ? `<button class="tab tab-add" data-tadd title="${L("Ajouter une page", "Add a page")}">${iconSvg('plus')}</button>` : '');
}

function newPage() {
  const p = { id: uid(), name: 'Page ' + (cfg.pages.length + 1), buttons: [] };
  cfg.pages.push(p); saveConfig();
  return p;
}

async function deletePage(i) {
  const p = cfg.pages[i];
  if (!p || cfg.pages.length < 2) return false;
  const n = p.buttons.filter(Boolean).length;
  const msg = L(`Supprimer la page « ${p.name} »` + (n ? ` et ses ${n} touche${n > 1 ? 's' : ''} ?` : ' ?'),
    `Delete the page “${p.name}”` + (n ? ` and its ${n} key${n > 1 ? 's' : ''}?` : '?'));
  if (!(await confirmBox(msg, L('Supprimer', "Delete")))) return false;
  cfg.pages.splice(i, 1);
  pageIdx = clamp(pageIdx > i ? pageIdx - 1 : pageIdx, 0, cfg.pages.length - 1);
  store.set('page', pageIdx); pageStack.length = 0;
  saveConfig(); render();
  toast(L(`Page « ${p.name} » supprimée`, `Page “${p.name}” deleted`));
  return true;
}

function resetGrid() {
  const grid = $('#grid');
  grid.classList.remove('swiping');
  grid.style.transform = ''; grid.style.opacity = '';
}

// change de page en glissant : la page part d'un côté, la nouvelle arrive de l'autre
function goPage(i, dir, swiped) {
  if (i === pageIdx || i < 0 || i >= cfg.pages.length) { resetGrid(); return; }
  const grid = $('#grid');
  const d = dir || (i > pageIdx ? 1 : -1);
  const off = swiped ? grid.clientWidth * 0.45 : 40;
  grid.classList.remove('swiping');
  grid.style.transform = `translateX(${-d * off}px)`; grid.style.opacity = '0';
  setTimeout(() => {
    pageIdx = i; store.set('page', i); render();
    grid.classList.add('swiping');
    grid.style.transform = `translateX(${d * off}px)`;
    void grid.offsetWidth;
    resetGrid();
  }, swiped ? 120 : 140);
}

/* ================================================================== stats */
function fmtRate(bps) {
  if (bps < 1024) return [Math.round(bps), L('o/s', 'B/s')];
  if (bps < 1024 * 1024) return [(bps / 1024).toFixed(bps < 10240 ? 1 : 0), L('Ko/s', 'KB/s')];
  return [(bps / 1048576).toFixed(1), L('Mo/s', 'MB/s')];
}
const num = n => EN ? String(n) : String(n).replace('.', ',');
function push(arr, v) { arr.push(v); if (arr.length > HIST_N) arr.shift(); }

function onStats(s) {
  stats = s;
  if (s.cfg !== undefined) {
    if (cfgStamp !== null && s.cfg !== cfgStamp && !document.querySelector('.modal-back') && !drag) loadConfig().catch(() => { });
    cfgStamp = s.cfg;
  }
  if (s.toggles) toggles = s.toggles;
  if (s.t) clockOffset = Date.now() - s.t * 1000;
  const cpu = s.cpu, gpu = s.gpu, ram = s.ram, net = s.net || { down: 0, up: 0 };
  if (cpu) push(hist.cpu, cpu.usage);
  push(hist.gpu, gpu?.usage ?? 0);
  if (ram) push(hist.ram, ram.usage);
  push(hist.down, net.down); push(hist.up, net.up);
  if (!cfg?.settings.showStats) { updateWidgets(); return; }

  const card = k => $(`.stat[data-k=${k}]`);
  const f = (k, n) => card(k).querySelector(`[data-f=${n}]`);
  if (cpu) {
    f('cpu', 'v').textContent = Math.round(cpu.usage);
    f('cpu', 'name').textContent = cpu.name.replace(/\(R\)|\(TM\)|CPU|Processor|\d+th Gen|Intel|AMD/gi, '').replace(/\s+/g, ' ').trim();
    const cores = f('cpu', 'cores');
    if (cores.children.length !== cpu.cores.length) cores.innerHTML = cpu.cores.map(() => '<i></i>').join('');
    cpu.cores.forEach((v, i) => cores.children[i].style.setProperty('--h', clamp(v, 2, 100) + '%'));
    card('cpu').classList.toggle('hot', cpu.usage > 90);
  }
  if (gpu) {
    f('gpu', 'v').textContent = Math.round(gpu.usage ?? 0);
    f('gpu', 'name').textContent = gpu.name || '';
    const t = f('gpu', 'temp');
    t.textContent = gpu.temp != null ? Math.round(gpu.temp) + ' °C' : '';
    t.className = 'chip' + (gpu.temp >= 80 ? ' hot' : gpu.temp >= 68 ? ' warm' : '');
    const parts = [];
    if (gpu.vramUsed != null) parts.push(`VRAM ${num(gpu.vramUsed)} / ${num(gpu.vramTotal)} ${L('Go', 'GB')}`);
    if (gpu.clock) parts.push(`${Math.round(gpu.clock)} MHz`);
    if (gpu.fan != null) parts.push(`${L('ventilo', 'fan')} ${Math.round(gpu.fan)} %`);
    if (gpu.power != null) parts.push(`${Math.round(gpu.power)} W`);
    f('gpu', 'info').textContent = parts.join(' · ');
    f('gpu', 'bar').style.width = (gpu.vram ?? 0) + '%';
    card('gpu').classList.toggle('hot', (gpu.temp ?? 0) >= 85);
  } else {
    f('gpu', 'v').textContent = '–'; f('gpu', 'info').textContent = L('GPU NVIDIA non détecté', "NVIDIA GPU not detected");
  }
  if (ram) {
    f('ram', 'v').textContent = Math.round(ram.usage);
    f('ram', 'info').textContent = `${num(ram.used)} / ${num(ram.total)} ${L('Go utilisés', 'GB used')}`;
    f('ram', 'bar').style.width = ram.usage + '%';
    card('ram').classList.toggle('hot', ram.usage > 92);
  }
  const [dv, du] = fmtRate(net.down), [uv, uu] = fmtRate(net.up);
  f('net', 'down').innerHTML = `${num(dv)}<small>${du}</small>`;
  f('net', 'up').innerHTML = `${num(uv)}<small>${uu}</small>`;
  f('net', 'name').textContent = IS_APP ? (IS_USB ? L('Tablette en USB', "Tablet on USB") : L('Tablette en Wi-Fi', "Tablet on Wi-Fi")) : (s.adb === 'ok' ? L('Tablette en USB', "Tablet on USB") : '');

  drawSpark(card('cpu'), [hist.cpu], 100, ['--cpu']);
  drawSpark(card('gpu'), [hist.gpu], 100, ['--gpu']);
  drawSpark(card('ram'), [hist.ram], 100, ['--ram']);
  const netMax = Math.max(64 * 1024, ...hist.down, ...hist.up) * 1.15;
  drawSpark(card('net'), [hist.down, hist.up], netMax, ['--net', '#fbbf24']);
  updateWidgets();
}

function cssVar(n) { return n.startsWith('--') ? getComputedStyle(document.documentElement).getPropertyValue(n).trim() : n; }
function drawSpark(card, series, max, colors) {
  const cv = card.querySelector('.spark');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  series.forEach((data, si) => {
    if (data.length < 2) return;
    const col = cssVar(colors[si]);
    const step = w / (HIST_N - 1);
    const x0 = w - (data.length - 1) * step;
    const pts = data.map((v, i) => [x0 + i * step, h - 3 - (clamp(v, 0, max) / max) * (h - 8)]);
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i - 1], [x, y] = pts[i];
      g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
    }
    g.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    g.lineWidth = 2; g.strokeStyle = col; g.globalAlpha = si ? .7 : 1; g.stroke();
    if (si === 0) {
      g.lineTo(w, h); g.lineTo(pts[0][0], h); g.closePath();
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, col + '55'); grad.addColorStop(1, col + '00');
      g.fillStyle = grad; g.globalAlpha = 1; g.fill();
    }
    g.globalAlpha = 1;
  });
}

function updateWidgets() {
  const now = new Date();
  const time = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const date = now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
  $('#clock b').textContent = time; $('#clock span').textContent = date;
  // touches à deux états dont l'état a changé (son coupé depuis le PC, etc.)
  if (cfg) $$('#grid .key[data-tg]').forEach(el => {
    const i = +el.dataset.i, b = page().buttons[i];
    if (b && (toggleOn(b) ? '1' : '0') !== el.dataset.tg) {
      const wasPressed = el.classList.contains('pressed');
      el.outerHTML = keyHtml(b, i, spanOf(b, i));
      if (wasPressed) $(`#grid .key[data-i="${i}"]`)?.classList.add('pressed');
    }
  });
  $$('.key.widget').forEach(el => {
    const w = el.dataset.w;
    if (w === 'media') { updateMedia(el); return; }
    if (w === 'clock') {
      el.querySelector('[data-w-time]').textContent = time;
      el.querySelector('[data-w-date]').textContent = now.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
      return;
    }
    if (w === 'volume') {
      const v = stats.volume; if (!v || volDrag) return;
      setVolUi(el, v.level, v.muted);
      return;
    }
    let val = null, txt = '–';
    if (w === 'cpu' && stats.cpu) { val = stats.cpu.usage; txt = Math.round(val) + '<small>%</small>'; }
    if (w === 'ram' && stats.ram) { val = stats.ram.usage; txt = Math.round(val) + '<small>%</small>'; }
    if (w === 'gpu' && stats.gpu) { val = stats.gpu.usage; txt = Math.round(val) + '<small>%</small>'; }
    if (w === 'vram' && stats.gpu) { val = stats.gpu.vram; txt = Math.round(val) + '<small>%</small>'; }
    if (w === 'gputemp' && stats.gpu?.temp != null) { val = stats.gpu.temp; txt = Math.round(val) + '<small>°C</small>'; }
    const fg = el.querySelector('.g-fg');
    if (fg) fg.style.strokeDashoffset = GAUGE_LEN * (1 - clamp(val ?? 0, 0, 100) / 100);
    const v = el.querySelector('[data-w-val]'); if (v) v.innerHTML = txt;
  });
}
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const APP_NAMES = { spotify: 'Spotify', chrome: 'Chrome', msedge: 'Edge', firefox: 'Firefox', vlc: 'VLC', zune: L('Lecteur multimédia', "Media Player"), deezer: 'Deezer', discord: 'Discord' };
function mediaPos(m) {
  if (!m?.duration) return null;
  let pos = m.position || 0;
  if (m.status === 'Playing' && m.updated) pos += ((Date.now() - clockOffset) - m.updated) / 1000;
  return clamp(pos, 0, m.duration);
}
function updateMedia(el) {
  const m = stats.media || {};
  const box = el.querySelector('.w-media');
  const active = !!(m.active && (m.title || m.artist));
  box.classList.toggle('idle', !active);
  const title = active ? m.title : L('Rien en lecture', "Nothing playing");
  const t = box.querySelector('.m-title'); if (t.textContent !== title) t.textContent = title;
  const appKey = Object.keys(APP_NAMES).find(k => (m.app || '').toLowerCase().includes(k));
  const wide = box.classList.contains('wide');
  const sub = active ? [m.artist, wide && appKey ? APP_NAMES[appKey] : ''].filter(Boolean).join(' · ') : (wide ? L('Lance une musique ou une vidéo', "Play some music or a video") : '');
  box.querySelector('.m-artist').textContent = sub;
  const cover = active && m.coverKey ? `/api/media/cover?k=${encodeURIComponent(m.coverKey)}` : '';
  if (box.dataset.cover !== cover) {
    box.dataset.cover = cover;
    const css = cover ? `url("${cover}")` : '';
    box.querySelector('.m-cover').style.backgroundImage = css;
    box.querySelector('.m-bg').style.backgroundImage = css;
    box.classList.toggle('no-cover', !cover);
  }
  box.querySelector('.m-state').innerHTML = iconSvg(active && m.status === 'Playing' ? 'pause' : 'play');
  const pos = active ? mediaPos(m) : null;
  box.querySelector('.m-bar').style.visibility = pos == null ? 'hidden' : '';
  if (pos != null) {
    box.querySelector('.m-bar i').style.width = (100 * pos / m.duration) + '%';
    box.querySelector('.m-time').textContent = `${fmtTime(pos)} / ${fmtTime(m.duration)}`;
  } else box.querySelector('.m-time').textContent = '';
}
setInterval(() => $$('.key.widget[data-w=media]').forEach(updateMedia), 1000);

function setVolUi(el, level, muted) {
  const box = el.querySelector('.w-vol');
  box.style.setProperty('--lvl', level + '%');
  box.classList.toggle('muted', !!muted);
  box.querySelector('[data-w-val]').textContent = muted ? L('Muet', "Mute") : Math.round(level) + ' %';
  box.querySelector('.v-in').innerHTML = iconSvg(muted ? 'mute' : level < 35 ? 'vol-down' : 'vol-up') + box.querySelector('[data-w-val]').outerHTML;
}

/* ================================================================== flux SSE + hors-ligne */
let es, offTimer, offSince = 0;
function connect() {
  es = new EventSource('/api/stats');
  es.onmessage = e => { try { onStats(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  es.onopen = () => {
    clearTimeout(offTimer); offSince = 0;
    if (!$('#offline').hidden) { $('#offline').hidden = true; loadConfig().catch(() => { }); }
  };
  es.onerror = () => {
    if (!offSince) offSince = Date.now();
    clearTimeout(offTimer);
    offTimer = setTimeout(() => { if (es.readyState !== 1) $('#offline').hidden = false; }, 2500);
    if (es.readyState === 2) setTimeout(connect, 2000);
  };
}
// dans l'appli : après 9 s sans réponse, retour à l'écran de connexion qui essaie USB puis Wi-Fi
setInterval(() => {
  if (IS_APP && window.AndroidDeck.reconnect && offSince && Date.now() - offSince > 9000) { offSince = 0; window.AndroidDeck.reconnect(); }
}, 1500);

/* ================================================================== exécution */
async function trigger(el, b) {
  let a = b.action || { type: 'none' };
  if (b.widget === 'media' && (!b.action || b.action.type === 'none')) a = { type: 'media', key: 'playpause' };
  const t = b.toggle;
  if (t && t.source === 'manual' && toggles[b.id] && t.keys && a.type === 'hotkey') a = { type: 'hotkey', keys: t.keys };
  if (a.type === 'page') {
    const i = cfg.pages.findIndex(p => p.id === a.page);
    if (i >= 0) { pageStack.push(pageIdx); goPage(i); } else toast(L('Dossier introuvable', "Folder not found"), true);
    return;
  }
  if (a.type === 'back') { goPage(pageStack.length ? pageStack.pop() : 0, -1); return; }
  if (a.type === 'none' || !a.type) return;
  if (b.confirm && !(await confirmBox(L(`Lancer « ${b.label || 'cette action'} » ?`, `Run “${b.label || 'this action'}”?`)))) return;
  try {
    const r = await api('/api/run', t && t.source === 'manual' ? { action: a, toggle: b.id } : { action: a });
    if (r.toggles) { toggles = r.toggles; updateWidgets(); }
    if (r.tabaudio) {
      stats.tabaudio = r.tabaudio; render();
      toast(srv(r.tabaudio.msg) || (r.tabaudio.on ? L('Son de la tablette → casque du PC', "Tablet audio → PC headphones") : L('Son de nouveau sur la tablette', "Audio back on the tablet")), !!r.tabaudio.msg);
    }
    const cur = $(`#grid .key[data-i="${el.dataset.i}"]`) || el;
    cur.classList.add('ok'); setTimeout(() => cur.classList.remove('ok'), 380);
  } catch (e) {
    haptic(60);
    el.classList.remove('err'); void el.offsetWidth; el.classList.add('err');
    setTimeout(() => el.classList.remove('err'), 600);
    toast(e.message, true);
  }
}

/* ================================================================== interactions de la grille */
let drag = null, volDrag = null, swipe = null, press = null;

$('#grid').addEventListener('pointerdown', e => {
  const el = e.target.closest('.key');
  swipe = editing ? null : { x: e.clientX, y: e.clientY, t: Date.now(), dx: 0, active: false };
  if (!el) return;
  const i = +el.dataset.i, b = page().buttons[i];
  if (editing) {
    if (!b) return;
    drag = { i, el, x: e.clientX, y: e.clientY, started: false, pid: e.pointerId };
    return;
  }
  if (!b) return;
  if (b.widget === 'volume') {
    el.setPointerCapture(e.pointerId);
    volDrag = { el, y: e.clientY, start: stats.volume?.level ?? 50, moved: false, last: 0 };
    return;
  }
  el.classList.add('pressed');
  haptic();
  press = { i: +el.dataset.i, x: e.clientX, y: e.clientY };
});

window.addEventListener('pointermove', e => {
  // balayage horizontal = changer de page (la page suit le doigt)
  if (swipe && !swipe.active && !(volDrag && volDrag.moved)) {
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      swipe.active = true; swipe.x = e.clientX; swipe.t = Date.now();
      press = null; volDrag = null;
      $$('#grid .key.pressed').forEach(k => k.classList.remove('pressed'));
      $('#grid').classList.add('swiping');
    }
  }
  if (swipe?.active) {
    const grid = $('#grid');
    let dx = e.clientX - swipe.x;
    if ((dx > 0 && pageIdx === 0) || (dx < 0 && pageIdx === cfg.pages.length - 1)) dx *= 0.25; // bout de la liste : ça résiste
    swipe.v = (dx - swipe.dx) / Math.max(1, e.timeStamp - (swipe.ts || e.timeStamp - 16));
    swipe.ts = e.timeStamp; swipe.dx = dx;
    grid.style.transform = `translateX(${dx}px)`;
    grid.style.opacity = String(1 - Math.min(Math.abs(dx) / grid.clientWidth, 1) * 0.6);
    return;
  }
  if (volDrag) {
    const dy = volDrag.y - e.clientY;
    if (Math.abs(dy) > 6) volDrag.moved = true;
    if (!volDrag.moved) return;
    const lvl = clamp(volDrag.start + dy / volDrag.el.clientHeight * 130, 0, 100);
    setVolUi(volDrag.el, lvl, false);
    const now = Date.now();
    if (now - volDrag.last > 70) { volDrag.last = now; api('/api/volume', { level: Math.round(lvl), muted: false }).catch(() => { }); }
    volDrag.lvl = lvl;
    return;
  }
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.started && Math.hypot(dx, dy) > 10) {
      drag.started = true;
      const r = drag.el.getBoundingClientRect();
      drag.ghost = drag.el.cloneNode(true);
      Object.assign(drag.ghost.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
      drag.ghost.classList.add('ghost');
      drag.r = r;
      document.body.appendChild(drag.ghost);
      drag.el.classList.add('drag-src');
      haptic(20);
    }
    if (drag.started) {
      drag.ghost.style.left = drag.r.left + dx + 'px'; drag.ghost.style.top = drag.r.top + dy + 'px';
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#grid .key');
      $$('#grid .drop-target').forEach(k => k.classList.remove('drop-target'));
      if (over && over !== drag.el) over.classList.add('drop-target');
      drag.over = over;
      // glisser sur un onglet = déplacer vers une autre page
      const tab = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tab');
      $$('.tab').forEach(t => t.style.outline = '');
      drag.tab = tab && +tab.dataset.p !== pageIdx ? tab : null;
      if (drag.tab) drag.tab.style.outline = '2px solid var(--accent)';
    }
    return;
  }
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 14) {
    press = null; $$('#grid .key.pressed').forEach(k => k.classList.remove('pressed'));
  }
});

window.addEventListener('pointerup', e => {
  const s = swipe; swipe = null;
  if (s?.active) {
    const w = $('#grid').clientWidth;
    const next = pageIdx + (s.dx < 0 ? 1 : -1);
    const fast = Math.abs(s.v || 0) > 0.6 && Math.sign(s.v) === Math.sign(s.dx);
    if ((Math.abs(s.dx) > w * 0.18 || fast) && next >= 0 && next < cfg.pages.length) {
      pageStack.length = 0; haptic(); goPage(next, s.dx < 0 ? 1 : -1, true);
    } else resetGrid();
    return;
  }
  if (volDrag) {
    const v = volDrag; volDrag = null;
    if (!v.moved) {
      haptic();
      api('/api/run', { action: { type: 'volume', mute: 'toggle' } }).catch(err => toast(err.message, true));
    } else api('/api/volume', { level: Math.round(v.lvl), muted: false }).catch(() => { });
    return;
  }
  if (drag) {
    const d = drag; drag = null;
    if (!d.started) { openEditor(d.i); return; }
    d.ghost.remove(); d.el.classList.remove('drag-src');
    $$('.tab').forEach(t => t.style.outline = '');
    const btns = page().buttons;
    if (d.tab) {
      const target = cfg.pages[+d.tab.dataset.p].buttons;
      let free = 0; while (target[free] && free < cellCount()) free++;
      if (free >= cellCount()) { toast(L('Cette page est pleine', "This page is full"), true); render(); return; }
      target[free] = btns[d.i]; btns[d.i] = null;
      saveConfig(); render(); toast(L('Touche déplacée vers « ', 'Key moved to “') + cfg.pages[+d.tab.dataset.p].name + L(' »', '”'));
      return;
    }
    if (d.over) {
      const j = +d.over.dataset.i;
      while (btns.length <= Math.max(d.i, j)) btns.push(null);
      [btns[d.i], btns[j]] = [btns[j], btns[d.i]];
      saveConfig();
    }
    render();
    return;
  }
  if (press) {
    // on retrouve la touche par sa position : elle a pu être redessinée pendant l'appui
    const i = press.i; press = null;
    $$('#grid .key.pressed').forEach(k => k.classList.remove('pressed'));
    const el = $(`#grid .key[data-i="${i}"]`), b = page().buttons[i];
    if (el && b) trigger(el, b);
    return;
  }
});
window.addEventListener('pointercancel', () => { if (swipe?.active) resetGrid(); swipe = null; press = null; $$('.key.pressed').forEach(k => k.classList.remove('pressed')); if (drag?.ghost) { drag.ghost.remove(); render(); } drag = null; volDrag = null; });

$('#grid').addEventListener('click', e => {
  if (!editing) return;
  const el = e.target.closest('.key.empty');
  if (el) openEditor(+el.dataset.i);
});
$('#tabs').addEventListener('click', e => {
  const d = e.target.closest('[data-tdel]');
  if (d) { e.stopPropagation(); deletePage(+d.dataset.tdel); return; }
  if (e.target.closest('[data-tadd]')) { newPage(); goPage(cfg.pages.length - 1); return; }
  const t = e.target.closest('.tab');
  if (t) { pageStack.length = 0; goPage(+t.dataset.p); }
});
$('#btnEdit').innerHTML = iconSvg('pencil');
$('#btnSettings').innerHTML = iconSvg('gear');
$('#btnEdit').onclick = () => setEditing(!editing);
$('#btnSettings').onclick = openSettings;
document.body.insertAdjacentHTML('beforeend', `<div class="edit-banner">${L('Mode édition — touche une case pour la modifier, glisse pour déplacer', 'Edit mode: tap a key to edit it, drag to move it')}</div>`);
function setEditing(on) {
  editing = on;
  document.body.classList.toggle('editing', on);
  $('#btnEdit').classList.toggle('on', on);
  $('#btnEdit').innerHTML = iconSvg(on ? 'check' : 'pencil');
  render();
}

/* ================================================================== modales génériques */
function modal(html, cls = '') {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  back.addEventListener('pointerdown', e => { if (e.target === back) back._close(); });
  back._close = () => { back.remove(); };
  $('#modal-root').appendChild(back);
  return back;
}
function confirmBox(msg, okLabel = L('Confirmer', "Confirm")) {
  return new Promise(res => {
    const m = modal(`<div class="modal-head"><h2>${esc(msg)}</h2></div><div class="modal-foot"><span class="grow"></span>
      <button class="btn" data-no>${L("Annuler", "Cancel")}</button><button class="btn primary" data-yes>${esc(okLabel)}</button></div>`, 'small');
    m._close = () => { m.remove(); res(false); };
    $('[data-no]', m).onclick = () => m._close();
    $('[data-yes]', m).onclick = () => { m.remove(); res(true); };
  });
}
// bouton retour Android
window.deckBack = function () {
  const m = $$('.modal-back').pop();
  if (m) { m._close(); return true; }
  if (editing) { setEditing(false); return true; }
  if (pageStack.length) { goPage(pageStack.pop(), -1); return true; }
  if (pageIdx !== 0) { goPage(0, -1); return true; }
  return false;
};

/* ================================================================== éditeur de touche */
let appsCache = null;
function openEditor(i) {
  const orig = page().buttons[i];
  const b = JSON.parse(JSON.stringify(orig || { label: '', icon: { type: 'svg', value: 'star' }, color: '#334155', action: { type: 'hotkey', keys: '' } }));
  if (!b.action) b.action = { type: 'none' };
  let kind = b.widget ? 'widget' : (b.action.type || 'hotkey');
  let iconTab = b.icon?.type || 'svg';

  const m = modal(`
    <div class="modal-head"><h2>${orig ? L('Modifier la touche', "Edit key") : L('Nouvelle touche', "New key")}</h2>
      <button class="round" data-x>${iconSvg('x')}</button></div>
    <div class="modal-body">
      <div class="edit-top">
        <div class="preview-wrap" data-preview></div>
        <div>
          <label class="lbl">Action</label>
          <div class="types" data-types>${ACTION_TYPES.map(t => `<button class="chip-btn" data-t="${t.t}">${iconSvg(t.icon)}${t.name}</button>`).join('')}</div>
        </div>
      </div>
      <div data-fields></div>
      <div class="section"><label>${L("Nom affiché", "Displayed name")}</label><input class="field" data-label maxlength="40" placeholder="${L("Nom de la touche", "Key name")}"></div>
      <div class="section" data-appearance>
        <label>${L("Icône", "Icon")}</label>
        <div class="chips" data-itabs>
          <button class="chip-btn" data-it="svg">${L("Pictogramme", "Icon set")}</button><button class="chip-btn" data-it="emoji">Emoji</button>
          <button class="chip-btn" data-it="img">Image</button><button class="chip-btn" data-it="app">${L("Icône de l'appli", "App icon")}</button>
          <button class="chip-btn" data-it="none">${L("Aucune", "None")}</button></div>
        <div data-ipanel style="margin-top:10px"></div>
      </div>
      <div class="section"><label>${L("Couleur", "Color")}</label><div class="swatches" data-sw>
        ${COLORS.map(c => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}
        <input type="color" class="sw-custom" data-cc title="${L("Couleur personnalisée", "Custom color")}"></div></div>
      <div class="section"><label>${L("Taille", "Size")}</label><div class="chips">
        <button class="chip-btn" data-span="1">${iconSvg('stop')}${L("1 case", "1 cell")}</button><button class="chip-btn" data-span="2">${iconSvg('layers')}${L("2 cases en largeur", "2 cells wide")}</button></div></div>
      <div class="section" data-toggle-sec>
        <div class="toggle"><span>${L("Touche à deux états", "Two-state key")} <span class="hint" style="display:block;margin:2px 0 0">${L("Change d'apparence selon un état (micro coupé, son coupé, enregistrement…)", "Changes its look depending on a state (mic muted, sound muted, recording…)")}</span></span><button class="switch" data-tgl></button></div>
        <div data-tgl-body></div>
      </div>
      <div class="section toggle" data-confirm-row><span>${L("Demander une confirmation avant de lancer", "Ask for confirmation before running")}</span><button class="switch" data-confirm></button></div>
    </div>
    <div class="modal-foot">
      ${orig ? `<button class="btn danger" data-del>${iconSvg('trash')}${L("Supprimer", "Delete")}</button><button class="btn" data-dup>${iconSvg('copy')}${L("Dupliquer", "Duplicate")}</button>` : ''}
      <span class="grow"></span><button class="btn" data-cancel>${L("Annuler", "Cancel")}</button><button class="btn primary" data-save>${iconSvg('check')}${L("Enregistrer", "Save")}</button>
    </div>`);

  const F = $('[data-fields]', m);
  const preview = () => {
    let tmp = JSON.parse(JSON.stringify(b));
    if (kind === 'widget') { tmp.widget = tmp.widget || 'cpu'; } else delete tmp.widget;
    if (tmp.toggle) {
      const t = tmp.toggle;
      if (previewOn) tmp = Object.assign(tmp, { label: t.label ?? tmp.label, icon: t.icon || tmp.icon, color: t.color || tmp.color });
      delete tmp.toggle;
    }
    const wrap = $('[data-preview]', m);
    wrap.style.width = tmp.span === 2 ? '272px' : '';
    wrap.innerHTML = keyHtml(tmp, -1, tmp.span === 2 ? 2 : 1).replace('grid-column:span 2', '');
    if (b.toggle) wrap.insertAdjacentHTML('beforeend', `<div class="hint" style="text-align:center">${previewOn ? L('État 2', 'State 2') : L('État 1', 'State 1')}${L(' — toucher pour basculer', ': tap to switch')}</div>`);
    updateWidgets();
  };
  $('[data-label]', m).value = b.label || '';
  $('[data-label]', m).oninput = e => { b.label = e.target.value; preview(); };
  $('[data-confirm]', m).classList.toggle('on', !!b.confirm);
  $('[data-confirm]', m).onclick = e => { b.confirm = !b.confirm; e.currentTarget.classList.toggle('on', b.confirm); };
  const setColor = c => { b.color = c; $$('.sw', m).forEach(s => s.classList.toggle('on', s.dataset.c === c)); $('[data-cc]', m).value = c; preview(); };
  $$('.sw', m).forEach(s => s.onclick = () => setColor(s.dataset.c));
  $('[data-cc]', m).oninput = e => setColor(e.target.value);
  setColor(b.color || '#334155');

  // ---------- taille
  const setSpan = n => { if (n === 2) b.span = 2; else delete b.span; $$('[data-span]', m).forEach(x => x.classList.toggle('on', +x.dataset.span === (b.span || 1))); preview(); };
  $$('[data-span]', m).forEach(x => x.onclick = () => setSpan(+x.dataset.span));

  // ---------- deux états
  function renderToggle() {
    const sec = $('[data-toggle-sec]', m);
    sec.style.display = ['page', 'back', 'widget'].includes(kind) ? 'none' : '';
    $('[data-tgl]', m).classList.toggle('on', !!b.toggle);
    const body = $('[data-tgl-body]', m);
    if (!b.toggle) { body.innerHTML = ''; preview(); return; }
    const t = b.toggle;
    const ic = t.icon?.type === 'svg' ? t.icon.value : '';
    body.innerHTML = `
      <div class="lbl" style="margin-top:8px">${L("L'état 2 s'active…", "State 2 turns on…")}</div>
      <div class="chips">${TOGGLE_SOURCES.map(([k, n]) => `<button class="chip-btn${t.source === k ? ' on' : ''}" data-src="${k}">${n}</button>`).join('')}</div>
      <div class="hint">${t.source === 'manual' ? L('Chaque appui passe d’un état à l’autre.', "Each tap switches from one state to the other.") : L('L’état suit le PC en direct, même si tu changes le réglage ailleurs.', "The state follows the PC live, even if you change the setting elsewhere.")}</div>
      ${t.source === 'manual' && kind === 'hotkey' ? `<div class="lbl" style="margin-top:12px">${L("Raccourci pour revenir à l'état 1 (facultatif)", "Shortcut to go back to state 1 (optional)")}</div>
        <input class="field" data-tkeys placeholder="${L("Vide = même raccourci", "Empty = same shortcut")}" value="${esc(t.keys || '')}">` : ''}
      <div class="lbl" style="margin-top:12px">${L("Apparence de l'état 2 — touche l'aperçu pour la voir", "State 2 look: tap the preview to see it")}</div>
      <input class="field" data-tlabel placeholder="${L("Nom (vide = même nom)", "Name (empty = same name)")}" value="${esc(t.label ?? '')}">
      <div class="icon-grid" style="margin-top:8px;max-height:120px">${Object.keys(ICONS).map(n => `<button data-tic="${n}" class="${ic === n ? 'on' : ''}">${iconSvg(n)}</button>`).join('')}</div>
      <div class="swatches" style="margin-top:8px">${COLORS.map(c => `<button class="sw${t.color === c ? ' on' : ''}" data-tc="${c}" style="background:${c}"></button>`).join('')}</div>`;
    $$('[data-src]', body).forEach(x => x.onclick = () => { t.source = x.dataset.src; renderToggle(); });
    const tk = $('[data-tkeys]', body); if (tk) tk.oninput = e => { t.keys = e.target.value.trim() || undefined; };
    $('[data-tlabel]', body).oninput = e => { t.label = e.target.value || undefined; previewOn = true; preview(); };
    $$('[data-tic]', body).forEach(x => x.onclick = () => { t.icon = { type: 'svg', value: x.dataset.tic }; $$('[data-tic]', body).forEach(y => y.classList.toggle('on', y === x)); previewOn = true; preview(); });
    $$('[data-tc]', body).forEach(x => x.onclick = () => { t.color = x.dataset.tc; $$('[data-tc]', body).forEach(y => y.classList.toggle('on', y === x)); previewOn = true; preview(); });
    preview();
  }
  let previewOn = false;
  $('[data-tgl]', m).onclick = () => {
    if (b.toggle) { delete b.toggle; previewOn = false; }
    else {
      const src = kind === 'mic' ? 'mic' : kind === 'tabaudio' ? 'tabaudio' : (kind === 'volume' && b.action.mute === 'toggle') || (kind === 'media' && b.action.key === 'mute') ? 'muted' : 'manual';
      b.toggle = { source: src, color: '#b91c1c' };
      if (src === 'mic') b.toggle.icon = { type: 'svg', value: 'mic-off' };
      if (src === 'tabaudio') Object.assign(b.toggle, { color: '#7c3aed', label: L('Son tablette → PC', "Tablet audio → PC") });
      if (src === 'muted') b.toggle.icon = { type: 'svg', value: 'mute' };
    }
    renderToggle();
  };
  $('[data-preview]', m).onclick = () => { if (b.toggle) { previewOn = !previewOn; preview(); } };

  const autoLabel = (txt) => { if (!b.label || b._auto) { b.label = txt; b._auto = true; $('[data-label]', m).value = txt; } };
  const setIcon = (type, value) => { b.icon = { type, value }; iconTab = type; renderIconPanel(); preview(); };

  // ---------- panneaux par type d'action
  function renderFields() {
    $$('[data-t]', m).forEach(x => x.classList.toggle('on', x.dataset.t === kind));
    $('[data-appearance]', m).style.display = kind === 'widget' ? 'none' : '';
    $('[data-confirm-row]', m).style.display = ['page', 'back', 'widget'].includes(kind) ? 'none' : '';
    const a = b.action;
    let h = '';
    if (kind === 'hotkey') {
      h = `<div class="section"><label>${L("Combinaison de touches", "Key combination")}</label>
        <div class="row"><input class="field" data-keys placeholder="${L("ex. ctrl+shift+s", "e.g. ctrl+shift+s")}" value="${esc(a.keys || '')}">
        <button class="btn kbd-rec" data-rec>${iconSvg('record')}${L('Enregistrer', 'Record')}</button></div>
        <div class="hint">${L('Sur le PC : clique « Enregistrer » puis appuie sur la combinaison. Plusieurs combinaisons à la suite : sépare-les par des virgules (macro), ex.', 'On the PC: click “Record”, then press the combination. For several combinations in a row, separate them with commas (macro), e.g.')} <b>ctrl+a, ctrl+c</b>.
        ${L('Touches :', 'Keys:')} ctrl, shift, alt, win, enter, esc, tab, space, f1…f24, up/down/left/right, home, end, delete, printscreen…</div>
        <div class="chips" style="margin-top:10px">${HOTKEY_PRESETS.map(([k, n]) => `<button class="chip-btn" data-hk="${k}">${n}</button>`).join('')}</div></div>`;
    } else if (kind === 'launch') {
      h = `<div class="section"><label>${L("Application ou jeu", "App or game")}</label>
        <input class="field" data-search placeholder="${L("Rechercher une appli installée…", "Search for an installed app…")}">
        <div class="app-list" data-apps><div class="app-item">${L("Chargement…", "Loading…")}</div></div></div>
        <div class="section"><label>${L("Ou chemin manuel (programme, fichier, dossier)", "Or manual path (program, file, folder)")}</label>
        <input class="field" data-target placeholder="C:\\Program Files\\…\\appli.exe" value="${esc(a.target || '')}">
        <input class="field" data-args placeholder="${L("Arguments (facultatif)", "Arguments (optional)")}" value="${esc(a.args || '')}" style="margin-top:8px"></div>`;
    } else if (kind === 'url') {
      h = `<div class="section"><label>${L("Adresse du site", "Website address")}</label><input class="field" data-url placeholder="https://…" value="${esc(a.url || '')}">
        <div class="hint">${L("S'ouvre dans le navigateur par défaut du PC.", "Opens in the PC's default browser.")}</div></div>`;
    } else if (kind === 'text') {
      h = `<div class="section"><label>${L("Texte à taper sur le PC", "Text to type on the PC")}</label><textarea class="field" data-text placeholder="${L("Bonjour !", "Hello!")}">${esc(a.text || '')}</textarea>
        <div class="toggle"><span>${L("Appuyer sur Entrée après", "Press Enter afterwards")}</span><button class="switch${a.enter ? ' on' : ''}" data-enter></button></div></div>`;
    } else if (kind === 'media') {
      h = `<div class="section"><label>${L("Commande média", "Media command")}</label><div class="chips">${MEDIA.map(([k, n, ic]) => `<button class="chip-btn${a.key === k ? ' on' : ''}" data-media="${k}" data-ic="${ic}">${iconSvg(ic)}${n}</button>`).join('')}</div></div>`;
    } else if (kind === 'volume') {
      h = `<div class="section"><label>${L("Volume du PC", "PC volume")}</label><div class="chips">
        <button class="chip-btn${a.mute === 'toggle' ? ' on' : ''}" data-vol="toggle">${iconSvg('mute')}${L("Couper / rétablir", "Mute / unmute")}</button>
        ${[10, 25, 50, 75, 100].map(l => `<button class="chip-btn${a.level == l ? ' on' : ''}" data-vol="${l}">${l} %</button>`).join('')}</div>
        <div class="hint">${L("Pour un curseur de volume, choisis plutôt « Widget → Volume ».", "For a volume slider, choose “Widget → Volume” instead.")}</div></div>`;
    } else if (kind === 'mic') {
      h = `<div class="section"><label>${L("Micro Windows (tous les logiciels)", "Windows mic (all software)")}</label><div class="chips">
        ${[['toggle', L('Couper / réactiver', "Mute / unmute"), 'mic-off'], ['true', L('Couper', "Mute"), 'mic-off'], ['false', L('Réactiver', "Unmute"), 'mic']].map(([k, n, ic]) => `<button class="chip-btn${String(a.mute ?? 'toggle') === k ? ' on' : ''}" data-mic="${k}">${iconSvg(ic)}${n}</button>`).join('')}</div>
        <div class="hint">${L("Coupe le micro par défaut de Windows. Active « Touche à deux états » → « Micro Windows coupé » pour voir l'état en direct.", "Mutes Windows' default mic. Turn on “Two-state key” → “Windows mic muted” to see the state live.")}</div></div>`;
      if (a.mute === undefined) a.mute = 'toggle';
    } else if (kind === 'tabaudio') {
      h = `<div class="section"><label>${L("Son de la tablette dans le casque du PC", "Tablet audio in the PC's headphones")}</label><div class="chips">
        ${[['toggle', L('Activer / désactiver', "Turn on / off"), 'headphones'], ['on', L('Activer', "Turn on"), 'headphones'], ['off', L('Désactiver', "Turn off"), 'x']].map(([k, n, ic]) => `<button class="chip-btn${(a.mode || 'toggle') === k ? ' on' : ''}" data-tab="${k}">${iconSvg(ic)}${n}</button>`).join('')}</div>
        <div class="hint">${L("Le son de la tablette (YouTube…) passe par le câble USB et sort sur le PC ; la tablette se tait pendant ce temps. Active « Touche à deux états » → « Son de la tablette sur le PC » pour voir l'état en direct.", "The tablet's sound (YouTube…) goes through the USB cable and plays on the PC; the tablet is silent meanwhile. Turn on “Two-state key” → “Tablet audio on the PC” to see the state live.")}</div></div>`;
      if (!a.mode) a.mode = 'toggle';
    } else if (kind === 'system') {
      h = `<div class="section"><label>${L("Action système", "System action")}</label><div class="chips">${SYSTEM.map(([k, n, ic]) => `<button class="chip-btn${a.op === k ? ' on' : ''}" data-sys="${k}" data-ic="${ic}">${iconSvg(ic)}${n}</button>`).join('')}</div></div>`;
    } else if (kind === 'command') {
      h = `<div class="section"><label>${L("Commande Windows (cmd)", "Windows command (cmd)")}</label><input class="field" data-cmd placeholder="${L("ex. start spotify:  ou  shutdown /s /t 60", "e.g. start spotify:  or  shutdown /s /t 60")}" value="${esc(a.cmd || '')}">
        <div class="toggle"><span>${L("Afficher la fenêtre de commande", "Show the command window")}</span><button class="switch${a.show ? ' on' : ''}" data-show></button></div></div>`;
    } else if (kind === 'page') {
      h = `<div class="section"><label>${L("Ouvrir la page", "Open page")}</label><div class="chips">${cfg.pages.map(p => `<button class="chip-btn${a.page === p.id ? ' on' : ''}" data-pg="${p.id}">${iconSvg('folder')}${esc(p.name)}</button>`).join('')}
        <button class="chip-btn" data-newpg>${iconSvg('plus')}${L("Nouvelle page", "New page")}</button></div></div>`;
    } else if (kind === 'back') {
      h = `<div class="hint section">${L("Revient à la page précédente (utile dans un dossier).", "Returns to the previous page (useful in a folder).")}</div>`;
    } else if (kind === 'widget') {
      h = `<div class="section"><label>Widget</label><div class="chips">${WIDGETS.map(([k, n]) => `<button class="chip-btn${b.widget === k ? ' on' : ''}" data-wg="${k}">${n}</button>`).join('')}</div>
        <div class="hint">${L("Les widgets affichent les infos du PC en direct. Le volume se règle en glissant le doigt de haut en bas, un appui coupe le son.", "Widgets show live info from the PC. Adjust the volume by sliding your finger up and down; a tap mutes the sound.")}</div></div>`;
    }
    F.innerHTML = h;
    bindFields();
    renderToggle();
  }

  function bindFields() {
    const a = b.action;
    const on = (sel, ev, fn) => { const el = $(sel, F); if (el) el[ev] = fn; };
    on('[data-keys]', 'oninput', e => a.keys = e.target.value.trim());
    $$('[data-hk]', F).forEach(x => x.onclick = () => { a.keys = x.dataset.hk; $('[data-keys]', F).value = a.keys; autoLabel(x.textContent); });
    on('[data-rec]', 'onclick', e => recordKeys(e.currentTarget, $('[data-keys]', F), v => a.keys = v));
    on('[data-url]', 'oninput', e => a.url = e.target.value.trim());
    on('[data-text]', 'oninput', e => a.text = e.target.value);
    on('[data-enter]', 'onclick', e => { a.enter = !a.enter; e.currentTarget.classList.toggle('on', a.enter); });
    on('[data-cmd]', 'oninput', e => a.cmd = e.target.value);
    on('[data-show]', 'onclick', e => { a.show = !a.show; e.currentTarget.classList.toggle('on', a.show); });
    on('[data-target]', 'oninput', e => { a.target = e.target.value.trim(); preview(); });
    on('[data-args]', 'oninput', e => a.args = e.target.value);
    $$('[data-media]', F).forEach(x => x.onclick = () => {
      a.key = x.dataset.media; $$('[data-media]', F).forEach(y => y.classList.toggle('on', y === x));
      autoLabel(x.textContent); if (iconTab === 'svg') setIcon('svg', x.dataset.ic);
    });
    $$('[data-vol]', F).forEach(x => x.onclick = () => {
      delete a.mute; delete a.level;
      if (x.dataset.vol === 'toggle') { a.mute = 'toggle'; if (iconTab === 'svg') setIcon('svg', 'mute'); } else a.level = +x.dataset.vol;
      $$('[data-vol]', F).forEach(y => y.classList.toggle('on', y === x)); autoLabel(x.textContent.trim());
    });
    $$('[data-mic]', F).forEach(x => x.onclick = () => {
      a.mute = x.dataset.mic === 'toggle' ? 'toggle' : x.dataset.mic === 'true';
      $$('[data-mic]', F).forEach(y => y.classList.toggle('on', y === x)); autoLabel(L('Micro', "Mic")); if (iconTab === 'svg') setIcon('svg', 'mic');
    });
    $$('[data-tab]', F).forEach(x => x.onclick = () => {
      a.mode = x.dataset.tab;
      $$('[data-tab]', F).forEach(y => y.classList.toggle('on', y === x)); autoLabel(L('Son tablette', "Tablet audio")); if (iconTab === 'svg') setIcon('svg', 'headphones');
    });
    $$('[data-sys]', F).forEach(x => x.onclick = () => {
      a.op = x.dataset.sys; $$('[data-sys]', F).forEach(y => y.classList.toggle('on', y === x));
      autoLabel(x.textContent); if (iconTab === 'svg') setIcon('svg', x.dataset.ic);
      if (['sleep', 'empty_bin'].includes(a.op)) { b.confirm = true; $('[data-confirm]', m).classList.add('on'); }
    });
    $$('[data-pg]', F).forEach(x => x.onclick = () => {
      a.page = x.dataset.pg; $$('[data-pg]', F).forEach(y => y.classList.toggle('on', y === x));
      autoLabel(x.textContent); if (iconTab === 'svg') setIcon('svg', 'folder');
    });
    on('[data-newpg]', 'onclick', () => {
      const name = prompt(L('Nom de la nouvelle page :', "Name of the new page:"), L('Nouvelle page', "New page"));
      if (!name) return;
      const p = { id: uid(), name, buttons: [] };
      p.buttons[cellCount() - 1] = { label: L('Retour', "Back"), icon: { type: 'svg', value: 'back' }, color: '#1e293b', action: { type: 'back' } };
      cfg.pages.push(p); a.page = p.id; autoLabel(name); renderFields(); renderTabs();
    });
    $$('[data-wg]', F).forEach(x => x.onclick = () => {
      b.widget = x.dataset.wg; $$('[data-wg]', F).forEach(y => y.classList.toggle('on', y === x));
      autoLabel(WIDGETS.find(w => w[0] === b.widget)[1].replace(/ \((glisser|drag)\)/, '').replace(' %', ''));
      preview();
    });
    const list = $('[data-apps]', F);
    if (list) {
      const show = (q) => {
        const items = (appsCache || []).filter(x => !q || x.name.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
        list.innerHTML = items.map(x => `<div class="app-item${x.target === a.target ? ' on' : ''}" data-tg="${esc(x.target)}" data-nm="${esc(x.name)}">
          <img loading="lazy" src="/api/icon?size=64&target=${encodeURIComponent(x.target)}" alt="">${esc(x.name)}</div>`).join('') || `<div class="app-item">${L('Aucun résultat', 'No results')}</div>`;
        $$('[data-tg]', list).forEach(it => it.onclick = () => {
          a.target = it.dataset.tg; $('[data-target]', F).value = a.target;
          $$('.app-item', list).forEach(y => y.classList.toggle('on', y === it));
          autoLabel(it.dataset.nm); setIcon('app');
        });
      };
      $('[data-search]', F).oninput = e => show(e.target.value);
      if (appsCache) show(''); else api('/api/apps').then(r => { appsCache = r; show($('[data-search]', F).value); }).catch(e => list.innerHTML = `<div class="app-item">${esc(e.message)}</div>`);
    }
  }

  // ---------- panneau icône
  function renderIconPanel() {
    $$('[data-it]', m).forEach(x => x.classList.toggle('on', x.dataset.it === iconTab));
    const P = $('[data-ipanel]', m);
    if (iconTab === 'svg') {
      P.innerHTML = `<div class="icon-grid">${Object.keys(ICONS).map(n => `<button data-ic="${n}" class="${b.icon?.type === 'svg' && b.icon.value === n ? 'on' : ''}" title="${n}">${iconSvg(n)}</button>`).join('')}</div>`;
      $$('[data-ic]', P).forEach(x => x.onclick = () => { setIcon('svg', x.dataset.ic); });
    } else if (iconTab === 'emoji') {
      const quick = '🎮🎧🎵🔥⭐💬📷🎬🖥️💡🚀⚡🔒🗑️📁🌐✂️📋😀😎🤖👾🏆❤️🍕☕🎨🛠️📺🔴🟢';
      P.innerHTML = `<input class="field" data-emo placeholder="${L("Tape ou colle un emoji", "Type or paste an emoji")}" maxlength="8" value="${b.icon?.type === 'emoji' ? esc(b.icon.value) : ''}">
        <div class="chips" style="margin-top:8px">${Array.from(quick.matchAll(/\p{Extended_Pictographic}\uFE0F?/gu)).map(x => `<button class="chip-btn" data-e="${x[0]}" style="font-size:20px;padding:6px 9px">${x[0]}</button>`).join('')}</div>`;
      $('[data-emo]', P).oninput = e => { b.icon = { type: 'emoji', value: e.target.value }; preview(); };
      $$('[data-e]', P).forEach(x => x.onclick = () => { $('[data-emo]', P).value = x.dataset.e; b.icon = { type: 'emoji', value: x.dataset.e }; preview(); });
    } else if (iconTab === 'img') {
      P.innerHTML = `<div class="row"><label class="btn">${iconSvg('image')}${L("Choisir une image", "Choose an image")}<input type="file" accept="image/*" data-file hidden></label>
        <div class="toggle" style="flex:1;padding:0"><span>${L("Remplir toute la touche", "Fill the whole key")}</span><button class="switch${b.icon?.full ? ' on' : ''}" data-full></button></div></div>
        <div class="hint">${L("L'image est réduite et enregistrée dans la configuration (PNG, JPG, GIF…).", "The image is resized and saved in the configuration (PNG, JPG, GIF…).")}</div>`;
      $('[data-file]', P).onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        const url = await shrinkImage(f, 256);
        b.icon = { type: 'img', value: url, full: !!b.icon?.full }; preview();
      };
      $('[data-full]', P).onclick = e => { b.icon = Object.assign({ type: 'img' }, b.icon, { full: !b.icon?.full }); e.currentTarget.classList.toggle('on', b.icon.full); preview(); };
    } else if (iconTab === 'app') {
      P.innerHTML = `<div class="hint">${L("Utilise automatiquement l'icône de l'application choisie (action « Appli / jeu »).", "Automatically uses the icon of the chosen app (“App / game” action).")}</div>`;
      b.icon = { type: 'app' }; preview();
    } else {
      P.innerHTML = `<div class="hint">${L('Seul le nom sera affiché.', 'Only the name will be shown.')}</div>`;
      b.icon = { type: 'none' }; preview();
    }
  }

  $$('[data-t]', m).forEach(x => x.onclick = () => {
    kind = x.dataset.t;
    if (kind === 'widget') { b.widget = b.widget || 'cpu'; b.action = { type: 'none' }; }
    else { delete b.widget; if (b.action.type !== kind) b.action = { type: kind }; }
    if (kind === 'back' && !b.label) { autoLabel(L('Retour', "Back")); setIcon('svg', 'back'); }
    renderFields();
  });
  $$('[data-it]', m).forEach(x => x.onclick = () => { iconTab = x.dataset.it; renderIconPanel(); });

  $('[data-x]', m).onclick = $('[data-cancel]', m).onclick = () => m._close();
  $('[data-save]', m).onclick = () => {
    delete b._auto;
    if (!b.id) b.id = uid();
    if (['page', 'back', 'widget'].includes(kind)) delete b.toggle;
    if (kind !== 'widget') delete b.widget; else b.action = b.action?.type === 'none' ? undefined : b.action;
    const btns = page().buttons;
    while (btns.length <= i) btns.push(null);
    btns[i] = b;
    saveConfig(); m._close(); render(); toast(L('Touche enregistrée', "Key saved"));
  };
  if (orig) {
    $('[data-del]', m).onclick = async () => {
      if (!(await confirmBox(L('Supprimer cette touche ?', "Delete this key?"), L('Supprimer', "Delete")))) return;
      page().buttons[i] = null; saveConfig(); m._close(); render();
    };
    $('[data-dup]', m).onclick = () => {
      const btns = page().buttons;
      let j = 0; while (btns[j] && j < cellCount()) j++;
      if (j >= cellCount()) { toast(L('Plus de place sur cette page', "No room left on this page"), true); return; }
      btns[j] = JSON.parse(JSON.stringify(orig)); saveConfig(); m._close(); render();
    };
  }
  b._auto = !b.label;
  setSpan(b.span || 1);
  renderFields();
  renderIconPanel();
}

function recordKeys(btn, input, set) {
  btn.classList.add('rec'); btn.lastChild.textContent = L('Appuie…', "Press…");
  input.focus();
  const NAMES = { Control: 'ctrl', Shift: 'shift', Alt: 'alt', AltGraph: 'altgr', Meta: 'win', ' ': 'space', Escape: 'esc', Enter: 'enter',
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Delete: 'delete', Backspace: 'backspace', Tab: 'tab',
    PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end', Insert: 'insert', PrintScreen: 'printscreen', CapsLock: 'capslock' };
  const handler = e => {
    e.preventDefault(); e.stopPropagation();
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
    const parts = [];
    if (e.ctrlKey) parts.push('ctrl'); if (e.shiftKey) parts.push('shift'); if (e.altKey) parts.push('alt'); if (e.metaKey) parts.push('win');
    let k = NAMES[e.key] || (/^F\d+$/.test(e.key) ? e.key.toLowerCase() : null);
    if (!k) k = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.code.startsWith('Numpad') ? 'num' + e.code.slice(6).replace('Multiply', '*').replace('Add', '+').replace('Subtract', '-').replace('Decimal', '.').replace('Divide', '/') : e.key.toLowerCase();
    parts.push(k);
    input.value = parts.join('+'); set(input.value);
    stop();
  };
  const stop = () => { window.removeEventListener('keydown', handler, true); btn.classList.remove('rec'); btn.lastChild.textContent = L('Enregistrer', 'Record'); };
  window.addEventListener('keydown', handler, true);
  setTimeout(stop, 8000);
}

function shrinkImage(file, max) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL('image/png'));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

/* ================================================================== réglages */
function openSettings() {
  const s = cfg.settings;
  const m = modal(`
    <div class="modal-head"><h2>${L("Réglages", "Settings")}</h2><button class="round" data-x>${iconSvg('x')}</button></div>
    <div class="modal-body">
      <div class="cols2">
        <div>
          <div class="section"><label>${L("Grille", "Grid")}</label>
            <div class="toggle"><span>${L("Colonnes", "Columns")}</span><span class="stepper"><button data-st="cols:-1">−</button><b data-v="cols">${s.cols}</b><button data-st="cols:1">+</button></span></div>
            <div class="toggle"><span>${L("Lignes", "Rows")}</span><span class="stepper"><button data-st="rows:-1">−</button><b data-v="rows">${s.rows}</b><button data-st="rows:1">+</button></span></div>
            <div class="hint" data-hidden></div>
          </div>
          <div class="section"><label>${L("Affichage", "Display")}</label>
            <div class="toggle"><span>${L("Stats du PC en haut", "PC stats at the top")}</span><button class="switch${s.showStats ? ' on' : ''}" data-sw="showStats"></button></div>
            <div class="toggle"><span>${L("Noms sous les icônes", "Names under icons")}</span><button class="switch${s.labels ? ' on' : ''}" data-sw="labels"></button></div>
            <div class="toggle"><span>${L("Vibrations", "Vibration")}</span><button class="switch${s.haptics ? ' on' : ''}" data-sw="haptics"></button></div>
            <div class="toggle"><span>${L("Fond coloré", "Colored background")}</span><button class="switch${s.wallpaper !== 'none' ? ' on' : ''}" data-wall></button></div>
          </div>
          <div class="section"><label>${L("Couleur d'accent", "Accent color")}</label><div class="swatches">${ACCENTS.map(c => `<button class="sw${c === s.accent ? ' on' : ''}" data-ac="${c}" style="background:${c}"></button>`).join('')}</div></div>
        </div>
        <div>
          <div class="section"><label>Pages</label><div data-pages></div>
            <button class="btn sm" data-addpage>${iconSvg('plus')}${L("Ajouter une page", "Add a page")}</button></div>
          <div class="section"><label>${L("Sauvegarde", "Backup")}</label><div class="chips">
            <button class="btn sm" data-export>${iconSvg('download')}${L("Exporter", "Export")}</button>
            <label class="btn sm">${iconSvg('upload')}${L("Importer", "Import")}<input type="file" accept=".json" data-import hidden></label>
            <button class="btn sm danger" data-reset>${iconSvg('refresh')}${L("Réinitialiser", "Reset")}</button></div></div>
          <div class="section"><label>${L("Connexion", "Connection")}</label><div class="hint" data-conn>…</div></div>
          <div class="section"><label>Wi-Fi</label>
            <div class="toggle"><span>${L("Autoriser la tablette en Wi-Fi", "Allow the tablet over Wi-Fi")}</span><button class="switch${s.wifi !== false ? ' on' : ''}" data-wifi></button></div>
            <div class="hint" data-wifiinfo></div>
            ${IS_USB ? `<div class="chips" style="margin-top:10px">
              <button class="btn sm" data-paircode>${iconSvg('wifi')}${L("Code d'appairage", "Pairing code")}</button>
              <button class="btn sm danger" data-wifireset>${iconSvg('x')}${L("Déconnecter les appareils", "Disconnect devices")}</button></div>
              <div data-pin></div>` : ''}
          </div>
        </div>
      </div>
    </div>`);
  const refresh = () => {
    $('[data-v=cols]', m).textContent = s.cols; $('[data-v=rows]', m).textContent = s.rows;
    const hidden = cfg.pages.reduce((n, p) => n + p.buttons.slice(cellCount()).filter(Boolean).length, 0);
    $('[data-hidden]', m).textContent = hidden ? L(`${hidden} touche(s) masquée(s) car hors de la grille — agrandis-la pour les revoir.`, `${hidden} key(s) hidden outside the grid: enlarge it to see them again.`) : '';
    $('[data-pages]', m).innerHTML = cfg.pages.map((p, i) => `<div class="page-row">
      <input class="field" data-pn="${i}" value="${esc(p.name)}">
      <button class="round" data-pu="${i}" title="${L("Monter", "Move up")}" ${i === 0 ? 'disabled style="opacity:.3"' : ''}>${iconSvg('arrow-left')}</button>
      <button class="round" data-pdel="${i}" title="${L("Supprimer", "Delete")}" ${cfg.pages.length < 2 ? 'disabled style="opacity:.3"' : ''}>${iconSvg('trash')}</button></div>`).join('');
    $$('[data-pu] svg', m).forEach(x => x.style.transform = 'rotate(90deg)');
    $$('[data-pn]', m).forEach(x => x.oninput = () => { cfg.pages[+x.dataset.pn].name = x.value; renderTabs(); saveConfig(); });
    $$('[data-pu]', m).forEach(x => x.onclick = () => {
      const i = +x.dataset.pu; if (!i) return;
      [cfg.pages[i - 1], cfg.pages[i]] = [cfg.pages[i], cfg.pages[i - 1]];
      if (pageIdx === i) pageIdx--; else if (pageIdx === i - 1) pageIdx++;
      saveConfig(); render(); refresh();
    });
    $$('[data-pdel]', m).forEach(x => x.onclick = async () => { if (await deletePage(+x.dataset.pdel)) refresh(); });
  };
  refresh();
  $$('[data-st]', m).forEach(x => x.onclick = () => {
    const [k, d] = x.dataset.st.split(':');
    s[k] = clamp(s[k] + +d, k === 'cols' ? 2 : 1, k === 'cols' ? 10 : 6);
    saveConfig(); render(); refresh();
  });
  $$('[data-sw]', m).forEach(x => x.onclick = () => { s[x.dataset.sw] = !s[x.dataset.sw]; x.classList.toggle('on', s[x.dataset.sw]); applySettings(); saveConfig(); });
  $('[data-wall]', m).onclick = e => { s.wallpaper = s.wallpaper === 'none' ? 'aurora' : 'none'; e.currentTarget.classList.toggle('on', s.wallpaper !== 'none'); applySettings(); saveConfig(); };
  $$('[data-ac]', m).forEach(x => x.onclick = () => { s.accent = x.dataset.ac; $$('[data-ac]', m).forEach(y => y.classList.toggle('on', y === x)); applySettings(); saveConfig(); });
  $('[data-addpage]', m).onclick = () => {
    const p = { id: uid(), name: 'Page ' + (cfg.pages.length + 1), buttons: [] };
    p.buttons[cellCount() - 1] = { label: L('Retour', "Back"), icon: { type: 'svg', value: 'back' }, color: '#1e293b', action: { type: 'back' } };
    cfg.pages.push(p); saveConfig(); renderTabs(); refresh();
  };
  $('[data-export]', m).onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(cfg, null, 1)], { type: 'application/json' }));
    a.download = 'streamdeck-config.json'; a.click();
  };
  $('[data-import]', m).onchange = async e => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(j.pages)) throw new Error(L('fichier invalide', "invalid file"));
      cfg = j; await api('/api/config', cfg); m._close(); await loadConfig(); toast(L('Configuration importée', "Configuration imported"));
    } catch (err) { toast(L('Import impossible : ', "Couldn't import: ") + err.message, true); }
  };
  $('[data-reset]', m).onclick = async () => {
    if (!(await confirmBox(L('Remettre la configuration par défaut ? Tes touches actuelles seront perdues (une copie .bak est gardée sur le PC).', "Restore the default configuration? Your current keys will be lost (a .bak copy is kept on the PC)."), L('Réinitialiser', "Reset")))) return;
    const def = await api('/api/default-config').catch(() => null);
    if (!def) { toast(L('Configuration par défaut introuvable', "Default configuration not found"), true); return; }
    cfg = def; await api('/api/config', cfg); m._close(); await loadConfig();
  };
  $('[data-wifi]', m).onclick = e => { s.wifi = s.wifi === false; e.currentTarget.classList.toggle('on', s.wifi !== false); saveConfig(); };
  const pc = $('[data-paircode]', m);
  if (pc) pc.onclick = async () => {
    try {
      const r = await api('/api/pair-code', {});
      $('[data-pin]', m).innerHTML = `<div style="margin-top:12px;padding:14px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid var(--line)">
        <div class="hint" style="margin:0">${L("Sur la tablette (non branchée), ouvre l'appli puis « Connexion Wi-Fi » et tape :", 'On the tablet (unplugged), open the app, choose the Wi-Fi connection and type:')}</div>
        <div style="font-size:34px;font-weight:800;letter-spacing:.2em;margin:6px 0">${r.pin}</div>
        <div class="hint" style="margin:0">${L('Adresse du PC :', 'PC address:')} <b>${esc(r.ips[0] || '?')}</b> · ${L('valable 5 minutes', 'valid for 5 minutes')}</div></div>`;
    } catch (e) { toast(e.message, true); }
  };
  const wr = $('[data-wifireset]', m);
  if (wr) wr.onclick = async () => {
    if (!(await confirmBox(L('Déconnecter toutes les tablettes appairées en Wi-Fi ? Elles devront être rebranchées en USB une fois (ou utiliser un code).', "Disconnect every tablet paired over Wi-Fi? They will have to be plugged in over USB once (or use a code)."), L('Déconnecter', "Disconnect")))) return;
    await api('/api/wifi-reset', {}).then(() => toast(L('Appareils Wi-Fi déconnectés', "Wi-Fi devices disconnected"))).catch(e => toast(e.message, true));
  };
  $('[data-x]', m).onclick = () => m._close();
  api('/api/status').then(st => {
    $('[data-wifiinfo]', m).innerHTML = st.wifi ? `${L('Adresse du PC sur le réseau :', "PC's network address:")} <b>${esc((st.ips || []).join(', ') || L('aucune', 'none'))}</b> (port 47800).<br>
      ${L("La tablette s'appaire toute seule dès qu'elle est branchée une fois en USB, puis marche sans câble.", 'The tablet pairs by itself once it has been plugged in over USB, then works without a cable.')}` : L('Désactivé : seule la connexion USB est acceptée.', "Off: only USB connections are accepted.");
    $('[data-conn]', m).innerHTML = `${L('PC :', 'PC:')} <b>${esc(st.host)}</b> · ${L('cet écran est relié en', 'this screen is connected over')} <b>${st.via === 'wifi' ? 'Wi-Fi' : 'USB / local'}</b><br>${L('Tablette USB :', 'USB tablet:')} ${st.adb === 'ok' ? L('✅ branchée (', '✅ connected (') + esc(st.devices.join(', ')) + ')' : esc(srv(st.adb))}<br>
      ${IS_APP ? L('Affiché dans l’appli Android', "Shown in the Android app") : L('Configuration depuis le navigateur — les changements apparaissent aussi sur la tablette.', "Configuring from the browser: changes also appear on the tablet.")}`;
  }).catch(() => { });
}

/* ================================================================== USB / Wi-Fi (appli Android) */
function wifiSetup() {
  if (!IS_APP) return;
  if (IS_USB) {
    // branché en USB : on donne à l'appli de quoi se reconnecter seule en Wi-Fi plus tard
    api('/api/wifi-info').then(w => { if (w.enabled && window.AndroidDeck.saveWifi) window.AndroidDeck.saveWifi(JSON.stringify(w)); }).catch(() => { });
  } else {
    // en Wi-Fi : dès que le câble est rebranché, on repasse en USB (plus rapide et sans coupure)
    setInterval(() => {
      fetch('http://127.0.0.1:47800/api/ping', { cache: 'no-store' }).then(r => r.ok && location.replace('http://127.0.0.1:47800/')).catch(() => { });
    }, 8000);
  }
}
window.deckResume = () => { if (es && es.readyState === 2) connect(); };

/* ================================================================== démarrage */
setInterval(updateWidgets, 10000);
window.addEventListener('resize', () => onStats(stats));
wifiSetup();
loadConfig().then(connect).catch(() => {
  $('#offline').hidden = false;
  setTimeout(() => (IS_APP && window.AndroidDeck.reconnect ? window.AndroidDeck.reconnect() : location.reload()), 3000);
});
if (new URLSearchParams(location.search).has('pc')) document.title = L('Stream Deck — configuration', "Stream Deck: configuration");
