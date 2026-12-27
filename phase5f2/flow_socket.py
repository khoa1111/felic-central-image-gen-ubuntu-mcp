"""Private one-shot Unix socket bridge probe. No TCP port, daemon or generation."""
import json
import os
import re
import socket
import socketserver
import stat
import tempfile
import threading
from pathlib import Path
from flow_local import Blocked, require, safe_json
MAX_LINE=16384

class ProbeServer(socketserver.UnixStreamServer):
    def __init__(self, path, probe):
        self.probe=probe
        super().__init__(path, Handler)
        os.chmod(path,0o600)
        self.timeout=30

class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(30)
        try:
            raw=self.rfile.readline(MAX_LINE+1)
            require(len(raw)<=MAX_LINE and raw.endswith(b"\n"),"invalid_socket_request")
            req=safe_json(raw)
            require(req=={"op":"probe"},"socket_operation_refused")
            result={"ok":True,**self.server.probe()}
        except Blocked as exc:
            code=str(exc)
            result={"ok":False,"error":code if re.fullmatch(r"[a-z0-9_]{1,80}",code) else "read_only_probe_refused"}
        except Exception:
            result={"ok":False,"error":"read_only_probe_refused"}
        self.wfile.write(json.dumps(result,separators=(",",":")).encode()+b"\n")

def one_shot_probe(root,probe):
    # State root is private and already validated by OwnerStore. Never unlink
    # an existing socket or bind TCP. A fresh temporary directory prevents collision.
    with tempfile.TemporaryDirectory(prefix="probe-",dir=root) as temp:
        require(stat.S_IMODE(os.stat(temp).st_mode)==0o700,"unsafe_socket_dir")
        path=str(Path(temp)/"bridge.sock")
        require(len(os.fsencode(path))<108,"unix_socket_path_too_long")
        server=ProbeServer(path,probe)
        worker=threading.Thread(target=server.handle_request,daemon=True)
        try:
            worker.start()
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as conn:
                conn.settimeout(45)
                conn.connect(path);conn.sendall(b'{"op":"probe"}\n')
                with conn.makefile("rb") as f: raw=f.readline(MAX_LINE+1)
                require(len(raw)<=MAX_LINE and raw.endswith(b"\n"),"invalid_socket_response")
                data=safe_json(raw)
                code=data.get("error")
                require(data.get("ok") is True,code if isinstance(code,str) and re.fullmatch(r"[a-z0-9_]{1,80}",code) else "socket_probe_failed")
                return data
        finally:
            worker.join(timeout=35)
            server.server_close()
