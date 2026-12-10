// End-to-end test: starts the server and plays full games with simulated players.
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const assert = require('assert');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PORT = 3999;
const URL = 'http://localhost:' + PORT;

function client(name) {
  const s = io(URL, { forceNew: true });
  const c = { name, s, state: null, waiters: [] };
  s.on('state', (st) => {
    c.state = st;
    c.waiters = c.waiters.filter((w) => !w(st));
  });
  c.emit = (evt, data) => new Promise((res) => s.emit(evt, data, res));
  c.until = (pred) => new Promise((res) => {
    if (c.state && pred(c.state)) return res(c.state);
    c.waiters.push((st) => (pred(st) ? (res(st), true) : false));
  });
  return c;
}

async function playGame(players, host, { voteFor, guess }) {
  await host.emit('start');
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'reveal')));
  const words = players.map((p) => p.state.game.myWord);
  const counts = {};
  words.forEach((w) => (counts[w] = (counts[w] || 0) + 1));
  const civWord = Object.keys(counts).find((w) => counts[w] > 1);
  const impIdx = words.findIndex((w) => w !== civWord);
  assert.strictEqual(Object.keys(counts).length, 2, 'exactly two different words in play');
  assert.strictEqual(words.filter((w) => w !== civWord).length, 1, 'exactly one imposter');
  assert(players.every((p) => p.state.game.category), 'everyone sees the category');
  assert.strictEqual(players[0].state.game.result, null, 'result hidden');
  assert(!JSON.stringify(players[0].state).includes('imposterId'), 'imposter identity not leaked');

  players.forEach((p) => p.s.emit('ready'));
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'clues')));

  // Clue validation; round 1 -> discussion -> host calls another round; round 2 -> majority votes.
  let used = 0;
  for (let round = 1; round <= 2; round++) {
    if (round === 2) {
      await Promise.all(players.map((p) => p.until((s) => s.phase === 'discussion')));
      players[1].s.emit('wantVote', true);
      await host.until((s) => s.players.filter((x) => x.wantsVote).length === 1);
      assert.strictEqual(host.state.phase, 'discussion', 'one of four is not a majority');
      assert.strictEqual(host.state.settings.rounds, undefined, 'no rounds setting');
      players[1].s.emit('wantVote', false);
      players[1].s.emit('anotherRound');
      await sleep(150);
      assert.strictEqual(host.state.phase, 'discussion', 'non-host cannot start another round');
      host.s.emit('anotherRound');
      await Promise.all(players.map((p) => p.until((s) => s.phase === 'clues' && s.game.round === 2)));
    }
    for (let t = 0; t < players.length; t++) {
      const st = players[0].state;
      const cur = players.find((p) => p.state.me === st.game.currentTurnId);
      const other = players.find((p) => p !== cur);
      assert((await other.emit('clue', 'hello')).error, 'out-of-turn clue rejected');
      assert((await cur.emit('clue', cur.state.game.myWord)).error, 'own word rejected');
      assert((await cur.emit('clue', 'two words')).error, 'multi-word rejected');
      if (used > 0) assert((await cur.emit('clue', 'clue0')).error, 'repeat rejected');
      const r = await cur.emit('clue', 'clue' + used);
      assert(r.ok, 'valid clue accepted');
      used++;
      await players[0].until((s) => s.game.clues.length === used);
    }
  }
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'discussion')));
  players[1].s.emit('chat', 'I think it is you');
  await players[0].until((s) => s.game.chat.length === 1);
  players[0].s.emit('wantVote', true);
  players[1].s.emit('wantVote', true);
  await sleep(150);
  assert.strictEqual(host.state.phase, 'discussion', 'exactly half is not a majority');
  players[2].s.emit('wantVote', true);
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'voting')));

  const target = voteFor(players, impIdx);
  for (const p of players) {
    const tid = target === null ? null : players[target].state.me;
    let t = tid;
    if (t === null) t = players[(players.indexOf(p) + 1) % players.length].state.me; // everyone different => tie
    if (t === p.state.me) t = players[(players.indexOf(p) + 1) % players.length].state.me;
    assert((await p.emit('vote', p.state.me)).error, 'self-vote rejected');
    await p.emit('vote', t);
  }
  return { civWord, impIdx };
}


