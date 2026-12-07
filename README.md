# Clown Booth

Turn a portrait into a clown in your browser. Choose a look, adjust the paint intensity, and line up the makeup by moving or rotating it. Photos stay on your device. Save the result as a PNG.

[Open Clown Booth](https://clownbooth.com/)

## Run locally

Run `node build.mjs` using Node.js and open `dist/index.html` in a browser. The build bundles the editor and sample portrait into a portable HTML file using Node.js built-ins.

For development, serve the source directory with `python3 -m http.server 8000` and open `http://localhost:8000`.

## Deploy

Each push to `main` runs the GitHub Actions workflow, builds the app, and publishes `dist/` to GitHub Pages. See [deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml).

The sample portrait is a photograph of Buster Keaton from the Library of Congress. See [photo credits](assets/credits.txt).
