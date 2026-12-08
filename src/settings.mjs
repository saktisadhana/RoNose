// One shape for both storages: Firestore users/{uid}/settings/app and localStorage in local mode.
export const defaultSettings = {
  theme: 'system',
  motion: 'auto',
  csvSeparator: ',',
  controlEvery: 10,
  operatorSound: true,
  defaultRange: '0.05',
  breadType: 'Roti tawar',
  breadTypes: ['Roti tawar', 'Roti gandum', 'Roti manis'],
  usbMode: 'roonose',
  defaultSource: 'device',
  defaultView: 'compare',
  notifyPurge: true,
  notifyDone: true,
  exportInvalid: false,
};
export const maxBreadTypes = 12;
const bread = /^[\p{L}\p{N}][^\p{Cc}\p{Cf}]{0,59}$/u;
export const validBreadName = value => typeof value === 'string' && bread.test(value);

const choices = {
  theme: ['system', 'light', 'dark'],
  motion: ['auto', 'off'],
  csvSeparator: [',', ';'],
  defaultRange: ['0.05', '1', '6', '24'],
  usbMode: ['roonose', 'blynk'],
  defaultSource: ['device', 'demo'],
  defaultView: ['compare', 'detail'],
};
const switches = ['operatorSound', 'notifyPurge', 'notifyDone', 'exportInvalid'];

export function cleanSettings(raw) {
  const out = { ...defaultSettings };
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, list] of Object.entries(choices)) if (list.includes(raw[key])) out[key] = raw[key];
  if (Number.isInteger(raw.controlEvery) && raw.controlEvery >= 0 && raw.controlEvery <= 50) out.controlEvery = raw.controlEvery;
  for (const name of switches) if (typeof raw[name] === 'boolean') out[name] = raw[name];
  if (validBreadName(raw.breadType)) out.breadType = raw.breadType;
  if (Array.isArray(raw.breadTypes)) out.breadTypes = [...new Set(raw.breadTypes.filter(validBreadName))].slice(0, maxBreadTypes);
  return out;
}

const key = 'ronose.settings';
export const localSettings = {
  load() {
    try { return cleanSettings(JSON.parse(localStorage.getItem(key))); } catch { return { ...defaultSettings }; }
  },
  async save(settings) { localStorage.setItem(key, JSON.stringify(cleanSettings(settings))); },
};
