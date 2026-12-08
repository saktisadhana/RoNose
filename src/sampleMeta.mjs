export const usbConditions = ['Udara bersih (kontrol)', ...Array.from({ length: 8 }, (_, i) => `Roti hari ke-${i}`)];
export const legacyUsbMaxCondition = 5;
// ML trains on plain white bread only; typed names differ in case and spacing.
export const isPlainBread = type => typeof type === 'string' && type.trim().toLowerCase() === 'roti tawar';

export function nextSampleId(id) {
  const match = /^(.*?)([0-9]+)$/.exec(id);
  if (!match) return '';
  const [, prefix, digits] = match;
  const next = prefix + (BigInt(digits) + 1n).toString().padStart(digits.length, '0');
  return next.length <= 40 ? next : '';
}

export function validSample(sample, condition) {
  if (!sample || typeof sample.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(sample.id)) return false;
  const { breadType, storageDays } = sample;
  const control = condition === usbConditions[0];
  const validType = typeof breadType === 'string' && /^[\p{L}\p{N}][^\p{Cc}\p{Cf}]{0,59}$/u.test(breadType);
  return (validType || (control && breadType === null)) &&
    ((Number.isFinite(storageDays) && storageDays >= 0 && storageDays <= 10000) || (control && storageDays === null));
}

export function formatStorage(days) {
  return days == null ? '–' : `${new Intl.NumberFormat('id-ID').format(days)} hari`;
}
