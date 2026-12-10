const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const S = require('./public/shared.js');

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 20;
const GUESS_SECONDS = 45;
const VOTE_SECONDS = 90;
const VOTE_RESULT_SECONDS = 15;

// The crew must start as a majority, so imposters stay below half of the players.
function maxImposters(n) { return Math.max(1, Math.floor((n - 1) / 2)); }

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = new Map(); // code -> room

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
    if (!rooms.has(c)) return c;
  }
}

function cleanName(n) {
  return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 16);
}

function findPlayer(room, id) {
  return room.players.find((p) => p.id === id);
}

function clearTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
}

function setTimer(room, ms, fn) {
  clearTimer(room);
  room.timer = setTimeout(() => {
    room.timer = null;
    fn();
  }, ms);
}

// Everything a given player is allowed to know right now.
function viewFor(room, pid) {
  const g = room.game;
  const view = {
    code: room.code,
    phase: room.phase,
    settings: room.settings,
    me: pid,
    hostId: room.hostId,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      score: p.score,
      ready: g ? !!g.ready[p.id] : false,
      wantsVote: g ? !!g.wantVote[p.id] : false,
      voted: g ? p.id in g.votes : false,
      alive: g ? g.alive.includes(p.id) : true,
    })),
  };
  if (g) {
    const me = findPlayer(room, pid);
    view.game = {
      category: g.category,
      myWord: me && g.words[pid],
      order: g.order,
      turnIndex: g.turnIndex,
      round: g.round,
      currentTurnId: room.phase === 'clues' ? g.order[g.turnIndex] : null,
      clues: g.clues,
      chat: g.chat,
      endsAt: g.endsAt,
      myVote: g.votes[pid] || null,
      alive: g.alive,
      lastVote: g.lastVote,
      imposterCount: g.imposterIds.length,
      impLeft: g.imposterIds.filter((id) => g.alive.includes(id)).length,
      guesserId: room.phase === 'guess' ? g.eliminatedId : null,
      result: room.phase === 'result' ? g.result : null,
    };
    if (room.phase === 'guess') view.game.eliminatedId = g.eliminatedId;
  }
  return view;
}

function broadcast(room) {
  room.players.forEach((p) => {
    if (p.socketId) io.to(p.socketId).emit('state', viewFor(room, p.id));
  });
}

function connectedPlayers(room) {
  return room.players.filter((p) => p.connected);
}

function startGame(room) {
  const { category, civWord, impWord } = S.pickWords(room.settings.category);
  const ids = room.players.map((p) => p.id);
  const count = Math.min(room.settings.imposters, maxImposters(ids.length));
  const imposterIds = S.shuffle(ids).slice(0, count);
  const words = {};
  ids.forEach((id) => (words[id] = imposterIds.includes(id) ? impWord : civWord));
  room.game = {
    category, civWord, impWord, imposterIds, words,
    order: S.shuffle(ids),
    alive: ids.slice(),
    lastVote: null,
    turnIndex: 0,
    round: 1,
    clues: [],
    chat: [],
    ready: {},
    wantVote: {},
    votes: {},
    endsAt: null,
    eliminatedId: null,
    result: null,
  };
  room.phase = 'reveal';
  clearTimer(room);
}

function beginClues(room) {
  room.phase = 'clues';
  room.game.turnIndex = 0;
  room.game.round = 1;
  skipAbsentTurns(room);
}

// Start another clue round with the players still in the game.
function nextRound(room) {
  const g = room.game;
  clearTimer(room);
  g.order = g.order.filter((id) => g.alive.includes(id));
  g.votes = {};
  g.wantVote = {};
  g.turnIndex = 0;
  g.round++;
  room.phase = 'clues';
  skipAbsentTurns(room);
}

// Advance past players who left; moves on to discussion after every player has given a clue.
function skipAbsentTurns(room) {
  const g = room.game;
  while (room.phase === 'clues') {
    if (g.turnIndex >= g.order.length) {
      return beginDiscussion(room);
    }
    const p = findPlayer(room, g.order[g.turnIndex]);
    if (p && p.connected) return;
    g.turnIndex++;
  }
}

function beginDiscussion(room) {
  room.phase = 'discussion';
  room.game.wantVote = {};
  room.game.endsAt = Date.now() + room.settings.discussion * 1000;
  setTimer(room, room.settings.discussion * 1000, () => {
    if (room.phase !== 'discussion') return;
    if (voteMajority(room)) beginVoting(room);
    else { nextRound(room); broadcast(room); }
  });
}

