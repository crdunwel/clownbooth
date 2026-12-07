# Clown Booth

Turn a portrait into a clown in your browser. Choose a look to open the placement guide. Zoom in to mark the eyes, nose, and mouth, then drag the points or rotate the makeup. You can switch looks with the same placement and download the framed print as a PNG. Uploaded photos stay on your device.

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

The build uses esbuild for minification. The browser runs the editor without package dependencies, a backend, or an AI service. To develop against the source, serve the repository with `python3 -m http.server 8000`.

## Deploy

Each push to `main` builds both editions. GitHub Pages publishes `dist/`. The same workflow makes the portable HTML available as the `clown-booth-offline` artifact. [Deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml)

The sample portrait shows Buster Keaton in a photograph from the Library of Congress. [Photo credits](assets/credits.txt)
