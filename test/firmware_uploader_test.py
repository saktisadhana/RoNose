import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from scripts.firmware_uploader import build, upload


class FirmwareUploaderTest(unittest.TestCase):
    def test_failed_compile_never_returns_an_uploadable_artifact(self):
        with tempfile.TemporaryDirectory() as folder:
            run = Mock(return_value=False)
            self.assertIsNone(build('arduino-cli', Path(folder), 'broken sketch', run=run))
            self.assertEqual(run.call_count, 1)

    def test_upload_uses_verified_build_and_requires_a_serial_port(self):
        with tempfile.TemporaryDirectory() as folder:
            def compile_step(args):
                output = Path(args[args.index('--output-dir') + 1]); output.mkdir()
                (output / 'RoNose.ino.bin').write_bytes(b'fixture')
                (output / 'RoNose.ino.elf').write_bytes(b'fixture')
                return True

            artifact = build('arduino-cli', Path(folder), 'void setup(){}\nvoid loop(){}', run=compile_step)
            self.assertIsNotNone(artifact)
            run = Mock(return_value=False)
            with self.assertRaises(ValueError):
                upload('arduino-cli', artifact, '--erase', run=run)
            run.assert_not_called()
            self.assertFalse(upload('arduino-cli', artifact, 'COM13', run=run))
            self.assertIn('--verify', run.call_args.args[0])
            run.return_value = True
            self.assertTrue(upload('arduino-cli', artifact, 'COM13', run=run))
