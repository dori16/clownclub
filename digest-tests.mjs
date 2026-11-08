import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker/index.js';
import { memoryStore } from './worker/store.js';
import { openVault, romeDate, payQueue, dailyDigest, pickGroup } from './worker/digest.js';
import { b64, derive, seal } from './public/vault.js';
import { ledger, split } from './public/core.js';

const PASSWORD = 'club-password-test', TOKEN = 'digest-token-for-tests-123456';

function sampleGroup() {
  const members = [{ id: 'a', name: 'Doriano Rossi' }, { id: 'b', name: 'Marco' }, { id: 'c', name: 'Luca' }, { id: 'd', name: 'Vecchio (rimosso)', archived: true }];
  const expense = (amount, payer, ids) => ({ amount, net: ledger(amount, payer, split(amount, ids)) });
  return {
    id: 'g1', name: 'Le Vetrine', emoji: '☕', members,
    expenses: [expense(3000, 'a', ['a', 'b', 'c']), expense(600, 'c', ['b', 'c'])],
    events: [
      { id: 'e1', title: 'Pizza da Gino', date: '2026-11-08', note: 'ore 21', rsvp: { a: { status: 'yes' }, b: { status: 'no', reason: 'calcetto' } } },
      { id: 'e2', title: 'Calcetto', date: '2026-11-10', rsvp: { b: { status: 'yes' } } },
      { id: 'e3', title: 'Troppo lontano', date: '2026-12-25', rsvp: {} },
      { id: 'd1', kind: 'daily', title: 'Appello del giorno', date: '2026-11-08', rsvp: { c: { status: 'no', reason: 'febbre' } } },
    ],
    posts: [],
  };
}

test('a chi tocca pagare: chi ha il debito più alto, archiviati esclusi', () => {
  const q = payQueue(sampleGroup());
  assert.deepEqual(q.map(x => [x.name, x.owes]), [['Marco', 1300], ['Luca', 700]]);
});

test('messaggio quotidiano: pagamento, appello di oggi, bidoni e prossime uscite', () => {
  const text = dailyDigest(sampleGroup(), '2026-11-08', 'https://clown.test/');
  assert.match(text, /Tocca a \*Marco\*: è sotto di 13,00\s€/);
  assert.match(text, /Poi: Luca \(−7,00\s€\)/);
  assert.match(text, /Oggi: \*Pizza da Gino\* — ore 21/);
  assert.match(text, /✅ Doriano/);
  assert.match(text, /👻 Marco \(calcetto\)/);
  assert.match(text, /❓ Luca/);
  assert.match(text, /Bidoni di oggi: Luca \(febbre\)/);
  assert.match(text, /Calcetto \(1 presenti\)/);
  assert.doesNotMatch(text, /Troppo lontano|Vecchio/);
  assert.match(text, /https:\/\/clown\.test\//);
  assert.ok(text.length < 4096);
});

test('messaggio quotidiano: conti in pari e niente in programma', () => {
  const g = { ...sampleGroup(), expenses: [], events: [] };
  const text = dailyDigest(g, '2026-11-08');
  assert.match(text, /Conti in pari/);
  assert.match(text, /Oggi niente in programma/);
  assert.match(text, /Nessuna uscita nei prossimi giorni/);
});

test('data italiana e scelta del gruppo', () => {
  assert.equal(romeDate(new Date('2026-11-08T23:30:00Z')), '2026-11-09');
  const state = { groups: [sampleGroup(), { ...sampleGroup(), id: 'g2', name: 'Calcetto' }] };
  assert.equal(pickGroup(state).id, 'g1');
  assert.equal(pickGroup(state, 'calcetto').id, 'g2');
  assert.throws(() => pickGroup(state, 'nessuno'), /non trovato/);
});

async function envelope(password = PASSWORD) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  return seal({ version: 1, groups: [sampleGroup()] }, await derive(password, salt), salt);
}

test('archivio: si apre con la password giusta, errore chiaro con quella sbagliata', async () => {
  const e = await envelope();
  assert.equal((await openVault(e, PASSWORD)).groups[0].name, 'Le Vetrine');
  await assert.rejects(openVault(e, 'altra'), /Password del circo diversa/);
});

test('/api/digest: spento senza token, rifiuta token errati, risponde con il testo', async () => {
  const env = { STORE: memoryStore(), CLUB_PASSWORD: PASSWORD, ADMIN_PASSWORD: 'x', SESSION_SECRET: 's', SHEETS_URL: 'https://script.google.com/macros/s/abc/exec', SHEETS_TOKEN: 'sheet-token-sheet-token-123' };
  const req = auth => new Request('https://clown.test/api/digest', { headers: { 'x-real-ip': '9.9.9.9', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) } });
  assert.equal((await worker.fetch(req(TOKEN), env)).status, 404);
  env.DIGEST_TOKEN = TOKEN;
  assert.equal((await worker.fetch(req(), env)).status, 401);
  assert.equal((await worker.fetch(req('sbagliato'), env)).status, 401);
  const vault = await envelope(), realFetch = globalThis.fetch;
  let asked;
  globalThis.fetch = async url => { asked = String(url); return new Response(JSON.stringify({ ok: true, revision: 3, envelope: vault })); };
  try {
    const r = await worker.fetch(req(TOKEN), env);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.group, 'Le Vetrine');
    assert.match(d.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(d.text, /A chi tocca pagare/);
    assert.match(asked, /token=sheet-token-sheet-token-123/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
