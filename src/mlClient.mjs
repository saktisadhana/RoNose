// Requests to the ML service (ml-service/, hosted as a Hugging Face Space). The site only sends the
// 6-number features of a session and receives models and predictions; acquisition never depends on it.
export const mlUrl = String(import.meta.env?.VITE_ML_URL ?? '').replace(/\/+$/, '');

export class MlError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const messages = {
  off: 'Layanan model belum diatur untuk situs ini.',
  auth: 'Akun ini belum diizinkan memakai layanan model. Masuk lagi atau hubungi pemilik layanan.',
  busy: 'Terlalu banyak permintaan ke layanan model. Coba lagi sebentar.',
  down: 'Layanan model tidak terjangkau. Jika baru dibangunkan, tunggu sekitar satu menit lalu coba lagi.',
  bad: 'Layanan model menolak data pelatihan.',
};

export async function mlRequest(path, { body, token, timeout = 20_000, url = mlUrl, fetchImpl = globalThis.fetch }) {
  if (!url) throw new MlError('off', messages.off);
  let bearer;
  try { bearer = await token(); } catch { throw new MlError('auth', messages.auth); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetchImpl(`${url}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${bearer}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch {
    throw new MlError('down', messages.down);
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response.json();
  if (response.status === 401 || response.status === 403) throw new MlError('auth', messages.auth);
  if (response.status === 429) throw new MlError('busy', messages.busy);
  if (response.status === 422) throw new MlError('bad', messages.bad);
  throw new MlError('down', messages.down);
}
