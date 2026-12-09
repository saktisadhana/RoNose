# Acuan RoNose hari ke-0

## Yang terjadi

`RoNose-Hari 0.zip` berisi lima sesi roti tawar K1–K5. Semua sesi tercatat sebagai `Roti hari ke-0`; `storageDays=1` adalah kolom lama simpan yang terpisah, bukan kelas model. Setelah 26 baris duplikat dibuang berdasarkan `runId` + `elapsed`, ada 300 bacaan `SAMPLING` dan 300 `PURGE`. Firmware sudah menulis `Berjamur` pada detik 1–3 pada kelima sesi, dan pada 291 dari 300 bacaan sampling. `Status` adalah keluaran firmware, bukan label pengamat. Dengan sampel ini sebagai kontrol negatif menurut catatan operator, ini indikasi kuat false alarm; arsip sendiri tidak mengonfirmasi status mikrobiologisnya.

Firmware V5 saat pengambilan K1–K5 memberi `BERJAMUR` bila setidaknya tiga kanal melebihi 115% dari baseline udara bersih. Sejak `v5-ratiopattern-1` (9 Des 2026), `classification()` tidak lagi memakai besar respons terhadap udara bersih. Roti berjamur J1 (hari ke-7, lima ulangan) mencapai mV yang sama atau lebih rendah daripada K1–K5, sehingga batas besar respons apa pun yang menandai J1 juga menandai roti segar. Firmware kini memakai pola antar-kanal pada median 10 detik terakhir sampling (mulai detik 19): MQ-5/MQ-8 < 0,497 dan MQ-3/MQ-9 < 0,970. Satu pola = `WASPADA`, dua = `BERJAMUR`. Rasio hanya dinilai bila sinyal sampel kuat (MQ-5 ≥ 1,8× dan MQ-8 ≥ 1,45× baseline udara bersih): K13 segar hari ke-1 yang responsnya hanya 1,2×/1,3× sempat terbaca `BERJAMUR` pada `v5-ratiopattern-1`. Pada K1–K5 rasio terendahnya 0,507 dan 0,980; pada J1 di detik 50–59 tertinggi 0,486 dan 0,960. Batasnya titik tengah, dari satu roti berjamur yang diukur di hari dan jam berbeda, jadi tetap sementara. Arsip juga tidak berisi baseline udara bersih per kanal atau pengukuran senyawa, jadi penyebab tiap kenaikan tidak dapat dipastikan dari ZIP.

## Hubungan dengan riset

- **Roti normal juga punya sinyal.** Gancarz dkk. mengukur VOC dari fermentasi dan pemanggangan dalam pembuatan roti gandum dan melihat respons sensor MOS yang bervariasi.[1] Ini alasan memisahkan *acuan udara bersih* (cek alat) dari *acuan roti hari ke-0* (pola sampel). Studi tersebut tidak mengidentifikasi senyawa yang menyebabkan alarm RoNose.
- **Bandingkan pola, bukan jumlah kanal yang naik.** Keshri dkk. menggunakan kontrol roti pembanding, pola beberapa sensor, dan pengukuran independen untuk mempelajari pembusukan; alatnya bukan sensor MQ RoNose.[2] Referensi proposal yang paling dekat, tugas akhir Ambarwati (UGM), mengambil data roti tawar selama enam hari, mengekstrak fitur statistik per pengukuran, lalu memakai PCA untuk melihat pola menurut lama simpan.[3] Angka 98,70% pada abstrak adalah varians kumulatif PC1 dan PC2, bukan akurasi deteksi jamur.[3]
- **Jangan pindahkan ambang dari komoditas lain.** Jiarpinijnun dkk. di proposal meneliti beras cokelat Jasmine, bukan roti.[4] Review Seilov dkk. juga mencatat drift dan sensitivitas silang sensor e-nose.[5] Ini alasan untuk menahan klaim akurasi sampai ada data baru dari perangkat dan kondisi uji RoNose sendiri.

## Yang dijalankan dashboard

