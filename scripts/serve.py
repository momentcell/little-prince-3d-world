"""Run the buildless meadow at http://localhost:8770/."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address
from pathlib import Path
import socket
import webbrowser


ROOT = Path(__file__).resolve().parent.parent
PORT = 8770


class MeadowHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".wasm": "application/wasm",
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".spz": "application/octet-stream",
        ".ply": "application/octet-stream",
        ".splat": "application/octet-stream",
    }

    def send_head(self):
        # SimpleHTTPRequestHandler can otherwise send a conditional 304.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def network_addresses():
    candidates = []
    # A UDP connect selects the local route without sending a packet.
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
            route.connect(("192.0.2.1", 9))
            candidates.append(route.getsockname()[0])
    except OSError:
        pass
    try:
        for *_, endpoint in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM):
            candidates.append(endpoint[0])
    except OSError:
        pass
    addresses = [
        address for address in dict.fromkeys(map(IPv4Address, candidates))
        if not (address.is_loopback or address.is_unspecified or address.is_multicast)
    ]
    private_addresses = [address for address in addresses if address.is_private and not address.is_link_local]
    return private_addresses or addresses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--open", action="store_true", help="open the default browser")
    parser.add_argument("--lan", action="store_true", help="listen on the local network")
    arguments = parser.parse_args()
    host = "0.0.0.0" if arguments.lan else "127.0.0.1"
    handler = partial(MeadowHandler, directory=ROOT)
    try:
        server = ThreadingHTTPServer((host, PORT), handler)
    except OSError as error:
        parser.exit(1, f"Could not listen on {host}:{PORT} ({error}).\n")

    with server:
        url = f"http://localhost:{server.server_port}/"
        print(f"Local: {url}", flush=True)
        if arguments.lan:
            addresses = network_addresses()
            for address in addresses:
                print(f"Network: http://{address}:{server.server_port}/", flush=True)
            if not addresses:
                print("Network: No local IPv4 address found.", flush=True)
        if arguments.open:
            webbrowser.open(url, new=2)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
