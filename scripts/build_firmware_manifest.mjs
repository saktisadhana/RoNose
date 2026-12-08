import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const folder = new URL('../public/firmware/', import.meta.url);
const images = [['bootloader.bin', 0x0, 0x8000], ['partitions.bin', 0x8000, 0x9000],
  ['boot_app0.bin', 0xe000, 0x10000], ['roonose-usb-v5.bin', 0x10000, 0x150000]];
const parts = await Promise.all(images.map(async ([file, address, end]) => {
  const data = await readFile(new URL(file, folder));
  if (data.length < 1 || data.length > end - address) throw Error(`Invalid image size: ${file} (${data.length} bytes)`);
  return { file, address, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}));
if (process.argv[2] === '--check') {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', folder), 'utf8'));
  if (JSON.stringify(manifest.parts) !== JSON.stringify(parts)) throw Error('Firmware manifest does not match images');
  console.log('Verified four firmware images: offsets, sizes, SHA-256');
} else {
  const manifest = { name: 'RoNose USB', version: 5, chip: 'ESP32-C3', builtAt: new Date().toISOString(),
    flashMode: 'dio', flashFreq: '80m', flashSize: '4MB', parts };
  await writeFile(new URL('manifest.json', folder), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Wrote public/firmware/manifest.json');
}
