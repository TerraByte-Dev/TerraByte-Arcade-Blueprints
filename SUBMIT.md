# Submitting your game

When `node terrabyte-arcade/bin/cli.mjs verify active-development/<your-game>` exits **0**,
your game is ready to send to the arcade owner, who deploys it to
`https://<your-game>.terrabyte.vip`.

## Before you submit (quick checklist)
- [ ] `verify` passes (exit 0).
- [ ] The game **boots locally without the overlay** (the `/__arcade/home.js` 404 is fine).
- [ ] `index.html` has the overlay script; `Esc` is left alone; `M` is your menu.
- [ ] `terrabyte-arcade.json` is filled in (incl. the `info` block: description/controls/rules).
- [ ] A short `README.md` in the game folder (controls, credits, source).

## The bulletproof way — send a zip
Zip just your game folder (skip the heavy/generated stuff):

```sh
cd active-development
# from your game's parent dir; exclude node_modules / dist / .git
tar czf <your-game>.tgz --exclude=node_modules --exclude=dist --exclude=.git <your-game>
# or zip it with your OS's right-click "Compress" — just delete node_modules/dist first
```

Send the archive to the arcade owner (Discord/email/shared drive). That's all they need.

## Recommended too — put it on GitHub
Even if you send the zip, a GitHub repo makes it easy to **iterate** (fix bugs, add
features) and gives the owner history to pull from:

```sh
cd active-development/<your-game>
git init && git add -A && git commit -m "feat: <your-game> for the arcade"
# create a repo on github.com, then:
git remote add origin https://github.com/<you>/<your-game>.git
git push -u origin main
```

Share the repo URL with the owner. When you push fixes, tell them and they redeploy.

## What happens next (the owner's side — you don't do this)
The arcade owner drops your folder into their private arcade repo, runs the integration
CLI (`terrabyte-arcade add`), adds a Cloudflare hostname, and runs `docker compose up -d
--build` — and your game is live at `https://<your-game>.terrabyte.vip` behind the
friends-only sign-in. If they hit a contract issue, they'll point you at the exact rule.

Thanks for building for the arcade! 🕹️
