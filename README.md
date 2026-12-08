# Clown Booth

Upload a portrait, choose a clown look, and drag either eye, the nose, or the mouth to fine-tune it. The booth fits a 478-point face mesh to the photo. Moving the four controls reshapes the surrounding paint. If a face cannot be measured, the booth uses the same four controls to fit a neutral mesh.

In group photos, each detected face starts with its own look. Tap a face to edit its style, fit, and intensity. Choose **Save image** on mobile or **Download image** on desktop for a framed PNG, a transparent PNG sticker, or a looping GIF. **Live booth** applies makeup through the camera and takes three photos for a strip using a wink or the shutter button. All photo and video processing runs on your device.

For an uploaded GIF, choose a look and fit the makeup on the first frame. The booth carries the fit through the animation, adds the print border, and keeps the frame delays and loop count. **Download GIF** (or **Save GIF** on mobile) saves the animated preview. Larger GIFs are scaled to a 640-pixel working edge before framing.

Upload an MP4, MOV, or WebM that your browser can play, up to 15 seconds long. The makeup follows the face, even if it appears after the opening frame. Choose **Download video** or **Save video**, then **MP4 video** to keep the original sound, or **Animated GIF** for a silent loop. MP4 exports run at up to 24 frames per second and GIFs at up to 12. MP4 export requires a supported browser video encoder.

Face paint starts on for portraits. When the booth can fit a torso, the **Face paint** and **Body art** checkboxes let you wear either layer or both. Each of the nine looks has a matching body design. If the face is cropped out or turned away and the torso is clear, the booth starts with body art. You can still switch on face paint and place the four points by hand.

On iPhone and iPad, open the image’s save options and choose **Save Image** or **Save Video** when offered. On Android, available photo apps depend on the installed share targets. The mobile preview also supports touching and holding the image or downloading the original file.

[Open Clown Booth](https://clownbooth.com/)

## Build

Use Node.js 22 or later and npm. Run these commands from the repository directory.

```sh
npm ci
npm run build
```

The build creates two editions.

- `dist/` contains the static website. It includes the first-paint preview, separately cached sample portrait, and content-versioned JavaScript, CSS, and illustrations. Serve it with `python3 -m http.server 8000 --directory dist` and open [localhost:8000](http://localhost:8000).
- `offline/clown-booth.html` is the portable editor. Open it directly from disk to use the sample, edit a local photo, and export prints, animated GIFs, and supported MP4 videos without an internet connection.

The build uses esbuild. It hosts the models and browser engines alongside the app and loads them on demand. The portable HTML embeds the same assets for offline use. On-device camera capture requires camera permission and a browser context that allows camera access, such as HTTPS or localhost. To develop against the source, serve the repository with `python3 -m http.server 8000`.

See the bundled notices under `assets/vision/` (face mesh, pose landmarks, and shared MediaPipe runtime), `assets/effects/` (segmentation, depth, GIF encoding, and MP4 export), and `assets/detector/` (lightweight placement fallback).

## Deploy

Each push to `main` builds both editions. GitHub Pages publishes `dist/`. The same workflow makes the portable HTML available as the `clown-booth-offline` artifact. [Deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml)

The sample portrait shows Buster Keaton in a photograph from the Library of Congress. [Photo credits](assets/credits.txt)
