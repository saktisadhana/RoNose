// Runs the ML service on this machine for development (npm run ml:local), next to `npm run emulators`.
// ML_ALLOW_EMULATOR makes it accept the unsigned tokens of the Firebase Auth emulator; never set it on the Space.
import { spawn } from 'node:child_process';

const server = spawn('uv run --no-project --with-requirements ml-service/requirements.txt uvicorn app:app --app-dir ml-service --host 127.0.0.1 --port 7860', {
  shell: true,
  stdio: 'inherit',
  env: { ...process.env, ML_ALLOW_EMULATOR: '1', FIREBASE_PROJECT_ID: 'demo-ronose', ML_MODEL_DIR: 'data/ml-models' },
});
server.once('exit', code => process.exit(code ?? 0));