Acuan satu kelas `day-zero-v1` memakai satu vektor per sesi: median detik 50–59 dikurangi median detik 0–9 untuk masing-masing dari enam kanal mV. Ini delta respons **dalam sesi**, bukan pengganti kalibrasi udara bersih. Model menyimpan median antar-sesi dan skala robust tiap kanal (MAD dengan batas bawah 50 mV). Skor adalah RMS selisih enam fitur setelah dibagi skala masing-masing. Ambang awal adalah maksimum skor kalibrasi leave-one-sample-out, dengan batas bawah 1. Kalibrasi dan replay arsip bukan validasi independen.

Panel **Status sampel → Acuan ML eksperimental** memberi `Mirip pola hari ke-0` atau `Di luar pola hari ke-0`. Model tidak memakai umur simpan, kondisi pengamatan, maupun `status` firmware sebagai fitur. Penilaian memerlukan 60 detik sampling lengkap dari sesi roti tawar USB yang sama, tidak menggunakan purge, dan melewati simulasi, kontrol udara, Blynk, serta format lain. Untuk penggunaan di meja uji, jaga konsistensi alat, ruang ukur, dan prosedur sampling; `ronose-usb` bukan ID unik per unit perangkat.

Model disertakan sebagai JSON dalam build Vite di Firebase Hosting dan dijalankan di browser. Tidak ada permintaan inferensi terpisah, perubahan rules Firestore, perubahan firmware, atau penulisan ulang data historis. `Di luar pola` tidak sama dengan `Berjamur`; `Mirip pola` tidak berarti aman dimakan.

```sh
python scripts/train_day_zero.py "path/to/RoNose-Hari 0.zip" --check
```

Gunakan `--write-model` hanya bila memang ingin mengganti acuan. Untuk uji browser, jalankan Auth + Firestore emulator dan Vite mode Firebase pada port 4210 seperti di README, lalu:

```sh
uv run --no-project --with playwright python scripts/check_day_zero_browser.py "path/to/RoNose-Hari 0.zip"
```

## Data berikutnya untuk Segar / Waspada / Berjamur

Rekam beberapa loaf/batch dan beberapa kondisi nyata dengan protokol yang sama; simpan kontrol udara bersih terpisah, catat suhu/RH bila tersedia, dan catat hasil **Label pengamat** sebelum melihat klasifikasi alat. Definisikan `Waspada` secara eksplisit, jangan menggantinya dengan nomor hari. Label visual mengukur apa yang tampak; klaim deteksi sebelum bercak terlihat memerlukan pembanding lab independen.

Mulai dengan model terawasi ringan seperti regresi logistik pada fitur per sesi. Pisahkan data latih dan uji menurut loaf/batch fisik: sampel roti yang sama dari beberapa hari tidak boleh tersebar di kedua sisi. Bandingkan firmware dan model di sesi uji yang sama, dengan titik keputusan yang ditentukan sebelumnya; laporkan khususnya false alarm pada kontrol roti segar dan berapa sampel berjamur yang terlewat. Baru setelah itu putuskan apakah output model layak menggantikan status firmware.

## Sources

[1] https://sciencedirect.com/science/article/pii/S0960308521000298 — Gancarz et al. (2021) — MOS sensor signals during wheat bread making
[2] https://academic.oup.com/jambio/article/92/1/165/6721690 — Keshri et al. (2002) — Early detection of spoilage moulds in bread using volatile production patterns and quantitative enzyme assays
[3] https://etd.repository.ugm.ac.id/penelitian/detail/241133 — Ambarwati (2024) — Identifikasi Kualitas Roti Tawar berbasis Electronic Nose dan Principal Component Analysis
[4] https://doi.org/10.1016/j.measurement.2020.107561 — Jiarpinijnun et al. (2020) — E-nose chemometrics for stored Jasmine brown rice
[5] https://journal.umy.ac.id/index.php/jrc/article/view/25792 — Seilov et al. (2025) — Review of food spoilage detection
