import { useState } from 'react';
import { Icon, Notice } from './rn.jsx';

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

  return <div className="rn-usb-wifi">
    <button type="button" className="rn-usb-wifi-head" aria-controls="usb-wifi-form" aria-expanded={open}
      disabled={!ready && !open} onClick={() => { setOpen(!open); setMessage(null); }}>
      <Icon name="wifi" /><span className="rn-card-title">Atur Wi-Fi alat</span><Icon name="chevron" className={open ? 'rn-flip' : undefined} />
    </button>
    <div id="usb-wifi-form" hidden={!open}>
      {open && <>
        <p className="rn-note" id="usb-wifi-help">Gunakan jaringan 2,4 GHz. Kosongkan kata sandi hanya untuk jaringan terbuka. Pengaturan dikirim lewat USB dan disimpan di ESP32 setelah tersambung. Perekaman ke Firebase tetap lewat browser.</p>
        <form onSubmit={submit} aria-describedby="usb-wifi-help">
          <fieldset className="rn-usb-wifi-fields" disabled={!ready} aria-label="Jaringan Wi-Fi alat">
            <label className="rn-field"><span>Nama jaringan (SSID)</span><input className="numeric" name="network" required maxLength={32} autoComplete="off" spellCheck={false} /></label>
            <label className="rn-field"><span>Kata sandi Wi-Fi</span><input className="numeric" type="password" name="wifiPassword" maxLength={63} autoComplete="new-password" /></label>
            <button type="submit" className="rn-button" data-tone="outline">{saving ? 'Menyambungkan…' : 'Sambungkan dan simpan'}</button>
          </fieldset>
        </form>
        {!ready && !saving && <Notice>Tunggu sampai fase alat Siap untuk mengubah Wi-Fi.</Notice>}
        {saving && <p className="rn-note" role="status">Menunggu konfirmasi dari alat…</p>}
        {message && <Notice tone={message.error ? 'error' : 'ok'} role={message.error ? 'alert' : 'status'}>{message.text}</Notice>}
      </>}
    </div>
  </div>;
}
