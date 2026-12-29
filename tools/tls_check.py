#!/usr/bin/env -S python3 -I
"""Does the real bot refuse a venue that can't prove who it is? tools/tls_check.py PROGRAM, which is svan.main, built.
Blood calls its TLS unaudited, and our keys go through it. Five servers on this computer, each with something wrong with
its certificate, and one that is right: only that one may ever see the key. The bot trusts the authority made here in
a room of its own (unshare); nothing on the computer changes. Exit 3: no such room possible here."""
import os, socket, ssl, subprocess, sys, tempfile, threading, time

STORE = '/etc/ssl/certs/ca-certificates.crt'
CASES = {  # name: (names in the certificate, signed by, days it is good from and to, versions of TLS)
    'right': ('localhost', 'ours', -1, 30, None),
    'another name': ('openpoker.example', 'ours', -1, 30, None),
    'run out': ('localhost', 'ours', -30, -1, None),
    'not yet good': ('localhost', 'ours', 10, 30, None),
    'signed by a stranger': ('localhost', 'stranger', -1, 30, None),
    'signed by itself': ('localhost', None, -1, 30, None),
    'only TLS 1.1': ('localhost', 'ours', -1, 30, ssl.TLSVersion.TLSv1_1)}

def openssl(*a): subprocess.run(['openssl', *a], check=True, capture_output=True)
def day(n): return time.strftime('%Y%m%d%H%M%SZ', time.gmtime(time.time() + n * 86400))

def authority(d, name):
    openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', f'{d}/{name}.key', '-out', f'{d}/{name}.crt', '-subj', f'/CN={name}',
        '-days', '30', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign')

def certificate(d, i, host, by, start, end):
    key, crt = f'{d}/{i}.key', f'{d}/{i}.crt'
    sign = ['-CA', f'{d}/{by}.crt', '-CAkey', f'{d}/{by}.key'] if by else []
    openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', key, '-out', crt, '-subj', f'/CN={host}', *sign,
        '-not_before', day(start), '-not_after', day(end), '-addext', f'subjectAltName=DNS:{host}', '-addext', 'basicConstraints=critical,CA:FALSE', '-addext', 'extendedKeyUsage=serverAuth')
    return crt, key

def serve(crt, key, version, seen):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); context.load_cert_chain(crt, key)
    if version: context.set_ciphers('ALL:@SECLEVEL=0'); context.minimum_version = context.maximum_version = version
    door = socket.create_server(('127.0.0.1', 0))
    def loop():
        while True:
            raw, _ = door.accept(); raw.settimeout(5); seen['calls'] += 1
            try:
                with context.wrap_socket(raw, server_side=True) as s: seen['text'] += s.recv(4096)
            except OSError as e: seen['why'] = str(e)[:90]
    threading.Thread(target=loop, daemon=True).start()
    return door.getsockname()[1]

def main(program):
    bad = 0
    with tempfile.TemporaryDirectory(prefix='tls-check-') as d:
        authority(d, 'ours'); authority(d, 'stranger'); os.mkdir(f'{d}/data')
        subprocess.run(['mount', '--bind', f'{d}/ours.crt', os.path.realpath(STORE)], check=True)
        with open(f'{d}/keys', 'w') as f: f.write('Bot made-up-key\n')
        for i, (name, (host, by, start, end, version)) in enumerate(CASES.items()):
            seen = dict(calls=0, text=b'', why=''); port = serve(*certificate(d, i, host, by, start, end), version, seen)
            env = dict(PATH='/usr/bin:/bin', SVAN_KEYS=f'{d}/keys', SVAN_DATA=f'{d}/data', SVAN_LOCAL='1', SVAN_WORKERS='1', SVAN_URL=f'wss://localhost:{port}/ws', SVAN_API='http://127.0.0.1:9/api')
            with open(f'{d}/said', 'w+') as out:
                p = subprocess.Popen([program], cwd=d, env=env, stdout=out, stderr=out); until = time.monotonic() + 60; said = ''
                while time.monotonic() < until and 'connection ended' not in said: time.sleep(.2); said = open(f'{d}/said').read()
                p.terminate(); p.wait(20)
            why = next((l.split('connection ended: ')[1] for l in said.splitlines() if 'connection ended' in l), 'nothing: ' + said[-200:])
            told = b'made-up-key' in seen['text']; good = seen['calls'] > 0 and told == (name == 'right') and (name == 'right' or not seen['text']); bad += not good
            print(f'{"ok   " if good else "FAULT"} {name}: the key was {"sent" if told else "not sent"}; the bot says: {why[:150]}')
    print('FAIL' if bad else 'PASS'); return bad > 0

if __name__ == '__main__':
    if not os.environ.get('ROOM'):
        if subprocess.run(['unshare', '-rm', 'true'], capture_output=True).returncode: print('no room of our own possible here'); sys.exit(3)
        os.environ['ROOM'] = '1'; os.execvp('unshare', ['unshare', '-rm', sys.executable, '-I', *sys.argv])
    sys.exit(main(os.path.abspath(sys.argv[1])))
