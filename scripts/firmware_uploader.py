"""Compile and flash an ESP32-C3 sketch locally. No network service is opened."""

import os
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

FQBN = 'esp32:esp32:esp32c3:CDCOnBoot=cdc'
PRELINK = 'cmd /d /c call "{runtime.platform.path}/tools/configure_link_libs.cmd" "{build.path}" "{compiler.sdk.path}"'


def arduino_cli():
    bundled = Path(os.environ.get('LOCALAPPDATA', '')) / 'Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe'
    return shutil.which('arduino-cli') or (str(bundled) if bundled.is_file() else None)


def run_cli(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          timeout=360, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)).returncode == 0


def build(cli, work, source, *, run=run_cli):
    if not source.strip() or len(source.encode('utf-8')) > 256 * 1024:
        raise ValueError('Masukkan satu sketch .ino dengan ukuran maksimal 256 KiB.')
    sketch = work / 'RoNose'
    sketch.mkdir()
    (sketch / 'RoNose.ino').write_text(source, encoding='utf-8')
    output = work / 'output'
    args = [cli, 'compile', '--fqbn', FQBN, '--build-path', str(work / 'build'), '--output-dir', str(output)]
    if os.name == 'nt':
        for suffix in ('', '.windows'):
            args += ['--build-property', f'recipe.hooks.linking.prelink.1.pattern{suffix}={PRELINK}']
    if run([*args, str(sketch)]) and (output / 'RoNose.ino.bin').is_file() and (output / 'RoNose.ino.elf').is_file():
        return output
    return None


def upload(cli, artifact, port, *, run=run_cli):
    if not re.fullmatch(r'COM[1-9]\d{0,3}|/dev/(?:tty(?:ACM|USB)\d+|cu\.[a-zA-Z0-9_.-]+)', port):
        raise ValueError('Masukkan port serial yang sesuai, misalnya COM13.')
    if not (artifact / 'RoNose.ino.bin').is_file() or not (artifact / 'RoNose.ino.elf').is_file():
        raise ValueError('Hasil kompilasi tidak ditemukan. Kompilasi ulang sketch.')
    return run([cli, 'upload', '--fqbn', FQBN, '--protocol', 'serial', '--port', port, '--input-dir', str(artifact), '--verify'])


