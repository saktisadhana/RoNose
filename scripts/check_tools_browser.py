"""Check local firmware installer, mobile cursor bounds, and reduced motion in Chrome."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

URL = os.environ.get('RONOSE_LOCAL_TEST_URL', 'http://127.0.0.1:5173')
assert urlsplit(URL).hostname == '127.0.0.1'

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', args=['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = browser.new_context(reduced_motion='reduce')
    ctx.add_init_script("Object.defineProperty(navigator, 'serial', {value: undefined})")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL + '/#alat')
    expect(page.get_by_role('heading', name='Alat', exact=True)).to_be_visible()
    expect(page.get_by_text('Browser ini tidak mendukung Web Serial.', exact=False)).to_be_visible()
    expect(page.get_by_text('python scripts/firmware_uploader.py', exact=True)).to_be_visible()
    expect(page.get_by_role('button', name='Pasang firmware')).to_have_count(0)
    page.get_by_role('radio', name='Monitoring').click()
    cursor = page.locator('.rn-cursor-head')
    expect(cursor).to_be_visible()
    for width, height in [(320, 680), (375, 700), (390, 600), (768, 840), (1440, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        for theme in ['light', 'dark']:
            page.emulate_media(color_scheme=theme)
            assert page.evaluate('document.documentElement.scrollWidth === innerWidth'), (width, theme)
            title = cursor.locator('.rn-card-head-id').bounding_box()
            chip = cursor.locator('.rn-chip-data').bounding_box()
            assert (title['x'] + title['width'] <= chip['x'] or title['y'] + title['height'] <= chip['y']), (width, theme, title, chip)
            assert page.locator('.threads-canvas').count() == 0, (width, theme)
    expect(page.get_by_role('button', name='Pengaturan')).to_be_visible()
    page.get_by_role('button', name='Pengaturan').click()
    expect(page.get_by_role('heading', name='Pengaturan')).to_be_visible()
    assert not errors, errors
    ctx.close()
    print('PASS: no-Web-Serial fallback, local uploader hint, cursor spacing at 320/375/390/768/1440, Settings, light/dark and reduced motion')

    ctx = browser.new_context(reduced_motion='no-preference')
    ctx.add_init_script('''(() => {
      const port = { getInfo() { return {}; }, async open() { window.openedPort = true; await new Promise(() => {}); } };
      Object.defineProperty(navigator, 'serial', {value: { async requestPort() {
        window.requestedWhileActive = navigator.userActivation.isActive;
        return port;
      } }});
    })()''')
    page = ctx.new_page()
    requests = []
    page.on('request', lambda req: requests.append(req.url))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL + '/#alat')
    expect(page.locator('.threads-canvas')).to_be_attached()
    page.emulate_media(reduced_motion='reduce')
    expect(page.locator('.threads-canvas')).to_have_count(0)
    page.emulate_media(reduced_motion='no-preference')
    expect(page.locator('.threads-canvas')).to_be_attached()
    page.get_by_role('button', name='Pengaturan').click()
    page.get_by_role('switch', name='Animasi latar').click()
    expect(page.locator('.threads-canvas')).to_have_count(0)
    page.get_by_role('link', name='Buka halaman Alat').click()
    expect(page.get_by_role('heading', name='Alat', exact=True)).to_be_visible()
    install = page.get_by_role('button', name='Pasang firmware')
    expect(install).to_be_enabled()
    assert not any('esptool' in url or url.endswith('.bin') for url in requests), requests
    # Corrupt just one download. Neither opening the port nor loading esptool is allowed.
    page.route('**/firmware/bootloader.bin', lambda route: route.fulfill(body=bytes(19456), content_type='application/octet-stream'))
    install.click()
    expect(page.get_by_role('status').filter(has_text='Berkas bootloader.bin rusak')).to_be_visible()
    assert not page.evaluate('Boolean(window.openedPort)')
    assert not any('esptool' in url for url in requests)
    page.unroute('**/firmware/bootloader.bin')
    install.click()
    expect(page.get_by_role('status').filter(has_text='Menyambung ke bootloader ESP32')).to_be_visible()
    page.wait_for_function('window.openedPort === true')
    assert page.evaluate('window.requestedWhileActive')
    assert not errors, errors
    print('PASS: Threads follows reduced motion; a corrupt part blocks writes, valid files reach esptool connect only after install click')
    browser.close()
