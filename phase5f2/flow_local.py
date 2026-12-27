"""Owner-local read-only Flow transport; fixed loopback OAuth/MCP routes.

No generation tool can be sent by this release. No remote OAuth token exchange
or browser control. A one-time owner authorization uses the advertised HTTPS
authorization URL; token and refresh exchanges stay on loopback.
"""
import base64
import hashlib
import http.client
import json
import os
import secrets
import socket
import socketserver
import stat
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

ORIGIN = "https://flow-mcp.felic.studio"
HOST, PORT = "127.0.0.1", 8787
REDIRECT = "http://127.0.0.1:18787/callback"
SCOPE = "flow offline_access"
MAX_BODY = 256 * 1024
MAX_SECRET = 64 * 1024
ROUTES = {("GET", "/.well-known/oauth-authorization-server"),
          ("POST", "/register"), ("POST", "/token"), ("POST", "/mcp")}
MCP_ALLOWED = {"initialize", "notifications/initialized", "tools/list", "tools/call"}
EXPECTED_TOOLS = {"status", "generate_image", "job_status", "get_original_image"}

class Blocked(RuntimeError):
    pass

def require(ok, code):
    if not ok:
        raise Blocked(code)

def safe_ascii(value, max_len=4096):
    return isinstance(value, str) and 1 <= len(value) <= max_len and all(33 <= ord(c) <= 126 for c in value)

def safe_json(raw):
    try:
        d = json.loads(raw)
    except (ValueError, UnicodeError):
        raise Blocked("invalid_json_response") from None
    require(isinstance(d, dict), "invalid_json_shape")
    return d

def parse_sse(response):
    # Finite SSE response only; never open GET event streams or consume
    # arbitrary notifications. Return first JSON-RPC response; reject ambiguity.
    n = 0
    lines = []
    deadline = time.monotonic() + 10
    while True:
        require(time.monotonic() < deadline, "mcp_sse_deadline")
        line = response.readline(MAX_BODY - n + 1)
        n += len(line)
        require(n <= MAX_BODY, "mcp_sse_over_limit")
        if not line or line in (b"\n", b"\r\n"):
            if lines:
                obj = safe_json(b"\n".join(lines))
                if "id" in obj:
                    return obj
                lines = []
            if not line:
                raise Blocked("mcp_sse_missing_response")
        elif line.startswith(b"data:"):
            lines.append(line[5:].lstrip(b" ").rstrip(b"\r\n"))

