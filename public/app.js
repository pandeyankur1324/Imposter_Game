(function () {
  const Sh = window.ImposterShared;
  const app = document.getElementById('app');
  const socket = io();

  // Mirror the server timers so the countdown rings know their full length.
  const VOTE_SECONDS = 90;
  const GUESS_SECONDS = 45;
  const RESULT_SECONDS = 15;

  let mode = 'home'; // 'home' | 'online' | 'local'
  let S = null; // online state from server
  let L = null; // local (pass the device) state
  let showWord = false;
  const drafts = {};

  // ---------- tiny DOM helpers ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    let value;
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') value = v;
      else if (k === 'disabled' || k === 'selected' || k === 'checked') el[k] = true;
      else el.setAttribute(k, v);
    }
    (function add(list) {
      list.forEach((c) => {
        if (c == null || c === false) return;
        if (Array.isArray(c)) return add(c);
        el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
      });
    })(kids);
    if (value !== undefined) el.value = value;
    return el;
  }

  function sec(key, sig, node) {
    node.dataset.key = key;
    node.dataset.sig = JSON.stringify(sig === undefined ? null : sig);
    return node;
  }

  // Only swap out sections whose content changed, so typing is never interrupted by other players' updates.
  function patch(nodes) {
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.draft : null;
    const caret = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    nodes.forEach((n, i) => {
      const o = app.children[i];
      if (o && o.dataset.key === n.dataset.key && o.dataset.sig === n.dataset.sig) return;
      if (o) app.replaceChild(n, o);
      else app.appendChild(n);
    });
    while (app.children.length > nodes.length) app.lastChild.remove();
    if (focusKey) {
      const el = app.querySelector('[data-draft="' + focusKey + '"]');
      if (el && el !== document.activeElement) {
        el.focus();
        try { if (caret != null) el.setSelectionRange(caret, caret); } catch (e) { /* not a text input */ }
      }
    }
    app.querySelectorAll('.chatlog').forEach((c) => { c.scrollTop = c.scrollHeight; });
    tick();
  }

  function textInput(key, props) {
    return h('input', Object.assign({
      type: 'text',
      'data-draft': key,
      value: drafts[key] || '',
      autocomplete: 'off',
      autocapitalize: 'off',
      oninput: (e) => { drafts[key] = e.target.value; },
    }, props));
  }

  function selectInput(key, options, fallback) {
    return h('select', {
      'data-draft': key,
      value: drafts[key] != null ? drafts[key] : fallback,
      onchange: (e) => { drafts[key] = e.target.value; },
    }, options.map(([v, label]) => h('option', { value: v }, label)));
  }

  function onEnter(fn) {
    return (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } };
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  // ---------- graphics: icons, avatars, countdown ring ----------
  const SVG = {
    crown: '<svg viewBox="0 0 24 24"><path fill="#ffc857" stroke="#b8860b" stroke-width="1" stroke-linejoin="round" d="M3 8l4.5 4L12 4.5 16.5 12 21 8l-2 11H5z"/></svg>',
    mask: '<svg viewBox="0 0 64 64"><path fill="currentColor" d="M32 4C17 4 8 14 8 28c0 14 8 28 24 32 16-4 24-18 24-32C56 14 47 4 32 4z"/><path fill="#14121f" d="M15 25c5-4 11-2 14 3-4 5-11 4-14-3zM49 25c-5-4-11-2-14 3 4 5 11 4 14-3z"/><path fill="none" stroke="#14121f" stroke-width="3.5" stroke-linecap="round" d="M22 43c6 5 14 5 20 0"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
    trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 01-10 0V4z"/><path d="M7 6H4v1.5A3.5 3.5 0 007.5 11M17 6h3v1.5a3.5 3.5 0 01-3.5 3.5M12 14v4M8 20h8"/></svg>',
    ghost: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11a7 7 0 0114 0v9l-2.3-1.6L14.4 20 12 18.4 9.6 20l-2.3-1.6z"/><circle cx="9.5" cy="11" r="1.1" fill="#fff"/><circle cx="14.5" cy="11" r="1.1" fill="#fff"/></svg>',
  };

  // Icon strings above are static, trusted markup.
  function icon(name, cls) {
    const el = document.createElement('span');
    el.className = 'ico' + (cls ? ' ' + cls : '');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = SVG[name];
    return el;
  }

  function avatar(name, size, host) {
    const str = String(name == null ? '?' : name);
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    const el = h('span', { class: 'avatar' + (size ? ' ' + size : ''), 'aria-hidden': 'true', style: '--h:' + hue + ';--h2:' + ((hue + 45) % 360) },
      (str.trim()[0] || '?'));
    if (host) el.appendChild(icon('crown', 'crown'));
    return el;
  }

  const RING_C = 2 * Math.PI * 18;
  function ring(endsAt, totalSec) {
    const el = h('span', { class: 'ring', 'data-endsat': endsAt, 'data-total': totalSec });
    el.innerHTML = '<svg viewBox="0 0 44 44"><circle class="bgc" cx="22" cy="22" r="18"/><circle class="fg" cx="22" cy="22" r="18"/></svg><span class="t"></span>';
    return el;
  }

  function tick() {
    app.querySelectorAll('[data-endsat]').forEach((el) => {
      const ms = Math.max(0, Number(el.dataset.endsat) - Date.now());
      const left = Math.round(ms / 1000);
      const t = el.querySelector('.t') || el;
      t.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      const fg = el.querySelector('.fg');
      if (fg) {
        const total = Number(el.dataset.total) * 1000 || Math.max(ms, 1000);
        fg.style.strokeDashoffset = String(RING_C * (1 - Math.min(1, ms / total)));
        el.classList.toggle('urgent', left > 0 && left <= 10);
      }
    });
  }
  setInterval(tick, 500);

  // ---------- motion helpers ----------
  const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* unsupported */ } };

  // Items animate in once: keys are committed only after they actually reach the DOM.
  const seen = new Set();
  function mark(el, key) {
    el.dataset.k = key;
    if (!seen.has(key)) el.classList.add('pop');
    return el;
  }
  function commitSeen() {
    app.querySelectorAll('[data-k]').forEach((el) => seen.add(el.dataset.k));
  }

  function confetti() {
    if (reduceMotion()) return;
    const colors = ['#ff4d6d', '#7c5cff', '#3ddc97', '#ffc857', '#4cc9f0', '#f72585'];
    const box = h('div', { class: 'confetti', 'aria-hidden': 'true' });
    for (let i = 0; i < 80; i++) {
      const p = document.createElement('i');
      p.style.cssText = 'left:' + (Math.random() * 100) + '%;background:' + colors[i % colors.length]
        + ';--dx:' + ((Math.random() * 2 - 1) * 140) + 'px;--r:' + (Math.random() * 720 - 360) + 'deg'
        + ';width:' + (6 + Math.random() * 6) + 'px;height:' + (8 + Math.random() * 10) + 'px'
        + ';animation-duration:' + (2.6 + Math.random() * 2) + 's;animation-delay:' + (Math.random() * 0.7) + 's';
      box.appendChild(p);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 6500);
  }

  function lossFx() {
    if (reduceMotion()) return;
    const f = h('div', { class: 'flash', 'aria-hidden': 'true' });
    document.body.appendChild(f);
    document.body.classList.add('shake');
    setTimeout(() => { document.body.classList.remove('shake'); f.remove(); }, 950);
  }

  // ---------- sound (tiny synthesized effects, no files) ----------
  const sfx = (function () {
    let ctx = null;
    let muted = localStorage.getItem('imposter.mute') === '1';
    function ensure() {
      if (ctx) return ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { ctx = null; }
      return ctx;
    }
    function unlock() {
      const c = ensure();
      if (c && c.state === 'suspended') c.resume();
    }
    ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, unlock, { passive: true }));
    function tone(freq, at, dur, type, vol) {
      if (!ctx || muted || ctx.state !== 'running') return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + at;
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.08, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    const seq = (notes, type, vol, gap, dur) => notes.forEach((f, i) => tone(f, i * gap, dur || 0.22, type, vol));
    return {
      get muted() { return muted; },
      toggle() {
        muted = !muted;
        localStorage.setItem('imposter.mute', muted ? '1' : '0');
        if (!muted) { unlock(); setTimeout(() => seq([660, 880], 'sine', 0.07, 0.09), 30); }
        return muted;
      },
      tap() { tone(520, 0, 0.07, 'triangle', 0.04); },
      turn() { seq([659, 880, 1175], 'sine', 0.08, 0.1); },
      vote() { seq([440, 330], 'triangle', 0.07, 0.1); },
      msg() { tone(760, 0, 0.09, 'sine', 0.04); },
      win() { seq([523, 659, 784, 1047], 'triangle', 0.09, 0.13, 0.3); },
      lose() { seq([392, 330, 262], 'sawtooth', 0.05, 0.2, 0.3); },
      drum() { for (let i = 0; i < 9; i++) tone(120 - i * 4, i * (0.18 + i * 0.012), 0.14, 'sine', 0.1); },
    };
  })();
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.btn, .votebtn, .iconbtn')) sfx.tap(); });

  function soundButton() {
    const btn = h('button', { class: 'iconbtn', 'aria-label': 'Toggle sound', title: 'Toggle sound' });
    const paint = () => { btn.replaceChildren(icon(sfx.muted ? 'soundOff' : 'soundOn')); };
    btn.addEventListener('click', () => { sfx.toggle(); paint(); });
    paint();
    return btn;
  }

  // ---------- screen transitions ----------
  let lastKey = null;
  let fxTimer = null;

  function viewKey() {
    if (mode === 'online' && S) return 'o:' + S.phase + ':' + (S.game ? S.game.round : 0);
    if (mode === 'local' && L) {
      const g = L.game;
      return 'l:' + L.step + ':' + (L.i || 0) + ':' + (g ? g.round + ':' + g.turn + ':' + g.vi : '');
    }
    return 'home';
  }

  function enterAnimate(key) {
    const late = /:result:/.test(key);
    const base = revealMs() / 1000 + 's';
    let n = 0;
    Array.from(app.children).forEach((el) => {
      if (el.dataset.key === 'top') return;
      el.style.setProperty('--i', Math.min(n, 10));
      el.style.setProperty('--base', late && n > 0 ? base : '0s');
      n++;
      el.classList.remove('enter');
      void el.offsetWidth;
      el.classList.add('enter');
      const done = (e) => {
        if (e.target !== el) return;
        el.classList.remove('enter');
        el.removeEventListener('animationend', done);
      };
      el.addEventListener('animationend', done);
    });
  }

  // Win/lose moment, delayed so the name reel can land first.
  function resultFx(won) {
    sfx.drum();
    clearTimeout(fxTimer);
    fxTimer = setTimeout(() => {
      if (won) { confetti(); sfx.win(); buzz([60, 40, 60, 40, 120]); } else { lossFx(); sfx.lose(); buzz(250); }
    }, revealMs());
  }

  // Word-pair teaser on the home screen.
  setInterval(() => {
    const el = document.querySelector('.pairtease');
    if (!el || !Sh) return;
    el.classList.add('swap');
    setTimeout(() => {
      const cats = Object.keys(Sh.WORDS);
      const list = Sh.WORDS[cats[Math.floor(Math.random() * cats.length)]];
      const p = list[Math.floor(Math.random() * list.length)];
      const a = el.querySelector('.a');
      const b = el.querySelector('.b');
      if (a && b) { a.textContent = p[0]; b.textContent = p[1]; }
      el.classList.remove('swap');
    }, 350);
  }, 2800);

  // ---------- session ----------
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('imposter.session')); } catch (e) { return null; } },
    set(code, playerId) { localStorage.setItem('imposter.session', JSON.stringify({ code, playerId })); },
    clear() { localStorage.removeItem('imposter.session'); },
  };
  drafts.name = localStorage.getItem('imposter.name') || '';
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) drafts.code = urlRoom.toUpperCase().slice(0, 4);

  function getName() {
    const n = (drafts.name || '').trim();
    if (!n) { toast('Enter your name first.'); return null; }
    localStorage.setItem('imposter.name', n);
    return n;
  }

  function joined(res) {
    if (res.error) { toast(res.error); return; }
    store.set(res.code, res.playerId);
  }

  socket.on('connect', () => {
    document.getElementById('banner').classList.add('hidden');
    const s = store.get();
    if (s) {
      socket.emit('join', { code: s.code, playerId: s.playerId, name: drafts.name }, (res) => {
        if (res && res.error) { store.clear(); if (mode === 'online') { mode = 'home'; S = null; render(); } }
      });
    }
  });
  socket.on('disconnect', () => document.getElementById('banner').classList.remove('hidden'));
  socket.on('state', (st) => {
    const prev = S;
    if (st.phase === 'reveal' && (!S || S.phase !== 'reveal')) { showWord = false; seen.clear(); }
    S = st;
    mode = 'online';
    render();
    notify(prev, st);
  });

  // Sounds, haptics and the big result moment, driven by what changed since the last state.
  function notify(prev, st) {
    const g = st.game;
    if (!g) return;
    const pg = prev && prev.game;
    const phaseChanged = !prev || prev.phase !== st.phase;
    if (st.phase === 'clues' && g.currentTurnId === st.me && (phaseChanged || !pg || pg.currentTurnId !== st.me)) {
      sfx.turn();
      buzz([80, 40, 80]);
    } else if (phaseChanged && st.phase === 'voting') sfx.vote();
    else if (phaseChanged && st.phase === 'reveal') buzz(40);
    if (phaseChanged && st.phase === 'result' && g.result) {
      const iAmImposter = g.result.imposterIds.includes(st.me);
      resultFx(g.result.winner === 'imposter' ? iAmImposter : !iAmImposter);
    }
    if (pg && g.chat.length > pg.chat.length) {
      const m = g.chat[g.chat.length - 1];
      if (m.playerId !== st.me) sfx.msg();
    }
  }

  function leaveRoom() {
    socket.emit('leave');
    store.clear();
    S = null;
    mode = 'home';
    render();
  }

  // ---------- shared view pieces ----------
  function topbar(right) {
    return sec('top', { right: right ? right.sig : null }, h('div', { class: 'topbar' },
      h('div', { class: 'logo' }, icon('mask'), 'IMPOS', h('span', { class: 'alt' }, 'TER')),
      h('div', { class: 'right' }, right ? right.node : null, soundButton())));
  }

  function playersCard(title, list, extra) {
    return h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h3', null, title), h('div', { class: 'muted small', style: 'text-align:right' }, list.length + ' players')),
      h('div', { class: 'players' }, list.map((p) => {
        const el = h('div', { class: 'player' + (p.turn ? ' turn' : '') + (p.off ? ' off' : '') },
          avatar(p.name, '', p.host),
          p.name,
          (p.tags || []).map((t) => h('span', { class: 'tag ' + (t.cls || '') }, t.text)));
        return p.key ? mark(el, 'p:' + p.key) : el;
      })),
      extra);
  }

  // Rounds are unlimited in elimination mode, so rows are built from the clues actually given.
  function clueBoard(order, clues, totalRounds, currentRound, currentId, nameOf) {
    const kids = [];
    const maxRound = Math.max(0, currentRound || 0, ...clues.map((c) => c.round));
    for (let r = 1; r <= maxRound; r++) {
      kids.push(h('div', { class: 'rl' }, 'Round ' + r));
      const ids = [];
      clues.forEach((c) => { if (c.round === r && !ids.includes(c.playerId)) ids.push(c.playerId); });
      if (r === currentRound) order.forEach((id) => { if (!ids.includes(id)) ids.push(id); });
      ids.forEach((id) => {
        const c = clues.find((x) => x.playerId === id && x.round === r);
        const now = !c && id === currentId && r === currentRound;
        const row = h('div', { class: 'clue' + (now ? ' now' : '') },
          h('span', { class: 'nm' }, avatar(nameOf(id), 'sm'), nameOf(id)),
          c ? h('b', null, c.text)
            : h('span', { class: 'pending' }, now ? ['thinking', h('span', { class: 'dots' }, h('i'), h('i'), h('i'))] : '-'));
        kids.push(c ? mark(row, 'c:' + id + ':' + r + ':' + c.text) : row);
      });
    }
    return h('div', { class: 'card' }, h('h3', null, 'Clues'), h('div', { class: 'board' }, kids));
  }

  // Bars that grow from zero; rows are { name, n }.
  function voteRows(rows) {
    const top = Math.max(1, ...rows.map((r) => r.n));
    return rows.map((r, i) => h('div', { class: 'vrow' },
      avatar(r.name, 'sm'),
      h('span', { class: 'vname' }, r.name),
      h('div', { class: 'bar' }, h('i', { style: '--w:' + ((r.n / top) * 100) + '%;--d:' + (i * 90) + 'ms' })),
      h('b', null, r.n)));
  }

  // Slot-machine style reveal that lands on the imposter.
  // One reel per imposter, each landing a little after the previous one.
  function suspenseCard(res, nameOf, ids) {
    const many = res.imposterIds.length > 1;
    return h('div', { class: 'card suspense' },
      h('div', { class: 'muted' }, many ? 'And the imposters were...' : 'And the imposter was...'),
      res.imposterIds.map((imp, i) => {
        const others = ids.filter((id) => id !== imp);
        const order = Sh.shuffle(others).concat(Sh.shuffle(others), [imp]);
        return h('div', { class: 'slot', style: '--ld:' + (2.5 + i * 0.5) + 's' },
          h('div', { class: 'reel', style: '--n:' + (order.length - 1) + ';--sd:' + (0.3 + i * 0.5) + 's' },
            order.map((id) => h('div', { class: 'reel-item' }, avatar(nameOf(id), 'lg'), nameOf(id)))));
      }));
  }

  // How long the name reels take before the win banner and effects play.
  function revealMs() {
    const res = mode === 'online' ? S && S.game && S.game.result : L && L.game && L.game.result;
    return 2500 + 500 * Math.max(0, (res ? res.imposterIds.length : 1) - 1);
  }

  function resultBlock(res, nameOf, ids) {
    const crew = res.winner === 'crew';
    const many = res.imposterIds.length > 1;
    const rows = ids.map((id) => ({ name: nameOf(id), n: res.counts[id] || 0 })).sort((a, b) => b.n - a.n);
    return [
      suspenseCard(res, nameOf, ids),
      h('div', { class: 'banner-result ' + (crew ? 'crew' : 'imp') },
        icon(crew ? 'trophy' : 'ghost', 'bico'),
        h('h2', null, crew ? 'CREW WINS' : many ? 'IMPOSTERS WIN' : 'IMPOSTER WINS'),
        h('p', null, res.reason)),
      h('div', { class: 'card' },
        h('h3', null, 'The reveal'),
        h('div', { class: 'reveal-grid' },
          h('div', null, h('div', { class: 'muted small' }, many ? 'Imposters' : 'Imposter'), h('div', { class: 'v' }, res.imposterIds.map(nameOf).join(', '))),
          h('div', null, h('div', { class: 'muted small' }, many ? 'Last voted out' : 'Voted out'), h('div', { class: 'v' }, res.eliminatedId != null ? nameOf(res.eliminatedId) : 'Nobody (tie)')),
          h('div', null, h('div', { class: 'muted small' }, 'Crew word'), h('div', { class: 'v' }, res.civWord)),
          h('div', null, h('div', { class: 'muted small' }, 'Imposter word'), h('div', { class: 'v' }, res.impWord))),
        res.guess != null ? h('p', { class: 'center' }, 'Imposter guessed: ', h('b', null, res.guess || '(nothing)')) : null),
      h('div', { class: 'card' },
        h('h3', null, 'Votes'),
        voteRows(rows)),
    ];
  }

  function voteResultText(name, out, wasImp, impLeft, remaining, many) {
    const a = many ? 'an' : 'the';
    const head = !out ? 'The vote was tied, so everyone stays.' : wasImp ? name + ' was ' + a + ' imposter!' : name + ' was NOT ' + a + ' imposter.';
    const tail = many
      ? ' ' + plural(impLeft, 'imposter') + ' still hiding among the ' + remaining + ' players left.'
      : ' The imposter is still among the ' + remaining + ' players left.';
    return head + tail;
  }

  // 3D flip card. Flipping happens in place so the animation is never interrupted by a re-render.
  function wordCard(word, category, open, onToggle) {
    const el = h('div', { class: 'card wordcard' + (open ? ' flipped' : ''), role: 'button', tabindex: '0' },
      h('div', { class: 'flip' },
        h('div', { class: 'face front' },
          icon('mask', 'wmask'),
          h('div', { class: 'big' }, 'Tap to reveal your word'),
          h('div', { class: 'small' }, 'Keep your screen private')),
        h('div', { class: 'face back' },
          h('div', { class: 'cat' }, 'Category: ' + category),
          h('div', { class: 'big' }, word),
          h('div', { class: 'small' }, 'Tap to hide'))));
    const toggle = () => {
      const v = !el.classList.contains('flipped');
      el.classList.toggle('flipped', v);
      if (onToggle) onToggle(v);
    };
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    return el;
  }

  // ---------- HOME ----------
  function homeView() {
    const cats = Object.keys(Sh.WORDS);
    const list = Sh.WORDS[cats[Math.floor(Math.random() * cats.length)]];
    const pair = list[Math.floor(Math.random() * list.length)];
    return [
      sec('hero', null, h('div', { class: 'hero' },
        icon('mask', 'mark'),
        h('h1', null, 'IMPOS', h('span', null, 'TER')),
        h('p', null, 'The party word game. Everyone gets a word. One is different.'),
        h('div', { class: 'pairtease' }, h('span', { class: 'a' }, pair[0]), h('span', { class: 'vs' }, 'vs'), h('span', { class: 'b' }, pair[1])),
        h('p', { class: 'pairnote' }, 'Spot who got the odd word out.'))),
      sec('homeform', { code: drafts.code }, h('div', { class: 'card' },
        h('div', { class: 'field' }, h('label', null, 'Your name'), textInput('name', { maxlength: 16, placeholder: 'e.g. Ankur', onkeydown: onEnter(createRoom) })),
        h('button', { class: 'btn primary', onclick: createRoom }, 'Create online room'),
        h('div', { class: 'divider' }, 'or join friends'),
        h('div', { class: 'row' },
          textInput('code', { class: 'code', maxlength: 4, placeholder: 'CODE', onkeydown: onEnter(joinRoom) }),
          h('button', { class: 'btn fixed', style: 'width:auto', onclick: joinRoom }, 'Join')))),
      sec('localbtn', null, h('div', { class: 'card' },
        h('h3', null, 'Only one phone?'),
        h('p', { class: 'muted small' }, 'Pass the device around the circle. Everyone peeks at their word in private, then give clues out loud.'),
        h('button', { class: 'btn ghost', onclick: startLocalSetup }, 'Play by passing the device'))),
      sec('how', null, h('details', null,
        h('summary', null, 'How to play'),
        h('ol', null,
          h('li', null, '3 to 20 players. Everybody sees a secret word from the same category.'),
          h('li', null, 'But one player\'s word is slightly different, and they do not know it. They only know they must blend in.'),
          h('li', null, 'Take turns giving a one-word clue. Do not say your word and do not repeat clues.'),
          h('li', null, 'Discuss, then vote on who the imposter is.'),
          h('li', null, 'Crew wins by voting out the imposter. The imposter wins if an innocent is voted out, or if they are caught but guess the crew\'s word.')))),
    ];
  }

  function createRoom() {
    const name = getName();
    if (!name) return;
    socket.emit('create', { name }, joined);
  }

  function joinRoom() {
    const name = getName();
    if (!name) return;
    const code = (drafts.code || '').trim().toUpperCase();
    if (code.length !== 4) return toast('Enter the 4-letter room code.');
    socket.emit('join', { name, code, playerId: null }, joined);
  }

  // ---------- ONLINE ----------
  function onlineView() {
    const g = S.game;
    const isHost = S.hostId === S.me;
    const byId = (id) => S.players.find((p) => p.id === id);
    const nameOf = (id) => (byId(id) ? byId(id).name : '?');
    const roomChip = {
      sig: S.code,
      node: [h('span', { class: 'chip' }, 'Room ', h('b', null, S.code)), h('button', { class: 'btn ghost small', onclick: leaveRoom }, 'Leave')],
    };
    const out = [topbar(roomChip)];

    const myWordCard = () => sec('word', { w: g.myWord, c: g.category, p: S.phase },
      wordCard(g.myWord, g.category, showWord, (v) => { showWord = v; }));

    const chatSecs = () => [
      sec('chatlog', g.chat.length, h('div', { class: 'card' }, h('h3', null, 'Chat'),
        h('div', { class: 'chatlog' }, g.chat.length
          ? g.chat.map((m, i) => mark(h('div', { class: 'msg' + (m.playerId === S.me ? ' mine' : '') },
            avatar(m.name, 'sm'),
            h('div', { class: 'bub' }, h('b', null, m.name), m.text)), 'm:' + i + ':' + m.name + ':' + m.text))
          : h('div', { class: 'muted small' }, 'No messages yet. Ask questions, defend yourself!')))),
      sec('chatin', null, h('div', { class: 'row' },
        textInput('chat', { maxlength: 200, placeholder: 'Say something...', onkeydown: onEnter(sendChat) }),
        h('button', { class: 'btn fixed', style: 'width:auto', onclick: sendChat }, 'Send'))),
    ];

    const hostBtn = (key, label, evt, cls) => sec(key, [label, isHost], isHost
      ? h('button', { class: 'btn ' + (cls || 'ghost'), onclick: () => socket.emit(evt) }, label)
      : h('div', { class: 'muted small center' }, 'Waiting for the host to continue...'));

    if (S.phase === 'lobby') {
      const full = S.players.length;
      out.push(
        sec('code', S.code, h('div', { class: 'card' },
          h('div', { class: 'muted center small' }, 'Share this code with friends'),
          h('div', { class: 'roomcode' }, S.code.split('').map((ch, i) => h('span', { class: 'tile', style: '--n:' + i }, ch))),
          h('button', { class: 'btn ghost', onclick: shareLink }, 'Copy invite link'))),
        sec('lobbyplayers', S.players.map((p) => [p.id, p.name, p.connected]).concat(S.hostId), playersCard('Players', S.players.map((p) => ({
          key: p.id, host: p.id === S.hostId, name: p.name, off: !p.connected,
          tags: [p.id === S.hostId ? { text: 'host', cls: 'host' } : null, p.id === S.me ? { text: 'you' } : null].filter(Boolean),
        })))));
      out.push(sec('settings', { s: S.settings, host: isHost, n: full }, isHost ? settingsCard() : h('div', { class: 'card muted small center' },
        modeLabel(S.settings.mode) + '  |  ' + plural(Math.min(S.settings.imposters, maxImposters(full)), 'imposter')
        + '  |  Last guess: ' + (S.settings.guess ? 'on' : 'off')
        + '  |  Discussion: ' + S.settings.discussion + 's  |  Category: ' + (S.settings.category || 'random'))));
      out.push(sec('startbtn', { host: isHost, n: full }, isHost
        ? h('button', { class: 'btn primary', disabled: full < S.minPlayers, onclick: () => socket.emit('start', null, (r) => r && r.error && toast(r.error)) },
          full < S.minPlayers ? 'Need ' + S.minPlayers + '+ players (' + full + ')' : 'Start game')
        : h('div', { class: 'muted center' }, 'Waiting for the host to start...')));
      return out;
    }

    // In-game: everything below needs S.game.
    const turnId = g.currentTurnId;
    const roster = sec('roster', S.players.map((p) => [p.id, p.connected, p.ready, p.voted, p.wantsVote, p.score, p.alive]).concat([S.phase, turnId]),
      playersCard('Players', S.players.map((p) => {
        const tags = [];
        if (S.phase === 'reveal' && p.ready) tags.push({ text: 'ready', cls: 'ok' });
        if (S.phase === 'discussion' && p.alive && p.wantsVote) tags.push({ text: 'ready to vote', cls: 'ok' });
        if (S.phase === 'voting' && p.voted) tags.push({ text: 'voted', cls: 'ok' });
        if (p.id === S.hostId) tags.push({ text: 'host', cls: 'host' });
        if (p.id === S.me) tags.push({ text: 'you' });
        if (!p.alive) tags.push({ text: 'out', cls: 'host' });
        if (S.phase === 'result') tags.push({ text: p.score + ' pts' });
        return { key: p.id, host: p.id === S.hostId, name: p.name, off: !p.connected || !p.alive, turn: p.id === turnId, tags };
      })));

    if (S.phase === 'reveal') {
      const me = byId(S.me);
      const waiting = S.players.filter((p) => p.connected && !p.ready).length;
      out.push(
        sec('intro', null, h('div', { class: 'card' },
          h('h2', null, 'Your secret word'),
          h('p', { class: 'muted' }, g.imposterCount > 1
            ? 'Everyone has a word from this category. ' + g.imposterCount + ' players have a word that is a little different. Give clues that prove you know your word without saying it.'
            : 'Everyone has a word from this category. Someone\'s word is a little different. Give clues that prove you know your word without saying it.'))),
        myWordCard(),
        sec('readybtn', { r: me.ready, w: waiting, host: isHost }, h('div', { class: 'card' },
          me.ready
            ? h('p', { class: 'center muted' }, 'Waiting for ' + waiting + ' more player' + (waiting === 1 ? '' : 's') + '...')
            : h('button', {
              class: 'btn primary',
              onclick: () => {
                showWord = false;
                const wc = app.querySelector('.wordcard');
                if (wc) wc.classList.remove('flipped');
                socket.emit('ready');
              },
            }, 'I\'ve seen my word'),
          isHost && me.ready ? h('button', { class: 'btn ghost', onclick: () => socket.emit('forceContinue') }, 'Start without waiting') : null)),
        roster);
      return out;
    }

    if (S.phase === 'clues') {
      const myTurn = turnId === S.me;
      out.push(
        sec('clueinfo', { r: g.round, a: g.alive.length, i: g.impLeft }, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Clue time'), h('span', { class: 'chip fixed' }, S.settings.mode === 'elimination' ? 'Round ' + g.round + '  |  ' + g.alive.length + ' left' : 'Round ' + g.round)),
          g.imposterCount > 1 ? h('p', { class: 'muted small' }, 'Hunting ' + g.imposterCount + ' imposters. Still hiding: ' + g.impLeft) : null)),
        myWordCard(),
        sec('clueinput', { my: myTurn, t: turnId, host: isHost }, h('div', { class: 'card' + (myTurn ? ' yourturn' : '') },
          myTurn
            ? [
              h('span', { class: 'turnbadge' }, 'Your turn'),
              h('h3', null, 'Your turn! Give a one-word clue'),
              textInput('clue', { maxlength: 24, placeholder: 'One word...', onkeydown: onEnter(sendClue) }),
              h('button', { class: 'btn primary', onclick: sendClue }, 'Send clue'),
            ]
            : h('h3', { class: 'center' }, 'Waiting for ' + nameOf(turnId) + '...'),
          isHost && !myTurn ? h('button', { class: 'btn ghost small', onclick: () => socket.emit('skipTurn') }, 'Skip ' + nameOf(turnId)) : null)),
        sec('board', { c: g.clues, r: g.round, t: turnId }, clueBoard(g.order, g.clues, 0, g.round, turnId, nameOf)),
        roster,
        ...chatSecs());
      return out;
    }

    if (S.phase === 'discussion') {
      const iAmIn = g.alive.includes(S.me);
      const voters = S.players.filter((p) => p.alive && p.connected);
      const wanting = voters.filter((p) => p.wantsVote).length;
      const need = Math.floor(voters.length / 2) + 1;
      const mine = !!byId(S.me).wantsVote;
      out.push(
        sec('discinfo', g.endsAt, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Round ' + g.round + ' done'), h('div', { class: 'fixed' }, ring(g.endsAt, S.settings.discussion))),
          h('p', { class: 'muted small' }, 'Who gave a suspicious clue? Talk it out, then decide. If most players are ready to vote, voting starts. When the timer ends without a majority, another clue round begins.'))),
        sec('wantvote', { m: mine, w: wanting, n: need, v: voters.length, i: iAmIn, host: isHost }, h('div', { class: 'card' },
          h('div', { class: 'center' }, h('b', null, wanting + ' of ' + voters.length + ' ready to vote'), h('span', { class: 'muted small' }, '  (' + need + ' needed)')),
          h('div', { class: 'meter' }, h('i', { style: 'width:' + (voters.length ? (wanting / voters.length) * 100 : 0) + '%' })),
          iAmIn
            ? h('button', { class: 'btn ' + (mine ? 'ghost' : 'primary'), onclick: () => socket.emit('wantVote', !mine) }, mine ? 'Not ready yet, take back' : 'Ready to vote')
            : h('p', { class: 'center muted small' }, 'You are out of the game.'),
          isHost ? h('div', { class: 'row' },
            h('button', { class: 'btn ghost small', onclick: () => socket.emit('startVote') }, 'Vote now (host)'),
            h('button', { class: 'btn ghost small', onclick: () => socket.emit('anotherRound') }, 'Another clue round (host)')) : null)),
        myWordCard(),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        ...chatSecs(),
        roster);
      return out;
    }

    if (S.phase === 'voting') {
      const iAmIn = g.alive.includes(S.me);
      const elim = S.settings.mode === 'elimination';
      out.push(
        sec('voteinfo', { in: iAmIn, e: elim, t: g.endsAt }, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, elim ? 'Vote someone out' : 'Vote'), h('div', { class: 'fixed' }, ring(g.endsAt, VOTE_SECONDS))),
          h('p', { class: 'muted small' }, iAmIn
            ? (elim ? 'The player with the most votes is eliminated. A tie means nobody goes. You can change your vote until everyone has voted.' : 'Who is the imposter? You can change your vote until everyone has voted.')
            : 'You are out of the game. Watch the others vote.'))),
        sec('votes', { v: g.myVote, a: g.alive, in: iAmIn }, h('div', { class: 'votes' },
          iAmIn ? S.players.filter((p) => p.id !== S.me && g.alive.includes(p.id)).map((p) => h('button', {
            class: 'votebtn' + (g.myVote === p.id ? ' sel' : ''),
            onclick: () => socket.emit('vote', p.id, (r) => r && r.error && toast(r.error)),
          }, avatar(p.name), h('span', { class: 'nm' }, p.name),
          g.myVote === p.id ? h('span', { class: 'chk' }, icon('check')) : null)) : null)),
        sec('voteprog', S.players.filter((p) => p.alive && p.connected).map((p) => p.voted), (function () {
          const voters = S.players.filter((p) => p.alive && p.connected);
          const done = voters.filter((p) => p.voted).length;
          return h('div', { class: 'card' },
            h('div', { class: 'center small' }, h('b', null, done + ' of ' + voters.length), ' votes in'),
            h('div', { class: 'meter' }, h('i', { style: 'width:' + (voters.length ? (done / voters.length) * 100 : 0) + '%' })));
        })()),
        myWordCard(),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        ...chatSecs(),
        hostBtn('endvote', 'End voting now', 'forceContinue'),
        roster);
      return out;
    }

    if (S.phase === 'voteResult') {
      const lv = g.lastVote;
      const rows = S.players.filter((p) => lv.counts[p.id] != null).map((p) => ({ name: p.name, n: lv.counts[p.id] })).sort((a, b) => b.n - a.n);
      out.push(
        sec('vr', [lv, g.endsAt], h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, lv.eliminatedId ? nameOf(lv.eliminatedId) + ' is out!' : 'Tie - nobody is out'), h('div', { class: 'fixed' }, ring(g.endsAt, RESULT_SECONDS))),
          h('p', null, voteResultText(lv.eliminatedId ? nameOf(lv.eliminatedId) : '', !!lv.eliminatedId, lv.wasImposter, lv.impLeft, lv.remaining, g.imposterCount > 1)),
          voteRows(rows))),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        hostBtn('nextround', 'Next round', 'forceContinue', 'primary'),
        roster);
      return out;
    }

    if (S.phase === 'guess') {
      const imGuesser = g.guesserId === S.me;
      out.push(
        sec('guessinfo', { me: imGuesser, t: g.endsAt }, h('div', { class: 'card' + (imGuesser ? ' danger' : '') },
          imGuesser
            ? [
              h('h2', null, 'You were caught!'),
              h('p', { class: 'muted' }, 'You were ' + (g.imposterCount > 1 ? 'an' : 'the') + ' imposter, and your word was different from the crew\'s. You get one guess at the crew\'s secret word. Get it right and you steal the win for the imposters.'),
              h('div', { class: 'chip' }, 'Category: ' + g.category + '  |  Your word: ' + g.myWord),
              textInput('guess', { maxlength: 60, placeholder: 'The crew\'s word...', onkeydown: onEnter(sendGuess) }),
              h('button', { class: 'btn primary', onclick: sendGuess }, 'Submit guess'),
            ]
            : [
              h('h2', null, nameOf(g.guesserId) + ' was ' + (g.imposterCount > 1 ? 'an' : 'the') + ' imposter!'),
              h('p', { class: 'muted' }, 'The group caught them, but they get one last guess at the crew\'s word. If they get it right, they steal the win...'),
            ],
          h('div', { class: 'center' }, ring(g.endsAt, GUESS_SECONDS)))),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        isHost ? sec('skipguess', null, h('button', { class: 'btn ghost small', onclick: () => socket.emit('forceContinue') }, 'Skip guess')) : sec('noskip', null, h('div')));
      return out;
    }

    if (S.phase === 'result') {
      const res = g.result;
      resultBlock(res, nameOf, S.players.map((p) => p.id)).forEach((n, i) => out.push(sec('res' + i, res, n)));
      out.push(
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        sec('score', S.players.map((p) => [p.id, p.score]), h('div', { class: 'card' },
          h('h3', null, 'Scoreboard'),
          S.players.slice().sort((a, b) => b.score - a.score).map((p, i) => h('div', { class: 'tablerow' },
            h('span', null, avatar(p.name, 'sm'), p.name, i === 0 && p.score > 0 ? icon('crown', 'medal') : null), h('b', null, p.score))))),
        sec('again', { host: isHost }, isHost
          ? h('button', { class: 'btn primary', onclick: () => socket.emit('playAgain') }, 'Play again')
          : h('div', { class: 'muted center' }, 'Waiting for the host to start another round...')));
      return out;
    }
    return out;
  }

  const MODES = [['single', 'Surviving one vote (classic)'], ['elimination', 'Surviving until 2 are left (vote every round)']];
  const modeLabel = (m) => (MODES.find((x) => x[0] === m) || MODES[0])[1];

  // The crew must start as a majority, so imposters stay below half of the players.
  const maxImposters = (n) => Math.max(1, Math.floor((n - 1) / 2));
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const GUESS_OPTIONS = [['true', 'Caught imposter gets one last guess at the crew word'], ['false', 'No guess: once caught, they are out']];

  function modeHelp(mode, imposters) {
    if (imposters > 1) {
      return 'Several imposters means elimination rounds. After each clue round the group can vote one player out. The crew wins when every imposter is caught, and the imposters win when they match the crew in number.';
    }
    return mode === 'elimination'
      ? 'After each clue round the group can vote one player out, or play another clue round. It goes on until the imposter is caught or only 2 players are left.'
      : 'After each clue round the group can vote or play another clue round. There is only one vote. If the imposter is not caught in it, the imposter wins.';
  }

  function settingsCard() {
    const s = S.settings;
    const max = maxImposters(S.players.length);
    const imposters = Math.min(s.imposters, max);
    if (drafts.discussion == null) drafts.discussion = String(s.discussion);
    if (drafts.category == null) drafts.category = s.category;
    if (drafts.mode == null) drafts.mode = s.mode;
    if (drafts.imposters == null) drafts.imposters = String(s.imposters);
    if (drafts.guess == null) drafts.guess = String(s.guess);
    const push = () => {
      if (Number(drafts.imposters) > 1) drafts.mode = 'elimination';
      socket.emit('settings', {
        discussion: drafts.discussion, category: drafts.category, mode: drafts.mode,
        imposters: Number(drafts.imposters) || 1, guess: drafts.guess !== 'false',
      });
    };
    const sel = (key, options, shown) => {
      const value = shown != null ? shown : String(s[key]);
      const el = selectInput(key, options, value);
      el.value = value;
      el.addEventListener('change', push);
      return el;
    };
    const impOptions = Array.from({ length: max }, (_, i) => [String(i + 1), plural(i + 1, 'imposter')]);
    const modeSel = sel('mode', MODES);
    if (imposters > 1) modeSel.disabled = true;
    return h('div', { class: 'card' },
      h('h3', null, 'Game settings'),
      h('div', { class: 'field' }, h('label', null, 'Number of imposters'), sel('imposters', impOptions, String(imposters))),
      h('p', { class: 'muted small' }, 'With ' + plural(S.players.length, 'player') + ' you can have up to ' + plural(max, 'imposter') + '. Invite more friends to unlock more.'),
      h('div', { class: 'field' }, h('label', null, 'When an imposter is caught...'), sel('guess', GUESS_OPTIONS, String(s.guess))),
      h('div', { class: 'field' }, h('label', null, 'Imposter wins when...'), modeSel),
      h('p', { class: 'muted small' }, modeHelp(s.mode, imposters)),
      h('div', { class: 'field' }, h('label', null, 'Category'),
        sel('category', [['', 'Random']].concat(Object.keys(Sh.WORDS).map((c) => [c, c])))),
      h('div', { class: 'field' }, h('label', null, 'Discussion time after each clue round'), sel('discussion', [['45', '45 sec'], ['90', '90 sec'], ['150', '2.5 min'], ['300', '5 min']])));
  }

  function shareLink() {
    const url = location.origin + '/?room=' + S.code;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('Invite link copied!'), () => toast(url));
    } else toast(url);
  }

  function sendClue() {
    socket.emit('clue', drafts.clue || '', (r) => {
      if (r && r.error) toast(r.error);
      else drafts.clue = '';
    });
  }
  function sendChat() {
    const t = (drafts.chat || '').trim();
    if (!t) return;
    socket.emit('chat', t);
    drafts.chat = '';
    const el = app.querySelector('[data-draft="chat"]');
    if (el) el.value = '';
  }
  function sendGuess() {
    socket.emit('guess', drafts.guess || '');
    drafts.guess = '';
  }

  // ---------- LOCAL (pass the device) ----------
  function startLocalSetup() {
    L = L || { names: ['Player 1', 'Player 2', 'Player 3'], category: '', mode: 'single', imposters: 1, guess: true };
    L.step = 'setup';
    mode = 'local';
    render();
  }

  function localView() {
    const wrap = (...kids) => [
      topbar({ sig: 'local', node: h('button', { class: 'btn ghost small', onclick: () => { mode = 'home'; render(); } }, 'Exit') }),
      ...kids,
    ];
    const g = L.game;
    const voter = g && g.alive ? g.alive[g.vi] : null;
    const nameOf = (i) => L.names[Number(i)];
    const n = L.names.length;

    if (L.step === 'setup') {
      const set = (k, v) => { L[k] = v; render(); };
      return wrap(h('div', { class: 'card' },
        h('h2', null, 'Pass the device'),
        h('p', { class: 'muted small' }, 'One device, taking turns. Enter names, then pass it around so each person can see their word in private.'),
        h('div', { class: 'stepper' },
          h('button', { onclick: () => { if (n > 3) { L.names.pop(); render(); } } }, '-'),
          h('div', { class: 'n' }, n),
          h('button', { onclick: () => { if (n < 20) { L.names.push('Player ' + (n + 1)); render(); } } }, '+')),
        L.names.map((nm, i) => h('input', {
          type: 'text', value: nm, maxlength: 16, autocomplete: 'off',
          oninput: (e) => { L.names[i] = e.target.value; },
        })),
        h('div', { class: 'field' }, h('label', null, 'Category'),
          h('select', { value: L.category, onchange: (e) => { L.category = e.target.value; } },
            [['', 'Random']].concat(Object.keys(Sh.WORDS).map((c) => [c, c])).map(([v, l]) => h('option', { value: v }, l)))),
        h('div', { class: 'field' }, h('label', null, 'Number of imposters'),
          h('select', {
            'data-draft': 'limposters',
            value: String(localImposters()),
            onchange: (e) => { L.imposters = Number(e.target.value); if (L.imposters > 1) L.mode = 'elimination'; render(); },
          }, Array.from({ length: maxImposters(n) }, (_, i) => h('option', { value: String(i + 1) }, plural(i + 1, 'imposter'))))),
        h('p', { class: 'muted small' }, 'With ' + plural(n, 'player') + ' you can have up to ' + plural(maxImposters(n), 'imposter') + '. Add players to unlock more.'),
        h('div', { class: 'field' }, h('label', null, 'When an imposter is caught...'),
          h('select', { 'data-draft': 'lguess', value: String(L.guess), onchange: (e) => { L.guess = e.target.value !== 'false'; render(); } },
            GUESS_OPTIONS.map(([v, l]) => h('option', { value: v }, l)))),
        h('div', { class: 'field' }, h('label', null, 'Imposter wins when...'),
          h('select', {
            value: L.mode, disabled: localImposters() > 1,
            onchange: (e) => { L.mode = e.target.value; render(); },
          }, MODES.map(([v, l]) => h('option', { value: v }, l)))),
        h('p', { class: 'muted small' }, localImposters() > 1
          ? 'Several imposters means elimination rounds. After each clue round you choose: vote now, or play another clue round. The crew wins when every imposter is caught, and the imposters win when they match the crew in number.'
          : L.mode === 'elimination'
            ? 'After each clue round you choose: vote now, or play another clue round. Each vote knocks one player out, and it goes on until the imposter is caught or only 2 players are left.'
            : 'After each clue round you choose: vote now, or play another clue round. There is only one vote. If the imposter is not caught in it, the imposter wins.'),
        h('button', { class: 'btn primary', onclick: localStart }, 'Start game')));
    }

    if (L.step === 'pass') {
      return wrap(h('div', { class: 'card passcard' },
        h('p', { class: 'muted' }, 'Pass the device to'),
        avatar(nameOf(L.i), 'xl'),
        h('div', { class: 'who' }, nameOf(L.i)),
        h('p', { class: 'muted small' }, 'Only ' + nameOf(L.i) + ' should look at the screen.'),
        h('button', { class: 'btn primary', onclick: () => { L.step = 'word'; render(); } }, 'I\'m ' + nameOf(L.i) + ' - show my word')));
    }

    if (L.step === 'word') {
      const last = L.i === n - 1;
      const card = wordCard(g.words[L.i], g.category, false);
      setTimeout(() => card.classList.add('flipped'), 450);
      return wrap(
        card,
        h('div', { class: 'card' },
          h('p', { class: 'muted small center' }, 'Someone\'s word is a little different. Give clues without saying your word.'),
          h('button', { class: 'btn primary', onclick: () => { if (last) { L.step = 'clues'; } else { L.i++; L.step = 'pass'; } render(); } },
            last ? 'Hide & start the clues' : 'Hide & pass it on')));
    }

    if (L.step === 'clues') {
      const cur = g.order[g.turn];
      return wrap(
        h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Clue time'), h('span', { class: 'chip fixed' }, L.mode === 'elimination' ? 'Round ' + g.round + '  |  ' + g.alive.length + ' left' : 'Round ' + g.round)),
          h('div', { class: 'passcard', style: 'padding:8px 0' },
            h('p', { class: 'muted' }, 'It\'s'), avatar(nameOf(cur), 'lg'), h('div', { class: 'who' }, nameOf(cur)), h('p', { class: 'muted' }, 'turn')),
          h('p', { class: 'muted small center' }, 'Say a one-word clue out loud, or type it below.'),
          h('input', { type: 'text', id: 'lclue', placeholder: 'Clue (optional)', maxlength: 24, autocomplete: 'off', onkeydown: onEnter(localClue) }),
          h('button', { class: 'btn primary', onclick: localClue }, 'Done')),
        clueBoard(g.order.map(String), g.clues, 0, g.round, String(cur), nameOf));
    }

    if (L.step === 'discuss') {
      return wrap(
        h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Round ' + g.round + ' done'), h('span', { class: 'chip fixed' }, g.alive.length + ' players')),
          h('p', { class: 'muted' }, 'Talk it out. Who gave a suspicious clue? Then decide: vote now, or give everyone another clue.'),
          h('button', { class: 'btn primary', onclick: () => { L.step = 'votepass'; g.vi = 0; g.votes = {}; render(); } }, 'Vote now'),
          h('button', { class: 'btn ghost', onclick: localAnotherRound }, 'Another clue round')),
        clueBoard(g.order.map(String), g.clues, 0, null, null, nameOf));
    }

    if (L.step === 'votepass') {
      return wrap(h('div', { class: 'card passcard' },
        h('p', { class: 'muted' }, 'Pass the device to'),
        avatar(nameOf(voter), 'xl'),
        h('div', { class: 'who' }, nameOf(voter)),
        h('p', { class: 'muted small' }, 'Time to vote in private.'),
        h('button', { class: 'btn primary', onclick: () => { L.step = 'vote'; L.pick = null; render(); } }, 'I\'m ' + nameOf(voter) + ' - let me vote')));
    }

    if (L.step === 'vote') {
      return wrap(h('div', { class: 'card' },
        h('h2', null, nameOf(voter) + ', who is the imposter?'),
        h('div', { class: 'votes' }, L.names.map((nm, i) => i === voter || !g.alive.includes(i) ? null : h('button', {
          class: 'votebtn' + (L.pick === i ? ' sel' : ''),
          onclick: () => { L.pick = i; render(); },
        }, avatar(nm), h('span', { class: 'nm' }, nm), L.pick === i ? h('span', { class: 'chk' }, icon('check')) : null))),
        h('button', { class: 'btn primary', disabled: L.pick == null, onclick: localVote }, 'Confirm vote')));
    }

    if (L.step === 'voteresult') {
      const lv = g.lastVote;
      const out = lv.eliminated != null;
      const rows = g.alive.concat(out ? [Number(lv.eliminated)] : []).map((i) => ({ n: nameOf(i), c: lv.counts[String(i)] || 0 })).sort((x, y) => y.c - x.c);
      return wrap(h('div', { class: 'card' },
        h('h2', null, out ? nameOf(lv.eliminated) + ' is out!' : 'Tie - nobody is out'),
        h('p', null, voteResultText(out ? nameOf(lv.eliminated) : '', out, lv.wasImposter, lv.impLeft, g.alive.length, g.imposters.length > 1)),
        voteRows(rows.map((r) => ({ name: r.n, n: r.c }))),
        h('button', { class: 'btn primary', onclick: localNextRound }, 'Next round')),
        clueBoard(g.order.map(String), g.clues, 0, null, null, nameOf));
    }

    if (L.step === 'guess') {
      const a = g.imposters.length > 1 ? 'an' : 'the';
      return wrap(h('div', { class: 'card' },
        h('h2', null, nameOf(g.eliminated) + ' was ' + a + ' imposter!'),
        h('p', { class: 'muted' }, 'Caught! But ' + nameOf(g.eliminated) + ' gets one guess at the crew\'s secret word. If it\'s right, they steal the win.'),
        h('div', { class: 'chip' }, 'Category: ' + g.category),
        h('input', { type: 'text', id: 'lguess', placeholder: 'The crew\'s word...', maxlength: 60, autocomplete: 'off', onkeydown: onEnter(localGuess) }),
        h('button', { class: 'btn primary', onclick: localGuess }, 'Submit guess')));
    }

    if (L.step === 'result') {
      const nodes = resultBlock(g.result, nameOf, L.names.map((_, i) => String(i)));
      return wrap(...nodes,
        clueBoard(g.order.map(String), g.clues, 0, null, null, nameOf),
        h('div', { class: 'card' },
          h('button', { class: 'btn primary', onclick: localStart }, 'Play again (same players)'),
          h('button', { class: 'btn ghost', onclick: () => { L.step = 'setup'; render(); } }, 'Change players or settings')));
    }
    return wrap();
  }

  // More imposters than the crew can afford are trimmed when the player count shrinks.
  function localImposters() { return Math.min(L.imposters, maxImposters(L.names.length)); }

  function localStart() {
    seen.clear();
    L.names = L.names.map((nm, i) => nm.trim() || 'Player ' + (i + 1));
    const w = Sh.pickWords(L.category);
    const n = L.names.length;
    const imposters = Sh.shuffle(L.names.map((_, i) => i)).slice(0, localImposters());
    L.game = {
      category: w.category, civWord: w.civWord, impWord: w.impWord, imposters,
      words: L.names.map((_, i) => (imposters.includes(i) ? w.impWord : w.civWord)),
      order: Sh.shuffle(L.names.map((_, i) => i)),
      alive: L.names.map((_, i) => i), vi: 0, lastVote: null,
      turn: 0, round: 1, clues: [], votes: {}, result: null,
    };
    L.step = 'pass';
    L.i = 0;
    render();
  }

  function localClue() {
    const g = L.game;
    const cur = g.order[g.turn];
    const el = document.getElementById('lclue');
    const text = el ? el.value.trim() : '';
    if (text) {
      const problem = Sh.clueProblem(text, g.words[cur], g.clues.map((c) => c.text));
      if (problem) return toast(problem);
    }
    g.clues.push({ playerId: String(cur), name: L.names[cur], text: text || '(said aloud)', round: g.round });
    g.turn++;
    if (g.turn >= g.order.length) {
      g.turn = 0;
      L.step = 'discuss';
    }
    render();
  }

  function localVote() {
    const g = L.game;
    g.votes[String(g.alive[g.vi])] = String(L.pick);
    g.vi++;
    if (g.vi < g.alive.length) { L.step = 'votepass'; return render(); }
    const { counts, eliminatedId } = Sh.tally(g.votes, g.alive.map(String));
    g.counts = counts;
    g.eliminated = eliminatedId;
    const caught = eliminatedId != null && g.imposters.map(String).includes(eliminatedId);
    if (caught && L.guess) { L.step = 'guess'; return render(); }
    localSettle(null);
  }

  function localSettle(guess) {
    const g = L.game;
    const out = Sh.settleVote({
      mode: L.mode,
      lastGuess: L.guess,
      imposterIds: g.imposters.map(String),
      alive: g.alive.map(String),
      eliminatedId: g.eliminated,
      guess,
      civWord: g.civWord,
    });
    if (L.mode === 'elimination' && g.eliminated != null) g.alive = g.alive.filter((i) => String(i) !== g.eliminated);
    if (out.winner) return localFinish(out.winner, out.reason, guess);
    g.lastVote = {
      counts: g.counts,
      eliminated: g.eliminated,
      wasImposter: g.eliminated != null && g.imposters.map(String).includes(g.eliminated),
      impLeft: g.imposters.filter((i) => g.alive.includes(i)).length,
    };
    L.step = 'voteresult';
    render();
  }

  function localNextRound() {
    const g = L.game;
    g.order = g.order.filter((i) => g.alive.includes(i));
    g.turn = 0;
    g.round++;
    g.votes = {};
    L.step = 'clues';
    render();
  }

  function localAnotherRound() {
    const g = L.game;
    g.turn = 0;
    g.round++;
    L.step = 'clues';
    render();
  }

  function localGuess() {
    const el = document.getElementById('lguess');
    localSettle(el ? el.value.trim() : '');
  }

  function localFinish(winner, reason, guess) {
    const g = L.game;
    g.result = {
      winner, reason, imposterIds: g.imposters.map(String), eliminatedId: g.eliminated,
      civWord: g.civWord, impWord: g.impWord, guess, counts: g.counts,
    };
    L.step = 'result';
    render();
    resultFx(winner === 'crew');
  }

  // ---------- render ----------
  function render() {
    let nodes;
    if (mode === 'online' && S) nodes = onlineView();
    else if (mode === 'local' && L) nodes = localView();
    else { mode = 'home'; nodes = homeView(); }
    // Local screens re-render fully on every step; force replacement.
    if (mode === 'local') nodes.forEach((n) => { n.dataset.sig = String(Math.random()); });
    patch(nodes);
    commitSeen();
    const key = viewKey();
    if (key !== lastKey) {
      lastKey = key;
      if (!/:result:/.test(key)) clearTimeout(fxTimer);
      enterAnimate(key);
    }
  }

  render();
})();