// More than half of the alive, connected players want to vote now.
function voteMajority(room) {
  const g = room.game;
  const voters = connectedPlayers(room).filter((p) => g.alive.includes(p.id));
  const wanting = voters.filter((p) => g.wantVote[p.id]).length;
  return voters.length > 0 && wanting * 2 > voters.length;
}

function maybeStartVoting(room) {
  if (room.phase === 'discussion' && voteMajority(room)) {
    clearTimer(room);
    beginVoting(room);
    return true;
  }
  return false;
}

function beginVoting(room) {
  if (room.phase !== 'discussion') return;
  room.phase = 'voting';
  room.game.votes = {};
  room.game.endsAt = Date.now() + VOTE_SECONDS * 1000;
  setTimer(room, VOTE_SECONDS * 1000, () => finishVoting(room));
  broadcast(room);
}

function finishVoting(room) {
  if (room.phase !== 'voting') return;
  const g = room.game;
  const { counts, eliminatedId } = S.tally(g.votes, g.alive);
  g.counts = counts;
  g.eliminatedId = eliminatedId;
  const caught = !!eliminatedId && g.imposterIds.includes(eliminatedId);
  if (caught && room.settings.guess) {
    room.phase = 'guess';
    g.endsAt = Date.now() + GUESS_SECONDS * 1000;
    setTimer(room, GUESS_SECONDS * 1000, () => settleVote(room, null));
    broadcast(room);
    return;
  }
  settleVote(room, null);
}

// Applies the vote outcome. guess is the caught imposter's last guess, or null when there was none.
function settleVote(room, guess) {
  const g = room.game;
  clearTimer(room);
  const out = S.settleVote({
    mode: room.settings.mode,
    lastGuess: room.settings.guess,
    imposterIds: g.imposterIds,
    alive: g.alive,
    eliminatedId: g.eliminatedId,
    guess,
    civWord: g.civWord,
  });
  if (room.settings.mode === 'elimination' && g.eliminatedId) g.alive = g.alive.filter((x) => x !== g.eliminatedId);
  if (out.winner) return finishGame(room, out.winner, out.reason, guess);
  g.lastVote = {
    counts: g.counts,
    eliminatedId: g.eliminatedId,
    wasImposter: !!g.eliminatedId && g.imposterIds.includes(g.eliminatedId),
    guess,
    remaining: g.alive.length,
    impLeft: g.imposterIds.filter((x) => g.alive.includes(x)).length,
    votes: g.votes,
  };
  room.phase = 'voteResult';
  g.endsAt = Date.now() + VOTE_RESULT_SECONDS * 1000;
  setTimer(room, VOTE_RESULT_SECONDS * 1000, () => { nextRound(room); broadcast(room); });
  broadcast(room);
}

function finishGame(room, winner, reason, guess) {
  const g = room.game;
  clearTimer(room);
  room.players.forEach((p) => {
    const isImp = g.imposterIds.includes(p.id);
    if (winner === 'imposter' && isImp) p.score += 2;
    if (winner === 'crew' && !isImp) p.score += 1;
  });
  g.result = {
    winner, reason,
    imposterIds: g.imposterIds,
    eliminatedId: g.eliminatedId,
    civWord: g.civWord,
    impWord: g.impWord,
    guess: guess === undefined ? null : guess,
    counts: g.counts || {},
    votes: g.votes,
  };
  room.phase = 'result';
  broadcast(room);
}

function removePlayer(room, pid) {
  const idx = room.players.findIndex((p) => p.id === pid);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  if (room.hostId === pid) {
    const next = connectedPlayers(room)[0] || room.players[0];
    room.hostId = next ? next.id : null;
  }
}

function afterDisconnect(room, pid) {
  if (!room.players.some((p) => p.connected)) {
    clearTimer(room);
    // Keep the room briefly so people can reconnect after a refresh.
    room.deleteAt = setTimeout(() => {
      if (!room.players.some((p) => p.connected)) rooms.delete(room.code);
    }, 10 * 60 * 1000);
    return;
  }
  if (room.hostId === pid) {
    const next = connectedPlayers(room)[0];
    if (next) room.hostId = next.id;
  }
  if (room.phase === 'lobby') {
    removePlayer(room, pid);
  } else if (room.phase === 'clues') {
    skipAbsentTurns(room);
  } else if (room.phase === 'discussion') {
    maybeStartVoting(room);
  } else if (room.phase === 'voting') {
    maybeFinishVoting(room);
  } else if (room.phase === 'reveal') {
    maybeFinishReveal(room);
  }
  broadcast(room);
}

