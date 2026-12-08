"""Replay day-0 sensor readings through simulated USB and a real Firebase emulator."""

import argparse
import os
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from train_day_zero import load_archive

URL = 'http://127.0.0.1:4210'
USB = r'''(() => {
  let stream;
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(controller) { stream = controller; } }),
    writable: new WritableStream({ write(bytes) { window.usbCommands.push(new TextDecoder().decode(bytes)); } }),
  };
  window.usbCommands = [];
  window.emitUsb = lines => stream.enqueue(new TextEncoder().encode(lines.join('\n') + '\n'));
  Object.defineProperty(navigator, 'serial', { value: { async requestPort() { return port; } } });
})()'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--screenshots', type=Path)
    args = parser.parse_args()
    runs, _ = load_archive(args.archive)
    replay = runs[0]
    frames = []
    for row in replay:
        # V3 emits mq2 before mq3. Keep the recorded device label unmodified.
        values = ','.join(row[key] for key in ('mq2', 'mq3', 'mq4', 'mq5', 'mq8', 'mq9'))
        frames.append(f'CSV,1,Roti hari ke-0,1,{row["elapsed"]},{row["phase"]},{values},{row["status"].upper()}')
    with sync_playwright() as playwright:
        chrome = os.environ.get('RONOSE_CHROMIUM')
        browser = playwright.chromium.launch(**({'executable_path': chrome} if chrome else {'channel': 'chrome'}))
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        context.add_init_script(USB)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(URL)
        page.get_by_role('button', name='Daftar dengan email').click()
        page.get_by_label('Email', exact=True).fill(f'ronose-ml-{uuid4().hex}@example.test')
        page.get_by_label('Kata sandi', exact=True).fill(uuid4().hex)
        page.get_by_role('button', name='Buat akun dengan email').click()
        status = page.get_by_role('region', name='Status sampel')
        expect(status).to_contain_text('Belum ada data')
        card = page.get_by_role('region', name='Kontrol akuisisi')
        card.get_by_role('button', name='Sambungkan USB').click()
        expect(card).to_contain_text('Menunggu firmware RoNose USB.')
        page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP"])')
        card.get_by_label('Awalan ID').fill('ML')
        card.get_by_label('Nomor awal').fill('1')
        card.get_by_role('button', name='Simpan seri').click()
        expect(card).to_contain_text('ML1')
        card.get_by_label('Kondisi pengamatan').select_option('1')
        card.get_by_label('Lama penyimpanan (hari)').fill('1')
        card.get_by_label('Jenis roti').fill('Roti tawar')
        page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP"])')
        start = card.get_by_role('button', name='Mulai sesi')
        expect(start).to_be_enabled()
        start.click()
        page.wait_for_function(r'usbCommands.at(-1) === "START 1 1\n"')
        page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V3,SAMPLING', frames[0]])
        reference = status.get_by_role('region', name='Perbandingan')
        expect(reference).to_contain_text('menunggu 60 detik sampling', timeout=15000)
        page.evaluate('lines => emitUsb(lines)', frames[1:60])
        expect(reference).to_contain_text('mirip pola roti segar hari ke-0', timeout=45000)
        expect(status.locator('.rn-status-value')).to_have_text('Berjamur')
        page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V3,PURGE', *frames[60:], 'RONOSE_USB_V3,SIAP'])
        expect(card).to_contain_text('Sesi selesai: 60/60 detik sampling dan 60 detik purge tersimpan.', timeout=60000)
        page.reload()
        expect(reference).to_contain_text('mirip pola roti segar hari ke-0', timeout=15000)
        expect(status.locator('.rn-status-value')).to_have_text('Berjamur')
        page.evaluate('document.fonts.ready.then(() => true)')
        for width, height, theme in ((320, 600, 'light'), (390, 680, 'dark'), (768, 768, 'light'), (1440, 900, 'light')):
            page.set_viewport_size({'width': width, 'height': height})
            page.emulate_media(color_scheme=theme)
            expect(reference).to_be_visible()
            assert status.locator('.rn-status-value').evaluate('''el => {
              const range = document.createRange();
              range.selectNodeContents(el);
              return range.getClientRects().length === 1;
            }'''), f'Firmware label wrapped at {width}px'
            assert page.evaluate('document.documentElement.scrollWidth') == width
            assert reference.evaluate('(el) => el.scrollWidth <= el.clientWidth')
            if args.screenshots and width in (390, 1440):
                args.screenshots.mkdir(parents=True, exist_ok=True)
                status.screenshot(path=args.screenshots / f'ronose-ml-{width}.png')
        page.get_by_role('radio', name='Simulasi').click()
        expect(reference).to_have_count(0)
        assert not errors, errors
        print('PASS: Firebase replay waits for sampling, matches recorded day-0 data, preserves Berjamur through purge/reload, reflows at 320/390/768/1440px, and skips simulation.')


if __name__ == '__main__':
    main()