def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk
    from tkinter.scrolledtext import ScrolledText

    root = tk.Tk()
    root.title('RoNose | Unggah firmware ESP32-C3')
    root.minsize(500, 400)
    root.geometry('760x540')
    panel = ttk.Frame(root, padding=16)
    panel.pack(fill='both', expand=True)
    ttk.Label(panel, text='Unggah firmware ESP32-C3', font=('Segoe UI', 15, 'bold')).pack(anchor='w')
    ttk.Label(panel, text='Sketch diproses di komputer ini, bukan di Firebase.', wraplength=450).pack(anchor='w')
    ttk.Label(panel, text='Kode sketch (.ino)').pack(anchor='w', pady=(12, 2))
    editor = ScrolledText(panel, height=8, width=42, wrap='none', undo=True)
    editor.pack(fill='both', expand=True)
    line = ttk.Frame(panel)
    line.pack(fill='x', pady=8)
    port = tk.StringVar()
    ttk.Label(line, text='Port serial').pack(side='left')
    ttk.Entry(line, textvariable=port, width=12).pack(side='left', padx=6)
    status = tk.StringVar(value='Belum dikompilasi. Belum ada firmware yang diunggah dari aplikasi ini.')
    ttk.Label(panel, textvariable=status, wraplength=450).pack(fill='x', pady=(3, 8))
    actions = ttk.Frame(panel)
    actions.pack(fill='x')
    cli = arduino_cli()
    pool = ThreadPoolExecutor(max_workers=1)
    folder = None
    artifact = None
    compiled = None
    task = None

    def open_sketch():
        path = filedialog.askopenfilename(filetypes=[('Arduino sketch', '*.ino')])
        if not path:
            return
        try:
            file = Path(path)
            if file.suffix.lower() != '.ino' or file.stat().st_size > 256 * 1024:
                raise ValueError
            source = file.read_text(encoding='utf-8-sig')
        except (OSError, ValueError):
            status.set('File .ino tidak bisa dibaca. Gunakan file UTF-8 hingga 256 KiB.')
            return
        editor.delete('1.0', 'end')
        editor.insert('1.0', source)

    def sync():
        can_upload = cli and artifact and compiled == editor.get('1.0', 'end-1c')
        flash.configure(state='normal' if task is None and can_upload else 'disabled')
        compile_button.configure(state='normal' if task is None and cli else 'disabled')
        open_button.configure(state='normal' if task is None else 'disabled')

    def changed(_event):
        if editor.edit_modified():
            editor.edit_modified(False)
            if task is None and cli:
                if compiled != editor.get('1.0', 'end-1c'):
                    status.set('Kode berubah. Kompilasi sebelum mengunggah.')
                elif artifact:
                    status.set('Kode cocok dengan hasil kompilasi. Belum ada upload yang dikonfirmasi untuk pilihan ini.')
            sync()

    def start(work, done, pending):
        nonlocal task
        status.set(pending)
        editor.configure(state='disabled')
        task = pool.submit(work)
        sync()

        def poll():
            nonlocal task
            if not task.done():
                root.after(100, poll)
                return
            result = None
            try:
                result = task.result()
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass
            task = None
            editor.configure(state='normal')
            done(result)
            sync()

        root.after(100, poll)

    def compile_sketch():
        nonlocal artifact, folder, compiled
        source = editor.get('1.0', 'end-1c')
        if not source.strip() or len(source.encode('utf-8')) > 256 * 1024:
            status.set('Masukkan satu sketch .ino dengan ukuran maksimal 256 KiB.')
            return
        if folder:
            folder.cleanup()
        folder = tempfile.TemporaryDirectory(prefix='roonose-')
        artifact = None
        compiled = None

        def done(result):
            nonlocal artifact, compiled
            artifact = result
            compiled = source if result else None
            status.set('Kompilasi berhasil. Belum diunggah.' if result else 'Kompilasi gagal. Periksa kode, library, dan core ESP32 di Arduino IDE. Tidak ada upload.')

        start(lambda: build(cli, Path(folder.name), source), done, 'Mengompilasi sketch…')

    def flash_sketch():
        target = port.get().strip()
        if not re.fullmatch(r'COM[1-9]\d{0,3}|/dev/(?:tty(?:ACM|USB)\d+|cu\.[a-zA-Z0-9_.-]+)', target):
            status.set('Masukkan port serial yang sesuai, misalnya COM13.')
            return
        if not messagebox.askyesno('Konfirmasi upload', f'Ganti firmware ESP32-C3 pada {target}? Tutup USB dashboard dan Serial Monitor sebelum lanjut.'):
            return
        start(lambda: upload(cli, artifact, target),
              lambda result: status.set(f'Upload ke {target} berhasil. Arduino CLI selesai memverifikasi penulisan.' if result else f'Upload ke {target} gagal atau belum terverifikasi. Periksa port, kabel data, dan mode boot ESP32.'),
              f'Mengunggah ke {target}… Jangan cabut kabel.')

    def close():
        if task is not None:
            messagebox.showinfo('Proses berjalan', 'Tunggu sampai proses selesai sebelum menutup aplikasi.')
            return
        pool.shutdown()
        if folder:
            folder.cleanup()
        root.destroy()

    open_button = ttk.Button(actions, text='Buka file .ino', command=open_sketch)
    compile_button = ttk.Button(actions, text='Kompilasi', command=compile_sketch)
    flash = ttk.Button(actions, text='Upload ke ESP32', command=flash_sketch)
    for button in (open_button, compile_button, flash):
        button.pack(side='left', padx=(0, 6))
    if not cli:
        status.set('Arduino CLI tidak ditemukan. Pasang Arduino IDE atau tambahkan arduino-cli ke PATH, lalu buka ulang.')
    editor.bind('<<Modified>>', changed)
    sync()
    root.protocol('WM_DELETE_WINDOW', close)
    editor.focus_set()
    root.mainloop()


if __name__ == '__main__':
    main()
