import { useEffect, useMemo, useRef, useState } from 'react';
import { GoogleAuthProvider, RecaptchaVerifier, createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPhoneNumber, signInWithPopup, signOut } from 'firebase/auth';
import App from './App.jsx';
import { firebaseReadings, startFirebase } from './firebaseBackend.mjs';
import './firebase.css';

const errorMessages = {
  'auth/invalid-credential': 'Email atau kata sandi tidak cocok.',
  'auth/user-not-found': 'Email atau kata sandi tidak cocok.',
  'auth/wrong-password': 'Email atau kata sandi tidak cocok.',
  'auth/weak-password': 'Gunakan kata sandi minimal enam karakter.',
  'auth/email-already-in-use': 'Email sudah terdaftar. Masuk atau atur ulang kata sandi.',
  'auth/network-request-failed': 'Tidak bisa terhubung. Periksa internet dan coba lagi.',
  'auth/popup-blocked': 'Browser memblokir pop-up. Izinkan pop-up untuk situs ini.',
  'auth/popup-closed-by-user': 'Jendela Google ditutup sebelum proses masuk selesai.',
  'auth/account-exists-with-different-credential': 'Gunakan metode masuk yang kamu pakai saat mendaftar.',
  'auth/invalid-phone-number': 'Masukkan nomor dengan kode negara, misalnya +62 untuk Indonesia.',
  'auth/billing-not-enabled': 'Proyek belum bisa mengirim SMS. Gunakan email atau Google.',
  'auth/operation-not-allowed': 'Metode masuk ini belum tersedia. Coba metode lain.',
  'auth/quota-exceeded': 'Kuota SMS tidak tersedia. Gunakan email atau Google.',
  'auth/too-many-requests': 'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.',
  'auth/invalid-verification-code': 'Kode tidak cocok. Periksa SMS dan coba lagi.',
  'auth/code-expired': 'Kode kedaluwarsa. Minta kode baru.',
};