// Elimination mode: vote after every round; imposter wins when only 2 remain, crew wins if caught.
async function elimination(names, catchAtCycle, guessRight) {
  const players = names.map(client);
  const host = players[0];
  const created = await host.emit('create', { name: names[0] });
  for (const p of players.slice(1)) assert((await p.emit('join', { name: p.name, code: created.code })).ok);
  host.s.emit('settings', { discussion: 30, category: '', mode: 'elimination' });
  await host.until((s) => s.settings.mode === 'elimination');
  await host.emit('start');
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'reveal')));
  const words = players.map((p) => p.state.game.myWord);
  const counts = {};
  words.forEach((w) => (counts[w] = (counts[w] || 0) + 1));
  const civWord = Object.keys(counts).find((w) => counts[w] > 1);
  const imp = players[words.findIndex((w) => w !== civWord)];
  players.forEach((p) => p.s.emit('ready'));
  let n = 0;
  for (let cycle = 1; ; cycle++) {
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'clues' && s.game.round === cycle)));
    const alive = players.filter((p) => host.state.game.alive.includes(p.state.me));
    for (let i = 0; i < alive.length; i++) {
      const cur = players.find((p) => p.state.me === host.state.game.currentTurnId);
      assert(alive.includes(cur), 'only alive players get turns');
      assert((await cur.emit('clue', 'w' + n++)).ok);
      await host.until((s) => s.game.clues.length === n);
    }
    await host.until((s) => s.phase === 'discussion');
    alive.forEach((p) => p.s.emit('wantVote', true));
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'voting')));
    const out = players.filter((p) => !alive.includes(p));
    for (const o of out) assert((await o.emit('vote', alive[0].state.me)).error, 'eliminated player cannot vote');
    const victim = cycle === catchAtCycle ? imp : alive.find((p) => p !== imp);
    for (const v of alive) {
      let target = victim;
      if (v === victim) target = alive.find((p) => p !== v);
      assert((await v.emit('vote', target.state.me)).ok);
    }
    if (cycle === catchAtCycle) {
      await Promise.all(players.map((p) => p.until((s) => s.phase === 'guess')));
      imp.s.emit('guess', guessRight ? civWord : 'wrong');
      await host.until((s) => s.phase === 'result');
      const r = host.state.game.result;
      assert.strictEqual(r.winner, guessRight ? 'imposter' : 'crew');
      return cycle;
    }
    await host.until((s) => s.phase === 'voteResult' || s.phase === 'result');
    if (host.state.phase === 'result') {
      const r = host.state.game.result;
      assert.strictEqual(r.winner, 'imposter');
      assert.strictEqual(host.state.game.alive.length, 2, 'ends with 2 left');
      return cycle;
    }
    assert.strictEqual(host.state.game.lastVote.eliminatedId, victim.state.me);
    host.s.emit('forceContinue');
  }
}

