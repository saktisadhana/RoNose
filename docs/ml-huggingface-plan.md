# ML di Hugging Face: situs hanya meminta prediksi

Status: layanan dan sambungan situs sudah dibangun dan lulus tes lokal. Layanan belum di-host (Hugging Face Docker butuh PRO, Render meminta kartu kredit). Tanpa `VITE_ML_URL`, situs melatih dan menebak di peramban dengan model yang sama (`src/localModels.mjs`), jadi situs bisa dirilis tanpa host. Bagian "Yang tersisa" di bawah hanya berlaku bila nanti ada host.

## Tujuan

- Pelatihan dan prediksi ML jalan di layanan Python (`ml-service/`), di Hugging Face Space.
- Situs (Firebase Hosting + Firestore) hanya mengirim fitur dan menerima hasil.
- Bacaan Firestore untuk melatih turun dari ±120 per sesi menjadi 1 dokumen fitur per sesi.
- Akuisisi data (USB, bacaan per detik, label, sesi) tidak bergantung pada layanan. Kalau layanan mati, data tetap tersimpan, klasifikasi firmware tetap tampil, kartu Status menulis "Layanan model tidak terjangkau".

## Arsitektur

```
Peramban (Firebase Hosting)
  ├─ Firestore: bacaan, sesi, label, features/{runId}, models/*
  └─ HTTPS + token login Firebase ──► Hugging Face Space (FastAPI, port 7860)
                                        ├─ POST /v1/predict  {features[6]}
                                        ├─ POST /v1/train    {supervised?, dayzero?}
                                        ├─ GET  /v1/model
                                        └─ GET  /health
```

Layanan tidak membaca Firestore dan tidak menyimpan kunci apa pun. Situs memilih contoh latih dan mengirimnya.

## Yang sudah dibuat

- **Layanan** (`ml-service/`): FastAPI + numpy (bukan scikit-learn, supaya hasilnya identik dengan JS). Logistik 3 kelas (300 langkah, lr 0,25, lambda 0,5, std minimal 50) dengan evaluasi tahan satu roti, dan pemeriksa hari ke-0 (median/MAD, jarak RMS). Model tiap akun disimpan sebagai JSON di disk layanan.
- **Kecocokan JS dan Python**: `scripts/make_ml_fixture.mjs` membuat `ml-service/tests/fixtures/parity.json` dari kode JS. Tes Python mengulangnya (toleransi 1e-9). `test/ml-fixture.test.mjs` gagal bila fixture atau salinan acuan hari ke-0 bergeser.
- **Situs**: koleksi `users/{uid}/features/{runId}` (hanya pemilik, hanya bisa dibuat, dihapus bersama sesinya, dengan aturan dan tes), `src/mlClient.mjs`, `src/mlTraining.mjs` (cache fitur, syarat data cukup), `src/useMlPrediction.js` (kartu Status), `useDayZeroModel` yang mengirim fitur ke `/v1/train`.
- **Fitur lama terisi sendiri**: saat latih ulang pertama, fitur sesi lama dihitung dari bacaan lalu disimpan. Tidak ada tombol isi ulang. Pelatihan berikutnya membaca dokumen fitur saja.
- **Space tidur atau restart**: disk Space gratis tidak permanen. Bila layanan tidak punya model yang situs masih simpan, situs melatih ulang sekali (`resync`), tanpa membaca bacaan mentah.

## Keamanan

- Layanan memverifikasi Firebase ID token (project id dan kunci publik Google, tanpa kunci rahasia).
- `ML_ALLOWED_UIDS`: daftar uid yang diizinkan. Kosong berarti semua akun yang login (situs membuka pendaftaran email, jadi isi saat produksi).
- Batas laju per uid: latih 10/menit, prediksi 120/menit, info 30/menit. Validasi bentuk permintaan.
- CORS: `ML_ALLOWED_ORIGINS`.
- `ML_ALLOW_EMULATOR=1` menerima token emulator tanpa tanda tangan. Hanya untuk lokal, jangan di Space.
- Yang keluar ke Hugging Face: 6 angka fitur, label, kondisi, status firmware. Tanpa email dan tanpa bacaan mentah.

## Menjalankan lokal (tanpa kuota)

```
npm run emulators   # Auth + Firestore emulator, data tersimpan di data/emulator
npm run ml:local    # layanan di 127.0.0.1:7860 (butuh uv)
npm run dev:local   # situs di localhost:4210, .env.emulator menunjuk ke layanan lokal
```

## Dampak ke kuota Firestore (perkiraan, 80 sesi)

| Aksi | Sebelum | Sesudah |
|---|---|---|
| Latih ulang | ±9.600 baca | ±240 (daftar sesi, catatan, fitur) |
| Prediksi | 0 baca, di peramban | 0 baca, satu permintaan ke layanan |
| Tulisan | ±120 per sesi | ±121 per sesi (1 dokumen fitur) |
| Latih ulang pertama, sesi lama | – | sekali, ±120 baca per sesi lama |

Pengurangan tulisan (satu dokumen per sesi) perubahan terpisah.

## Yang tersisa

1. **Anda:** Hugging Face meminta langganan PRO untuk Space Docker di cpu-basic, jadi host gratisnya Render. Dorong repo ke GitHub, di Render pilih New > Blueprint (membaca `render.yaml`), isi `ML_ALLOWED_UIDS`. Langkahnya ada di README `ml-service/`.
2. **Rilis:** buat `.env.production` berisi `VITE_ML_URL=https://<layanan>.onrender.com`, naikkan versi di `package.json`, commit, deploy aturan Firestore dan hosting ke `ronose-iot`. Jangan deploy sebelum Space hidup: situs tidak punya tebakan cadangan di peramban.
3. **Verifikasi nyata:** satu sesi dilatih dan ditebak dari situs produksi, cek angka Usage Firestore sebelum dan sesudah.

## Risiko dan batasan

- **Space gratis tidur** setelah lama tidak dipakai. Bangun kembali butuh puluhan detik. Kartu Status menampilkan "Menunggu layanan model".
- **Dua hal yang dideploy** (situs dan layanan) harus dijaga versinya. `SERVICE_VERSION` ada di `ml-service/app.py`. Setiap perubahan layanan menaikkannya, dan tes kecocokan harus lulus sebelum keduanya dirilis.
- **Kecocokan Python dan JS** adalah titik rawan terbesar, makanya ada tes fixture.
- **Perubahan batas gratis** Hugging Face atau Firebase bisa terjadi.
- Mode lama tanpa Firebase (`App` tanpa cloud) tidak punya tebakan ML.
