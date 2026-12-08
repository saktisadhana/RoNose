"""Exercise V5 session length and exploration against the local Firebase emulators with simulated USB.

Run with emulators (auth, firestore) and `VITE_FIREBASE_EMULATOR=1 npm run dev -- --port 4210 --strictPort`.
"""

import os
from pathlib import Path
from tempfile import gettempdir
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


URL = 'http://127.0.0.1:4210'
OUT = Path(os.environ.get('RONOSE_BROWSER_EVIDENCE', gettempdir()))
email = f'roonose-v5-{uuid4().hex}@example.test'
password = uuid4().hex
USB = '''(() => {
  let stream;
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(controller) { stream = controller; } }),
    writable: new WritableStream({ write(bytes) { window.usbCommands.push(new TextDecoder().decode(bytes)); } })
  };
  window.usbCommands = [];
  window.emitUsb = lines => stream.enqueue(new TextEncoder().encode(lines.join('\\n') + '\\n'));
  Object.defineProperty(navigator, 'serial', { value: { async requestPort() { return port; } } });
})()'''


def frame(session, trial, n, phase):
    return f'CSV,{session},Udara bersih (kontrol),{trial},{n},{phase},210,325,0,505,620,615,SEGAR'


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(**({'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}))
    context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    context.add_init_script(USB)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL)
    page.get_by_role('button', name='Email', exact=True).click()
    page.get_by_role('button', name='Daftar dengan email').click()
    page.get_by_label('Email', exact=True).fill(email)
    page.get_by_label('Kata sandi', exact=True).fill(password)
    page.get_by_role('button', name='Buat akun dengan email', exact=True).press('Enter')
    expect(page.get_by_role('heading', name='Pemantauan sampel roti')).to_be_visible(timeout=12000)

    card = page.get_by_role('region', name='Kontrol akuisisi')
    card.get_by_role('button', name='Sambungkan USB').click()
    expect(card).to_contain_text('Menunggu firmware RoNose USB.')
    expect(card.get_by_label('Jenis sesi')).to_have_count(0)
    page.evaluate('emitUsb(["RONOSE_USB_V5,SIAP,OFF,UNSET"])')
    page.wait_for_function('usbCommands[0] === "CONFIG_GET\\n"')
    page.evaluate('emitUsb(["CONFIG,20,30,300,105"])')
    duration = card.get_by_label('Durasi sampling (detik)')
    expect(duration).to_have_value('20')
    expect(card.locator('.usb-status')).to_contain_text('Wi-Fi alat')
    card.get_by_label('Kondisi pengamatan').select_option('0')
    card.get_by_label('Ulangan ke-').fill('1')
    start = card.get_by_role('button', name='Mulai sesi')

    duration.fill('5')
    start.click()
    page.wait_for_timeout(300)
    assert page.evaluate('usbCommands') == ['CONFIG_GET\n'], 'an out-of-range duration must not start'
    duration.fill('12')
    start.evaluate('(button) => { button.click(); button.click(); }')
    page.wait_for_function('usbCommands[1] === "START 0 1 12\\n"')
    page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V5,SAMPLING,ON,UNSET', *[frame(3, 1, n, 'SAMPLING') for n in range(5)]])
    expect(card.locator('.usb-status')).to_contain_text('5 / 12')
    page.evaluate('lines => emitUsb(lines)', [*[frame(3, 1, n, 'SAMPLING') for n in range(5, 12)], 'RONOSE_USB_V5,PURGE,OFF,UNSET',
                                            *[frame(3, 1, n, 'PURGE') for n in range(12, 21)], 'DONE,3,12,9,1', 'RONOSE_USB_V5,SIAP,OFF,UNSET'])
    expect(card).to_contain_text('Sesi selesai: 12/12 detik sampling dan 9 detik purge tersimpan.', timeout=30000)
    assert page.evaluate('usbCommands').count('START 0 1 12\n') == 1
    print('PASS: V5 dataset run uses the entered length, rejects 5 s, sends one START, and counts 12 sampling + 9 purge seconds')

    card.get_by_label('Jenis sesi').select_option('eksplorasi')
    expect(duration).to_have_count(0)
    expect(card).to_contain_text('Eksplorasi: berjalan sampai Anda menekan Hentikan sampling')
    card.get_by_label('Ulangan ke-').fill('2')
    for width, scheme in [(320, 'light'), (390, 'dark'), (1440, 'light')]:
        page.set_viewport_size({'width': width, 'height': 900})
        page.emulate_media(color_scheme=scheme)
        assert page.evaluate('document.documentElement.scrollWidth') == width, width
        if width == 390:
            card.screenshot(path=OUT / 'roonose-v5-form-390.png')
    start.click()
    page.wait_for_function('usbCommands[2] === "EXPLORE 0 2\\n"')
    page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V5,SAMPLING,ON,UNSET', *[frame(4, 2, n, 'SAMPLING') for n in range(7)]])
    expect(card.locator('.usb-status')).to_contain_text('7')
    stop = card.get_by_role('button', name='Hentikan sampling')
    expect(stop).to_be_enabled()
    expect(card.get_by_role('button', name='Mulai sesi')).to_have_count(0)
    stop.press('Enter')
    page.wait_for_function('usbCommands[3] === "STOP\\n"')
    page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V5,PURGE,OFF,UNSET', *[frame(4, 2, n, 'PURGE') for n in range(7, 11)]])
    expect(card.locator('.usb-status')).to_contain_text('4')
    page.evaluate('lines => emitUsb(lines)', ['DONE,4,7,4,1', 'RONOSE_USB_V5,SIAP,OFF,UNSET'])
    expect(card).to_contain_text('Sesi eksplorasi selesai: 7 detik sampling dan 4 detik purge tersimpan.', timeout=30000)
    assert page.evaluate('usbCommands') == ['CONFIG_GET\n', 'START 0 1 12\n', 'EXPLORE 0 2\n', 'STOP\n']
    print('PASS: exploration hides the duration, sends EXPLORE then STOP only on request, and records 7 + 4 seconds')

    page.get_by_role('radio', name='Sesi', exact=True).click()
    board = page.get_by_role('region', name='Daftar sesi')
    dataset_row = board.get_by_role('row').filter(has_text='12/12')
    explore_row = board.get_by_role('row').filter(has_text='7 detik')
    expect(dataset_row.get_by_text('Lengkap', exact=True)).to_be_visible(timeout=15000)
    expect(explore_row.get_by_text('Eksplorasi', exact=True)).to_be_visible()
    explore_row.get_by_role('button').press('Enter')
    expect(board).to_contain_text('Sesi eksplorasi tidak diperiksa kelengkapannya.')
    raw = board.get_by_role('region', name='Rekaman mentah per detik')
    expect(raw.get_by_role('row')).to_have_count(12)
    dataset_row.get_by_role('button').press('Enter')
    expect(board).to_contain_text('Dataset 12 detik')
    expect(board).to_contain_text('Semua detik sampling terekam.')
    assert not errors, errors
    print('PASS: Sesi lists the 12 s dataset run as complete and the exploration run without a completeness verdict')

    page.get_by_role('button', name='Tambah kontrol').click()
    expect(page.get_by_role('region', name='Antrean sesi')).to_contain_text('Kontrol · Udara bersih')
    expect(board).to_contain_text('500 sesi terbaru')
    board.get_by_role('radio', name='Valid', exact=True).click()
    expect(dataset_row).to_be_visible()
    page.get_by_role('button', name='Paket dataset').click()
    dialog = page.get_by_role('dialog', name='Paket dataset')
    expect(dialog).to_contain_text('1 sesi')
    expect(dialog).to_contain_text('Sesi eksplorasi tidak pernah disertakan')
    for width, height in [(320, 680), (390, 600), (768, 840), (1440, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        for theme in ['light', 'dark']:
            page.emulate_media(color_scheme=theme)
            assert page.evaluate('document.documentElement.scrollWidth === innerWidth'), (width, theme)
            rect = dialog.bounding_box()
            assert 0 <= rect['x'] and rect['x'] + rect['width'] <= width
    dialog.get_by_role('button', name='Batal').click()
    expect(dialog).to_have_count(0)
    page.evaluate('emitUsb(["RONOSE_USB_V5,SIAP,OFF,UNSET"])')
    operator = card.get_by_role('button', name='Mode operator')
    operator.click()
    panel = page.get_by_role('dialog', name='Masukkan sampel')
    expect(panel).to_be_visible()
    expect(panel.get_by_text('Siap', exact=True)).to_be_visible()
    page.keyboard.press('Escape')
    expect(operator).to_be_focused()
    assert not errors, errors
    print('PASS: session queue and filter, lazy dataset dialog at four widths in both themes, and Operator mode focus return')
    browser.close()