// Several imposters and/or no last guess. plan: one entry per vote cycle.
async function multi(names, settings, plan, expectCount) {
  const players = names.map(client);
  const host = players[0];
  const created = await host.emit('create', { name: names[0] });
  for (const p of players.slice(1)) assert((await p.emit('join', { name: p.name, code: created.code })).ok);
  host.s.emit('settings', Object.assign({ discussion: 30, category: '', mode: 'single' }, settings));
  await host.until((s) => s.settings.imposters === settings.imposters && s.settings.guess === settings.guess);
  if (settings.imposters > 1) assert.strictEqual(host.state.settings.mode, 'elimination', 'several imposters force elimination');
  await host.emit('start');
  await Promise.all(players.map((p) => p.until((s) => s.phase === 'reveal')));
  const words = players.map((p) => p.state.game.myWord);
  const counts = {};
  words.forEach((w) => (counts[w] = (counts[w] || 0) + 1));
  const civWord = Object.keys(counts).find((w) => counts[w] === Math.max(...Object.values(counts)));
  const imps = players.filter((p, i) => words[i] !== civWord);
  assert.strictEqual(imps.length, expectCount, 'imposter count');
  assert.strictEqual(host.state.game.imposterCount, expectCount, 'public imposter count');
  assert(!JSON.stringify(host.state).includes('imposterId'), 'imposters not leaked');
  players.forEach((p) => p.s.emit('ready'));
  let n = 0;
  for (let cycle = 1; cycle <= plan.length; cycle++) {
    const step = plan[cycle - 1];
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'clues' && s.game.round === cycle)));
    const alive = players.filter((p) => host.state.game.alive.includes(p.state.me));
    for (let i = 0; i < alive.length; i++) {
      const cur = players.find((p) => p.state.me === host.state.game.currentTurnId);
      assert((await cur.emit('clue', 'm' + n++)).ok);
      await host.until((s) => s.game.clues.length === n);
    }
    await host.until((s) => s.phase === 'discussion');
    alive.forEach((p) => p.s.emit('wantVote', true));
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'voting')));
    const victim = step.vote === 'imp' ? alive.find((p) => imps.includes(p)) : alive.find((p) => !imps.includes(p));
    for (const v of alive) {
      const target = v === victim ? alive.find((p) => p !== v) : victim;
      assert((await v.emit('vote', target.state.me)).ok);
    }
    await host.until((s) => s.phase !== 'voting');
    if (step.guess) {
      assert.strictEqual(host.state.phase, 'guess', 'caught imposter gets a guess');
      assert.strictEqual(host.state.game.guesserId, victim.state.me);
      victim.s.emit('guess', step.guess === 'right' ? civWord : 'wrong');
      await host.until((s) => s.phase !== 'guess');
    } else {
      assert.notStrictEqual(host.state.phase, 'guess', 'no guess phase when guessing is off or a crew member was voted out');
    }
    if (step.winner) {
      assert.strictEqual(host.state.phase, 'result');
      const r = host.state.game.result;
      assert.strictEqual(r.winner, step.winner, 'winner: ' + r.reason);
      assert.deepStrictEqual(r.imposterIds.slice().sort(), imps.map((p) => p.state.me).sort(), 'result lists every imposter');
      return r;
    }
    assert.strictEqual(host.state.phase, 'voteResult');
    assert.strictEqual(host.state.game.lastVote.wasImposter, step.vote === 'imp');
    assert.strictEqual(host.state.game.lastVote.impLeft, expectCount - (step.vote === 'imp' ? 1 : 0));
    host.s.emit('forceContinue');
  }
  assert.fail('plan ended without a result');
}

