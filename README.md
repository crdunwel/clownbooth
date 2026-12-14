# Clown Booth

Upload a portrait, choose a clown look, and drag either eye, the nose, or the mouth to fine-tune it. The booth fits a 478-point face mesh to the photo. Moving the four controls reshapes the surrounding paint. On a side profile, the booth paints the visible features. If the crop only shows one eye, it can fit that eye and nearby cheek while leaving the hidden features clear. If a face cannot be measured, the booth uses the same four controls to fit a neutral mesh.

In **Adjust placement**, right-click or touch and hold a dot to resize, rotate, skew, or hide its paint. **Tools** opens the same feature controls. To restore a hidden part, select it in Tools and choose **Show**. When placing points by hand, choose **Not visible** to skip a feature.

In still photos, the booth can automatically fit up to 24 people. Each detected face starts with its own look. Tap a face to edit its style, fit, and intensity. Use **More preview actions**, or right-click or touch and hold the preview, to switch group mode, add a face, or return to the sample. Choose **Save image** on mobile or **Download image** on desktop for a framed PNG or a transparent PNG sticker. **Live booth** applies makeup through the camera and takes three photos for a strip using a wink or the shutter button. All photo and video processing runs on your device.

For GIFs and short videos, the booth samples the clip for a placement frame and prefers one where you can edit several faces together. As the clip plays, it looks for faces entering the shot, refits the paint after cuts and zooms, and skips frames without a recognizable face. When a face enters or leaves at the side of the frame, the booth can use a clearer view of the same eye to keep its paint on the visible part of the eyelid. A close-up with too little detail to identify the wearer can keep the preceding solo look. Switch to single-person mode to follow just the selected face. GIF exports include the print border and keep the frame delays and loop count. **Download GIF** (or **Save GIF** on mobile) saves the animated preview. Larger GIFs are scaled to a 640-pixel working edge before framing.

GIFs and videos can run up to 20 seconds per play. Upload an MP4, MOV, or WebM that your browser can play. The makeup follows the face, even if it appears after the opening frame. Choose **Download video** or **Save video**, then **MP4 video** to keep the original sound, or **Animated GIF** for a silent loop. MP4 exports run at up to 24 frames per second and GIFs at up to 12. MP4 export requires a supported browser video encoder.

For a GIF or video, open **Faces in this clip** and tap a thumbnail to jump to that person. Choose their makeup and intensity, then tap **Done** to save it across their tracked appearances. In **Adjust placement**, scrub the filmstrip to a moment, then tap a face to move its four points or use **Tools → Add face** to mark someone the booth missed. Moving a point or resizing a feature pins the fit at that moment. The correction carries to similar views of the same face earlier and later in the clip. Add another pin wherever the fit needs to change. Tap a diamond to revisit an exact edit. Hiding a feature also carries to similar views.

If the booth mistakes something for a face, select it and choose **Adjust placement → Tools → Remove face**, then **Done**. On a clip, scrub to a moment where the unwanted face appears and select it there. Removal follows that detection through the clip. **Restore face** brings back the last face you removed, with its edits.

On iPhone and iPad, open the image’s save options and choose **Save Image** or **Save Video** when offered. On Android, available photo apps depend on the installed share targets. The mobile preview also supports touching and holding the image or downloading the original file.

[Open Clown Booth](https://clownbooth.com/)

**Still photos.** For small or turned faces, the booth can check overlapping crops, both profile directions and sideways or upside-down views. If a side profile is still missing, a small on-device model checks the visible eye, nose and mouth. The original photo stays in place. Uncertain features can start hidden. Select the nose or mouth in **Tools** and choose **Show** to put it back. [How the additional search works](detector/README.md#optional-side-profile-search-for-still-photos)

**Covered faces.** A still photo with a possible obstruction can trigger a local check for hair, hands, and a neighboring face. When a feature is covered, the booth can clip the paint or start the feature hidden. Try **Adjust placement → Tools** to show it again. The check prioritizes up to two faces, and can miss thin strands or mistake a tight overlap for one person. It does not run on GIF or video frames.

**Illustrations.** A separate still-image check pairs large ink-outlined eyes with a colored mouth on cool-colored characters. A single visible eye and an asymmetric cheek can identify a profile. The nose position is estimated. **Add face** and the usual four controls remain available.

**YuNet trial.** Open the same photo or clip in the [YuNet trial](https://clownbooth.com/?yunet=1) to compare the fit. When the booth finds no face, it can load a small on-device detector and retry the mesh around a suggested region. If a basic fit found both eyes almost on top of each other, the detector can also confirm the head turn and fade paint on the far eye. On a steep profile it can paint just the visible eye if the image supports it. You can still adjust the four points. [Evaluation](tests/pose-evaluation.md#compact-yunet-trial)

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

See the bundled notices under `assets/vision/` (face mesh, profile and surface models, pose landmarks, and shared MediaPipe runtime), `assets/effects/` (segmentation, depth, GIF encoding, and MP4 export), and `assets/detector/` (lightweight placement fallback).

The body-art experiment remains in the source. Set `data-body-art="on"` on the body in `index.html` and rebuild to enable its controls and bundle its pose model.

## Deploy

Each push to `main` builds both editions. GitHub Pages publishes `dist/`. The same workflow makes the portable HTML available as the `clown-booth-offline` artifact. [Deployment runs](https://github.com/crdunwel/clownbooth/actions/workflows/pages.yml)

The sample portrait shows Buster Keaton in a photograph from the Library of Congress. [Photo credits](assets/credits.txt)
