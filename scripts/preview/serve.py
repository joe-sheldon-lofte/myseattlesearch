"""Serve only the synthetic design review. Run from site root."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re

def render():
    source = Path('_includes/components/graphic/hero-skyline.njk').read_text()
    art = re.sub(r'{#.*?#}', '', source, flags=re.S)
    art = re.sub(r'{{.*?}}', 'Seattle at sunset', art)
    return (Path('scripts/preview/home.fixture').read_text()
            .replace('/*SKY*/', Path('css/components/hero-skyline.css').read_text())
            .replace('/*BOARD*/', Path('css/components/portal-board.css').read_text())
            .replace('/*COMPONENT*/', Path('assets/js/portal-board.js').read_text())
            .replace('<!--SKY-->', art)).encode()

class Preview(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/assets/portal-house.webp":
            self.send_response(200)
            self.send_header("Content-Type","image/webp")
            self.end_headers()
            self.wfile.write(Path("assets/portal-house.webp").read_bytes())
            return
        if self.path.split('?')[0] not in ('/', '/welcome/'):
            return self.send_error(404)
        body = render()
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'none'; img-src 'self' blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0',3000), Preview).serve_forever()
