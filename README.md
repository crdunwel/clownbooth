# Clown Booth

Upload a portrait and pick a clown look. The booth estimates placement and feature sizes on your device, follows head tilt, and adjusts the paint for partial side turns. Tap a dot to resize that feature or drag it into place. Choose Done to use the same fit across all six looks and download a framed PNG. Group shots favor the largest detected face. If the booth misses, you can place four points by hand.

[Open Clown Booth](https://clownbooth.com/)

## Build

Use Node.js 22 or later and npm. Run these commands from the repository directory.

```sh
npm ci
npm run build
```

The build creates two editions.

- `dist/` contains the static website. It includes the first-paint preview, separately cached sample portrait, and content-versioned JavaScript, CSS, and illustrations. Serve it with `python3 -m http.server 8000 --directory dist` and open [localhost:8000](http://localhost:8000).
- `offline/clown-booth.html` is the portable editor. Open it directly from disk to use the sample, edit a local photo, and export a framed PNG without an internet connection.

The build uses esbuild for minification. The website loads its bundled BlazeFace detector on the first photo upload. It runs entirely in the browser, including in the offline edition. The model and runtime ship with their [third-party notices](assets/detector/THIRD-PARTY.txt). To develop against the source, serve the repository with `python3 -m http.server 8000`.

## Deploy

Each push to `main` builds both editions. GitHub Pages publishes `dist/`. The same workflow makes the portable HTML available as the `clown-booth-offline` artifact. [Deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml)

The sample portrait shows Buster Keaton in a photograph from the Library of Congress. [Photo credits](assets/credits.txt)
