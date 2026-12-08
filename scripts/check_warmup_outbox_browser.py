"""Check V5 warm-up and offline USB capture against the local Firebase emulators."""

import os
from pathlib import Path
from tempfile import gettempdir
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

URL = 'http://127.0.0.1:4210'
AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-emulator'
READINGS = 'http://127.0.0.1:8080/v1/projects/demo-ronose/databases/(default)/documents/users/{uid}/readings'
OUT = Path(os.environ.get('RONOSE_BROWSER_EVIDENCE', gettempdir()))
USB = '''(() => {
  let stream;
  window.usbCommands = [];
  window.emitUsb = lines => stream.enqueue(new TextEncoder().encode(lines.join('\\n') + '\\n'));
  Object.defineProperty(navigator, 'serial', { value: { async requestPort() {
    return {
      async open() {}, async close() {},
      readable: new ReadableStream({ start(controller) { stream = controller; } }),
      writable: new WritableStream({ write(bytes) { usbCommands.push(new TextDecoder().decode(bytes)); } })
    };
  } } });
})()'''


def emit(page, *lines):
    page.evaluate('lines => emitUsb(lines)', lines)


def register(page):
    email = f'roonose-outbox-{uuid4().hex}@example.test'
    password = uuid4().hex
    page.goto(URL)
    page.get_by_role('button', name='Email', exact=True).click()
    page.get_by_role('button', name='Daftar dengan email').click()
    page.get_by_label('Email', exact=True).fill(email)
    page.get_by_label('Kata sandi', exact=True).fill(password)
    page.get_by_role('button', name='Buat akun dengan email', exact=True).press('Enter')
    expect(page.get_by_role('heading', name='Pemantauan sampel roti')).to_be_visible(timeout=12000)
    return email, password


def check_warmup(page, usb, phase):
    emit(page, 'RONOSE_USB_V5,PEMANASAN,OFF,UNSET')
    expect(usb.locator('.usb-status')).to_contain_text('Pemanasan')
    expect(phase).to_contain_text('Pemanasan')
    expect(usb.get_by_role('button', name='Mulai sesi')).to_be_disabled()
    emit(page, 'WARMUP,41')
    expect(usb.locator('.usb-status')).to_contain_text('41 detik')
    expect(phase.locator('.rn-phase-count b')).to_have_text('41')
    expect(phase.locator('.rn-phase-count')).to_contain_text('detik pemanasan tersisa')
    page.set_viewport_size({'width': 390, 'height': 680})
    assert page.evaluate('document.documentElement.scrollWidth') == 390
    phase.screenshot(path=OUT / 'roonose-warmup-390.png')
    page.set_viewport_size({'width': 1440, 'height': 900})
    emit(page, 'WARMUP,0')
    expect(usb.get_by_text('0 detik', exact=True)).to_be_visible()
    emit(page, 'RONOSE_USB_V5,KALIBRASI,OFF,UNSET', 'WARMUP,40')
    expect(usb.locator('.usb-status')).to_contain_text('Kalibrasi')
    expect(usb.locator('.usb-status')).not_to_contain_text('detik')
    expect(phase.locator('.rn-phase-time')).not_to_contain_text('detik')
    emit(page, 'RONOSE_USB_V5,PEMANASAN,OFF,UNSET', 'WARMUP,12')
    expect(usb.locator('.usb-status')).to_contain_text('12 detik')
    usb.get_by_role('button', name='Putuskan USB').click()
    expect(usb.locator('.usb-status')).to_have_count(0)
    usb.get_by_role('button', name='Sambungkan USB').click()
    expect(usb.locator('.usb-status')).to_contain_text('Menunggu alat')
    emit(page, 'RONOSE_USB_V5,PEMANASAN,OFF,UNSET')
    expect(usb.locator('.usb-status')).to_contain_text('Pemanasan')
    expect(usb.locator('.usb-status')).not_to_contain_text('detik')
    emit(page, 'WARMUP,9')
    expect(usb.locator('.usb-status')).to_contain_text('9 detik')
    expect(usb.locator('.usb-status')).to_contain_text('Menunggu alat', timeout=7000)
    expect(phase.locator('.rn-phase-time')).not_to_contain_text('detik')
    print('PASS: V5 shows the reported warm-up seconds, including zero; calibration, disconnect and signal timeout clear them')


