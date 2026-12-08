# Clown Booth

Turn a portrait into a clown in your browser. Upload a photo and the booth looks for the eyes, nose, and mouth. Choose a look to review the suggested placement. Drag any point, zoom in, or rotate the makeup. In group shots, the booth favors the largest face it finds. If it misses, a four-tap guide lets you place the makeup yourself. You can switch looks with the same placement and download the framed print as a PNG. Uploaded photos stay on your device.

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
