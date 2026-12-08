# Clown Booth

Upload a portrait, choose a clown look, and drag either eye, the nose, or the mouth to fine-tune it. The booth fits a 478-point face mesh to the photo. Moving the four controls reshapes the surrounding paint. If a face cannot be measured, the booth uses the same four controls to fit a neutral mesh.

In group photos, each detected face starts with its own look. Tap a face to edit its style, fit, and intensity. Choose **Save image** on mobile or **Download image** on desktop for a framed PNG, a transparent PNG sticker, or a looping GIF. **Live booth** applies makeup through the camera and takes three photos for a strip using a wink or the shutter button. All photo and video processing runs on your device.

For an uploaded GIF, choose a look and fit the makeup on the first frame. The booth carries the fit through the animation, adds the print border, and keeps the frame delays and loop count. **Download GIF** (or **Save GIF** on mobile) saves the animated preview. Larger GIFs are scaled to a 640-pixel working edge before framing.

Videos up to 15 seconds use the same placement controls and export as silent, looping GIFs. Choose an MP4, MOV, or WebM encoded in a format your browser can play. The booth samples the clip at up to 12 frames per second and looks for a face beyond the opening frame if needed.

On iPhone and iPad, open the image’s save options and choose **Save Image** when offered. On Android, available photo apps depend on the installed share targets. The mobile preview also supports touching and holding the image or downloading the original file.

[Open Clown Booth](https://clownbooth.com/)

## Build

Use Node.js 22 or later and npm. Run these commands from the repository directory.

```sh
npm ci
npm run build
```

The build creates two editions.

- `dist/` contains the static website. It includes the first-paint preview, separately cached sample portrait, and content-versioned JavaScript, CSS, and illustrations. Serve it with `python3 -m http.server 8000 --directory dist` and open [localhost:8000](http://localhost:8000).
- `offline/clown-booth.html` is the portable editor. Open it directly from disk to use the sample, edit a local photo, and export PNGs and animated GIFs without an internet connection.

The build uses esbuild. It hosts the models and browser engines alongside the app and loads them on demand. The portable HTML embeds the same assets for offline use. On-device camera capture requires camera permission and a browser context that allows camera access, such as HTTPS or localhost. To develop against the source, serve the repository with `python3 -m http.server 8000`.

See the bundled notices under `assets/vision/` (face mesh and shared MediaPipe runtime), `assets/effects/` (segmentation, depth, and GIF encoding), and `assets/detector/` (lightweight placement fallback).

## Deploy

Each push to `main` builds both editions. GitHub Pages publishes `dist/`. The same workflow makes the portable HTML available as the `clown-booth-offline` artifact. [Deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml)

The sample portrait shows Buster Keaton in a photograph from the Library of Congress. [Photo credits](assets/credits.txt)
