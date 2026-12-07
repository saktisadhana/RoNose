"""Forward sketch_dec6c USB serial readings to a loopback RoNose server."""

import argparse
import csv
from datetime import datetime, timezone
import json
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

CHANNELS = ('mq2', 'mq3', 'mq4', 'mq5', 'mq8', 'mq9')
STATUS = {'SEGAR': 'Segar', 'WASPADA': 'Waspada', 'BERJAMUR': 'Berjamur'}
CONDITIONS = {'Udara bersih (kontrol)', *(f'Roti hari ke-{i}' for i in range(8))}


def parse_row(line):
    if not line.startswith('CSV,') or line.startswith('CSV,sesi,'):
        return None
    content = next(csv.reader([line], strict=True))
    if len(content) != 13:
        raise ValueError('wrong number of CSV fields')
    _, session, condition, trial, elapsed, phase, *samples, status = content
    session, trial, elapsed = map(int, (session, trial, elapsed))
    samples = list(map(int, samples))
    if (condition not in CONDITIONS or phase not in {'SAMPLING', 'PURGE'} or status not in STATUS
            or not 1 <= session <= 2_147_483_647 or not 1 <= trial <= 2_147_483_647
            or not 0 <= elapsed < 120 or any(not 0 <= v <= 6144 for v in samples)):
        raise ValueError('value outside the firmware CSV contract')
    return dict(unit='mV', status=STATUS[status], values=dict(zip(CHANNELS, samples)),
                serial=dict(session=session, condition=condition, trial=trial, elapsed=elapsed, phase=phase))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def forward(stream, base, device):
    opener = build_opener(ProxyHandler({}), NoRedirect())
    accepted = rejected = 0
    for line in stream:
        if not line:
            continue
        if isinstance(line, bytes):
            line = line.decode('utf-8', errors='replace')
        try:
            body = parse_row(line.strip())
        except (ValueError, csv.Error) as error:
            print(f'Skipped malformed CSV: {error}', file=sys.stderr)
            rejected += 1
            continue
        if body is None:
            continue
        body.update(time=datetime.now(timezone.utc).isoformat(timespec='milliseconds'), device=device)
        req = Request(f'{base}/api/readings', data=json.dumps(body).encode(),
                      headers={'Content-Type': 'application/json'}, method='POST')
        try:
            with opener.open(req, timeout=2) as response:
                if response.status != 201:
                    raise ValueError(f'unexpected HTTP {response.status}')
        except (HTTPError, URLError, ValueError, OSError) as error:
            print(f'Reading not confirmed by the dashboard: {error}', file=sys.stderr, flush=True)
            rejected += 1
            continue
        accepted += 1
        if accepted == 1 or accepted % 30 == 0:
            print(f'Stored {accepted} reading(s) in RoNose.', flush=True)
    return 1 if rejected or not accepted else 0


def serial_lines(port):
    pending = bytearray()
    overflow = False
    while True:
        try:
            part = port.read_until(size=512)
        except OSError as error:
            raise SystemExit(f'Serial connection lost: {error}. Reconnect and restart the bridge.') from error
        if len(pending) + len(part) > 512:
            overflow = True
        if not overflow:
            pending.extend(part)
        if part.endswith(b'\n'):
            if not overflow:
                yield bytes(pending)
            pending.clear()
            overflow = False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--port', help='USB serial port, e.g. COM5')
    source.add_argument('--stdin', action='store_true', help='Send firmware-format test lines to a test database')
    parser.add_argument('--url', default='http://127.0.0.1:5173', help='Local dashboard origin')
    parser.add_argument('--device', default='ronose-usb')
    args = parser.parse_args()
    origin = urlsplit(args.url)
    if (origin.scheme != 'http' or origin.hostname != '127.0.0.1' or origin.username is not None
            or origin.path not in ('', '/') or origin.query or origin.fragment or not origin.port):
        parser.error('--url must be a loopback HTTP origin with an explicit port')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,39}', args.device):
        parser.error('invalid device identifier')
    base = args.url.rstrip('/')
    if args.stdin:
        return forward(sys.stdin, base, args.device)
    import serial
    try:
        with serial.Serial(args.port, 115200, timeout=1) as port:
            print(f'Listening on {args.port} at 115200. Start a session in Blynk after warm-up.', flush=True)
            return forward(serial_lines(port), base, args.device)
    except serial.SerialException as error:
        parser.exit(1, f'Could not use {args.port}: {error}\nClose Arduino Serial Monitor if it is open.\n')
    except KeyboardInterrupt:
        return 0


if __name__ == '__main__':
    sys.exit(main())
