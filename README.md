# Portfolio — Muhammad Danial Javed

Static single-page portfolio, served by GitHub Pages at
<https://danialjaved.github.io/portfolio/>.

No framework, no build step to deploy, no third-party requests at runtime: the
page loads only files from this repository.

## Layout

```
index.html            the page
assets/css/site.css   fonts, Font Awesome subset, page styles, hover rules
assets/js/app.js      the interaction engine (cursor mesh, reveals, counters)
assets/fonts/         Space Grotesk, JetBrains Mono, Font Awesome (woff2)
assets/img/           WebP, sized to how each image is actually displayed
tools/                the converter that generated the three files above
```

## Editing

For small changes, edit `index.html` directly and push. Pages redeploys on push
to `main`.

For a redesign, the source of truth is the Claude Design canvas. Export it and
re-run the converter:

```bash
python tools/optimize-images.py && node tools/unpack-dc-bundle.mjs ~/Downloads/index.html
```

Run the image step first: the converter reads the emitted WebP files to stamp
`width`/`height` onto every `<img>`. Original full-size images are not kept in
the repo; the converter caches them in `.cache/originals` (git-ignored) the
first time it sees an export, so both steps keep working afterwards.

`tools/copy-edits.json` holds the wording fixes applied to the exported text, so
a fresh export gets the same treatment. Every edit must still match, and every
patch the converter applies to the engine must still apply, otherwise the script
stops rather than silently shipping unedited copy.

## What the converter does

The export is a 6.4 MB self-extracting bundle: base64 assets plus a template
compiled in the browser by a design runtime on top of React. The component
renders nothing, so React, ReactDOM and the runtime are dropped and the plain-JS
engine inside is lifted out and run directly. Fonts and images become real
cacheable files, `style-hover` attributes become `:hover` rules, and Font Awesome
is cut to the 30 icons actually used.

First load is ~460 KB, against 6.4 MB for the export.

## Local preview

```bash
python -m http.server 8000
```
