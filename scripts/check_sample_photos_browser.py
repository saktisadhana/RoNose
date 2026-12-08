"""Run against the local Auth and Firestore emulators with Vite on port 4210.

uv run --no-project --with playwright python scripts/check_sample_photos_browser.py
"""

import base64
import os
from pathlib import Path
from tempfile import gettempdir
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

URL = 'http://127.0.0.1:4210'
OUT = Path(os.environ.get('RONOSE_BROWSER_EVIDENCE', gettempdir()))
SEED = '''async () => {
  const { startFirebase, firebaseReadings } = await import('/src/firebaseBackend.mjs');
  const app = await startFirebase(true);
  if (app.auth.app.options.projectId !== 'demo-ronose') throw Error('Not the local test project');
  const backend = firebaseReadings(app, app.auth.currentUser.uid);
  window.photoTestBackend = backend.acquisition;
  try {
    await backend.acquisition.initSeries('PHOTO', 1);
    for (const [index, [day, trial, delta, mode, frames, invalid]] of [
      [1, 1, 20, 'dataset', 10, false], [1, 2, 40, 'dataset', 10, false],
      [2, 1, 75, 'dataset', 10, true], [2, 2, 90, 'dataset', 9, false],
      [2, 3, 95, 'eksplorasi', 10, false], [3, 1, 60, 'dataset', 10, false],
    ].entries()) {
      const runId = crypto.randomUUID();
      const condition = `Roti hari ke-${day}`;
      const run = await backend.acquisition.reserveRun(runId, {
        sampleId: index === 0 ? '' : 'PHOTO1', condition, trial, breadType: 'Roti tawar',
        storageDays: 17, samplingSeconds: 10, mode,
      });
      const results = await Promise.all(Array.from({ length: frames }, (_, elapsed) => backend.save({
        time: new Date(Date.now() - (10 - elapsed) * 1000).toISOString(), device: 'ronose-usb',
        unit: 'mV', status: 'Segar', values: { mq2: 100, mq3: 100, mq4: 100, mq5: 100 + (elapsed ? delta : 0), mq8: 100, mq9: 100 },
        serial: { session: index + 1, condition, trial, elapsed, phase: 'SAMPLING' }, runId,
        sample: { id: run.sampleId, breadType: run.breadType, storageDays: run.storageDays },
      })));
      if (results.some(result => result !== 'saved')) throw Error('Fixture was not confirmed');
      if (invalid) await backend.acquisition.saveNote(runId, { invalid: true });
    }
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e68a32'; ctx.fillRect(0, 0, 640, 480);
    await backend.acquisition.addPhoto({ sampleId: 'PHOTO1', condition: 'Roti hari ke-1', data: canvas.toDataURL('image/jpeg') });
    return (await backend.acquisition.listPhotos('PHOTO1'))[0].data;
  } finally { backend.outbox.stop?.(); }
}'''

