"""Claude API'sinin yanıt biçimini taklit eden yerel sunucu (testler için; gerçek SDK bu adrese bağlanır).

Senaryo, sunucunun `mode` alanıyla seçilir: ok, refusal, auth, credit, slow
"""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TEXT = ["## Özet\n", "F/K **2,98**, ", "medyanın altında.\n", "- <img src=x onerror=alert(1)> madde\n"]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _error(self, code, kind, message):
        self._json(code, {"type": "error", "error": {"type": kind, "message": message}})

    def do_GET(self):
        if self.headers.get("authorization") != "Bearer sk-ant-test-dogru-anahtar":  # SDK 2.x anahtarı böyle gönderir
            return self._error(401, "authentication_error", "invalid API key")
        self._json(200, {"type": "model", "id": self.path.split("?")[0].rsplit("/", 1)[-1], "display_name": "Test",
                         "created_at": "2026-01-01T00:00:00Z"})

    def do_POST(self):
        srv = self.server
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        srv.requests.append({"body": body, "headers": {k.lower(): v for k, v in self.headers.items()}})
        if srv.mode == "auth":
            return self._error(401, "authentication_error", "invalid API key")
        if srv.mode == "credit":
            return self._error(400, "invalid_request_error", "Your credit balance is too low to access the API")
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()

        def send(kind, **data):
            self.wfile.write(f"event: {kind}\ndata: {json.dumps({'type': kind, **data})}\n\n".encode())
            self.wfile.flush()

        try:
            send("message_start", message={"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"],
                                           "content": [], "stop_reason": None, "stop_sequence": None,
                                           "usage": {"input_tokens": 3000, "output_tokens": 1}})
            send("content_block_start", index=0, content_block={"type": "text", "text": ""})
            for t in TEXT if srv.mode != "slow" else ["parça "] * 200:
                send("content_block_delta", index=0, delta={"type": "text_delta", "text": t})
                time.sleep(0.05)
            send("content_block_stop", index=0)
            send("message_delta", delta={"stop_reason": "refusal" if srv.mode == "refusal" else "end_turn", "stop_sequence": None},
                 usage={"output_tokens": 1000})
            send("message_stop")
        except ConnectionError:  # Mac/Linux: BrokenPipe/Reset, Windows: ConnectionAborted
            srv.disconnected.set()


def start(mode="ok", port=0):
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    srv.mode, srv.requests, srv.disconnected = mode, [], threading.Event()
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"
