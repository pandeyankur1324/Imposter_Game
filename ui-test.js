// UI smoke test: loads the real client in jsdom and drives both modes.
const { spawn } = require('child_process');
const { JSDOM, VirtualConsole } = require('jsdom');
const assert = require('assert');

const PORT = 3997;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  vc.on('error', (e) => errors.push(String(e)));
  const dom = await JSDOM.fromURL('http://localhost:' + PORT + '/', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc });
  await sleep(600);
  const d = dom.window.document;
  const api = {
    dom, d, errors,
    text: () => d.getElementById('app').textContent,
    btn: (label) => Array.from(d.querySelectorAll('button')).find((b) => b.textContent.includes(label)),
    click(label) { const b = api.btn(label); assert(b, 'button not found: ' + label + ' in: ' + api.text().slice(0, 200)); b.click(); },
    type(sel, v) { const el = d.querySelector(sel); assert(el, 'no ' + sel); el.value = v; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); },
  };
  return api;
}

(async () => {
  const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT }, stdio: 'pipe' });
  await new Promise((r) => srv.stdout.on('data', (x) => String(x).includes('running') && r()));
  let code = 0;
  try {
    // Home + online room
    const a = await open();
    assert(a.text().includes('Create online room'), 'home renders');
    a.type('[data-draft=name]', 'Ankur');
    a.click('Create online room');
    await sleep(500);
    assert(/Room\s+[A-Z]{4}/.test(a.text()), 'lobby shows room code: ' + a.text().slice(0, 200));
    assert(a.text().includes('Ankur'), 'player listed');
    const roomCode = a.d.querySelector('.roomcode').textContent;

    const b = await open();
    b.type('[data-draft=name]', 'Bob');
    b.type('[data-draft=code]', roomCode.toLowerCase());
    b.click('Join');
    await sleep(500);
    assert(a.text().includes('Bob'), 'host sees joiner');
    assert(a.text().includes('Need 3+ players'), 'start gated on 3 players');

    const c = await open();
    c.type('[data-draft=name]', 'Cy');
    c.type('[data-draft=code]', roomCode);
    c.click('Join');
    await sleep(500);
    const sel = a.d.querySelector('[data-draft=mode]');
    sel.value = 'elimination';
    sel.dispatchEvent(new a.dom.window.Event('change', { bubbles: true }));
    await sleep(400);
    assert(a.text().includes('vote one player out'), 'host can pick elimination mode');
    assert(!a.text().includes('Clue rounds'), 'no round-count setting online');
    assert(b.text().includes('vote every round'), 'other players see the mode');
    assert.strictEqual(a.d.querySelector('[data-draft=imposters]').options.length, 1, 'only one imposter fits 3 players');
    const gsel = a.d.querySelector('[data-draft=guess]');
    gsel.value = 'false';
    gsel.dispatchEvent(new a.dom.window.Event('change', { bubbles: true }));
    await sleep(400);
    assert(b.text().includes('Last guess: off') && b.text().includes('1 imposter'), 'others see imposter and guess options: ' + b.text().slice(0, 300));
    a.click('Start game');
    await sleep(500);
    for (const p of [a, b, c]) {
      assert(p.text().includes('Tap to reveal your word'), 'reveal phase: ' + p.text().slice(0, 150));
      p.d.querySelector('.wordcard').click();
      assert(/Category: /.test(p.text()), 'word card shows category');
      p.click("I've seen my word");
    }
    await sleep(500);
    assert(a.text().includes('Clue time'), 'clue phase');
    // whoever's turn it is types a clue
    for (let i = 0; i < 3; i++) {
      const p = [a, b, c].find((x) => x.text().includes('Your turn'));
      assert(p, 'someone has the turn');
      p.type('[data-draft=clue]', 'zzz' + i);
      p.click('Send clue');
      await sleep(300);
      assert(a.text().includes('zzz' + i), 'clue appears for everyone');
    }
    assert(a.text().includes('Round 1 done') && a.text().includes('0 of 3 ready to vote'), 'discussion screen: ' + a.text().slice(0, 200));
    a.click('Ready to vote');
    b.click('Ready to vote');
    await sleep(400);
    assert(/Vote someone out/.test(c.text()), 'majority starts voting: ' + c.text().slice(0, 200));
    assert(a.errors.length + b.errors.length + c.errors.length === 0, 'no client errors: ' + [...a.errors, ...b.errors, ...c.errors]);
    console.log('online UI ok');

    // Local pass-the-device mode
    const l = await open();
    l.click('Play by passing the device');
    assert(l.text().includes('Pass the device'), 'local setup');
    l.click('Start game');
    for (let i = 0; i < 3; i++) {
      assert(l.text().includes('Pass the device to'), 'pass screen ' + i);
      l.click('show my word');
      assert(/Category: /.test(l.text()), 'word shown');
      l.click(i === 2 ? 'start the clues' : 'pass it on');
    }
    for (let i = 0; i < 3; i++) { assert(l.text().includes('Clue time')); l.click('Done'); }
    assert(l.text().includes('Round 1 done'), 'round summary');
    l.click('Another clue round');
    assert(l.text().includes('Round 2'), 'second clue round starts');
    for (let i = 0; i < 3; i++) l.click('Done');
    assert(l.text().includes('Round 2 done'), 'discussion after round 2');
    l.click('Vote now');
    for (let i = 0; i < 3; i++) {
      l.click("let me vote");
      const target = Array.from(l.d.querySelectorAll('.votebtn'))[0];
      target.click();
      l.click('Confirm vote');
    }
    assert(/IMPOSTER WINS|CREW WINS|was the imposter/.test(l.text()), 'local ends: ' + l.text().slice(0, 200));
    if (l.text().includes('was the imposter!') && !l.text().includes('WINS')) {
      l.type('#lguess', 'nope');
      l.click('Submit guess');
    }
    assert(/WINS/.test(l.text()), 'local result');
    assert(l.errors.length === 0, 'no local errors: ' + l.errors);
    console.log('local UI ok');

    // Local elimination mode with 4 players
    const e = await open();
    e.click('Play by passing the device');
    e.d.querySelector('.stepper button:last-child').click();
    const msel = Array.from(e.d.querySelectorAll('select')).find((x) => x.querySelector('option[value=elimination]'));
    msel.value = 'elimination';
    msel.dispatchEvent(new e.dom.window.Event('change', { bubbles: true }));
    assert(!e.text().includes('Clue rounds'), 'no round-count setting offline');
    e.click('Start game');
    for (let i = 0; i < 4; i++) { e.click('show my word'); e.click(i === 3 ? 'start the clues' : 'pass it on'); }
    let cycles = 0;
    while (!/WINS/.test(e.text()) && cycles < 6) {
      cycles++;
      assert(e.text().includes('Clue time'), 'cycle ' + cycles + ' clues: ' + e.text().slice(0, 120));
      const left = Number(/(\d+) left/.exec(e.text())[1]);
      for (let i = 0; i < left; i++) e.click('Done');
      assert(e.text().includes('done') && e.text().includes('Another clue round'), 'discuss: ' + e.text().slice(0, 200));
      e.click('Vote now');
      for (let i = 0; i < left; i++) {
        e.click('let me vote');
        // vote for player 1 (or the first other player when voting for oneself)
        e.d.querySelectorAll('.votebtn')[0].click();
        e.click('Confirm vote');
      }
      if (e.text().includes('was the imposter!') && !/WINS/.test(e.text())) { e.type('#lguess', 'nope'); e.click('Submit guess'); }
      else if (e.text().includes('Next round')) e.click('Next round');
      if (process.env.DBG) console.log('after cycle', cycles, e.text().slice(0, 160));
    }
    assert(/WINS/.test(e.text()), 'local elimination ends: ' + e.text().slice(0, 150));
    assert(e.errors.length === 0, 'no errors: ' + e.errors);
    console.log('local elimination UI ok (' + cycles + ' votes)');
    // Local game with two imposters and no last guess
    const m = await open();
    m.click('Play by passing the device');
    const stepUp = () => m.d.querySelector('.stepper button:last-child').click();
    stepUp(); stepUp();
    const isel = m.d.querySelector('[data-draft=limposters]');
    assert.strictEqual(isel.options.length, 2, 'five players allow two imposters');
    isel.value = '2';
    isel.dispatchEvent(new m.dom.window.Event('change', { bubbles: true }));
    const gs = m.d.querySelector('[data-draft=lguess]');
    gs.value = 'false';
    gs.dispatchEvent(new m.dom.window.Event('change', { bubbles: true }));
    const modeSel = Array.from(m.d.querySelectorAll('select')).find((x) => x.querySelector('option[value=elimination]'));
    assert(modeSel.disabled && modeSel.value === 'elimination', 'several imposters force elimination');
    m.click('Start game');
    for (let i = 0; i < 5; i++) { m.click('show my word'); m.click(i === 4 ? 'start the clues' : 'pass it on'); }
    let rounds = 0;
    while (!/CREW WINS|IMPOSTERS WIN/.test(m.text()) && rounds < 8) {
      rounds++;
      assert(m.text().includes('Clue time'), 'multi cycle ' + rounds + ': ' + m.text().slice(0, 120));
      const left = Number(/(\d+) left/.exec(m.text())[1]);
      for (let i = 0; i < left; i++) m.click('Done');
      m.click('Vote now');
      for (let i = 0; i < left; i++) {
        m.click('let me vote');
        m.d.querySelectorAll('.votebtn')[0].click();
        m.click('Confirm vote');
      }
      assert(!m.text().includes('Submit guess'), 'no last guess when it is switched off');
      if (m.text().includes('Next round')) {
        assert(/imposters? still hiding/.test(m.text()), 'vote result counts imposters: ' + m.text().slice(0, 200));
        m.click('Next round');
      }
    }
    assert(/IMPOSTERS WIN|CREW WINS/.test(m.text()), 'multi local ends: ' + m.text().slice(0, 150));
    assert(m.text().includes('Imposters'), 'result lists both imposters');
    assert(m.errors.length === 0, 'no errors: ' + m.errors);
    console.log('local multi-imposter UI ok (' + rounds + ' votes)');
    console.log('UI TESTS PASSED');
  } catch (e) {
    console.error('UI TEST FAILED:', e.message);
    code = 1;
  } finally {
    srv.kill();
    setTimeout(() => process.exit(code), 200);
  }
})();
