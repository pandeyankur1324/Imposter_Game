(function () {
  const Sh = window.ImposterShared;
  const app = document.getElementById('app');
  const socket = io();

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

  function tick() {
    app.querySelectorAll('[data-endsat]').forEach((el) => {
      const left = Math.max(0, Math.round((Number(el.dataset.endsat) - Date.now()) / 1000));
      el.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    });
  }
  setInterval(tick, 500);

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
    if (st.phase === 'reveal' && (!S || S.phase !== 'reveal')) showWord = false;
    S = st;
    mode = 'online';
    render();
  });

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
      h('div', { class: 'logo' }, 'IMPOS', h('span', null, 'TER')),
      h('div', { class: 'right' }, right ? right.node : null)));
  }

  function playersCard(title, list, extra) {
    return h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h3', null, title), h('div', { class: 'muted small', style: 'text-align:right' }, list.length + ' players')),
      h('div', { class: 'players' }, list.map((p) => h('div', { class: 'player' + (p.turn ? ' turn' : '') + (p.off ? ' off' : '') },
        p.name,
        (p.tags || []).map((t) => h('span', { class: 'tag ' + (t.cls || '') }, t.text))))),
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
        kids.push(h('div', { class: 'clue' + (now ? ' now' : '') },
          h('span', null, nameOf(id)),
          c ? h('b', null, c.text) : h('span', { class: 'pending' }, now ? 'thinking...' : '-')));
      });
    }
    return h('div', { class: 'card' }, h('h3', null, 'Clues'), h('div', { class: 'board' }, kids));
  }

  function resultBlock(res, nameOf, ids) {
    const crew = res.winner === 'crew';
    const rows = ids.map((id) => ({ id, n: res.counts[id] || 0 })).sort((a, b) => b.n - a.n);
    return [
      h('div', { class: 'banner-result ' + (crew ? 'crew' : 'imp') },
        h('h2', null, crew ? 'CREW WINS' : 'IMPOSTER WINS'),
        h('p', null, res.reason)),
      h('div', { class: 'card' },
        h('h3', null, 'The reveal'),
        h('div', { class: 'reveal-grid' },
          h('div', null, h('div', { class: 'muted small' }, 'Imposter'), h('div', { class: 'v' }, nameOf(res.imposterId))),
          h('div', null, h('div', { class: 'muted small' }, 'Voted out'), h('div', { class: 'v' }, res.eliminatedId != null ? nameOf(res.eliminatedId) : 'Nobody (tie)')),
          h('div', null, h('div', { class: 'muted small' }, 'Crew word'), h('div', { class: 'v' }, res.civWord)),
          h('div', null, h('div', { class: 'muted small' }, 'Imposter word'), h('div', { class: 'v' }, res.impWord))),
        res.guess != null ? h('p', { class: 'center' }, 'Imposter guessed: ', h('b', null, res.guess || '(nothing)')) : null),
      h('div', { class: 'card' },
        h('h3', null, 'Votes'),
        rows.map((r) => h('div', { class: 'tablerow' }, h('span', null, nameOf(r.id)), h('b', null, r.n)))),
    ];
  }

  // ---------- HOME ----------
  function homeView() {
    return [
      sec('hero', null, h('div', { class: 'hero' },
        h('h1', null, 'IMPOS', h('span', null, 'TER')),
        h('p', null, 'The party word game. Everyone gets a word. One is different.'))),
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
        h('ul', null,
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

    const myWordCard = () => sec('word', { w: g.myWord, show: showWord, c: g.category, p: S.phase }, h('div', {
      class: 'card wordcard' + (showWord ? '' : ' hide'),
      onclick: () => { showWord = !showWord; render(); },
    },
    h('div', { class: 'cat' }, 'Category: ' + g.category),
    h('div', { class: 'big' }, showWord ? g.myWord : 'Tap to reveal your word'),
    h('div', { class: 'small' }, showWord ? 'Tap to hide' : 'Keep your screen private')));

    const chatSecs = () => [
      sec('chatlog', g.chat.length, h('div', { class: 'card' }, h('h3', null, 'Chat'),
        h('div', { class: 'chatlog' }, g.chat.length
          ? g.chat.map((m) => h('div', { class: 'msg' }, h('b', null, m.name), m.text))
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
          h('div', { class: 'roomcode' }, S.code),
          h('button', { class: 'btn ghost', onclick: shareLink }, 'Copy invite link'))),
        sec('lobbyplayers', S.players.map((p) => [p.id, p.name, p.connected]).concat(S.hostId), playersCard('Players', S.players.map((p) => ({
          name: p.name, off: !p.connected,
          tags: [p.id === S.hostId ? { text: 'host', cls: 'host' } : null, p.id === S.me ? { text: 'you' } : null].filter(Boolean),
        })))));
      out.push(sec('settings', { s: S.settings, host: isHost, n: full }, isHost ? settingsCard() : h('div', { class: 'card muted small center' },
        modeLabel(S.settings.mode) + '  |  Discussion: ' + S.settings.discussion + 's  |  Category: ' + (S.settings.category || 'random'))));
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
        return { name: p.name, off: !p.connected || !p.alive, turn: p.id === turnId, tags };
      })));

    if (S.phase === 'reveal') {
      const me = byId(S.me);
      const waiting = S.players.filter((p) => p.connected && !p.ready).length;
      out.push(
        sec('intro', null, h('div', { class: 'card' },
          h('h2', null, 'Your secret word'),
          h('p', { class: 'muted' }, 'Everyone has a word from this category. Someone\'s word is a little different. Give clues that prove you know your word without saying it.'))),
        myWordCard(),
        sec('readybtn', { r: me.ready, w: waiting, host: isHost }, h('div', { class: 'card' },
          me.ready
            ? h('p', { class: 'center muted' }, 'Waiting for ' + waiting + ' more player' + (waiting === 1 ? '' : 's') + '...')
            : h('button', { class: 'btn primary', onclick: () => { showWord = false; socket.emit('ready'); } }, 'I\'ve seen my word'),
          isHost && me.ready ? h('button', { class: 'btn ghost', onclick: () => socket.emit('forceContinue') }, 'Start without waiting') : null)),
        roster);
      return out;
    }

    if (S.phase === 'clues') {
      const myTurn = turnId === S.me;
      out.push(
        sec('clueinfo', { r: g.round, a: g.alive.length }, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Clue time'), h('span', { class: 'chip fixed' }, S.settings.mode === 'elimination' ? 'Round ' + g.round + '  |  ' + g.alive.length + ' left' : 'Round ' + g.round)))),
        myWordCard(),
        sec('clueinput', { my: myTurn, t: turnId, host: isHost }, h('div', { class: 'card' },
          myTurn
            ? [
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
        sec('discinfo', null, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, 'Round ' + g.round + ' done'), h('span', { class: 'chip fixed' }, h('span', { class: 'timer', 'data-endsat': g.endsAt }, ''))),
          h('p', { class: 'muted small' }, 'Who gave a suspicious clue? Talk it out, then decide. If most players are ready to vote, voting starts. When the timer ends without a majority, another clue round begins.'))),
        sec('wantvote', { m: mine, w: wanting, n: need, v: voters.length, i: iAmIn, host: isHost }, h('div', { class: 'card' },
          h('div', { class: 'center' }, h('b', null, wanting + ' of ' + voters.length + ' ready to vote'), h('span', { class: 'muted small' }, '  (' + need + ' needed)')),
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
        sec('voteinfo', { in: iAmIn, e: elim }, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, elim ? 'Vote someone out' : 'Vote'), h('span', { class: 'chip fixed' }, h('span', { class: 'timer', 'data-endsat': g.endsAt }, ''))),
          h('p', { class: 'muted small' }, iAmIn
            ? (elim ? 'The player with the most votes is eliminated. A tie means nobody goes. You can change your vote until everyone has voted.' : 'Who is the imposter? You can change your vote until everyone has voted.')
            : 'You are out of the game. Watch the others vote.'))),
        sec('votes', { v: g.myVote, a: g.alive, in: iAmIn }, h('div', { class: 'votes' },
          iAmIn ? S.players.filter((p) => p.id !== S.me && g.alive.includes(p.id)).map((p) => h('button', {
            class: 'votebtn' + (g.myVote === p.id ? ' sel' : ''),
            onclick: () => socket.emit('vote', p.id, (r) => r && r.error && toast(r.error)),
          }, h('span', null, p.name), g.myVote === p.id ? h('span', { class: 'tag ok' }, 'your vote') : null)) : null)),
        myWordCard(),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        ...chatSecs(),
        hostBtn('endvote', 'End voting now', 'forceContinue'),
        roster);
      return out;
    }

    if (S.phase === 'voteResult') {
      const lv = g.lastVote;
      const rows = S.players.filter((p) => lv.counts[p.id] != null).map((p) => ({ n: p.name, c: lv.counts[p.id] })).sort((a, b) => b.c - a.c);
      out.push(
        sec('vr', lv, h('div', { class: 'card' },
          h('div', { class: 'row' }, h('h2', null, lv.eliminatedId ? nameOf(lv.eliminatedId) + ' is out!' : 'Tie - nobody is out'), h('span', { class: 'chip fixed' }, h('span', { class: 'timer', 'data-endsat': g.endsAt }, ''))),
          h('p', null, lv.eliminatedId
            ? nameOf(lv.eliminatedId) + ' was NOT the imposter. The imposter is still among the ' + lv.remaining + ' players left.'
            : 'The vote was tied, so everyone stays. The imposter is still among the ' + lv.remaining + ' players left.'),
          rows.map((r) => h('div', { class: 'tablerow' }, h('span', null, r.n), h('b', null, r.c))))),
        sec('board', { c: g.clues }, clueBoard(g.order, g.clues, 0, null, null, nameOf)),
        hostBtn('nextround', 'Next round', 'forceContinue', 'primary'),
        roster);
      return out;
    }

    if (S.phase === 'guess') {
      const imGuesser = g.guesserId === S.me;
      out.push(
        sec('guessinfo', { me: imGuesser }, h('div', { class: 'card' },
          imGuesser
            ? [
              h('h2', null, 'You were caught!'),
              h('p', { class: 'muted' }, 'You were the imposter, and your word was different from the crew\'s. You get one guess at the crew\'s secret word. Get it right and you steal the win.'),
              h('div', { class: 'chip' }, 'Category: ' + g.category + '  |  Your word: ' + g.myWord),
              textInput('guess', { maxlength: 60, placeholder: 'The crew\'s word...', onkeydown: onEnter(sendGuess) }),
              h('button', { class: 'btn primary', onclick: sendGuess }, 'Submit guess'),
            ]
            : [
              h('h2', null, nameOf(g.guesserId) + ' was the imposter!'),
              h('p', { class: 'muted' }, 'The group caught them, but they get one last guess at the crew\'s word. If they get it right, they steal the win...'),
            ],
          h('div', { class: 'center' }, h('span', { class: 'timer', 'data-endsat': g.endsAt }, '')))),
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
          S.players.slice().sort((a, b) => b.score - a.score).map((p) => h('div', { class: 'tablerow' }, h('span', null, p.name), h('b', null, p.score))))),
        sec('again', { host: isHost }, isHost
          ? h('button', { class: 'btn primary', onclick: () => socket.emit('playAgain') }, 'Play again')
          : h('div', { class: 'muted center' }, 'Waiting for the host to start another round...')));
      return out;
    }
    return out;
  }

  const MODES = [['single', 'Surviving one vote (classic)'], ['elimination', 'Surviving until 2 are left (vote every round)']];
  const modeLabel = (m) => (MODES.find((x) => x[0] === m) || MODES[0])[1];

  function settingsCard() {
    const s = S.settings;
    if (drafts.discussion == null) drafts.discussion = String(s.discussion);
    if (drafts.category == null) drafts.category = s.category;
    if (drafts.mode == null) drafts.mode = s.mode;
    const push = () => socket.emit('settings', { discussion: drafts.discussion, category: drafts.category, mode: drafts.mode });
    const sel = (key, options) => {
      const el = selectInput(key, options, String(s[key]));
      el.value = String(s[key]);
      el.addEventListener('change', push);
      return el;
    };
    return h('div', { class: 'card' },
      h('h3', null, 'Game settings'),
      h('div', { class: 'field' }, h('label', null, 'Imposter wins when...'), sel('mode', MODES)),
      h('p', { class: 'muted small' }, s.mode === 'elimination'
        ? 'After each clue round the group can vote one player out, or play another clue round. It goes on until the imposter is caught or only 2 players are left.'
        : 'After each clue round the group can vote or play another clue round. There is only one vote. If the imposter is not caught in it, the imposter wins.'),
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
    L = L || { names: ['Player 1', 'Player 2', 'Player 3'], category: '', mode: 'single' };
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
        h('div', { class: 'field' }, h('label', null, 'Imposter wins when...'),
          h('select', { value: L.mode, onchange: (e) => { L.mode = e.target.value; render(); } },
            MODES.map(([v, l]) => h('option', { value: v }, l)))),
        h('p', { class: 'muted small' }, L.mode === 'elimination'
          ? 'After each clue round you choose: vote now, or play another clue round. Each vote knocks one player out, and it goes on until the imposter is caught or only 2 players are left.'
          : 'After each clue round you choose: vote now, or play another clue round. There is only one vote. If the imposter is not caught in it, the imposter wins.'),
        h('button', { class: 'btn primary', onclick: localStart }, 'Start game')));
    }

    if (L.step === 'pass') {
      return wrap(h('div', { class: 'card passcard' },
        h('p', { class: 'muted' }, 'Pass the device to'),
        h('div', { class: 'who' }, nameOf(L.i)),
        h('p', { class: 'muted small' }, 'Only ' + nameOf(L.i) + ' should look at the screen.'),
        h('button', { class: 'btn primary', onclick: () => { L.step = 'word'; render(); } }, 'I\'m ' + nameOf(L.i) + ' - show my word')));
    }

    if (L.step === 'word') {
      const last = L.i === n - 1;
      return wrap(
        h('div', { class: 'card wordcard' },
          h('div', { class: 'cat' }, 'Category: ' + g.category),
          h('div', { class: 'big' }, g.words[L.i]),
          h('div', { class: 'small' }, 'Remember it, then hide it.')),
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
            h('p', { class: 'muted' }, 'It\'s'), h('div', { class: 'who' }, nameOf(cur)), h('p', { class: 'muted' }, 'turn')),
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
        }, nm))),
        h('button', { class: 'btn primary', disabled: L.pick == null, onclick: localVote }, 'Confirm vote')));
    }

    if (L.step === 'voteresult') {
      const lv = g.lastVote;
      const out = lv.eliminated != null;
      const rows = g.alive.concat(out ? [Number(lv.eliminated)] : []).map((i) => ({ n: nameOf(i), c: lv.counts[String(i)] || 0 })).sort((x, y) => y.c - x.c);
      return wrap(h('div', { class: 'card' },
        h('h2', null, out ? nameOf(lv.eliminated) + ' is out!' : 'Tie - nobody is out'),
        h('p', null, (out ? nameOf(lv.eliminated) + ' was NOT the imposter.' : 'The vote was tied, so everyone stays.') + ' The imposter is still among the ' + g.alive.length + ' players left.'),
        rows.map((r) => h('div', { class: 'tablerow' }, h('span', null, r.n), h('b', null, r.c))),
        h('button', { class: 'btn primary', onclick: localNextRound }, 'Next round')),
        clueBoard(g.order.map(String), g.clues, 0, null, null, nameOf));
    }

    if (L.step === 'guess') {
      return wrap(h('div', { class: 'card' },
        h('h2', null, nameOf(g.imposter) + ' was the imposter!'),
        h('p', { class: 'muted' }, 'Caught! But ' + nameOf(g.imposter) + ' gets one guess at the crew\'s secret word. If it\'s right, they steal the win.'),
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

  function localStart() {
    L.names = L.names.map((nm, i) => nm.trim() || 'Player ' + (i + 1));
    const w = Sh.pickWords(L.category);
    const n = L.names.length;
    const imposter = Math.floor(Math.random() * n);
    L.game = {
      category: w.category, civWord: w.civWord, impWord: w.impWord, imposter,
      words: L.names.map((_, i) => (i === imposter ? w.impWord : w.civWord)),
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
    if (eliminatedId === String(g.imposter)) { L.step = 'guess'; return render(); }
    if (L.mode !== 'elimination') return localFinish(null);
    if (eliminatedId != null) g.alive = g.alive.filter((i) => String(i) !== eliminatedId);
    if (g.alive.length <= 2) return localFinish(null, 'Only two players are left and the imposter is still hiding. The imposter outlasted the crew!');
    g.lastVote = { counts, eliminated: eliminatedId };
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
    localFinish(el ? el.value.trim() : '');
  }

  function localFinish(guess, reasonOverride) {
    const g = L.game;
    const caught = g.eliminated === String(g.imposter);
    const right = caught && guess !== null && Sh.sameWord(guess, g.civWord);
    let winner, reason;
    if (!caught) {
      winner = 'imposter';
      reason = reasonOverride || (g.eliminated != null ? 'The group voted out an innocent player.' : 'The vote ended in a tie, so nobody was caught.');
    } else if (right) {
      winner = 'imposter';
      reason = 'The imposter was caught but guessed the secret word and stole the win!';
    } else {
      winner = 'crew';
      reason = 'The imposter was caught and guessed wrong.';
    }
    g.result = {
      winner, reason, imposterId: String(g.imposter), eliminatedId: g.eliminated,
      civWord: g.civWord, impWord: g.impWord, guess, counts: g.counts,
    };
    L.step = 'result';
    render();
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
  }

  render();
})();