class LocalHTTP:
    """Only the observed host, port and routes. No proxy, redirect or arbitrary URL."""
    def __init__(self, connection_factory=None):
        # Test-only in-process fixture injection; no caller/env URL parameter.
        self._connect = connection_factory or (lambda: http.client.HTTPConnection(HOST, PORT, timeout=10))

    def request(self, method, path, body=None, headers=None, *, sse=False):
        require((method, path) in ROUTES, "route_refused")
        conn = self._connect()
        try:
            conn.request(method, path, body=body, headers=headers or {})
            response = conn.getresponse()
            status = response.status
            hdr = {k.lower(): v for k, v in response.getheaders()}
            require(status in (200, 201, 202, 204), "local_http_refused_" + str(status))
            length = hdr.get("content-length")
            require(length is None or length.isdigit() and int(length) <= MAX_BODY, "response_over_limit")
            content_type = hdr.get("content-type", "").split(";")[0].strip().lower()
            if status in (202, 204):
                # initialized notification is expected 202 and no body.
                return status, hdr, None
            if sse and content_type == "text/event-stream":
                return status, hdr, parse_sse(response)
            require(content_type == "application/json", "unexpected_response_content_type")
            raw = response.read(MAX_BODY + 1)
            require(len(raw) <= MAX_BODY, "response_over_limit")
            return status, hdr, safe_json(raw)
        except Blocked:
            raise
        except Exception:
            raise Blocked("local_http_outcome_uncertain") from None
        finally:
            conn.close()

    def metadata(self):
        _, _, d = self.request("GET", "/.well-known/oauth-authorization-server")
        require(d.get("issuer") == ORIGIN + "/" and all(d.get(k) == ORIGIN + p for k,p in
                (("authorization_endpoint", "/authorize"), ("token_endpoint", "/token"), ("registration_endpoint", "/register"))), "issuer_or_endpoint_changed")
        for key, values in (("grant_types_supported", {"authorization_code","refresh_token"}),
                            ("token_endpoint_auth_methods_supported", {"client_secret_post"}),
                            ("code_challenge_methods_supported", {"S256"}),
                            ("scopes_supported", {"flow","offline_access"})):
            actual = d.get(key)
            require(isinstance(actual, list) and all(isinstance(x,str) for x in actual) and values.issubset(actual), "oauth_capability_changed")
        return {"issuer_verified":True, "pkce_s256":True, "refresh_grant_advertised":True, "token_auth":"client_secret_post"}

    def register(self):
        payload = {"client_name":"Felic Central Flow bridge read-only probe",
                   "redirect_uris":[REDIRECT], "grant_types":["authorization_code","refresh_token"],
                   "response_types":["code"], "token_endpoint_auth_method":"client_secret_post",
                   "scope":SCOPE}
        _, _, d = self.request("POST", "/register", json.dumps(payload).encode(),
                               {"Content-Type":"application/json","Accept":"application/json"})
        require(safe_ascii(d.get("client_id"), 1024) and safe_ascii(d.get("client_secret")), "registration_credentials_invalid")
        require(d.get("token_endpoint_auth_method", "client_secret_post") == "client_secret_post", "registration_auth_method_mismatch")
        if "redirect_uris" in d:
            require(d["redirect_uris"] == [REDIRECT], "registration_redirect_mismatch")
        if "grant_types" in d:
            require(isinstance(d["grant_types"],list) and {"authorization_code","refresh_token"}.issubset(d["grant_types"]), "registration_grant_mismatch")
        return {"client_id":d["client_id"], "client_secret":d["client_secret"]}

    def token(self, payload):
        _, _, d = self.request("POST", "/token", urllib.parse.urlencode(payload).encode(),
                               {"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json"})
        require(str(d.get("token_type","")).lower() == "bearer" and safe_ascii(d.get("access_token")), "invalid_token_response")
        expires = d.get("expires_in")
        require(type(expires) is int and 30 <= expires <= 31*86400, "unsupported_token_lifetime")
        if "scope" in d:
            require(isinstance(d["scope"],str) and {"flow","offline_access"}.issubset(d["scope"].split()), "required_scope_not_granted")
        refresh = d.get("refresh_token")
        require(refresh is None or safe_ascii(refresh), "invalid_refresh_token")
        return {"access_token":d["access_token"],"refresh_token":refresh,"expires_at":int(time.time())+expires}

class OwnerStore:
    """Owner-private directory, file descriptors, atomic durable state. No secrets logged."""
    NAMES = {"client.json", "token.json", "registration.attempt", "exchange.attempt", "refresh.attempt", "accepted.json", "lock"}
    def __init__(self, root, *, create=False):
        self.root = Path(root)
        require(self.root.is_absolute() and str(self.root) == os.path.realpath(self.root), "private_state_path_invalid")
        if create:
            self.root.mkdir(mode=0o700, exist_ok=False)
        st = self.root.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o700, "private_state_directory_required")
        self.fd = os.open(self.root, os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        check = os.fstat(self.fd)
        require((check.st_dev,check.st_ino)==(st.st_dev,st.st_ino), "private_state_directory_changed")
    def close(self):
        os.close(self.fd)
    def exists(self,name):
        require(name in self.NAMES, "state_name_refused")
        try: os.stat(name,dir_fd=self.fd,follow_symlinks=False); return True
        except FileNotFoundError: return False
    def read(self,name):
        require(name in self.NAMES, "state_name_refused")
        fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=self.fd)
        try:
            st=os.fstat(fd)
            require(stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_nlink==1
                    and stat.S_IMODE(st.st_mode) in (0o400,0o600) and 0<st.st_size<=MAX_SECRET,"unsafe_state_file")
            with os.fdopen(os.dup(fd),"rb") as f: raw=f.read(MAX_SECRET+1)
            after=os.fstat(fd)
            require(len(raw)==st.st_size and after.st_size==st.st_size and after.st_mtime_ns==st.st_mtime_ns and after.st_ctime_ns==st.st_ctime_ns,"state_file_changed")
            return safe_json(raw)
        finally: os.close(fd)
    def write(self,name,value,*,replace=False):
        require(name in self.NAMES, "state_name_refused")
        if replace:
            self.read(name)
        tmp=".tmp-"+secrets.token_hex(16)
        fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=self.fd)
        try:
            with os.fdopen(fd,"wb") as f:
                raw=json.dumps(value,separators=(",",":")).encode()
                require(len(raw)<=MAX_SECRET,"state_size_limit")
                f.write(raw);f.flush();os.fsync(f.fileno())
            if replace: os.replace(tmp,name,src_dir_fd=self.fd,dst_dir_fd=self.fd)
            else:
                os.link(tmp,name,src_dir_fd=self.fd,dst_dir_fd=self.fd,follow_symlinks=False)
                os.unlink(tmp,dir_fd=self.fd)
            os.fsync(self.fd)
        finally:
            try: os.unlink(tmp,dir_fd=self.fd)
            except FileNotFoundError: pass
    def remove(self,name):
        self.read(name)
        os.unlink(name,dir_fd=self.fd);os.fsync(self.fd)
    def lock(self):
        import fcntl
        fd=os.open("lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,0o600,dir_fd=self.fd)
        st=os.fstat(fd)
        try:
            require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600,"unsafe_state_lock")
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            return fd
        except Exception:
            os.close(fd);raise

