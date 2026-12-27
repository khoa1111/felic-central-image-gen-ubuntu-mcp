import asyncio
import os
import tempfile
import threading
import time
import unittest
import urllib.parse
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from oauth_patch import REGISTER_ORIGINAL, AUTHORIZE_ORIGINAL, patch_source
from owner_client import RecoveryStore, recovery_register, auth, Blocked
from flow_local import access_token

SOURCE = """import re
class RegistrationError(Exception): pass
def callback_ok(u): return str(u).startswith("https://chatgpt.com/")
class Provider:
    def __init__(self,lock):
        self.lock=lock
        self.db={"clients":{}}
    def save(self): pass
""" + REGISTER_ORIGINAL + "\n    async def authorize(self, client, params):\n" + AUTHORIZE_ORIGINAL + '\n            raise RegistrationError("invalid_request")\n        return True\n'
URI="http://127.0.0.1:18787/callback/"+"A"*43

class Client(SimpleNamespace):
    def model_dump(self, mode):
        return dict(vars(self))

def client(**changes):
    fields=dict(client_name="Felic Central Flow bridge read-only probe",redirect_uris=[URI],
                client_id="fixture-client",token_endpoint_auth_method="client_secret_post",
                grant_types=["authorization_code","refresh_token"],response_types=["code"])
    fields.update(changes)
    return Client(**fields)