(async () => {
  const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT }, stdio: 'pipe' });
  await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('running') && r()));
  try {
    const players = ['Ann', 'Bob', 'Cy', 'Dee'].map(client);
    const host = players[0];
    const created = await host.emit('create', { name: 'Ann' });
    assert(created.ok && /^[A-Z]{4}$/.test(created.code), 'room created');
    for (const p of players.slice(1)) assert((await p.emit('join', { name: p.name, code: created.code })).ok, 'joined');
    assert((await players[1].emit('join', { name: 'ann', code: created.code })).error, 'duplicate name rejected');
    assert((await host.emit('join', { name: 'x', code: 'ZZZZ' })).error, 'bad code rejected');
    await host.until((s) => s.players.length === 4);

    // Game 1: crew votes out the imposter, imposter guesses wrong => crew wins.
    let g = await playGame(players, host, { voteFor: (ps, imp) => imp });
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'guess')));
    assert.strictEqual(players[0].state.game.guesserId, players[g.impIdx].state.me);
    players[g.impIdx].s.emit('guess', 'definitely wrong');
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'result')));
    let res = players[0].state.game.result;
    assert.strictEqual(res.winner, 'crew');
    assert.strictEqual(res.civWord, g.civWord);
    console.log('game 1 ok: crew wins when imposter guesses wrong');

    host.s.emit('playAgain');
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'lobby')));

    // Game 2: imposter caught but steals the win with the right guess.
    g = await playGame(players, host, { voteFor: (ps, imp) => imp });
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'guess')));
    players[g.impIdx].s.emit('guess', ' ' + g.civWord.toUpperCase() + ' ');
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'result')));
    res = players[0].state.game.result;
    assert.strictEqual(res.winner, 'imposter');
    console.log('game 2 ok: imposter steals the win with a correct guess');

    host.s.emit('playAgain');
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'lobby')));

    // Game 3: group votes for an innocent => imposter wins.
    g = await playGame(players, host, { voteFor: (ps, imp) => (imp + 1) % ps.length });
    await Promise.all(players.map((p) => p.until((s) => s.phase === 'result')));
    res = players[0].state.game.result;
    assert.strictEqual(res.winner, 'imposter');
    console.log('game 3 ok: imposter wins when an innocent is voted out');

    assert.strictEqual(await elimination(['E1', 'E2', 'E3', 'E4', 'E5'], 99, false), 3, 'imposter outlasts crew in 3 votes');
    console.log('elimination ok: imposter wins by surviving until 2 are left');
    assert.strictEqual(await elimination(['F1', 'F2', 'F3', 'F4'], 2, false), 2);
    console.log('elimination ok: crew catches imposter in round 2, wrong guess');
    assert.strictEqual(await elimination(['G1', 'G2', 'G3', 'G4'], 2, true), 2);
    console.log('elimination ok: imposter steals the win after being caught in round 2');

    // Several imposters, with and without the last guess.
    let mr = await multi(['H1', 'H2', 'H3', 'H4', 'H5'], { imposters: 2, guess: false }, [{ vote: 'imp' }, { vote: 'imp', winner: 'crew' }], 2);
    assert.strictEqual(mr.reason, 'Every imposter has been caught!');
    console.log('multi ok: crew wins by catching both imposters, no guesses');
    mr = await multi(['I1', 'I2', 'I3', 'I4', 'I5'], { imposters: 2, guess: true }, [{ vote: 'imp', guess: 'right', winner: 'imposter' }], 2);
    console.log('multi ok: a caught imposter steals the win with the right guess');
    mr = await multi(['J1', 'J2', 'J3', 'J4', 'J5'], { imposters: 2, guess: true }, [{ vote: 'imp', guess: 'wrong' }, { vote: 'imp', guess: 'wrong', winner: 'crew' }], 2);
    console.log('multi ok: wrong guesses do not save the imposters');
    mr = await multi(['K1', 'K2', 'K3', 'K4', 'K5'], { imposters: 2, guess: true }, [{ vote: 'crew', winner: 'imposter' }], 2);
    console.log('multi ok: imposters win once they match the crew in number');
    mr = await multi(['L1', 'L2', 'L3', 'L4'], { imposters: 1, guess: false }, [{ vote: 'imp', winner: 'crew' }], 1);
    assert.strictEqual(mr.reason, 'The imposter was caught!');
    console.log('single imposter ok: no last guess when it is switched off');
    await multi(['M1', 'M2', 'M3'], { imposters: 5, guess: true }, [{ vote: 'crew', winner: 'imposter' }], 1);
    console.log('imposter count is capped so the crew stays the majority');

    // Reconnect mid-session keeps identity.
    const old = players[2].state.me;
    players[2].s.disconnect();
    const back = client('Cy');
    const rj = await back.emit('join', { code: created.code, playerId: old });
    assert(rj.ok && rj.playerId === old, 'rejoin works');
    console.log('reconnect ok');

    assert(players[0].state.players.every((p) => typeof p.score === 'number'));
    console.log('ALL TESTS PASSED');
    process.exitCode = 0;
  } catch (e) {
    console.error('TEST FAILED:', e);
    process.exitCode = 1;
  } finally {
    srv.kill();
    setTimeout(() => process.exit(process.exitCode), 200);
  }
})();
