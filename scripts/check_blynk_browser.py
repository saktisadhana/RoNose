"""Verify Blynk CSV capture against the local Firebase emulator dashboard."""
import csv
import os

from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(**({'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}))
    page = browser.new_page(viewport={'width': 390, 'height': 760}, color_scheme='dark')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script('''(() => {
      let input;
      window.writes = [];
      window.emit = line => input.enqueue(new TextEncoder().encode(line + '\\n'));
      const port = {async open() {}, async close() {},
        readable: new ReadableStream({start(c) {input = c;}}),
        writable: new WritableStream({write(data) {writes.push(data);}})};
      Object.defineProperty(navigator, 'serial', {value: {async requestPort() {return port;}}});
    })()''')
    page.goto('http://127.0.0.1:4210/', wait_until='domcontentloaded')
    page.get_by_role('button', name='Daftar dengan email').click()
    page.get_by_label('Email', exact=True).fill(f'blynk-{uuid4().hex}@example.test')
    page.get_by_label('Kata sandi', exact=True).fill(uuid4().hex)
    page.get_by_role('button', name='Buat akun dengan email').press('Enter')
    card = page.get_by_role('region', name='Kontrol akuisisi')
    mode = card.get_by_label('Mode USB')
    mode.select_option('blynk')
    connect = card.get_by_role('button', name='Sambungkan USB')
    connect.press('Enter')
    expect(mode).to_be_disabled()
    expect(card).to_contain_text('Mulai sesi dari aplikasi Blynk.')
    expect(card.get_by_role('button', name='Mulai sesi')).to_have_count(0)
    for width, scheme in [(320, 'light'), (390, 'dark'), (768, 'light'), (1440, 'dark')]:
        page.set_viewport_size({'width': width, 'height': 760})
        page.emulate_media(color_scheme=scheme)
        assert page.evaluate('document.documentElement.scrollWidth') == width
        assert mode.bounding_box()['height'] >= 44
    row = 'CSV,1,Roti hari ke-2,3,0,SAMPLING,210,325,415,505,620,615,WASPADA'
    page.evaluate('line => { emit(line); emit(line); }', row)
    expect(card).to_contain_text('1 pembacaan tersimpan', timeout=12000)
    page.evaluate('emit("CSV,1,Roti hari ke-2,3,60,PURGE,210,326,415,505,620,615,WASPADA")')
    expect(card).to_contain_text('2 pembacaan tersimpan', timeout=12000)
    page.evaluate('emit("RONOSE_USB_V4,SIAP,OFF,UNSET"); emit("CSV,1,Roti hari ke-2,3,61,PURGE,210,327,415,505,620,615,WASPADA")')
    expect(card.get_by_role('alert')).to_contain_text('Firmware RoNose USB terdeteksi')
    card.get_by_role('button', name='Putuskan USB').click()
    expect(mode).to_be_enabled()
    assert page.evaluate('writes.length') == 0
    page.reload(wait_until='domcontentloaded')
    with page.expect_download() as result:
        page.get_by_role('button', name='Ekspor CSV').click(timeout=12000)
    with result.value.path().open(newline='', encoding='utf-8') as file:
        rows = list(csv.DictReader(file))
    assert [(r['device'], r['sampleId'], r['mq3'], r['unit'], r['phase']) for r in rows] == [
        ('ronose-blynk-usb', '', '325', 'mV', 'SAMPLING'), ('ronose-blynk-usb', '', '326', 'mV', 'PURGE'),
    ]
    assert not errors, errors
    print('PASS: Blynk mode, duplicate rejection, zero device writes, Firestore readback and CSV, 320–1440 px')
