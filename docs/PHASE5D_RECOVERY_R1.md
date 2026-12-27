# Phase 5D recovery R1 — exact setup-only failure

27 Dec 2026 ICT. First owner run blocked at "Private directory could not be verified". The supplied read-only listing shows the original run `run.w2EaxF0E` has only the four before/after baseline reports and there are no Gemini/OpenAI output subdirectories or decoder fixture. Original output-root permission was not supplied. A Linux fixture reproduces inheritance of SGID (02700 instead of 0700) despite `mkdir -m 0700`. This is a likely cause, not yet verified on the NAS. GNU `chmod 00700` clears it without changing the shared parent. The source remains strict; neither runtime permission checks nor key permissions are relaxed.

## Execute once on Ubuntu

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash canary/scripts/canary_host.sh --resume-setup run.w2EaxF0E --approve-reservation-1250-milli
```

The recovery option is accepted only for the exact known run, after all original checksum, metadata health, accepted image, canonical parent and absent Docker name/network/tag gates. Read-only, owner-private verification demands the app tree contains only the original reports, the run contains exactly the four regular private single-link files, and each before/after pair matches byte-for-byte. The output root must be canonical, owned by the executing user, empty and mode 0700 or 02700. Any other state is refused, including prior recovery, attempted dispatch directory, build, result, unknown entries or incorrect permission. No deletion or original report changes. A persistent exclusive recovery marker prevents concurrent or subsequent resume. Only the newly created canary directories (including exactly this known empty output root) may have inherited SGID cleared. Never chmod/chown the shared NAS parent or any accepted stack.

After repair, both namespace guards, NAS write checks, decoder fixture, network/identity checks and all original one-shot gates are still mandatory. Only then may the previously approved two sequential generation attempts occur (local reservation $1.25, not a hard upstream billing cap). No retry, reference, upload, connector change or cutover. Any failure remains terminal for this recovery, even if no output saved. Keep reports, attempt markers and any originals; do not rerun either command. Share only safe output, never API keys.

## Verification before release

All 104 local automated tests passed (72 Node fixture tests, 16 existing Python tests, 16 new recovery tests), plus static topology/host scope and shell syntax checks. The SGID test uses a synthetic temporary parent and verifies its mode stays 02770 after child repair. The new recovery logic has not run on the real Ubuntu/NAS, and no paid call was made by this release process.
