# SpaceGravity-X01

Mod tampilan lokal 100% offline untuk aplikasi desktop **Antigravity** dengan animasi prosedural **galaksi spiral berputar, nebula berlapis, starfield berkelip, dan bintang jatuh**, dipadukan dengan **tema warna Space & UI Glassmorphism**.

## Jaminan Keamanan
- **0 koneksi internet & 0 auto-update.**
- **0 akses file sensitif** (tidak membaca `.pbtxt` percakapan, tidak membaca cookie/CSRF token, tidak memanggil RPC lokal).
- **0 background daemon** (tanpa `systemd` timer / watcher).
- Hanya memodifikasi `dist/preload.js` di dalam `resources/app.asar` dengan backup asli terverifikasi SHA-256.

## Preview Visual Sebelum Patch
Buka `preview.html` di browser untuk melihat dan mengatur visual galaksi + efek glassmorphism sebelum memodifikasi `app.asar`.

## Cara Pakai (CLI)
> Pastikan **Antigravity ditutup sepenuhnya** sebelum menjalankan `install` atau `restore`.

```bash
# 1. Cek status & lokasi app.asar
node manage.cjs status

# 2. Uji repack & verifikasi SHA-256 tanpa mengubah file apa pun (dry-run)
node manage.cjs verify

# 3. Pasang mod (gunakan sudo jika Antigravity terpasang di /opt atau /usr/lib)
node manage.cjs install

# 4. Kembalikan ke tampilan asli 100% (restore dari backup terverifikasi)
node manage.cjs restore
```

## Cara Pakai untuk Antigravity IDE (`manage-ide.cjs`)
```bash
# Cek status & dry-run verify
node manage-ide.cjs status
node manage-ide.cjs verify

# Pasang (pakai sudo bila /opt/antigravity-ide milik root)
sudo node manage-ide.cjs install

# Kembalikan ke tampilan asli 100%
sudo node manage-ide.cjs restore
```

*(Opsional: jika `app.asar` berada di lokasi non-standar, tambahkan path-nya sebagai argumen kedua: `node manage.cjs verify /path/ke/app.asar`.)*

## Kontrol di Dalam Aplikasi
- Klik tombol **Space** di pojok kanan atas atau tekan **`Ctrl + Alt + G`** untuk membuka panel pengaturan (Preset *Andromeda / Nebula / Horizon*, mode *Smooth / ASCII*, Intensitas, Kecepatan Rotasi, Glass Blur, Toggle Tema UI, Pause/Play, ON/OFF).
- Tekan **`Ctrl + Alt + Shift + G`** untuk mematikan/menyalakan mod secara instan.
