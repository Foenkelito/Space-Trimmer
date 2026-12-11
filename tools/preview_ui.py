#!/usr/bin/env python3
"""Local, synthetic UI preview. No account, credentials or file service is used."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import argparse
import mimetypes

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / 'tools/ui-preview'

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        route = urlsplit(self.path).path
        if route == '/popup.html':
            data = (ROOT/'extension/popup.html').read_text().replace(
                '<head>', '<head><base href="/extension/"><script src="/fixture.js?surface=popup"></script>', 1).encode()
            mime = 'text/html'
        else:
            paths = {'/': FIXTURES/'index.html', '/panel.html': FIXTURES/'panel.html', '/fixture.js': FIXTURES/'fixture.js'}
            file = paths.get(route)
            if route.startswith('/extension/'):
                candidate = (ROOT/route.lstrip('/')).resolve()
                if candidate.is_relative_to(ROOT/'extension') and candidate.suffix in {'.html','.css','.js','.png','.svg'}:
                    file = candidate
            if not file or not file.is_file():
                self.send_error(404)
                return
            data = file.read_bytes()
            mime = mimetypes.guess_type(file.name)[0] or 'application/octet-stream'
        self.send_response(200)
        self.send_header('Content-Type', mime+'; charset=utf-8' if mime.startswith('text/') or 'javascript' in mime else mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; connect-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    args = parser.parse_args()
    print(f'Preview: http://127.0.0.1:{args.port} — sample data only', flush=True)
    ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
