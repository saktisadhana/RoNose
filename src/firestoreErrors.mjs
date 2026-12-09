// Turns a Firestore failure into a sentence that names the cause. Errors without a code are our own
// validation messages and pass through unchanged; the code stays in the text so a report can be traced.
export function explainFirestoreError(failure, action) {
  const code = failure?.code;
  if (!code) return failure?.message ?? `${action} gagal.`;
  const name = String(code).replace(/^firestore\//, '');
  if (name === 'resource-exhausted') return `${action} belum bisa: kuota harian Firestore habis. Kuota reset tengah malam waktu Pasifik (sekitar 15.00 WIB). (${name})`;
  if (['unavailable', 'deadline-exceeded', 'cancelled'].includes(name)) return `${action} belum bisa: koneksi ke Firestore putus atau lambat. Periksa internet lalu coba lagi. (${name})`;
  if (['permission-denied', 'unauthenticated'].includes(name)) return `${action} ditolak. Muat ulang halaman atau masuk lagi. (${name})`;
  if (name === 'aborted') return `${action} bertabrakan dengan perubahan lain. Muat ulang lalu coba lagi. (${name})`;
  return `${action} gagal. Muat ulang lalu coba lagi. (${name})`;
}