def authorize_url(client, state, verifier):
    challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return ORIGIN+"/authorize?"+urllib.parse.urlencode({"response_type":"code","client_id":client["client_id"],
        "redirect_uri":REDIRECT,"scope":SCOPE,"state":state,"code_challenge":challenge,"code_challenge_method":"S256"})

def callback_code(raw, expected_state):
    require(isinstance(raw,str) and len(raw)<=8192, "callback_url_invalid")
    u=urllib.parse.urlsplit(raw.strip())
    require(f"{u.scheme}://{u.netloc}{u.path}"==REDIRECT and not u.fragment, "callback_uri_mismatch")
    q=urllib.parse.parse_qs(u.query,strict_parsing=True)
    require(set(q).issubset({"state","code","iss"}) and q.get("state")==[expected_state]
            and len(q.get("code",[]))==1 and safe_ascii(q["code"][0]), "callback_invalid_or_denied")
    if "iss" in q: require(q["iss"]==[ORIGIN+"/"],"callback_issuer_mismatch")
    return q["code"][0]

def authorize_registered(store,http,get_callback,verification):
    require(store.exists("registration.attempt") and store.exists("client.json")
            and not any(store.exists(n) for n in ("exchange.attempt","token.json","accepted.json","refresh.attempt")),
            "authorization_state_not_recoverable")
    client=store.read("client.json")
    require(safe_ascii(client.get("client_id")) and safe_ascii(client.get("client_secret")),"stored_client_invalid")
    state,verifier=secrets.token_urlsafe(32),secrets.token_urlsafe(48)
    code=callback_code(get_callback(authorize_url(client,state,verifier)),state)
    store.write("exchange.attempt",{"started":True})
    token=http.token({**client,"grant_type":"authorization_code","code":code,"redirect_uri":REDIRECT,"code_verifier":verifier})
    require(safe_ascii(token.get("refresh_token")),"refresh_token_not_issued")
    store.write("token.json",token)
    store.write("accepted.json",{"oauth_registered":True,"refresh_token_present":True,**verification})
    return {"oauth_registered":True,"refresh_token_present":True}

def bootstrap(store,http,get_callback):
    require(not store.exists("registration.attempt") and not store.exists("client.json"),"registration_already_attempted")
    verification=http.metadata()
    store.write("registration.attempt",{"started":True})
    client=http.register()
    store.write("client.json",client)
    return authorize_registered(store,http,get_callback,verification)

def resume_auth(store,http,get_callback):
    # Only a known completed client registration and absolutely no exchange
    # attempt. Never repeat a registration or reuse an authorization code.
    return authorize_registered(store,http,get_callback,http.metadata())

