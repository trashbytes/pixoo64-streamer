# Publishing checklist

What is still open before this repository can be made public. The items under
"Done" are finished; the open ones are decisions for the owner.

## Open decisions

- [ ] **The license is unchosen.** No `LICENSE` file exists and none should be
      added until the owner decides. Until then the default is "all rights
      reserved", which is not what a public repository normally wants.
- [ ] **Provenance of the background GIFs.** The nine GIFs in
      `pages/gifs/assets/backgrounds/` come from Divoom's online gallery; the
      original authors are not recorded, so there is no attribution and no
      redistribution license for them. Replace them with own or freely licensed
      artwork, or drop the files from the repository before publishing.
      `pokemon.gif` was already removed as unverified third-party material.

## Repository metadata (GitHub)

- [ ] **No repository description.** Use the first sentence of `README.md`.
- [ ] **No topics.** Add a few relevant ones (`pixoo64`, `divoom`,
      `home-assistant`, `nodejs`) so the project is discoverable.
- [ ] **No social preview image.**

## Screenshots

- [ ] **Screenshots for the README are still missing.** The README carries a
      `<!-- screenshot: the virtual screen -->` placeholder and a note; no image
      file exists in the repository. Capture the browser preview (the virtual
      screen) with a real or mock page running, then replace the placeholder.
      `node scripts/capture.js --port 5010 --frames 5 --out tmp/frames` writes
      PNG frames of the live stream and is a good starting point.

## Optional hardening

- [ ] **Delete and re-create the GitHub repository before flipping it public.**
      The history was rewritten with `git filter-repo` and force-pushed, so no
      branch reaches the old commits and they cannot be fetched by SHA. GitHub
      may still keep the unreachable objects server-side until it garbage
      collects them. A freshly created repository is the only way to be certain
      nothing of the old history remains there. Nothing is lost: the clean
      history is complete locally.

## Done

- **Personal identifiers removed.** The weather page used the author's home
  address and the Zigbee address of a local sensor as entity ids; both, and the
  host addresses in the docs, are neutral placeholders now. The replacement was
  applied to the working tree *and* to all of history.
- **History verified clean.** No commit, branch or tag contains `am_weiher`,
  `a4c1385`, `192.168.178.*` or the deployment host's name. `git log --all --
  config.yaml .env db.json` prints nothing: the secret files were never
  committed.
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
