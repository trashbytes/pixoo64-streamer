# Publishing checklist

An honest list of what is still open before this repository can be made public.
Nothing here blocks day-to-day development; each item is a decision or a task
for the owner.

## Licensing

- [ ] **The license is unchosen.** The owner has deliberately left the license
      open. No `LICENSE` file exists and none should be added until that decision
      is made. Until then the default is "all rights reserved", which is not what
      a public repository normally wants.

## Repository metadata

- [ ] **No repository description.** GitHub still shows an empty description;
      use the first sentence of `README.md`.
- [ ] **No topics.** Add a few relevant topics (for example `pixoo64`,
      `divoom`, `home-assistant`, `nodejs`) so the project is discoverable.
- [ ] **No social preview image.** Upload the screenshot (see below) as the
      social preview.

## Screenshots

- [ ] **Screenshots for the README are still missing.** The README carries a
      `<!-- screenshot: the virtual screen -->` placeholder and a note; no image
      file exists in the repository. Capture the browser preview (the virtual
      screen) with a real or mock page running, then replace the placeholder.
      `node scripts/capture.js --port 5010 --frames 5 --out tmp/frames` writes
      PNG frames of the live stream and is a good starting point.

## Leftover assets

The shared `assets/` directory still holds files that no page references:

- [ ] `assets/background.png`
- [ ] `assets/background.aseprite`
- [ ] `assets/spritesheet.png`
- [ ] `assets/sprites.aseprite`
- [ ] `assets/emoji_*.png` (`emoji_bad.png`, `emoji_happy.png`,
      `emoji_smiling.png`, `emoji_very_bad.png`, `emoji_very_happy.png`)
- [ ] `assets/nosignal.png`

These are the leftovers of the legacy version. No page under `pages/` and no
module under `src/` references them. **Decide whether to keep them**: either
delete them before publishing, or move them into a page that actually uses them.
`assets/fonts/` is the only part of the shared folder that is still used.

## Secrets and history

- [ ] **`db.json` and the repository-root `config.yaml` are gitignored and must
      stay out of the history.** The root file is ignored by the `/config.yaml`
      pattern in `.gitignore`, alongside `.env` and `db.json`. The page
      configuration files (`pages/*/config.yaml`) are **not** ignored: they are
      tracked and ship with the repository, because they carry the product's page
      order, framerates and settings. Before publishing, verify that no secret
      ever landed in a commit:

      ```bash
      git log --all -- config.yaml .env db.json
      ```

      The command should print nothing. It prints nothing as of this writing,
      but it must be re-run once more immediately before the repository is made
      public, after every remote branch and tag has been fetched.
- [ ] **The Home Assistant token hard-coded in the legacy version should be
      considered compromised and rotated.** Generate a fresh long-lived access
      token in Home Assistant, update `.env` (and any deployed instance), and
      revoke the old one. A token that was ever committed or pushed is burned,
      even if it was later removed from the working tree.

## Deployment script

- [ ] **Decide whether `scripts/deploy.sh` stays in a public repository.**
      It targets the author's own LXC (`root@your-host`, directory
      `/root/pixoo64-streamer`, port 5000) and runs `pm2` there. It contains no
      secrets, but it is meaningless to strangers and exposes the author's
      network layout and hostname. Either remove it, generalise it, or document
      clearly that it is a personal development helper.