function SignIn({ auth, emulator }) {
  const [method, setMethod] = useState('email');
  const [create, setCreate] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [number, setNumber] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const captcha = useRef(null);
  const emailInput = useRef(null);
  const codeInput = useRef(null);

  useEffect(() => { if (confirmation) codeInput.current?.focus(); }, [confirmation]);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (error) { setError(errorMessages[error.code] ?? 'Proses masuk gagal. Coba lagi atau pilih metode lain.'); }
    finally { setBusy(false); }
  }

  function changeMethod(next) {
    setMethod(next);
    setConfirmation(null);
    setCode('');
    setPassword('');
    setError('');
    setMessage('');
  }

  function submitPhone(event) {
    event.preventDefault();
    void run(async () => {
      if (confirmation) { await confirmation.confirm(code.trim()); return; }
      const international = number.replace(/[\s()-]/g, '');
      if (!/^\+[1-9][0-9]{7,14}$/.test(international)) {
        setError(errorMessages['auth/invalid-phone-number']);
        return;
      }
      const verifier = new RecaptchaVerifier(auth, captcha.current, { size:'invisible' });
      try { setConfirmation(await signInWithPhoneNumber(auth, international, verifier)); }
      finally { verifier.clear(); }
    });
  }

  return (
    <main className="auth-page wrap" id="utama">
      <div className="auth-card">
        <h1>Masuk ke RoNose</h1>
        <p className="auth-help">Gunakan akun yang sama untuk membuka riwayat pengukuran di perangkat lain.</p>
        <button type="button" className="button quiet auth-google" disabled={busy} onClick={() => void run(() => signInWithPopup(auth, new GoogleAuthProvider()))}>Masuk dengan Google</button>
        <div className="choices auth-method" role="group" aria-label="Metode masuk">
          <button type="button" className="choice" disabled={busy} aria-pressed={method === 'email'} data-state={method === 'email' ? 'on' : 'off'} onClick={() => changeMethod('email')}>Email</button>
          <button type="button" className="choice" disabled={busy} aria-pressed={method === 'phone'} data-state={method === 'phone' ? 'on' : 'off'} onClick={() => changeMethod('phone')}>Nomor HP</button>
        </div>
        {method === 'email' ? (
          <form className="auth-form" onSubmit={event => { event.preventDefault(); void run(() => create
            ? createUserWithEmailAndPassword(auth, email.trim(), password)
            : signInWithEmailAndPassword(auth, email.trim(), password)); }}>
            <label>Email<input ref={emailInput} type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>
            <label>Kata sandi<input type="password" autoComplete={create ? 'new-password' : 'current-password'} required minLength={create ? 6 : undefined} value={password} onChange={event => setPassword(event.target.value)} /></label>
            <button className="button export" disabled={busy} type="submit">{create ? 'Buat akun dengan email' : 'Masuk dengan email'}</button>
            <div className="auth-links">
              <button className="button quiet" type="button" disabled={busy} onClick={() => { setCreate(!create); setError(''); setMessage(''); }}>{create ? 'Sudah punya akun' : 'Daftar dengan email'}</button>
              {!create && <button className="button quiet" type="button" disabled={busy} onClick={() => {
                if (!emailInput.current.reportValidity()) return;
                void run(async () => {
                  try { await sendPasswordResetEmail(auth, email.trim()); }
                  catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
                  setMessage('Jika email terdaftar, periksa kotak masuk untuk tautan pengaturan ulang.');
                });
              }}>Lupa kata sandi</button>}
            </div>
          </form>
        ) : (
          <form className="auth-form" onSubmit={submitPhone}>
            {!confirmation ? <>
              <label>Nomor HP<input type="tel" autoComplete="tel" placeholder="+62" required value={number} onChange={event => setNumber(event.target.value)} /></label>
              <p className="auth-help">Firebase menggunakan nomor ini untuk verifikasi. {emulator ? 'Emulator tidak mengirim SMS.' : 'Pengiriman SMS memerlukan paket Blaze.'}</p>
            </> : <label>Kode SMS<input ref={codeInput} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={code} onChange={event => setCode(event.target.value)} /></label>}
            <div ref={captcha} />
            <button className="button export" disabled={busy} type="submit">{confirmation ? 'Verifikasi kode' : 'Kirim kode SMS'}</button>
            {confirmation && <button className="button quiet" disabled={busy} type="button" onClick={() => changeMethod('phone')}>Ganti nomor atau minta kode baru</button>}
          </form>
        )}
        {busy && <p className="auth-help" role="status">Memproses…</p>}
        {message && <p className="auth-help" role="status">{message}</p>}
        {error && <p className="usb-error" role="alert">{error}</p>}
      </div>
    </main>
  );
}

function SignedIn({ services, user }) {
  const cloud = useMemo(() => firebaseReadings(services, user.uid), [services, user.uid]);
  const [error, setError] = useState(false);
  return <App cloud={cloud} account={{
    label:user.email || user.phoneNumber || 'Akun Firebase',
    signOut: () => signOut(services.auth).catch(() => setError(true)),
    error,
  }} />;
}

let request;
export default function CloudApp({ emulator }) {
  const [session, setSession] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let disposed = false;
    let unsubscribe;
    request ??= startFirebase(emulator);
    request.then(services => {
      if (!disposed) unsubscribe = onAuthStateChanged(services.auth, user => setSession({ services, user }));
    }).catch(() => { if (!disposed) setError(true); });
    return () => { disposed = true; unsubscribe?.(); };
  }, [emulator]);

  if (error) return <main className="wrap auth-page"><p role="alert">Firebase tidak dapat dimuat.</p><button className="button quiet" type="button" onClick={() => window.location.reload()}>Muat ulang</button></main>;
  if (!session) return <main className="wrap auth-page"><p role="status">Memeriksa sesi masuk…</p></main>;
  return session.user ? <SignedIn key={session.user.uid} services={session.services} user={session.user} />
    : <SignIn auth={session.services.auth} emulator={emulator} />;
}
