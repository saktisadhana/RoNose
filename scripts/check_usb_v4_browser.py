"""Run against the local dashboard (npm run dev). Uses simulated USB, not a Wi-Fi network."""

import os
from pathlib import Path
from tempfile import gettempdir
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

URL = os.environ.get('RONOSE_USB_TEST_URL', 'http://127.0.0.1:5173/')
assert urlsplit(URL).hostname == '127.0.0.1', 'Test only against a local dashboard'
OUT = Path(os.environ.get('RONOSE_BROWSER_EVIDENCE', gettempdir()))

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(**({'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}))
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    requests, errors = [], []
    page.on('request', lambda req: requests.append(req.url + (req.post_data or '')))
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.add_init_script('''(() => {
      let stream;
      const port = {async open() {}, async close() {},
        readable: new ReadableStream({start(controller) { stream = controller; }}),
        writable: new WritableStream({write(bytes) {window.commands.push(new TextDecoder().decode(bytes));}})};
      window.commands = [];
      window.emit = line => stream.enqueue(new TextEncoder().encode(line + '\\n'));
      Object.defineProperty(navigator, 'serial', {value: {async requestPort() {return port;}}});
    })()''')
    page.goto(URL, wait_until='domcontentloaded')
    page.get_by_role('radio', name='Perangkat').click()
    card = page.get_by_role('region', name='Kontrol akuisisi')
    start = card.get_by_role('button', name='Mulai sesi')
    card.get_by_role('button', name='Sambungkan USB').click()
    expect(card).to_contain_text('Port USB terbuka, tetapi alat belum mengirim status.')
    page.evaluate('emit("=== RoNose (Blynk) ===")')
    expect(card).to_contain_text('Firmware Blynk terdeteksi')
    expect(start).to_be_disabled()
    page.evaluate('emit("RONOSE_USB_V3,SIAP")')
    expect(start).to_be_enabled()
    expect(card.get_by_role('button', name='Atur Wi-Fi alat')).to_have_count(0)
    page.evaluate('emit("RONOSE_USB_V4,SIAP,OFF,UNSET")')
    expect(card.get_by_text('Mati', exact=True)).to_be_visible()
    expect(card.get_by_text('Belum diatur', exact=True)).to_be_visible()
    settings = card.get_by_role('button', name='Atur Wi-Fi alat')
    settings.press('Enter')
    ssid = card.get_by_label('Nama jaringan (SSID)')
    password = card.get_by_label('Kata sandi Wi-Fi')
    submit = card.get_by_role('button', name='Sambungkan dan simpan')
    for width, scheme in [(320,'dark'), (390,'light'), (768,'light'), (1440,'dark')]:
        page.set_viewport_size({'width': width, 'height': 720})
        page.emulate_media(color_scheme=scheme)
        assert page.evaluate('document.documentElement.scrollWidth') == width
        for control in (settings, ssid, password, submit):
            bounds = control.bounding_box()
            assert bounds['height'] >= 44 and bounds['width'] >= 44, bounds
        if width in (390, 1440):
            card.screenshot(path=OUT / f'roonose-usb-v4-{width}.png')
    network = 'Lab, uji'
    fake_password = 'synthetic-test-key'
    ssid.fill(network)
    password.fill('short')
    submit.click()
    expect(card.get_by_role('alert')).to_contain_text('8–63')
    assert not page.evaluate('commands')
    password.fill(fake_password)
    submit.press('Enter')
    frame = f'WIFI_SET {network.encode().hex()} {fake_password.encode().hex()}\n'
    page.wait_for_function('frame => commands.at(-1) === frame', arg=frame)
    expect(start).to_be_disabled()
    expect(password).to_have_value('')
    page.evaluate('emit("RONOSE_USB_V4,SIAP,OFF,CONNECTING"); emit("WIFI_RESULT,FAILED"); emit("RONOSE_USB_V4,SIAP,OFF,UNSET")')
    expect(card.get_by_role('alert')).to_contain_text('Periksa nama jaringan atau kata sandi')
    password.fill(fake_password)
    submit.click()
    page.wait_for_function('frame => commands.length === 2 && commands.at(-1) === frame', arg=frame)
    page.evaluate('emit("RONOSE_USB_V4,SIAP,OFF,CONNECTED"); emit("WIFI_RESULT,SAVED")')
    expect(card.get_by_text('Wi-Fi tersambung dan disimpan di alat.')).to_be_visible()
    expect(start).to_be_enabled()
    settings.click()
    expect(ssid).to_have_count(0)
    page.evaluate('emit("RONOSE_USB_V4,SAMPLING,ON,CONNECTED")')
    expect(card.get_by_text('Menyala', exact=True)).to_be_visible()
    expect(settings).to_be_disabled()
    page.evaluate('emit("RONOSE_USB_V4,PURGE,OFF,CONNECTED"); emit("RONOSE_USB_V4,SIAP,OFF,CONNECTED")')
    expect(card.get_by_text('Mati', exact=True)).to_be_visible()
    expect(settings).to_be_enabled()
    card.get_by_role('button', name='Putuskan USB').click()
    expect(card.get_by_text('Mati', exact=True)).to_have_count(0)
    assert not any(fake_password in request or fake_password.encode().hex() in request for request in requests)
    assert not errors, errors
    print('PASS: USB/Blynk diagnosis, V3 retained, V4 relay and Wi-Fi states, validation, save/fail/retry, no network credential writes, 320–1440 px')
    browser.close()
