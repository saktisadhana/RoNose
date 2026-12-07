import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { Timestamp, addDoc, collection, connectFirestoreEmulator, getFirestore, limit, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { readingWindow } from './dataFormat.mjs';

export const projectId = 'ronose-iot';
const appId = '1:986166561113:web:91270cfea2b892661fe448';
const demoProject = 'demo-ronose';
const maxRows = { '0.05': 320, '1': 4000, '6': 5000, '24': 5000 };

export async function startFirebase(emulator) {
  let config;
  if (emulator) {
    config = { projectId: demoProject, apiKey: 'local-emulator', appId: 'demo-ronose-web', authDomain: 'localhost' };
  } else {
    const response = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    if (!response.ok) throw Error('Firebase Hosting configuration unavailable');
    config = await response.json();
    if (config.projectId !== projectId || config.appId !== appId) throw Error('Unexpected Firebase project or web app');
  }
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db, emulator };
}

export function firebaseReadings({ auth, db }, uid) {
  const readings = collection(db, 'users', uid, 'readings');
  return {
    watch(hours, receive, fail) {
      const count = maxRows[hours] ?? 5000;
      let confirmed = false;
      const initialTimeout = setTimeout(fail, 10_000);
      const unwatch = onSnapshot(query(readings, orderBy('time', 'desc'), limit(count)), { includeMetadataChanges: true }, snap => {
        if (snap.metadata.fromCache) {
          if (confirmed) fail();
          return;
        }
        confirmed = true;
        clearTimeout(initialTimeout);
        const rows = snap.docs.filter(item => !item.metadata.hasPendingWrites).reverse().map(item => {
          const { time, storedAt, ...reading } = item.data();
          return { ...reading, time: time.toDate().toISOString(), source: 'device' };
        });
        receive(readingWindow('device', hours, rows, null, snap.size === count));
      }, () => {
        clearTimeout(initialTimeout);
        fail();
      });
      return () => { clearTimeout(initialTimeout); unwatch(); };
    },
    async save({ time, device, unit, status, values, serial, sample }) {
      if (auth.currentUser?.uid !== uid) throw Error('Akun sudah berubah');
      let timer;
      try {
        await Promise.race([
          addDoc(readings, { time: Timestamp.fromDate(new Date(time)), storedAt: serverTimestamp(), device, unit, status, ...values, ...serial,
            sampleId: sample?.id ?? null, breadType: sample?.breadType ?? null, storageDays: sample?.storageDays ?? null }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Penyimpanan belum dikonfirmasi')), 4000); }),
        ]);
      } finally { clearTimeout(timer); }
    },
  };
}
