// Runs the Firebase emulators and keeps their data in data/emulator between restarts.
// firebase-tools' own export (and --export-on-exit) fails on Windows with EPERM on its final
// rename, but leaves a complete export in firebase-export-*, so save by exporting and copying that.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';

const store = 'data/emulator';
const cli = 'npx -y firebase-tools@15.38.1';
const server = spawn(`${cli} emulators:start --project demo-ronose --only auth,firestore${existsSync(store) ? ` --import ${store}` : ''}`, { shell: true, stdio: 'inherit' });

function save() {
  spawnSync(`${cli} emulators:export data/emulator-export --project demo-ronose --force`, { shell: true, stdio: 'ignore' });
  const dirs = readdirSync('.').filter(name => name.startsWith('firebase-export-'))
    .map(name => ({ name, time: statSync(name).mtimeMs })).sort((a, b) => b.time - a.time);
  if (!dirs.length) return console.log('Simpan dilewati: emulator tidak menghasilkan ekspor.');
  // ponytail: delete-then-copy leaves a short window with no saved copy; keep two copies if that ever bites.
  rmSync(store, { recursive: true, force: true });
  cpSync(dirs[0].name, store, { recursive: true });
  for (const { name } of dirs) rmSync(name, { recursive: true, force: true });
  console.log(`Data emulator disimpan ke ${store}`);
}

const timer = setInterval(save, 60_000);
server.once('exit', code => { clearInterval(timer); process.exit(code ?? 0); });
