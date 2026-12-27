"""Exact-source patch for the observed register_client implementation.

The added branch admits one owner-capability callback, never arbitrary localhost.
Source is not emitted; owner-side installer must back up before writing and
must establish queue quiescence independently before restart.
"""
import ast

REGISTER_ORIGINAL = '''    async def register_client(self, client_info):
        if not client_info.redirect_uris or any(not callback_ok(u) for u in client_info.redirect_uris):
            raise RegistrationError("invalid_redirect_uri","Only ChatGPT HTTPS callback URLs are allowed.")
        if client_info.token_endpoint_auth_method not in ("none","client_secret_post","client_secret_basic"):
            raise RegistrationError("invalid_client_metadata","Unsupported client authentication.")
        if set(client_info.grant_types) != {"authorization_code","refresh_token"} or set(client_info.response_types)!={"code"}:
            raise RegistrationError("invalid_client_metadata","Authorization code and refresh only.")
        with self.lock:
            if len(self.db["clients"])>=64: raise RegistrationError("invalid_client_metadata","Registration capacity reached; ask the owner.")
            self.db["clients"][client_info.client_id]=client_info.model_dump(mode="json")
            self.save()
'''
REGISTER_PATCHED = '''    async def register_client(self, client_info):
        central_callback = None
        if not client_info.redirect_uris or any(not callback_ok(u) for u in client_info.redirect_uris):
            central_callback = _felic_central_registration_callback(client_info)
            if central_callback is None:
                raise RegistrationError("invalid_redirect_uri","Only ChatGPT HTTPS callback URLs are allowed.")
        if client_info.token_endpoint_auth_method not in ("none","client_secret_post","client_secret_basic"):
            raise RegistrationError("invalid_client_metadata","Unsupported client authentication.")
        if set(client_info.grant_types) != {"authorization_code","refresh_token"} or set(client_info.response_types)!={"code"}:
            raise RegistrationError("invalid_client_metadata","Authorization code and refresh only.")
        with self.lock:
            if central_callback is not None:
                if _felic_central_registration_callback(client_info) != central_callback:
                    raise RegistrationError("invalid_redirect_uri","Central owner permit expired or invalid.")
                for existing_client in self.db["clients"].values():
                    if central_callback in [str(u) for u in existing_client.get("redirect_uris", [])]:
                        raise RegistrationError("invalid_client_metadata","Central owner permit already used.")
            if len(self.db["clients"])>=64: raise RegistrationError("invalid_client_metadata","Registration capacity reached; ask the owner.")
            self.db["clients"][client_info.client_id]=client_info.model_dump(mode="json")
            self.save()
'''
AUTHORIZE_ORIGINAL = '        if not callback_ok(params.redirect_uri) or not re.fullmatch(r"[A-Za-z0-9_-]{43}",params.code_challenge):'
AUTHORIZE_PATCHED = '        if (not callback_ok(params.redirect_uri) and not _felic_central_authorized_callback(client, params.redirect_uri)) or not re.fullmatch(r"[A-Za-z0-9_-]{43}",params.code_challenge):'
HELPER = '''
# FELIC CENTRAL OWNER CAPABILITY R1 -- exact single-use registration exception.
def _felic_central_private_state(name):
    import os as _os, stat as _stat, json as _json
    from pathlib import Path as _Path
    _dirfd = _fd = None
    try:
        if name not in ("registration-permit.json","redirect.json"):
            return None
        _root = _Path.home()/".local/state/felic-flow-bridge-r1"
        if str(_root) != _os.path.realpath(_root):
            return None
        _dirfd = _os.open(_root, _os.O_RDONLY|_os.O_DIRECTORY|_os.O_NOFOLLOW)
        _d = _os.fstat(_dirfd)
        if _d.st_uid != _os.getuid() or _stat.S_IMODE(_d.st_mode) != 0o700:
            return None
        _fd = _os.open(name, _os.O_RDONLY|_os.O_NOFOLLOW|_os.O_NONBLOCK, dir_fd=_dirfd)
        _s = _os.fstat(_fd)
        if not _stat.S_ISREG(_s.st_mode) or _s.st_uid != _os.getuid() or _s.st_nlink != 1 or _stat.S_IMODE(_s.st_mode) != 0o600 or not 0 < _s.st_size <= 2048:
            return None
        _buf = _os.read(_fd, 2049)
        _after = _os.fstat(_fd)
        if len(_buf) != _s.st_size or _after.st_mtime_ns != _s.st_mtime_ns or _after.st_ctime_ns != _s.st_ctime_ns:
            return None
        _p = _json.loads(_buf)
        return _p if isinstance(_p,dict) else None
    except Exception:
        return None
    finally:
        if _fd is not None: _os.close(_fd)
        if _dirfd is not None: _os.close(_dirfd)

def _felic_central_exact_callback(client_info, uri):
    import re as _re
    try:
        return (isinstance(uri,str)
                and bool(_re.fullmatch(r"http://127\\.0\\.0\\.1:18787/callback/[A-Za-z0-9_-]{43}", uri))
                and getattr(client_info, "client_name", None) == "Felic Central Flow bridge read-only probe"
                and client_info.token_endpoint_auth_method == "client_secret_post"
                and [str(u) for u in client_info.redirect_uris] == [uri]
                and set(client_info.grant_types) == {"authorization_code","refresh_token"}
                and set(client_info.response_types) == {"code"})
    except Exception:
        return False

def _felic_central_registration_callback(client_info):
    import time as _time
    _p = _felic_central_private_state("registration-permit.json")
    if _p is None or set(_p) != {"redirect_uri","expires_at"} or type(_p["expires_at"]) is not int or not _time.time() < _p["expires_at"] <= _time.time()+7200:
        return None
    _uri = _p["redirect_uri"]
    return _uri if _felic_central_exact_callback(client_info,_uri) else None

def _felic_central_authorized_callback(client_info, redirect_uri):
    # This exception is not a generic localhost rule: require both the stored
    # dedicated registered client metadata and an owner-private exact binding.
    _p = _felic_central_private_state("redirect.json")
    if _p is None or set(_p) != {"redirect_uri","client_id"}:
        return False
    _uri = str(redirect_uri)
    return (isinstance(_p["client_id"],str) and _p["client_id"] == getattr(client_info,"client_id",None)
            and _p["redirect_uri"] == _uri and _felic_central_exact_callback(client_info,_uri))

'''
def patch_source(source):
    if "FELIC CENTRAL OWNER CAPABILITY R1" in source or source.count(REGISTER_ORIGINAL)!=1 or source.count(AUTHORIZE_ORIGINAL)!=1:
        raise ValueError("observed_registration_source_not_exact")
    before=ast.parse(source)
    regs=[n for n in ast.walk(before) if isinstance(n,ast.AsyncFunctionDef) and n.name=="register_client"]
    if len(regs)!=1:raise ValueError("registration_function_not_unique")
    # The two observed gates must both match. Any additional gate requires review.
    calls=[n for n in ast.walk(before) if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id=="callback_ok"]
    if len(calls)!=2:raise ValueError("additional_callback_gate_review_required")
    result=source.replace(REGISTER_ORIGINAL,REGISTER_PATCHED,1).replace(AUTHORIZE_ORIGINAL,AUTHORIZE_PATCHED,1)
    # Append helper at module scope. It resolves at register_client call time,
    # after module import. No existing imports/code reordered.
    result=result.rstrip()+"\n"+HELPER
    compile(result,"felic_oauth.py","exec")
    return result
