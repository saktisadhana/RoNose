"""Exercise the local Firebase emulators with synthetic accounts and serial frames."""

import csv
import os
from pathlib import Path
from tempfile import gettempdir
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

URL = 'http://127.0.0.1:4210'
AUTH = 'http://127.0.0.1:9099/emulator/v1/projects/demo-ronose'
OUT = Path(os.environ.get('RONOSE_BROWSER_EVIDENCE', gettempdir()))
name = uuid4()
email = f'roonose-{name.hex}@example.test'
password = uuid4().hex
phone = f'+1202555{100 + name.int % 100:04}'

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


def download_rows(page):
    with page.expect_download() as result:
        page.get_by_role('button', name='Ekspor CSV').click()
    with result.value.path().open(newline='', encoding='utf-8') as file:
        return list(csv.DictReader(file))


def enter_email(page, password_value, submit='Masuk dengan email'):
    page.get_by_label('Email', exact=True).fill(email)
    page.get_by_label('Kata sandi', exact=True).fill(password_value)
    page.get_by_role('button', name=submit, exact=True).press('Enter')


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(**({'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}))
    operator = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    page = operator.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    operator.add_init_script(USB)
    page.goto(URL)
    heading = page.get_by_role('heading', name='Masuk ke RoNose')
    expect(heading).to_be_visible()
    for width, height, scheme in [(320, 600, 'light'), (390, 680, 'dark'), (768, 768, 'light'), (1440, 900, 'dark')]:
        page.set_viewport_size({'width': width, 'height': height})
        page.emulate_media(color_scheme=scheme)
        for method in ('Email', 'Nomor HP'):
            page.get_by_role('button', name=method, exact=True).click()
            assert page.evaluate('document.documentElement.scrollWidth') == width
            assert all(control.bounding_box()['height'] >= 44 for control in page.locator('.rn-auth-card :is(button,input):visible').all())
            if width in (390, 1440):
                page.screenshot(path=OUT / f'roonose-auth-{method.replace(" ", "-")}-{width}.png')
    page.get_by_role('button', name='Email', exact=True).click()
    page.get_by_role('button', name='Daftar dengan email').click()
    page.get_by_role('button', name='Sudah punya akun').click()
    enter_email(page, password)
    expect(page.get_by_role('alert')).to_contain_text('tidak cocok')
    page.get_by_role('button', name='Daftar dengan email').click()
    enter_email(page, password, 'Buat akun dengan email')
    dashboard = page.get_by_role('heading', name='Pemantauan sampel roti')
    expect(dashboard).to_be_visible(timeout=12000)
    expect(page.get_by_role('region', name='Status sampel')).to_contain_text('Belum ada data')
    expect(page.get_by_role('button', name='Ekspor CSV')).to_be_disabled()
    print('PASS: email registration and invalid credentials; login controls reflow at 320/390/768/1440 px')
    page.get_by_role('radio', name='Sesi', exact=True).click()
    expect(page.get_by_role('region', name='Daftar sesi')).to_contain_text('Belum ada sesi')
    page.get_by_role('radio', name='Monitoring', exact=True).click()

    second = browser.new_context()
    monitor = second.new_page()
    monitor.goto(URL)
    expect(monitor.get_by_role('heading', name='Masuk ke RoNose')).to_be_visible()
    enter_email(monitor, password)
    expect(monitor.get_by_role('heading', name='Pemantauan sampel roti')).to_be_visible()
    card = page.get_by_role('region', name='Kontrol akuisisi')
    card.get_by_role('button', name='Sambungkan USB').click()
    expect(card).to_contain_text('Menunggu firmware RoNose USB.')
    page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP", "LIVE,210,325,415,505,620,615"])')
    expect(card.locator('.usb-live')).to_contain_text('325')
    expect(monitor.get_by_role('button', name='Ekspor CSV')).to_be_disabled()
    card.get_by_label('Awalan ID').fill('H')
    card.get_by_label('Nomor awal').fill('201')
    card.get_by_role('button', name='Simpan seri').click()
    expect(card).to_contain_text('H201')
    expect(card.get_by_role('textbox', name='ID sampel', exact=True)).to_have_count(0)
    card.get_by_label('Kondisi pengamatan').select_option('8')
    card.get_by_label('Lama penyimpanan (hari)').fill('1.5')
    card.get_by_label('Ulangan ke-').fill('3')
    start = card.get_by_role('button', name='Mulai sesi')
    card.get_by_label('Jenis roti').fill('=invalid')
    start.click()
    expect(card.get_by_role('alert')).to_contain_text('Periksa jenis roti')
    assert page.evaluate('usbCommands') == []
    card.get_by_label('Jenis roti').fill('Roti tawar')
    page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP"])')
    expect(start).to_be_enabled()
    start.evaluate('(button) => { button.click(); button.click(); }')
    page.wait_for_function('usbCommands[0] === "START 8 3\\n"')
    assert page.evaluate('usbCommands') == ['START 8 3\n']
    def frame(n):
        phase = 'SAMPLING' if n < 60 else 'PURGE'
        return f'CSV,7,Roti hari ke-7,3,{n},{phase},210,325,415,505,620,615,WASPADA'
    page.evaluate('lines => emitUsb(lines)', ['RONOSE_USB_V3,SAMPLING', frame(0)])
    expect(monitor.get_by_role('region', name='Status sampel')).to_contain_text('H201', timeout=15000)
    expect(card).to_contain_text('1 tersimpan')
    page.get_by_role('radio', name='Sesi', exact=True).click()
    expect(page.get_by_role('heading', name='Lembar Akuisisi')).to_be_visible()
    expect(card.get_by_role('button', name='Putuskan USB')).to_be_visible()
    expect(card).to_contain_text('1 tersimpan')
    page.get_by_role('radio', name='Monitoring', exact=True).press('Enter')
    expect(dashboard).to_be_visible()
    page.evaluate('lines => emitUsb(lines)', [*[frame(n) for n in range(1,60)], 'RONOSE_USB_V3,PURGE', *[frame(n) for n in range(60,120)], 'RONOSE_USB_V3,SIAP'])
    expect(card).to_contain_text('Sesi selesai: 60/60 detik sampling dan 60 detik purge tersimpan.', timeout=60000)
    expect(card.get_by_role('button', name='Ulangi sampel')).to_be_enabled()
    expect(monitor.get_by_role('region', name='Status sampel')).to_contain_text('Purge', timeout=15000)
    monitor.reload()
    expect(monitor.get_by_role('region', name='Status sampel')).to_contain_text('H201', timeout=15000)
    rows = download_rows(monitor)
    assert len(rows) == 120, len(rows)
    assert {int(row['elapsed']) for row in rows} == set(range(120))
    assert all((row['sampleId'], row['source'], row['unit'], row['condition'], row['storageDays'], row['trial'], row['mq3']) == ('H201', 'device', 'mV', 'Roti hari ke-7', '1.5', '3', '325') for row in rows)
    assert len({row['runId'] for row in rows}) == 1 and rows[0]['runId']
    monitor.get_by_role('radio', name='Simulasi').click()
    demo = download_rows(monitor)
    assert len(demo) == 25 and {(row['device'], row['source'], row['unit']) for row in demo} == {('DEMO-01', 'demo', 'ADC')}
    print('PASS: simulated USB wrote 120 Firestore rows, second browser saw live data and recovered it after reload, CSV matches; demo data stays separate')

    card.get_by_role('button', name='Ulangi sampel').press('Enter')
    expect(card.get_by_label('ID sampel')).to_have_value('H201')
    expect(card.get_by_label('Ulangan ke-')).to_have_value('4')
    assert page.evaluate('usbCommands') == ['START 8 3\n']
    card.get_by_label('Kondisi pengamatan').select_option('4')
    card.get_by_label('Lama penyimpanan (hari)').fill('3')
    page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP"])')
    expect(start).to_be_enabled()
    start.press('Enter')
    page.wait_for_function('usbCommands[1] === "START 4 4\\n"')
    page.evaluate('lines => emitUsb(lines)', [
        'RONOSE_USB_V3,SAMPLING', 'CSV,8,Roti hari ke-3,4,0,SAMPLING,0,325,415,505,620,615,WASPADA',
        'CSV,8,Roti hari ke-3,4,3,SAMPLING,0,325,415,505,620,615,WASPADA', 'RONOSE_USB_V3,SIAP',
    ])
    expect(card).to_contain_text('Rekaman tidak lengkap: 2/60 detik sampling dan 0 detik purge tersimpan.')
    card.get_by_role('button', name='Ulangi sampel').press('Enter')
    expect(card.get_by_label('Ulangan ke-')).to_have_value('4')
    assert len(page.evaluate('usbCommands')) == 2
    card.get_by_label('Kondisi pengamatan').select_option('0')
    page.evaluate('emitUsb(["RONOSE_USB_V3,SIAP"])')
    expect(start).to_be_enabled()
    start.click()
    page.wait_for_function('usbCommands[2] === "START 0 4\\n"')
    page.evaluate('emitUsb(["RONOSE_USB_V3,GALAT_ADC", "RONOSE_USB_V3,SIAP"])')
    expect(card.get_by_role('alert')).to_contain_text('Alat tidak mengonfirmasi')
    monitor.goto(URL + '/#sesi')
    monitor.reload()
    board = monitor.get_by_role('region', name='Daftar sesi')
    complete = board.get_by_role('row').filter(has_text='60/60')
    partial = board.get_by_role('row').filter(has_text='2/60').filter(has_text='Tidak lengkap')
    expect(complete.get_by_text('Lengkap', exact=True)).to_be_visible()
    expect(board.get_by_role('row').filter(has_text='Tidak dimulai')).to_contain_text('0/60')
    expect(partial).to_contain_text('Roti hari ke-3')
    partial.get_by_role('button').press('Enter')
    expect(board.get_by_role('heading', name='Data mentah · H201')).to_be_focused()
    expect(board).to_contain_text('Detik tanpa rekaman: 1–2, 4–59.')
    raw = board.get_by_role('region', name='Rekaman mentah per detik')
    expect(raw.get_by_role('row').nth(1).get_by_role('cell', name='0', exact=True)).to_be_visible()
    for width, scheme in [(320, 'light'), (390, 'light'), (768, 'dark'), (1440, 'dark')]:
        monitor.set_viewport_size({'width': width, 'height': 900})
        monitor.emulate_media(color_scheme=scheme)
        assert monitor.evaluate('document.documentElement.scrollWidth') == width
        # Card entrances scale slightly; measure targets once finite animations settle.
        monitor.evaluate("Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished))")
        small = [item.evaluate('e => e.outerHTML.slice(0, 90)') for item in board.get_by_role('button').all() if item.bounding_box()['height'] < 44]
        assert not small, small
        if width in (390, 1440):
            board.screenshot(path=OUT / f'roonose-worksheet-{width}.png')
        if width == 390:
            raw.focus()
            raw.press('ArrowRight')
            monitor.wait_for_function('document.activeElement.scrollLeft > 0')
            raw.evaluate('(node) => { node.scrollLeft = 0; }')
    with monitor.expect_download() as session_download:
        board.get_by_role('button', name='Ekspor sesi (2 baris)').click()
    with session_download.value.path().open(newline='', encoding='utf-8') as file:
        partial_rows = list(csv.DictReader(file))
    assert [(r['elapsed'], r['mq2'], r['sampleId']) for r in partial_rows] == [('0', '0', 'H201'), ('3', '0', 'H201')]
    board.get_by_role('button', name='Ekspor semua sesi sampel').click()
    expect(board.get_by_role('status')).to_contain_text('122 baris siap diekspor')
    with monitor.expect_download() as sample_download:
        board.get_by_role('button', name='Unduh CSV sampel (122 baris)').click()
    with sample_download.value.path().open(newline='', encoding='utf-8') as file:
        sample_rows = list(csv.DictReader(file))
    assert len(sample_rows) == 122 and {r['runId'] for r in sample_rows} == {rows[0]['runId'], partial_rows[0]['runId']}
    print('PASS: Worksheet deep link, sample reuse, incomplete ranges, confirmed zero, both CSV scopes, and 320–1440 px')

    page.get_by_role('button', name='Keluar', exact=True).click()
    expect(heading).to_be_visible()
    page.get_by_label('Email', exact=True).fill(email)
    page.get_by_role('button', name='Lupa kata sandi').click()
    expect(page.get_by_text('Jika email terdaftar', exact=False)).to_be_visible()
    assert any(item.get('email') == email for item in page.request.get(AUTH+'/oobCodes').json()['oobCodes'])
    page.get_by_role('button', name='Nomor HP', exact=True).press('Enter')
    page.get_by_label('Nomor HP').fill('01234')
    page.get_by_role('button', name='Kirim kode SMS').click()
    expect(page.get_by_role('alert')).to_contain_text('kode negara')
    page.get_by_label('Nomor HP').fill(phone)
    page.get_by_role('button', name='Kirim kode SMS').click()
    code = page.get_by_label('Kode SMS')
    expect(code).to_be_focused(timeout=12000)
    page.get_by_role('button', name='Ganti nomor atau minta kode baru').click()
    expect(page.get_by_label('Nomor HP')).to_be_visible()
    page.get_by_role('button', name='Kirim kode SMS').click()
    expect(code).to_be_visible(timeout=12000)
    codes = page.request.get(AUTH+'/verificationCodes').json()['verificationCodes']
    correct = [item['code'] for item in codes if item['phoneNumber'] == phone][-1]
    code.fill('000001' if correct == '000000' else '000000')
    page.get_by_role('button', name='Verifikasi kode').click()
    expect(page.get_by_role('alert')).to_contain_text('Kode tidak cocok')
    code.fill(correct)
    page.get_by_role('button', name='Verifikasi kode').click()
    expect(dashboard).to_be_visible(timeout=12000)
    expect(page.get_by_role('region', name='Status sampel')).to_contain_text('Belum ada data')
    expect(page.get_by_role('button', name='Ekspor CSV')).to_be_disabled()
    print('PASS: sign-out, password reset link, phone validation, reject wrong OTP, verify emulator OTP; distinct account sees no device rows')
    page.get_by_role('button', name='Keluar', exact=True).click()
    expect(heading).to_be_visible()
    with operator.expect_page() as opened:
        page.get_by_role('button', name='Masuk dengan Google').click()
    popup = opened.value
    popup.wait_for_url('http://127.0.0.1:9099/**')
    popup.get_by_role('button', name='Add new account').click()
    google_email = f'google-{name.hex}@example.test'
    popup.locator('#email-input').fill(google_email)
    popup.locator('#display-name-input').fill('RoNose browser test')
    popup.get_by_role('button', name='Sign in with Google.com').click()
    expect(dashboard).to_be_visible(timeout=12000)
    expect(page.locator('.rn-account')).to_contain_text(google_email)
    assert not errors, errors
    print('PASS: emulated Google popup signs in a separate Firebase account')
    browser.close()
