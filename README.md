# Muhammad Danial Javed

Static engineering portfolio for [GitHub Pages](https://danialjaved.github.io/portfolio/). The repository root is the production source. No build step or package manager is required.

## Local preview

Open index.html directly. To check the Pages subpath with a checkout named portfolio, run `python -m http.server 8000 --bind 127.0.0.1` from its parent and browse to http://127.0.0.1:8000/portfolio/.

## Editing

- Edit index.html, capabilities.html and the individual experience and project HTML files directly. Keep relative navigation, titles, canonical URLs and social metadata consistent.
- projects.html holds the illustrated catalogue and project notes. Each article has a data-field value matching a filter option. Update the homepage count, case navigation and relevant cross-links when adding projects.
- folio.css and gallery.js are shared. catalogue.css and catalogue.js handle the project grid, filters and manual image controls. workflow.css styles the engineering diagram.
- Keep web-ready imagery in assets/img. Verify public rights, remove private metadata, supply descriptive alt text and keep captions accurate. Keep original files and private evidence outside this site.

Check desktop and narrow widths, keyboard navigation, image controls, internal links and asset paths before merging changes to main. Keep .nojekyll in the root.