def access_token(store,http,force_refresh=False):
    require(store.exists("accepted.json") and not store.exists("refresh.attempt"),"oauth_state_incomplete_or_refresh_uncertain")
    token=store.read("token.json")
    require(safe_ascii(token.get("access_token")) and safe_ascii(token.get("refresh_token")) and type(token.get("expires_at")) is int,"stored_token_invalid")
    if not force_refresh and token["expires_at"]>time.time()+60:
        return token["access_token"],False
    client=store.read("client.json")
    require(safe_ascii(client.get("client_id")) and safe_ascii(client.get("client_secret")),"stored_client_invalid")
    # An uncertain refresh may have rotated the old token: no blind repetition.
    store.write("refresh.attempt",{"started":True})
    refreshed=http.token({**client,"grant_type":"refresh_token","refresh_token":token["refresh_token"]})
    if refreshed["refresh_token"] is None: refreshed["refresh_token"]=token["refresh_token"]
    store.write("token.json",refreshed,replace=True)
    store.remove("refresh.attempt")
    return refreshed["access_token"],True

class MCPReadOnly:
    def __init__(self,http,token):
        require(safe_ascii(token),"token_invalid")
        self.http,self.token=http,token
        self.session=None;self.protocol=None;self.n=0
    def rpc(self,method,params=None):
        require(method in MCP_ALLOWED, "mcp_method_refused")
        if method=="tools/call":
            require(params=={"name":"status","arguments":{}}, "mcp_generation_locked")
        if method=="tools/list": require(params is None, "mcp_list_params_refused")
        if method=="initialize": require(self.protocol is None, "mcp_already_initialized")
        else: require(self.protocol is not None, "mcp_not_initialized")
        payload={"jsonrpc":"2.0","method":method}
        if params is not None: payload["params"]=params
        if method!="notifications/initialized":
            self.n+=1;payload["id"]=self.n
        hdr={"Authorization":"Bearer "+self.token,"Content-Type":"application/json","Accept":"application/json, text/event-stream"}
        if self.session: hdr["Mcp-Session-Id"]=self.session
        if self.protocol: hdr["MCP-Protocol-Version"]=self.protocol
        status,headers,data=self.http.request("POST","/mcp",json.dumps(payload).encode(),hdr,sse=True)
        if method=="notifications/initialized":
            require(status in (202,204) and data is None,"mcp_notification_refused")
            return None
        require(isinstance(data,dict) and data.get("jsonrpc")=="2.0" and data.get("id")==self.n and "error" not in data and isinstance(data.get("result"),dict),"mcp_rpc_refused")
        if method=="initialize":
            negotiated=data["result"].get("protocolVersion")
            require(negotiated in ("2025-03-26","2025-06-18","2025-11-25"),"mcp_protocol_unverified")
            self.protocol=negotiated
            sid=headers.get("mcp-session-id")
            require(sid is None or safe_ascii(sid,512),"mcp_session_invalid")
            self.session=sid
        return data["result"]
    def probe(self):
        self.rpc("initialize",{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"felic-central-flow-probe","version":"0.5.2"}})
        self.rpc("notifications/initialized")
        listing=self.rpc("tools/list")
        tools=listing.get("tools")
        require(isinstance(tools,list) and len(tools)<=100,"mcp_tool_list_invalid")
        names={x.get("name") for x in tools if isinstance(x,dict) and isinstance(x.get("name"),str)}
        require(EXPECTED_TOOLS.issubset(names),"required_flow_tools_missing")
        data=self.rpc("tools/call",{"name":"status","arguments":{}})
        require(not data.get("isError") and isinstance(data.get("content"),list) and len(data["content"])==1 and data["content"][0].get("type")=="text","mcp_status_refused")
        fields=safe_json(data["content"][0].get("text",""))
        require(fields.get("service")=="Felic Flow MCP" and fields.get("native")=="2k" and fields.get("storage")=="local_disk","flow_identity_or_storage_changed")
        names_bool=("generation_enabled","paused","gflow_installed","upscale_4k_enabled")
        require(all(type(fields.get(k)) is bool for k in names_bool),"flow_status_invalid")
        return {"protocol":self.protocol,"required_tools_verified":True,"flow_service":"Felic Flow MCP","native":"2k","storage":"local_disk",**{k:fields[k] for k in names_bool},"generation_calls":0}