function maybeFinishVoting(room) {
  const g = room.game;
  const pending = connectedPlayers(room).filter((p) => g.alive.includes(p.id) && !(p.id in g.votes));
  if (pending.length === 0) finishVoting(room);
}

function maybeFinishReveal(room) {
  const pending = connectedPlayers(room).filter((p) => !room.game.ready[p.id]);
  if (pending.length === 0 && room.phase === 'reveal') beginClues(room);
}

io.on('connection', (socket) => {
  let room = null;
  let pid = null;

  function attach(r, player) {
    room = r;
    pid = player.id;
    player.socketId = socket.id;
    player.connected = true;
    socket.join(r.code);
  }

  function guard(fn) {
    return (...args) => {
      try { fn(...args); } catch (e) { console.error(e); }
    };
  }

  socket.on('create', guard(({ name } = {}, ack) => {
    const nm = cleanName(name);
    if (!nm) return ack && ack({ error: 'Enter your name.' });
    const code = makeCode();
    const r = {
      code, hostId: null, players: [], phase: 'lobby', game: null, timer: null,
      settings: { discussion: 90, category: '', mode: 'single', imposters: 1, guess: true },
    };
    const player = { id: crypto.randomUUID(), name: nm, socketId: null, connected: true, score: 0 };
    r.players.push(player);
    r.hostId = player.id;
    rooms.set(code, r);
    attach(r, player);
    ack && ack({ ok: true, code, playerId: player.id });
    broadcast(r);
  }));

  socket.on('join', guard(({ name, code, playerId } = {}, ack) => {
    const r = rooms.get(String(code || '').trim().toUpperCase());
    if (!r) return ack && ack({ error: 'Room not found. Check the code.' });
    // Rejoin after refresh / lost connection.
    const existing = playerId && findPlayer(r, playerId);
    if (existing) {
      if (r.deleteAt) clearTimeout(r.deleteAt);
      attach(r, existing);
      ack && ack({ ok: true, code: r.code, playerId: existing.id });
      return broadcast(r);
    }
    const nm = cleanName(name);
    if (!nm) return ack && ack({ error: 'Enter your name.' });
    if (r.phase !== 'lobby') return ack && ack({ error: 'That game has already started.' });
    if (r.players.length >= MAX_PLAYERS) return ack && ack({ error: 'Room is full.' });
    if (r.players.some((p) => p.name.toLowerCase() === nm.toLowerCase())) {
      return ack && ack({ error: 'That name is taken in this room.' });
    }
    const player = { id: crypto.randomUUID(), name: nm, socketId: null, connected: true, score: 0 };
    r.players.push(player);
    attach(r, player);
    ack && ack({ ok: true, code: r.code, playerId: player.id });
    broadcast(r);
  }));

  // Everything below requires being in a room.
  const inRoom = (fn) => guard((...args) => { if (room && pid) fn(...args); });
  const isHost = () => room.hostId === pid;

  socket.on('settings', inRoom((s) => {
    if (!isHost() || room.phase !== 'lobby' || !s) return;
    const discussion = Math.max(30, Math.min(300, parseInt(s.discussion, 10) || 90));
    const category = S.WORDS[s.category] ? s.category : '';
    const cur = room.settings;
    const imposters = s.imposters === undefined
      ? cur.imposters
      : Math.max(1, Math.min(maxImposters(MAX_PLAYERS), parseInt(s.imposters, 10) || 1));
    const guess = s.guess === undefined ? cur.guess : s.guess === true || s.guess === 'true';
    // One vote cannot catch several imposters, so more than one means elimination rounds.
    const mode = imposters > 1 || s.mode === 'elimination' ? 'elimination' : 'single';
    room.settings = { discussion, category, mode, imposters, guess };
    broadcast(room);
  }));

  socket.on('start', inRoom((_, ack) => {
    if (!isHost() || room.phase !== 'lobby') return;
    const n = room.players.length;
    if (n < MIN_PLAYERS) return ack && ack({ error: `Need at least ${MIN_PLAYERS} players.` });
    room.players = room.players.filter((p) => p.connected);
    if (room.players.length < MIN_PLAYERS) return ack && ack({ error: `Need at least ${MIN_PLAYERS} connected players.` });
    startGame(room);
    ack && ack({ ok: true });
    broadcast(room);
  }));

  socket.on('ready', inRoom(() => {
    if (room.phase !== 'reveal') return;
    room.game.ready[pid] = true;
    maybeFinishReveal(room);
    broadcast(room);
  }));

  socket.on('forceContinue', inRoom(() => {
    if (!isHost()) return;
    if (room.phase === 'reveal') beginClues(room);
    else if (room.phase === 'discussion') { clearTimer(room); beginVoting(room); return; }
    else if (room.phase === 'voting') return finishVoting(room);
    else if (room.phase === 'guess') return settleVote(room, null);
    else if (room.phase === 'voteResult') nextRound(room);
    else return;
    broadcast(room);
  }));

  socket.on('clue', inRoom((text, ack) => {
    if (room.phase !== 'clues') return;
    const g = room.game;
    if (g.order[g.turnIndex] !== pid) return ack && ack({ error: "It's not your turn." });
    const problem = S.clueProblem(text, g.words[pid], g.clues.map((c) => c.text));
    if (problem) return ack && ack({ error: problem });
    const me = findPlayer(room, pid);
    g.clues.push({ playerId: pid, name: me.name, text: String(text).trim(), round: g.round });
    g.turnIndex++;
    skipAbsentTurns(room);
    ack && ack({ ok: true });
    broadcast(room);
  }));

  socket.on('skipTurn', inRoom(() => {
    if (!isHost() || room.phase !== 'clues') return;
    room.game.turnIndex++;
    skipAbsentTurns(room);
    broadcast(room);
  }));

  socket.on('chat', inRoom((text) => {
    if (!room.game || room.phase === 'lobby' || room.phase === 'reveal') return;
    const t = String(text || '').trim().slice(0, 200);
    if (!t) return;
    const me = findPlayer(room, pid);
    room.game.chat.push({ playerId: pid, name: me.name, text: t });
    if (room.game.chat.length > 200) room.game.chat.shift();
    broadcast(room);
  }));

  socket.on('startVote', inRoom(() => {
    if (!isHost() || room.phase !== 'discussion') return;
    clearTimer(room);
    beginVoting(room);
  }));

  socket.on('wantVote', inRoom((want) => {
    if (room.phase !== 'discussion' || !room.game.alive.includes(pid)) return;
    room.game.wantVote[pid] = !!want;
    if (!maybeStartVoting(room)) broadcast(room);
  }));

  socket.on('anotherRound', inRoom(() => {
    if (!isHost() || room.phase !== 'discussion') return;
    nextRound(room);
    broadcast(room);
  }));

  socket.on('vote', inRoom((targetId, ack) => {
    if (room.phase !== 'voting') return;
    if (targetId === pid) return ack && ack({ error: "You can't vote for yourself." });
    if (!room.game.alive.includes(pid)) return ack && ack({ error: 'You are out of the game.' });
    if (!room.game.alive.includes(targetId)) return ack && ack({ error: 'That player is already out.' });
    room.game.votes[pid] = targetId;
    ack && ack({ ok: true });
    maybeFinishVoting(room);
    if (room.phase === 'voting') broadcast(room);
  }));

  socket.on('guess', inRoom((text) => {
    if (room.phase !== 'guess' || room.game.eliminatedId !== pid) return;
    settleVote(room, String(text || '').trim().slice(0, 60) || '');
  }));

  socket.on('playAgain', inRoom(() => {
    if (!isHost() || room.phase !== 'result') return;
    clearTimer(room);
    room.game = null;
    room.phase = 'lobby';
    room.players = room.players.filter((p) => p.connected);
    broadcast(room);
  }));

  socket.on('leave', inRoom(() => {
    const r = room, id = pid;
    socket.leave(r.code);
    room = null; pid = null;
    const p = findPlayer(r, id);
    if (p) { p.connected = false; p.socketId = null; }
    if (r.phase === 'lobby') removePlayer(r, id);
    if (r.players.length === 0) { clearTimer(r); rooms.delete(r.code); return; }
    afterDisconnect(r, id);
  }));

  socket.on('disconnect', () => {
    if (!room || !pid) return;
    const p = findPlayer(room, pid);
    if (!p || p.socketId !== socket.id) return;
    p.connected = false;
    p.socketId = null;
    afterDisconnect(room, pid);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Imposter is running on port ${PORT}`);
  console.log(`  Laptop:  http://localhost:${PORT}`);
  Object.values(os.networkInterfaces()).flat().forEach((i) => {
    if (i && i.family === 'IPv4' && !i.internal) console.log(`  Phones on the same Wi-Fi:  http://${i.address}:${PORT}`);
  });
});
