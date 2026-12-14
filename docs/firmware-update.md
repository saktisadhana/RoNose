# Memperbarui firmware tanpa deploy ulang situs

Gunakan panduan ini setiap kali `classification()`, skor jamur (`MQ5_MQ8_FRESH`/`_MOLD`, `MQ3_MQ9_FRESH`/`_MOLD`, `WASPADA_SCORE`, `BERJAMUR_SCORE`, syarat sinyal mV), atau model TinyML di firmware berubah. Halaman **Alat** di https://ronose-iot.web.app dapat memasang berkas `.bin` dari komputer, jadi situs tidak perlu di-deploy ulang.

## Ringkasan

1. Ubah dan commit `firmware/roonose_usb/roonose_usb.ino` (dan berkas model TinyML bila ada) ke GitHub.
2. Kompilasi menjadi `roonose_usb.ino.bin`.
3. Buka **Alat › Perbarui firmware alat › Berkas dari komputer**, pilih berkas itu, lalu tekan **Pasang firmware**.

## 1. Kompilasi

### Arduino IDE (paling mudah)

Pilih pengaturan board yang sama seperti build bawaan:

| Pengaturan | Nilai |
|---|---|
| Board | ESP32C3 Dev Module |
| USB CDC On Boot | Enabled |
| Flash Size | 4MB (32Mb) |
| Partition Scheme | Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS) |

Lalu **Sketch › Export Compiled Binary** (Ctrl+Alt+S). Berkasnya muncul di:

```
firmware/roonose_usb/build/esp32.esp32.esp32c3/roonose_usb.ino.bin
```

Folder `build/` diabaikan git; jangan commit berkas `.bin` dari sini.

### arduino-cli

```sh
arduino-cli compile --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc --output-dir firmware-build firmware/roonose_usb
```

Di Windows dengan nama folder pengguna yang berisi spasi, tambahkan override prelink dari README (bagian *ESP32 compile on Windows*). Hasilnya `firmware-build/roonose_usb.ino.bin`.

## 2. Pilih berkas yang benar

| Berkas | Pakai? |
|---|---|
| `roonose_usb.ino.bin` | **Ya.** Ini aplikasinya. |
| `roonose_usb.ino.merged.bin` | Tidak. Berisi seluruh flash dan akan ditolak. |
| `roonose_usb.ino.bootloader.bin`, `.partitions.bin` | Tidak. Ditolak karena bukan aplikasi. |

Halaman Alat memeriksa berkas sebelum memasang: image ESP32, dikompilasi untuk ESP32-C3, berisi deskripsi aplikasi, dan maksimal 1,25 MB. Nama, ukuran, waktu diubah, dan awal sha256 berkas ditampilkan supaya tim bisa memastikan berkas yang dipilih.

## 3. Pasang

1. Putuskan USB di Monitoring/Sesi dan tutup Arduino Serial Monitor.
2. **Alat › Berkas dari komputer › Pilih berkas .bin**.
3. **Pasang firmware**, pilih port ESP32-C3, tunggu sampai **Firmware terpasang**.
4. Sambungkan ulang dari Monitoring, tunggu **Siap**, lalu **Kalibrasi baseline** dengan ruang uji kosong.

Hanya partisi aplikasi (alamat `0x10000`) yang ditulis. Bootloader, tabel partisi, serta NVS (Wi-Fi dan pengaturan durasi) tetap.

## Batasan

- **Ruang untuk TinyML.** Partisi aplikasi 1,25 MB (1.310.720 byte). Firmware V5 saat ini sekitar 1.058.176 byte, jadi sisa ±250 KB untuk model dan kode inferensi. Bila model lebih besar, skema partisi harus diganti (misalnya *Huge APP*). Itu mengubah tabel partisi, sehingga perlu memperbarui firmware bawaan situs (di bawah) dan memasangnya lewat **Bawaan situs**, bukan unggah berkas.
- **Papan baru atau pernah dipakai proyek lain.** Pasang dulu sekali dengan **Bawaan situs** supaya tata letak partisinya sesuai, baru gunakan unggah berkas untuk pembaruan berikutnya.
- **Protokol USB.** Dashboard mengharapkan baris `RONOSE_USB_V5`. Mengubah klasifikasi atau model tidak masalah; mengubah format pesan USB perlu perubahan di `src/webSerial.mjs` dan deploy situs.
- Dashboard tidak bisa membaca build mana yang terpasang di alat. Catat di pesan commit atau di catatan sesi kapan firmware diganti, karena data sebelum dan sesudahnya dihasilkan aturan klasifikasi yang berbeda.

## Gagal memasang

- *Port sedang dipakai*: putuskan USB di dashboard, tutup Serial Monitor dan tab lain yang membuka port.
- *Tidak bisa tersambung ke bootloader*: tahan tombol **BOOT**, tekan **RESET**, lepas BOOT, lalu coba lagi.
- Alat tidak muncul sebagai **Siap** setelah dipasang: pasang ulang dengan **Bawaan situs** untuk kembali ke V5 yang diketahui berfungsi.

## Memperbarui firmware bawaan situs (opsional)

Lakukan ini bila ingin semua orang mendapat versi baru lewat **Bawaan situs**, atau bila skema partisi berubah. Ini memerlukan deploy.

1. Kompilasi dengan arduino-cli seperti di atas.
2. Salin ke `public/firmware/` sesuai README (*ESP32 compile on Windows*): bootloader, partitions, `boot_app0.bin`, dan aplikasi sebagai `roonose-usb-v5.bin`.
3. `node scripts/build_firmware_manifest.mjs`, lalu `node scripts/build_firmware_manifest.mjs --check`.
4. `npm test`, lalu deploy hosting.

## Tombol Mulai purge (belum dikompilasi)

`roonose_usb.ino` kini punya fase `TAHAN`: dengan perintah `HOLD 1` sesi dataset berhenti setelah sampling (pompa mati, tanpa bacaan tersimpan, jam sesi tidak maju) sampai perintah `PURGE` tiba atau 600 detik lewat. Purge yang dimulai dari `TAHAN` menyalakan pompa (relay GPIO10) selama purge, paling lama `purgeMax` detik, dan mematikannya saat purge selesai. Purge otomatis tanpa `HOLD` tetap tanpa pompa. Situs menampilkan saklar dan tombol **Mulai purge** hanya setelah alat membalas `HOLD,0|1`, jadi firmware lama tidak terpengaruh.

Berkas `.bin` di `public/firmware/` belum memuat perubahan ini. Untuk mengaktifkannya: ubah `FW_BUILD` dan `currentFwBuild` ke tag baru (mis. `v5-purgehold-1`), kompilasi dengan perintah arduino-cli di README, salin keempat berkas, jalankan `node scripts/build_firmware_manifest.mjs`, lalu `npm test` dan pasang lewat halaman **Alat**.