def check_operator(context, page, usb, requested):
    opener = usb.get_by_role('button', name='Mode operator')
    dialog = page.get_by_role('dialog', name='Kosongkan ruang uji')
    pattern = '**/src/OperatorMode.jsx*'
    assert not requested, requested
    expect(dialog).to_have_count(0)
    context.set_offline(True)
    opener.press('Enter')
    expect(usb.get_by_role('alert')).to_contain_text('Mode operator belum bisa dimuat.')
    assert not requested, 'do not request the first lazy load while the browser is offline'
    usb.get_by_role('button', name='Tutup pesan').press('Enter')
    expect(opener).to_be_focused()
    context.set_offline(False)
    emit(page, 'RONOSE_USB_V5,PEMANASAN,OFF,UNSET')
    with page.expect_request(pattern):
        opener.press('Enter')
    expect(dialog).to_be_visible()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(opener).to_be_focused()
    print('PASS: operator loads only on opening; offline first use and Escape preserve USB and focus')


def check_outbox(context, page, usb, phase, email, password):
    auth = page.request.post(AUTH, data={'email': email, 'password': password, 'returnSecureToken': True})
    assert auth.ok, auth.status
    uid, token = (auth.json()[field] for field in ('localId', 'idToken'))

    def server_rows():
        response = page.request.get(READINGS.format(uid=uid), headers={'Authorization': f'Bearer {token}'})
        assert response.ok, (response.status, response.text())
        return {row['name'].rsplit('/', 1)[-1]: row['fields'] for row in response.json().get('documents', [])}

    def frame(n):
        period = 'SAMPLING' if n < 10 else 'PURGE'
        return f'CSV,8,Udara bersih (kontrol),1,{n},{period},210,325,0,505,620,615,SEGAR'

    emit(page, 'RONOSE_USB_V5,SIAP,OFF,UNSET', 'CONFIG,10,30,300,105')
    usb.get_by_label('Kondisi pengamatan').select_option('0')
    usb.get_by_label('Durasi sampling (detik)').fill('10')
    usb.get_by_role('button', name='Mulai sesi').click()
    page.wait_for_function('usbCommands.includes("START 0 1 10\\n")')
    emit(page, 'RONOSE_USB_V5,SAMPLING,ON,UNSET', frame(0))
    stored = phase.locator('dl div', has_text='Tersimpan di server').locator('dd')
    expect(stored).to_have_text('1', timeout=10000)
    initial = server_rows()
    assert len(initial) == 1 and next(iter(initial)).endswith('_0'), list(initial)

    write_channel = '**/google.firestore.v1.Firestore/Write/channel?*'
    held = []

    def is_reading_write(request):
        return '/Write/channel' in request.url and 'ronose-usb' in (request.post_data or '')

    def hold_write(route):
        if is_reading_write(route.request):
            held.append(route)
        else:
            route.continue_()

    context.route(write_channel, hold_write)
    with page.expect_request(is_reading_write):
        emit(page, frame(1))
    context.set_offline(True)
    for route in held:
        route.abort('internetdisconnected')
    context.unroute(write_channel, hold_write)
    assert not page.evaluate('navigator.onLine')
    emit(page, frame(2))
    notice = usb.get_by_text('2 bacaan menunggu internet. Dikirim otomatis; biarkan tab ini terbuka.', exact=True)
    expect(notice).to_be_visible(timeout=3500)
    expect(notice.locator('xpath=ancestor::*[@role="status"]')).to_have_count(1)
    expect(stored).to_have_text('1')
    expect(phase.locator('dl div', has_text='Menunggu internet').locator('dd')).to_have_text('2')
    assert server_rows() == initial, 'offline frames must not already be stored on the emulator'
    print('PASS: network cut during a pending write does not stall serial; two frames queue, one is confirmed')

    for width, height, scheme in [(320, 600, 'light'), (390, 680, 'dark'), (768, 768, 'light'), (1440, 900, 'dark')]:
        page.set_viewport_size({'width': width, 'height': height})
        page.emulate_media(color_scheme=scheme)
        assert page.evaluate('document.documentElement.scrollWidth') == width, width
        expect(notice).to_be_visible()
        if width in (390, 768):
            notice.locator('..').screenshot(path=OUT / f'roonose-outbox-{width}.png')

    emit(page, *[frame(n) for n in range(3, 10)], 'RONOSE_USB_V5,PURGE,OFF,UNSET', frame(10), frame(11),
         'DONE,8,10,2,1', 'RONOSE_USB_V5,SIAP,OFF,UNSET')
    receipt = usb.locator('.rn-usb-receipt')
    expect(receipt).to_contain_text('1/10 detik sampling dan 0 detik purge tersimpan.', timeout=5000)
    expect(receipt).not_to_contain_text('Sesi selesai')
    expect(usb.get_by_text('11 bacaan menunggu internet. Dikirim otomatis; biarkan tab ini terbuka.', exact=True)).to_be_visible()
    key = f'ronose.outbox.{uid}'
    queued = page.evaluate('key => JSON.parse(localStorage.getItem(key))', key)
    assert len(queued) == 11 and {item['payload']['elapsed'] for item in queued} == set(range(1, 12)), queued
    assert server_rows() == initial, 'neither queued sampling nor purge frames may count as confirmed'

    context.set_offline(False)
    expect(receipt).to_contain_text('Sesi selesai: 10/10 detik sampling dan 2 detik purge tersimpan.', timeout=30000)
    expect(usb.get_by_text('bacaan menunggu internet.', exact=False)).to_have_count(0)
    assert page.evaluate('key => JSON.parse(localStorage.getItem(key))', key) == []
    recovered = server_rows()
    assert recovered.keys() == initial.keys() | {item['id'] for item in queued}, list(recovered)
    for item in queued:
        fields = recovered[item['id']]
        assert int(fields['elapsed']['integerValue']) == item['payload']['elapsed']
        assert int(fields['mq4']['integerValue']) == 0
        assert fields['phase']['stringValue'] == item['payload']['phase']
    print('PASS: reconnect confirms the originally queued 11 IDs exactly once; receipt updates to 10 sampling and 2 purge')


def main():
    with sync_playwright() as playwright:
        options = {'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}
        browser = playwright.chromium.launch(**options)
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        context.add_init_script(USB)
        page = context.new_page()
        errors = []
        operator_requests = []
        page.on('request', lambda request: operator_requests.append(request.url) if '/src/OperatorMode.jsx' in request.url else None)
        page.on('pageerror', lambda error: errors.append(str(error)))
        email, password = register(page)
        usb = page.get_by_role('region', name='Kontrol akuisisi')
        phase = page.get_by_role('region', name='Fase alat')
        firmware = usb.locator('a[href="#alat"]')
        expect(firmware).to_be_visible()
        firmware.press('Enter')
        expect(page).to_have_url(URL + '/#alat')
        expect(page.get_by_role('heading', level=1, name='Alat', exact=True)).to_be_visible()
        page.get_by_role('radio', name='Monitoring', exact=True).press('Enter')
        usb.get_by_role('button', name='Sambungkan USB').click()
        expect(usb).to_contain_text('Menunggu firmware RoNose USB.')
        check_warmup(page, usb, phase)
        check_operator(context, page, usb, operator_requests)
        check_outbox(context, page, usb, phase, email, password)
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