class TestPatch(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.env=patch.dict(os.environ,{"HOME":self.tmp.name})
        self.env.start();self.addCleanup(self.env.stop)
        root=Path.home()/".local/state/felic-flow-bridge-r1"
        root.parent.mkdir(parents=True)
        self.store=RecoveryStore(root,create=True)
        self.addCleanup(self.store.close)
        self.store.write("registration-permit.json",{"redirect_uri":URI,"expires_at":int(time.time())+300})
        module={}
        exec(compile(patch_source(SOURCE),"fixture.py","exec"),module)
        self.provider=module["Provider"](threading.Lock())
        self.error=module["RegistrationError"]

    def register(self,c): asyncio.run(self.provider.register_client(c))
    def test_original_chatgpt_unmodified(self):
        self.store.remove("registration-permit.json")
        c=client(redirect_uris=["https://chatgpt.com/fixture"],client_name="unrelated")
        self.register(c)
        self.assertEqual(len(self.provider.db["clients"]),1)
    def test_exact_permitted_once(self):
        self.register(client())
        with self.assertRaises(self.error): self.register(client(client_id="second"))
        self.assertEqual(len(self.provider.db["clients"]),1)
    def test_never_other_callbacks(self):
        for val in ["http://127.0.0.1:18787/callback/"+"B"*43,
                    URI+"/", URI+"?x=1", "http://localhost:18787/callback/"+"A"*43]:
            with self.assertRaises(self.error): self.register(client(redirect_uris=[val]))
    def test_required_client_metadata(self):
        for kw in [dict(client_name="other"),dict(token_endpoint_auth_method="none"),
                   dict(grant_types=["authorization_code"]),dict(response_types=["token"]),
                   dict(redirect_uris=[URI,"https://chatgpt.com/fixture"])]:
            with self.assertRaises(self.error): self.register(client(**kw))
    def test_expired_or_absent_permit(self):
        self.store.write("registration-permit.json",{"redirect_uri":URI,"expires_at":int(time.time())-1},replace=True)
        with self.assertRaises(self.error): self.register(client())
        self.store.remove("registration-permit.json")
        with self.assertRaises(self.error): self.register(client())
    def test_wrong_permissions(self):
        os.chmod(self.store.root/"registration-permit.json",0o644)
        with self.assertRaises(self.error): self.register(client())
    def test_symlink_permit(self):
        p=self.store.root/"registration-permit.json"
        p.rename(p.with_suffix(".old"));p.symlink_to(p.with_suffix(".old"))
        with self.assertRaises(self.error): self.register(client())
    def test_original_capacity(self):
        self.provider.db["clients"]={str(i):{} for i in range(64)}
        with self.assertRaises(self.error): self.register(client())
    def test_authorize_requires_private_binding_and_pkce(self):
        c=client()
        self.register(c)
        def authorize(c,uri=URI,challenge="B"*43):
            return asyncio.run(self.provider.authorize(c,SimpleNamespace(redirect_uri=uri,code_challenge=challenge)))
        with self.assertRaises(self.error):authorize(c)
        self.store.write("redirect.json",{"redirect_uri":URI,"client_id":c.client_id})
        self.store.remove("registration-permit.json")
        self.assertTrue(authorize(c))
        for other in [client(client_id="wrong"),client(client_name="wrong")]:
            with self.assertRaises(self.error):authorize(other)
        with self.assertRaises(self.error):authorize(c,challenge="invalid")
        with self.assertRaises(self.error):authorize(c,uri=URI+"/")
        self.assertTrue(authorize(client(redirect_uris=["https://chatgpt.com/fixture"]),uri="https://chatgpt.com/fixture"))
    def test_source_guard(self):
        for bad in [SOURCE.replace("Only ChatGPT","Only allowed"),SOURCE+"\ndef extra(u): return callback_ok(u)\n",patch_source(SOURCE)]:
            with self.assertRaises(ValueError): patch_source(bad)

class Wire:
    def __init__(self):self.regs=0;self.tokens=0;self.fail=False
    def metadata(self): return {"fixed_metadata_verified":True}
    def register_dedicated(self,redirect):
        self.regs+=1
        if self.fail:raise Blocked("fixture_failure")
        assert redirect==URI
        return {"client_id":"id-fixture","client_secret":"secret-fixture"}
    def token(self,p):
        self.tokens+=1
        if p["grant_type"]=="authorization_code":
            assert p["redirect_uri"]==URI and p["code"]=="fixture-code" and p["code_verifier"]
        return {"access_token":"access-fixture","refresh_token":"refresh-fixture","expires_at":int(time.time())+3600}

class TestOwner(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store=RecoveryStore(Path(self.tmp.name)/"r1",create=True)
        self.addCleanup(self.store.close)
        self.store.write("registration-permit.json",{"redirect_uri":URI,"expires_at":int(time.time())+300})
        self.wire=Wire()
    def allow(self):self.store.write("install.accepted.json",{"restart_verified":True})
    def test_no_unverified_install(self):
        with self.assertRaises((Blocked,FileNotFoundError)): recovery_register(self.store,self.wire)
        self.assertEqual(self.wire.regs,0)
    def test_durable_one_shot_registration(self):
        self.allow();recovery_register(self.store,self.wire)
        self.assertFalse(self.store.exists("registration-permit.json"))
        with self.assertRaises(Blocked): recovery_register(self.store,self.wire)
        self.assertEqual(self.wire.regs,1)
    def test_uncertain_registration_no_retry(self):
        self.allow();self.wire.fail=True
        with self.assertRaises(Blocked): recovery_register(self.store,self.wire)
        self.assertTrue(self.store.exists("registration.attempt"))
        self.wire.fail=False
        with self.assertRaises(Blocked): recovery_register(self.store,self.wire)
        self.assertEqual(self.wire.regs,1)
    def test_pkce_callback_and_refresh(self):
        self.allow();recovery_register(self.store,self.wire)
        def cb(url):
            q=urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            self.assertEqual(q["code_challenge_method"],["S256"])
            self.assertEqual(q["redirect_uri"],[URI])
            return URI+"?"+urllib.parse.urlencode({"code":"fixture-code","state":q["state"][0]})
        auth(self.store,self.wire,cb)
        self.assertTrue(self.store.exists("accepted.json"))
        self.assertEqual(access_token(self.store,self.wire,force_refresh=True),("access-fixture",True))
        self.assertEqual(self.wire.tokens,2)
        with self.assertRaises(Blocked):auth(self.store,self.wire,cb)
    def test_wrong_callback_fails_before_exchange(self):
        self.allow();recovery_register(self.store,self.wire)
        with self.assertRaises(Blocked):auth(self.store,self.wire,lambda _:URI+"?code=fixture-code&state=wrong")
        self.assertFalse(self.store.exists("exchange.attempt"))
        self.assertEqual(self.wire.tokens,0)

if __name__=="__main__":unittest.main()
