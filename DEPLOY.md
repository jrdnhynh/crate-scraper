# Putting Crate Scraper online, and installing the desktop app

The website and the desktop app are the same app. Both run everything on the user's own computer:
the stem splitting AI runs on their graphics card (WebGPU) and the analysis runs in the page, so the
website is just static files. There is no server to pay for and nothing is uploaded.

- [Part 1: put the code on GitHub](#part-1-put-the-code-on-github)
- [Part 2: deploy the website on Vercel](#part-2-deploy-the-website-on-vercel)
- [Part 3: use your Cloudflare domain](#part-3-use-your-cloudflare-domain)
- [Part 4: install the desktop app](#part-4-install-the-desktop-app)
- [Updating later](#updating-later)

---

## Part 1: put the code on GitHub

The code lives at <https://github.com/jrdnhynh/crate-scraper>. To work on it from your own computer,
install GitHub Desktop (<https://desktop.github.com>), sign in, and use **File > Clone repository…**.

(The AI model is two files of about 45 MB each, which is too big for GitHub's drag-and-drop upload on the
website (25 MB limit), so always use GitHub Desktop or git to push changes.)

## Part 2: deploy the website on Vercel

1. Go to <https://vercel.com/new> (sign in the same way as for your portfolio).
2. Under **Import Git Repository**, find **crate-scraper** and click **Import**.
   (If it isn't listed, click **Adjust GitHub App Permissions** and allow Vercel to see the new repository.)
3. Leave every setting as it is. The repository's `vercel.json` already tells Vercel how to build it
   (Framework Preset: Other, Root Directory: `./`).
4. Click **Deploy**. The first build takes about 2–3 minutes.
5. Click the preview to open your site (an address ending in `.vercel.app`). Try a song.

## Part 3: use your Cloudflare domain

This puts the site on a subdomain such as `crates.yourdomain.com`, next to your portfolio.

1. In Vercel, open the **crate-scraper** project, then **Settings > Domains**.
2. Click **Add Domain**, type `crates.yourdomain.com` (with your real domain), and click **Add**.
   Pick the plain option (no redirect) if it asks.
3. Vercel shows the DNS record it needs: Type **CNAME**, Name **crates**, and a **Value** (something like
   `xxxxxxxx.vercel-dns-0xx.com`). Click the copy button next to the value.
4. In a new tab, open the Cloudflare dashboard, click your domain, then **DNS > Records > Add record**:
   - **Type:** CNAME
   - **Name:** `crates`
   - **Target:** paste the value from Vercel
   - **Proxy status:** click the orange cloud so it turns grey (**DNS only**). Vercel recommends this.
   - Click **Save**.
5. Back in Vercel, wait a few minutes until the domain shows **Valid Configuration**. Vercel sets up
   HTTPS by itself. Then open `https://crates.yourdomain.com`.

**Good to know about the website**

- It needs a recent **Chrome or Edge** (or the desktop app) to use the graphics card. Firefox and Safari
  work too, but may split stems on the CPU, which is several times slower. The footer shows which is in use.
- Each visitor's first song downloads about 120 MB (the AI model and the Python engine). Browsers keep it,
  so later visits don't download it again. Vercel's free plan includes 100 GB of transfer a month,
  which is plenty for you and friends.
- Kits are saved in each visitor's own browser. Nobody else (including you) can see them.
- Chrome and Edge show an **Install** icon at the right end of the address bar. Clicking it gives you
  Crate Scraper in its own window with a desktop icon, straight from the website.

## Part 4: install the desktop app

### Use the installer

1. On the website, open **About** and click **▸ Download the Windows app** (there's also a
   **▸ Get the Windows app** link at the bottom of every page). It downloads `CrateScraper-Setup.exe`
   from the repository's **Releases** page. Double-click it.
2. Windows may say **"Windows protected your PC"**, because the installer isn't signed with a paid
   certificate. Click **More info**, then **Run anyway**.
   (If Smart App Control blocks it with no "Run anyway" option, it's the same setting that blocked PyTorch
   before: turn Smart App Control off, or use the website's **Install** button from Part 3 instead.)
3. Click **Next**, choose where to install (the default is fine), then **Install**, then **Finish**.
   You get a **Crate Scraper** icon on the desktop and in the Start menu.
4. Open it. It starts straight away. The first song downloads nothing: the AI model is inside the app.

The footer shows `Stem engine: Demucs / GPU (...)` when your RTX 5070 is being used.
To uninstall, use **Settings > Apps > Installed apps > Crate Scraper**. Your kits stay in
`%APPDATA%\Crate Scraper` unless you delete that folder.

### Or build the installer yourself

You need Node.js (you already have it). In a terminal:

```
cd crate-scraper\desktop
npm install
npm run dist
```

The installer appears in `desktop\release\`. `npm start` opens the app without installing it.

### Or let GitHub build it

Open the repository's **Actions** tab, pick **Build desktop app**, and click **Run workflow**. After about
10 minutes the installer is under the run's **Artifacts**. Pushing a tag such as `v1.0.1` builds it and
publishes it as a GitHub Release, and the website's download button always points at the newest release.

The download button only works for other people if the repository is **public**, because files on a
private repository's Releases page need a GitHub login. If you'd rather keep the code private, publish
the installer somewhere public and set `VITE_DESKTOP_DOWNLOAD_URL` to its address in Vercel's
**Settings > Environment Variables**, then redeploy.

## Updating later

- **Website:** change the code and push it with GitHub Desktop (**Commit**, then **Push origin**).
  Vercel rebuilds and publishes it by itself within a few minutes.
- **Desktop app:** raise `"version"` in `desktop/package.json`, push, then push a tag with the same
  version (in GitHub Desktop: **History**, right-click the commit, **Create Tag…** `v1.0.1`, then **Push**).
  GitHub builds the new installer and the download button picks it up. Running it replaces the old
  version and keeps your kits.
