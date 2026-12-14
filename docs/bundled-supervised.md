# Penebak label bawaan

`src/supervisedBundled.json` dipakai kartu Status dan kolom **Tebakan ML** di tab Sesi selama akun belum punya model sendiri (3 roti per label). Begitu model akun terlatih, model itu menggantikannya.

**Data:** `csv_final_iot_ronose.xlsx`, hari 0–5 (70 roti K) berlabel Segar, sampel jamur J4 berlabel Berjamur. Workbook tidak memuat label pengamat dan tidak ada contoh Waspada, jadi label ini berasal dari nama lembar dan status alat, bukan penilaian mata.

**Fitur:** sama dengan peramban: median 10 detik terakhir dikurangi 10 detik pertama dari 60 detik sampling, enam kanal mV.

**Batas yang diketahui:** Berjamur hanya satu roti, sehingga tidak bisa diuji pada roti yang disembunyikan. Pada lima sesi J4 sendiri model menebak Berjamur untuk 1 sesi; tebakan Segar tidak berarti aman. Untuk 70 roti Segar yang disembunyikan satu per satu, tidak ada yang ditebak Berjamur.

**Membangun ulang:**

```
python3 scripts/extract_xlsx_vectors.py workbook.xlsx scripts/bundled_supervised_vectors.json
node scripts/make_bundled_supervised.mjs
```
