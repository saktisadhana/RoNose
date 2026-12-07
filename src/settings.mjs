// One shape for both storages: Firestore users/{uid}/settings/app and localStorage in local mode.
export const defaultSettings = {
  theme: 'system',
  motion: 'auto',
  csvSeparator: ',',
  controlEvery: 10,
  operatorSound: true,
  defaultRange: '0.05',
  breadType: 'Roti tawar',
};

const choices = {
  theme: ['system', 'light', 'dark'],
  motion: ['auto', 'off'],
  csvSeparator: [',', ';'],
  defaultRange: ['0.05', '1', '6', '24'],
};

export function cleanSettings(raw) {
  const out = { ...defaultSettings };
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, list] of Object.entries(choices)) if (list.includes(raw[key])) out[key] = raw[key];
  if (Number.isInteger(raw.controlEvery) && raw.controlEvery >= 0 && raw.controlEvery <= 50) out.controlEvery = raw.controlEvery;
  if (typeof raw.operatorSound === 'boolean') out.operatorSound = raw.operatorSound;
  if (typeof raw.breadType === 'string' && /^[\p{L}\p{N}][^\p{Cc}\p{Cf}]{0,59}$/u.test(raw.breadType)) out.breadType = raw.breadType;
  return out;
}

const key = 'ronose.settings';
export const localSettings = {
  load() {
    try { return cleanSettings(JSON.parse(localStorage.getItem(key))); } catch { return { ...defaultSettings }; }
  },
  async save(settings) { localStorage.setItem(key, JSON.stringify(cleanSettings(settings))); },
};
