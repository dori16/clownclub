// Runs on the home computer next to OpenWA: fetches the daily digest from Clown Club and posts it to the WhatsApp group.
//   npm run whatsapp:preview   prints the message without sending it
//   npm run whatsapp:groups    lists the WhatsApp groups of the bot number, to find WHATSAPP_GROUP_ID
//   npm run whatsapp:send      sends today's message (safe to re-run: the same day is sent only once)
// Settings live in .env.whatsapp (see .env.whatsapp.example).

const mode = process.argv[2] || 'send';
const env = process.env;
const need = names => {
  const missing = names.filter(n => !String(env[n] || '').trim());
  if (missing.length) {
    console.error('Mancano in .env.whatsapp: ' + missing.join(', '));
    process.exit(1);
  }
};
const openwa = (env.OPENWA_URL || 'http://localhost:2785').replace(/\/$/, '');

async function call(url, options = {}) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 300) }; }
  if (!r.ok) throw Error(`${r.status} ${data.error || data.message || 'errore'} (${new URL(url).pathname})`);
  return data;
}

async function digest() {
  need(['CLUB_URL', 'DIGEST_TOKEN']);
  const url = new URL('/api/digest', env.CLUB_URL);
  if (env.CLUB_GROUP) url.searchParams.set('group', env.CLUB_GROUP);
  return call(url, { headers: { Authorization: 'Bearer ' + env.DIGEST_TOKEN.trim() } });
}

const session = () => encodeURIComponent(env.OPENWA_SESSION.trim());
const openwaHeaders = () => ({ 'X-API-Key': env.OPENWA_API_KEY.trim(), 'Content-Type': 'application/json' });

try {
  if (mode === 'preview') {
    const d = await digest();
    console.log(d.text);
  } else if (mode === 'groups') {
    need(['OPENWA_API_KEY', 'OPENWA_SESSION']);
    const groups = await call(`${openwa}/api/sessions/${session()}/groups`, { headers: openwaHeaders() });
    for (const g of groups) console.log(`${g.id}\t${g.name}`);
    if (!groups.length) console.log('Nessun gruppo: aggiungi il numero del bot al gruppo WhatsApp.');
  } else if (mode === 'send') {
    need(['OPENWA_API_KEY', 'OPENWA_SESSION', 'WHATSAPP_GROUP_ID']);
    const chatId = env.WHATSAPP_GROUP_ID.trim();
    if (!chatId.endsWith('@g.us')) throw Error('WHATSAPP_GROUP_ID deve finire con @g.us (usa npm run whatsapp:groups)');
    const d = await digest();
    await call(`${openwa}/api/sessions/${session()}/messages/send-text`, {
      method: 'POST',
      // Same key for the whole day: a retry or a second run does not post the message twice.
      headers: { ...openwaHeaders(), 'Idempotency-Key': `clown-club-${d.date}-${chatId}` },
      body: JSON.stringify({ chatId, text: d.text }),
    });
    console.log(`${new Date().toISOString()} inviato il riepilogo del ${d.date} a ${chatId}`);
  } else {
    console.error('Uso: node scripts/whatsapp-daily.mjs [preview|groups|send]');
    process.exit(1);
  }
} catch (err) {
  console.error(`${new Date().toISOString()} errore: ${err.message}`);
  process.exit(1);
}
