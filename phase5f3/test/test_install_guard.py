import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from install_owner import Blocked, queue_snapshot, source_guard, make_exclusive, same_pause, replace_source

SERVER = '''
BLOCKED = ROOT / "state" / "paused.json"
return ROOT/"state/jobs"/(job_id+".json")
if BLOCKED.exists(): raise ValueError("Queue paused; operator must review the upstream issue")
job=dict(job_id=request_id,status="queued",created_at=time.time(),rows=rows,results=[])
_queue_admin = QueueAdmin(ROOT, LOCK, WAKE, BLOCKED, APPROVED, read_job, save_job)
job = _queue_admin.claim()
if j["status"]=="running":
'''
QUEUE = '''
STATES = {"queued","running","completed","needs_review","cancelled"}
def claim():
    if not self.approved or self.blocked.exists(): return None
    j["status"]="running"
    self.save_job(j)
    if j.get("status") not in STATES: raise ValueError()
'''

class TestGuard(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.jobs=self.root/"jobs";self.jobs.mkdir()
        self.pause=self.root/"paused.json"
        self.p=patch.multiple("install_owner",JOBS=self.jobs,PAUSE=self.pause)
        self.p.start();self.addCleanup(self.p.stop)
        self.states=source_guard(SERVER,QUEUE)
    def job(self,status):
        (self.jobs/"id.json").write_text(json.dumps({"job_id":"id","status":status}))
    def test_idle_completed(self):
        self.job("completed")
        counts,digest=queue_snapshot(self.states)
        self.assertEqual(counts["completed"],1)
        self.assertEqual(len(digest),64)
    def test_no_active_unknown_or_incomplete(self):
        for status in ("running","queued","mystery"):
            self.job(status)
            with self.assertRaises(Blocked):queue_snapshot(self.states)
        self.job("completed");(self.jobs/"new.json.tmp").touch()
        with self.assertRaises(Blocked):queue_snapshot(self.states)
    def test_identity_symlink_refused(self):
        self.job("completed")
        p=self.jobs/"id.json";p.rename(self.jobs/"id.old")
        p.symlink_to(self.jobs/"id.old")
        with self.assertRaises((Blocked,OSError)):queue_snapshot(self.states)
    def test_source_changed(self):
        with self.assertRaises(Blocked):source_guard(SERVER.replace("BLOCKED.exists()","False"),QUEUE)
        with self.assertRaises(Blocked):source_guard(SERVER,QUEUE.replace('j["status"]="running"','pass'))
    def test_no_pause_overwrite(self):
        make_exclusive(self.pause,b"fixture")
        with self.assertRaises(FileExistsError):make_exclusive(self.pause,b"other")
        self.assertTrue(same_pause(b"fixture"))
        self.assertFalse(same_pause(b"other"))
    def test_source_replace_and_changed_guard(self):
        p=self.root/"source.py";p.write_bytes(b"old")
        st=p.stat()
        replace_source(p,b"old",b"new",st)
        self.assertEqual(p.read_bytes(),b"new")
        with self.assertRaises(Blocked):replace_source(p,b"old",b"third",st)
        self.assertEqual(p.read_bytes(),b"new")

if __name__=="__main__":unittest.main()
