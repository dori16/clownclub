// Daily WhatsApp digest: opens the encrypted vault with the club password and writes the morning message.
// Self-contained (no imports): the build inlines this file into dist/server/index.js.

const DIGEST_DAYS_AHEAD = 7;

export async function openVault(envelope, password) {
  if (!envelope || envelope.format !== 'clown-v1' || !envelope.salt || !envelope.iv || !envelope.cipher) throw Error('Archivio non valido');
  const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes(envelope.salt), iterations: 310000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(envelope.iv) }, key, bytes(envelope.cipher));
  } catch {
    throw Error('Password del circo diversa da quella dell’archivio');
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

// Today's date in Italy as YYYY-MM-DD.
export function romeDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
}

const euro = c => (c / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const firstName = n => String(n || '').replace(' (rimosso)', '').split(' ')[0];
const longDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

export function pickGroup(state, wanted) {
  const groups = state?.groups || [];
  if (!groups.length) throw Error('Nessun gruppo nell’archivio');
  if (!wanted) return groups[0];
  const w = String(wanted).trim().toLowerCase();
  const g = groups.find(x => x.id === wanted || String(x.name).trim().toLowerCase() === w);
  if (!g) throw Error('Gruppo non trovato: ' + wanted);
  return g;
}

// Net balance per member in cents: negative means they owe the group.
export function memberBalances(g) {
  const out = Object.fromEntries(g.members.map(m => [m.id, 0]));
  for (const e of g.expenses || []) for (const [id, v] of Object.entries(e.net || {})) out[id] = (out[id] || 0) + v;
  return out;
}

// Whose turn it is to pay: active members in the red, deepest debt first.
export function payQueue(g) {
  const b = memberBalances(g);
  return g.members.filter(m => !m.archived && b[m.id] < 0).map(m => ({ id: m.id, name: firstName(m.name), owes: -b[m.id] })).sort((a, c) => c.owes - a.owes);
}

function rollCall(g, e) {
  const active = g.members.filter(m => !m.archived);
  const by = s => active.filter(m => e.rsvp?.[m.id]?.status === s);
  const names = list => list.map(m => firstName(m.name) + (e.rsvp[m.id].reason ? ` (${e.rsvp[m.id].reason})` : '')).join(', ');
  const missing = active.filter(m => !e.rsvp?.[m.id]);
  const parts = [];
  if (by('yes').length) parts.push('✅ ' + names(by('yes')));
  if (by('late').length) parts.push('⏳ ' + names(by('late')));
  if (by('no').length) parts.push('👻 ' + names(by('no')));
  if (missing.length) parts.push('❓ ' + missing.map(m => firstName(m.name)).join(', '));
  return parts.join('\n');
}

export function dailyDigest(g, today, appUrl = '') {
  const lines = [`🎪 *Clown Club · ${g.name}*`, `_${longDate(today)}_`, ''];

  const queue = payQueue(g);
  lines.push('💸 *A chi tocca pagare*');
  if (!queue.length) lines.push('Conti in pari: oggi offre chi vuole. 🎉');
  else {
    lines.push(`Tocca a *${queue[0].name}*: è sotto di ${euro(queue[0].owes)}.`);
    if (queue.length > 1) lines.push('Poi: ' + queue.slice(1, 4).map(q => `${q.name} (−${euro(q.owes)})`).join(', '));
  }
  lines.push('');

  const events = g.events || [];
  const outings = events.filter(e => e.kind !== 'daily');
  const todayOutings = outings.filter(e => e.date === today);
  const daily = events.find(e => e.kind === 'daily' && e.date === today);
  const upcoming = outings.filter(e => e.date > today && e.date <= addDays(today, DIGEST_DAYS_AHEAD)).sort((a, c) => a.date.localeCompare(c.date));

  lines.push('📋 *Appello*');
  if (!todayOutings.length && !daily) lines.push('Oggi niente in programma.');
  for (const e of todayOutings) {
    lines.push(`Oggi: *${e.title}*${e.note ? ' — ' + e.note : ''}`);
    lines.push(rollCall(g, e) || 'Ancora nessuna risposta.');
  }
  if (daily) {
    const gone = g.members.filter(m => daily.rsvp?.[m.id]?.status === 'no');
    if (gone.length) lines.push('👻 Bidoni di oggi: ' + gone.map(m => firstName(m.name) + (daily.rsvp[m.id].reason ? ` (${daily.rsvp[m.id].reason})` : '')).join(', '));
  }
  if (upcoming.length) {
    lines.push('', '🗓️ *Prossime uscite*');
    for (const e of upcoming.slice(0, 5)) {
      const yes = Object.values(e.rsvp || {}).filter(r => r.status === 'yes' || r.status === 'late').length;
      lines.push(`• ${shortDate(e.date)} — ${e.title}${yes ? ` (${yes} presenti)` : ''}`);
    }
  } else if (!todayOutings.length) lines.push('Nessuna uscita nei prossimi giorni. Qualcuno organizzi, per pietà.');

  if (appUrl) lines.push('', `👉 Segna presenze e spese: ${appUrl}`);
  return lines.join('\n');
}
