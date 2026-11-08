// macOS only: schedules `npm run whatsapp:send` every day with launchd (also runs at wake-up if the Mac was asleep).
//   npm run whatsapp:install            every day at 09:00
//   npm run whatsapp:install -- 08:30   pick another time
//   npm run whatsapp:uninstall          remove the schedule
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const label = 'club.clown.whatsapp';
const plist = path.join(os.homedir(), 'Library/LaunchAgents', label + '.plist');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const unload = () => { try { execFileSync('launchctl', ['unload', plist], { stdio: 'ignore' }); } catch {} };

if (process.platform !== 'darwin') throw Error('Questo installer funziona solo su macOS. Altrove usa cron: npm run whatsapp:send');

if (process.argv[2] === 'uninstall') {
  unload();
  fs.rmSync(plist, { force: true });
  console.log('Invio quotidiano rimosso.');
  process.exit(0);
}

const time = process.argv[2] || '09:00';
const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
if (!m) throw Error('Orario non valido, usa HH:MM (es. 09:00)');
if (!fs.existsSync(path.join(root, '.env.whatsapp'))) throw Error('Prima crea .env.whatsapp partendo da .env.whatsapp.example');

const log = path.join(root, 'whatsapp.log');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
fs.mkdirSync(path.dirname(plist), { recursive: true });
fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
 <key>Label</key><string>${label}</string>
 <key>ProgramArguments</key><array>
  <string>${esc(process.execPath)}</string>
  <string>--env-file=${esc(path.join(root, '.env.whatsapp'))}</string>
  <string>${esc(path.join(root, 'scripts/whatsapp-daily.mjs'))}</string>
  <string>send</string>
 </array>
 <key>WorkingDirectory</key><string>${esc(root)}</string>
 <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${Number(m[1])}</integer><key>Minute</key><integer>${Number(m[2])}</integer></dict>
 <key>StandardOutPath</key><string>${esc(log)}</string>
 <key>StandardErrorPath</key><string>${esc(log)}</string>
</dict></plist>
`);
unload();
execFileSync('launchctl', ['load', plist]);
console.log(`Invio quotidiano attivo alle ${time}. Log: ${log}`);
