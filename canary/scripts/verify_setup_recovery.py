#!/usr/bin/env python3
"""Fail-closed verification of the one observed setup-only failure. Read-only."""
import os
import stat
from pathlib import Path

APP = Path("/SSD-02/Felic-AI-Production/phase5d-canary")
OUT = Path("/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5d-canary")
RUN = "run.w2EaxF0E"
FILES = {"containers.before.txt", "containers.after.txt",
         "listeners.before.txt", "listeners.after.txt"}

def require(ok, message):
    if not ok:
        raise ValueError(message)

def check_dir(path, uid, modes, entries):
    st = path.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == uid
            and path.resolve(strict=True) == path,
            f"Directory type/owner/canonical path invalid: {path}")
    mode = stat.S_IMODE(st.st_mode)
    require(mode in modes, f"Unexpected mode {mode:o}: {path}")
    require({p.name for p in path.iterdir()} == entries,
            f"Unexpected directory entries: {path}")
    return mode

def check_file(path, uid):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == uid
            and stat.S_IMODE(st.st_mode) == 0o600 and st.st_nlink == 1
            and 0 < st.st_size <= 1_048_576,
            f"Report type, owner, mode, link count or size invalid: {path}")
    # No symlink following; no file content emitted.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        check = os.fstat(f.fileno())
        require((check.st_dev, check.st_ino, check.st_size, check.st_mode, check.st_uid, check.st_nlink)
                == (st.st_dev, st.st_ino, st.st_size, st.st_mode, st.st_uid, st.st_nlink),
                f"Report changed during verification: {path}")
        data = f.read(1_048_577)
        require(len(data) == st.st_size, f"Report size changed: {path}")
        return data

def verify(app, out, uid):
    check_dir(app, uid, {0o700}, {"reports"})
    reports = app / "reports"
    check_dir(reports, uid, {0o700}, {RUN})
    run = reports / RUN
    check_dir(run, uid, {0o700}, FILES)
    for what in ("containers", "listeners"):
        require(check_file(run / f"{what}.before.txt", uid)
                == check_file(run / f"{what}.after.txt", uid),
                f"Original {what} baseline differs")
    mode = check_dir(out, uid, {0o700, 0o2700}, set())
    return mode

if __name__ == "__main__":
    try:
        mode = verify(APP, OUT, os.getuid())
    except (OSError, ValueError) as e:
        raise SystemExit(f"BLOCKED: Setup recovery refused: {e}")
    print(f"Setup-only recovery preflight PASS: exact previous reports, no build/attempt/output artifacts; original NAS mode {mode:o}.")