with sync_playwright() as playwright:
    launch = {'executable_path': os.environ['RONOSE_CHROMIUM']} if os.environ.get('RONOSE_CHROMIUM') else {'channel': 'chrome'}
    browser = playwright.chromium.launch(**launch, args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    # The fixture must not be able to reach a live account or backend.
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(('http://127.0.0.1:4210/', 'http://127.0.0.1:9099/', 'http://127.0.0.1:8080/')) else route.abort())
    page.add_init_script('''(() => {
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.cameraTracks = [];
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.cameraConstraints = constraints;
        if (window.denyCamera) throw new DOMException('Denied for this test', 'NotAllowedError');
        const stream = await get(constraints);
        window.cameraTracks.push(...stream.getTracks());
        if (window.delayCamera) await new Promise(resolve => { window.releaseCamera = resolve; });
        return stream;
      };
    })()''')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL)
    page.get_by_role('button', name='Email', exact=True).click()
    page.get_by_role('button', name='Daftar dengan email').click()
    page.get_by_label('Email', exact=True).fill(f'roonose-photo-{uuid4().hex}@example.test')
    page.get_by_label('Kata sandi', exact=True).fill(uuid4().hex)
    page.get_by_role('button', name='Buat akun dengan email', exact=True).press('Enter')
    expect(page.get_by_role('heading', name='Pemantauan sampel roti')).to_be_visible(timeout=12000)
    previous_photo = page.evaluate(SEED)

    page.get_by_role('radio', name='Sesi', exact=True).click(timeout=12000)
    board = page.get_by_role('region', name='Daftar sesi')
    day3 = board.get_by_role('row').filter(has_text='Roti hari ke-3')
    day3.get_by_role('button').press('Enter', timeout=15000)
    trend = page.get_by_role('region', name='Tren MQ-5 per hari')
    expect(trend.get_by_role('heading')).to_be_visible(timeout=8000)
    expect(trend.locator('circle')).to_have_count(3)
    values = trend.get_by_role('table')
    expect(values.get_by_role('row', name='1 Ulangan 1: 20 Ulangan 2: 40 30')).to_be_visible()
    expect(values.get_by_role('row', name='3 Ulangan 1: 60 60')).to_be_visible()
    expect(values.get_by_role('row')).to_have_count(3)
    for width, height, scheme in [(1440, 900, 'light'), (768, 800, 'dark'), (390, 844, 'light'), (320, 568, 'dark')]:
        page.set_viewport_size({'width': width, 'height': height})
        page.emulate_media(color_scheme=scheme)
        assert page.evaluate('document.documentElement.scrollWidth') == width, width
        assert trend.evaluate('''section => {
          const labels = section.querySelectorAll('.rn-sample-plot-y span');
          const lines = section.querySelectorAll('.rn-sample-plot-guide');
          return [...labels].every((label, n) => {
            const box = label.getBoundingClientRect();
            return Math.abs(box.top + box.height / 2 - lines[n].getBoundingClientRect().top) < 1;
          });
        }'''), width
        trend.screenshot(path=OUT / f'roonose-sample-trend-{width}.png')
    print('PASS: three plotted runs, accessible values and medians, no page overflow at 1440/768/390/320 px')

    add = page.get_by_role('button', name='Ambil foto hari ke-3')
    dialog = page.get_by_role('dialog', name='Ambil foto hari ke-3')
    shutter = dialog.get_by_role('button', name='Ambil dan simpan')
    add.press('Enter')
    expect(shutter).to_be_enabled(timeout=10000)
    assert page.evaluate('cameraConstraints.video.facingMode') == 'environment'
    expect(dialog.locator('img')).to_have_attribute('src', previous_photo)
    expect(dialog.locator('img')).to_have_css('opacity', '0.35')
    dialog.screenshot(path=OUT / 'roonose-sample-camera-320.png')
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    expect(add).to_be_focused()
    page.wait_for_function('cameraTracks.length && cameraTracks.every(track => track.readyState === "ended")')

    page.evaluate('window.delayCamera = true')
    add.click()
    page.wait_for_function('window.releaseCamera && cameraTracks.at(-1).readyState === "live"')
    expect(shutter).to_be_disabled()
    dialog.get_by_role('button', name='Tutup kamera').click()
    page.evaluate('releaseCamera(); window.delayCamera = false')
    page.wait_for_function('cameraTracks.every(track => track.readyState === "ended")')

    add.click()
    expect(shutter).to_be_enabled(timeout=10000)
    shutter.click()
    expect(page.get_by_role('status').filter(has_text='Foto tersimpan untuk PHOTO1.')).to_be_visible(timeout=15000)
    page.wait_for_function('cameraTracks.every(track => track.readyState === "ended")')
    captured = page.evaluate('photoTestBackend.listPhotos("PHOTO1")')
    assert len(captured) == 2 and captured[-1]['condition'] == 'Roti hari ke-3'
    assert captured[-1]['data'].startswith('data:image/jpeg;base64,') and captured[-1]['data'] != previous_photo
    print('PASS: real Chrome fake-camera preview, 35% prior photo, Escape and capture release tracks, Firestore contains the JPEG')

    page.evaluate('window.denyCamera = true')
    add.click()
    expect(page.get_by_role('alert').filter(has_text='Kamera tidak dapat dibuka.')).to_be_visible()
    expect(dialog).to_be_hidden()
    fallback = page.get_by_label('Pilih berkas foto')
    expect(fallback).to_be_focused()
    fallback.set_input_files({'name': 'sample.jpg', 'mimeType': 'image/jpeg', 'buffer': base64.b64decode(previous_photo.split(',')[1])})
    expect(page.get_by_role('status').filter(has_text='Foto tersimpan untuk PHOTO1.')).to_be_visible(timeout=15000)
    assert len(page.evaluate('photoTestBackend.listPhotos("PHOTO1")')) == 3
    print('PASS: denied permission falls back to the retained file input and saves through the same backend')

    page.evaluate('window.denyCamera = false')
    add.click()
    expect(shutter).to_be_enabled(timeout=10000)
    day1 = board.get_by_role('row').filter(has_text='Roti hari ke-1').first
    day1.get_by_role('button').dispatch_event('click')
    expect(page.get_by_role('button', name='Ambil foto hari ke-1')).to_be_visible()
    expect(dialog).to_be_hidden()
    page.wait_for_function('cameraTracks.every(track => track.readyState === "ended")')

    for row in board.get_by_role('row').filter(has_text='Roti hari ke-1').all() + [day3]:
        row.get_by_role('checkbox').uncheck()
    expect(trend.get_by_text('Belum ada sesi dataset lengkap dan valid', exact=False)).to_be_visible()
    expect(trend.locator('circle')).to_have_count(0)
    assert not errors, errors
    print('PASS: switching runs releases the camera; invalidating all qualifying runs shows the empty state')
    browser.close()
