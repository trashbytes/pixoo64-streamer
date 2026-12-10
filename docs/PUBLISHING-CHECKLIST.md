# Publishing checklist

What is still open before this repository can be made public. The items under
"Done" are finished; the open ones are decisions for the owner.

## Open decisions

- [ ] **The old history still exists as a private archive repository.**
      `trashbytes/pixoo64-streamer-archive` holds the pre-cleanup commits,
      including the home address and the Divoom GIFs. The public repository is a
      fresh one, so nothing of this is reachable from there — but the archive
      should be deleted once it is no longer needed. The token lacks the
      `delete_repo` scope: `gh auth refresh -h github.com -s delete_repo`, then
      `gh repo delete trashbytes/pixoo64-streamer-archive --yes`.

## Repositories

- [ ] **No social preview image.** GitHub has no API for it; upload
      `docs/screenshot.png` in *Settings → Social preview*.
- [x] **Description and topics are set.**
- [x] **License is MIT** (`LICENSE`), and the README points at it.

## Done

- **Clean repository.** The public repository is a fresh one
  (`trashbytes/pixoo64-streamer`) whose complete history is the cleaned
  history; the old repository was renamed to `pixoo64-streamer-archive`
  (private) and needs deleting (see above). The deploy host got a new ssh
  deploy key, verified with a real `scripts/deploy.sh` run.
- **README screenshot.** `docs/screenshot.png` is a frame of the weather page
  from the preview stream, scaled up eight times without smoothing; it replaced
  the placeholder in the README.

- **Personal identifiers removed.** The weather page used the author's home
  address and the Zigbee address of a local sensor as entity ids; both, and the
  host addresses in the docs, are neutral placeholders. The replacement covers
  the working tree *and* all of history.
- **A deployment keeps its real settings outside the repository.**
  `pages/<name>/config.local.yaml` is gitignored and overrides the tracked
  `config.yaml` key by key, so the same checkout can carry placeholders and a
  working configuration at once (see `docs/pages.md`).
- **History verified clean.** No commit, branch or tag contains the home
  address, the Zigbee address, the home subnet or the deployment host's name.
  `git log --all -- config.yaml .env db.json` prints nothing: the secret files
  were never committed.
- **No third-party GIFs in the repository.** The nine backgrounds from Divoom's
  gallery were removed from the tip and from every commit
  (`filter-repo --path pages/gifs/assets/backgrounds --invert-paths`). The
  directory is gitignored personal content now, documented by
  `pages/gifs/README.md`; a fresh clone starts without backgrounds and the
  integration test brings its own fixture.
- **Asset licenses documented.** `assets/fonts/LICENSES.md` names the author and
  license of every bundled font, and `assets/fonts/KREATIVE-FreeLicense.txt`
  ships the license text that the Berkelium and Pet Me fonts require.
- **Unused assets removed.** Nine unreferenced fonts (including the
  non-profit-only `cc.yal` set) and the leftovers of the legacy version are
  gone. `assets/nosignal.png` stays: two tests use it as a sample image.
- **`scripts/deploy.sh` generalised.** It reads `DEPLOY_DIR`, `DEPLOY_HOST` and
  `DEPLOY_PORT` from the environment instead of naming a specific host.
- **The maze page is gone.** Its 34 files, the hand-sprite generator and its
  unit test were removed; the `youtube` page moved up to order 4 and the page
  lists in the docs and tests were updated.
- **`package.json`** no longer sets `"private": true`.

## The Home Assistant token

The legacy version already read its token from the environment, so this
repository never carried one and nothing needs rotating because of it. A token
that was ever pasted into a tracked file elsewhere is burned and must be
revoked in Home Assistant.
