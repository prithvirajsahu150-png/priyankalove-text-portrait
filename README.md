# priyankalove-text-portrait

**LOVE TEXT PORTRAIT** — Interactive `"I LOVE YOU"` Text Portrait Website.

An interactive, full-colour typographic portrait built entirely from repeated `"I LOVE YOU"` text particles on a pure black background using plain HTML, CSS, and JavaScript.

No build step, framework, or external dependencies are required.

---

## Project Structure

```text
love-text-portrait/
├── assets/
│   ├── priyanka.jpg    # Bundled reference image (never displayed directly)
│   └── README.txt
├── index.html
├── style.css
├── script.js
└── README.md
```

---

## Features & Controls

- **Opening animation & message:** Sequential letter-by-letter typing of `"I LOVE YOU Priyanka"` directly at each character's final portrait position and size, paired with `"Made with love, Priyanka ❤️"`.
- **True RGB colours:** Samples colours from the hidden offscreen reference image (`./assets/priyanka.jpg` or any uploaded photo).
- **Desktop controls:**
  - `SPACE`: Slow-motion scatter → press again to smoothly reconstruct the portrait
  - `ENTER`: Rearrange all particles into **`LOVE U`**
  - Mouse wheel / double-click: Zoom in and out
  - Click and drag: Pan around the portrait
  - `R`: Reset camera zoom and position
- **Mobile controls:**
  - One-finger drag to pan
  - Two-finger pinch to zoom
  - Visible **`SCATTER` / `RECONSTRUCT`**, **`LOVE U`**, and **`RESET ZOOM`** buttons
  - Automatic DPR, atlas colour, cache, and particle scaling for low-RAM Android and iPhone browsers
- **Controls in the top bar:** `LOAD PHOTO`, `DETAIL`, `CONTRAST`, and `GLOW`

---

## Run Locally

From inside the `love-text-portrait/` folder:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

---

## Deploy to Netlify

Because this is a pure static site with relative paths (`style.css`, `script.js`, `./assets/priyanka.jpg`), no build command is needed.

### Option A: Drag & Drop (Fastest)
1. Go to [app.netlify.com](https://app.netlify.com) and sign in.
2. Open **Sites** → drag and drop the entire `love-text-portrait` folder into the upload area.
3. Netlify will publish the site immediately and give you an `https://...netlify.app` URL.

### Option B: Deploy from Git (GitHub / GitLab / Bitbucket)
1. Push the contents of `love-text-portrait/` to a repository.
2. In Netlify, choose **Add new site** → **Import an existing project**.
3. Configure:
   - **Base directory:** *(leave blank, or `love-text-portrait` if inside a larger repo)*
   - **Build command:** *(leave blank)*
   - **Publish directory:** `.` *(or `love-text-portrait` if at repo root)*
4. Click **Deploy site**.

---

## Replacing the Default Portrait

- Replace `assets/priyanka.jpg` with another photo keeping the exact filename `priyanka.jpg`, **or**
- Use the **LOAD PHOTO** button in the browser to preview any image locally without uploading it to a server.

> **Privacy note:** Any photo placed in `assets/` is downloaded by visitors' browsers to compute the text particles. If this portrait is meant to stay private, consider enabling Netlify site password protection or using a private unlisted link.
