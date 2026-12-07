import { useState } from 'react';

const failures = {
  FAILED: 'Alat tidak tersambung. Periksa nama jaringan atau kata sandi Wi-Fi 2,4 GHz.',
  REJECTED: 'Alat menolak pengaturan. Pastikan fasenya Siap, lalu coba lagi.',
  SAVE_ERROR: 'Alat tidak bisa menyimpan pengaturan. Coba lagi sebelum mencabut USB.',
};

export default function UsbWifiSettings({ ready, saving, configure }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (!ready) return;
    const form = event.currentTarget;
    const ssid = form.elements.network.value;
    const password = form.elements.wifiPassword.value;
    setMessage(null);
    form.elements.wifiPassword.value = '';
    try {
      const result = await configure(ssid, password);
      setMessage(result === 'SAVED' ? { text: 'Wi-Fi tersambung dan disimpan di alat.' } : { error: true, text: failures[result] });
    } catch (error) {
      setMessage({ error: true, text: error.message });
    }
  }

  return <div className="usb-wifi">
    <button type="button" className="button quiet" aria-controls="usb-wifi-form" aria-expanded={open}
      disabled={!ready && !open} onClick={() => { setOpen(!open); setMessage(null); }}>Atur Wi-Fi alat</button>
    <div id="usb-wifi-form" hidden={!open}>
      {open && <>
        <p className="sample-note usb-calibration-note" id="usb-wifi-help">Gunakan jaringan 2,4 GHz. Kosongkan kata sandi hanya untuk jaringan terbuka. Pengaturan dikirim lewat USB dan disimpan di ESP32 setelah tersambung. Perekaman ke Firebase tetap lewat browser.</p>
        <form onSubmit={submit} aria-describedby="usb-wifi-help">
          <fieldset className="usb-form usb-wifi-fields" disabled={!ready} aria-label="Jaringan Wi-Fi alat">
            <label>Nama jaringan (SSID)<input name="network" required maxLength={32} autoComplete="off" spellCheck={false} /></label>
            <label>Kata sandi Wi-Fi<input type="password" name="wifiPassword" maxLength={63} autoComplete="new-password" /></label>
            <button type="submit" className="button quiet">{saving ? 'Menyambungkan…' : 'Sambungkan dan simpan'}</button>
          </fieldset>
        </form>
        {!ready && !saving && <p className="sample-note usb-calibration-note">Tunggu sampai fase alat Siap untuk mengubah Wi-Fi.</p>}
        {saving && <p className="sample-note usb-calibration-note" role="status">Menunggu konfirmasi dari alat…</p>}
        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'usb-error' : 'usb-receipt'}>{message.text}</p>}
      </>}
    </div>
  </div>;
}
