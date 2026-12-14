# Clown Booth face landmarks

The editor loads `assets/detector/landmarks.js` when fitting an uploaded image. The checked-in script includes TensorFlow’s BlazeFace model and its TensorFlow.js CPU runtime. Inference processes local image pixels and needs no network requests, WebGL, or camera access.

After loading the script, call `await window.ClownLandmarks.detect(canvas)`. A detection contains the viewer’s left and right eye centers, nose tip, and mouth center in source-image pixels under `anchors`, plus the detector’s `confidence` score. A result of `null` means no sufficiently confident, geometrically plausible face was found.

The model receives 128 × 128 image samples with preserved proportions. The initial pass covers the whole picture. If it misses, the detector tries up to four overlapping regions, yielding between passes. It chooses the largest credible face, with confidence and proximity to the image center contributing to close size comparisons. A smaller detection gets one additional face-centered pass to refine its landmarks. The confidence score describes face detection; it does not measure how close each point is to a pixel a person would choose. Tiny or obscured faces, strong profiles, and extreme rotations can need manual placement.

## Regenerate the vendor bundle

The regular website build consumes the checked-in bundle and notices directly. To regenerate them, use Node.js 22 or later, npm, curl, and tar. Run the following commands from this directory. The build script verifies SHA-256 hashes for the graph and weights before packaging them.

```sh
npm ci
model_dir=$(mktemp -d)
curl --fail --location 'https://www.kaggle.com/api/v1/models/tensorflow/blazeface/tfJs/default/1/download' --output "$model_dir/blazeface.tgz"
tar -xzf "$model_dir/blazeface.tgz" -C "$model_dir" model.json group1-shard1of1.bin
npm run build -- "$model_dir"
```

The versioned [TensorFlow model card](https://www.kaggle.com/models/tensorflow/blazeface/tfJs/default/1) lists the model weights under Apache 2.0. Versions of the runtime and model adapter are pinned in the adjacent lockfile. The generator produces `assets/detector/landmarks.js` and `assets/detector/THIRD-PARTY.txt`, including model attribution, complete license texts, and retained upstream notices.

## Optional side-profile search for still photos

The app uses [David Bradley's profile classifier from OpenCV 4.12.0](https://github.com/opencv/opencv/blob/4.12.0/data/haarcascades/haarcascade_profileface.xml). The [bundled Intel notice](../assets/vision/PROFILE-LICENSE.txt) accompanies the packed model in both builds. To reproduce the coefficients, run these commands from this directory.

```sh
curl --fail --location https://raw.githubusercontent.com/opencv/opencv/4.12.0/data/haarcascades/haarcascade_profileface.xml --output /tmp/clownbooth-profile.xml
python3 pack-profile.py /tmp/clownbooth-profile.xml
```

The packer checks the source hash, converts decision thresholds and leaf values to little-endian float32, and stores the rectangle features as signed bytes. The 70,651-byte output runs with the accompanying JavaScript module. It needs no additional inference runtime.

The website loads the pair on demand for unresolved photos or when detected faces are small enough to leave room for other people. It checks the image at multiple scales in both directions. A proposal requires repeatable measurements from separate face mesh crops. Frontal fits also require a reflected view and visible eye contrast. Feature scores describe agreement between measurements, not probabilities. A recovered profile can retain the visible eye while withholding an unstable nose or mouth. The time limit and crop budget can stop a search early on a slow device. Missing assets leave the earlier detections and manual placement available.

The group search uses up to four overlapping YuNet tiles. The still-photo pipeline shares the full-image results across passes. The initial detector and verification continue to see only hits at 0.90 or above. A secondary search can test proposals down to 0.81 against the 478-point mesh. To propose a group from an empty image, the initial tile pass requires two distinct confirmed fits.

A further pass checks unmatched proposals at multiple scales. Each needs two consistent mesh measurements plus support from several tiles or another YuNet scan at a wider scale. An isolated profile can keep its visible eye while the mouth stays hidden. Reflected fits that would establish an otherwise unsupported group must survive a centered crop. The same check applies to a lone reflection in a region with clipped highlights. The automatic still limit is 24, with the original eight and following four mesh results kept in their own ordering batches. Extra crowd members require a centered fit or independent detector support.

For unresolved photos and groups with small subjects, the app also tests 90°, −90° and 180° orientations. Rotated proposals need two consistent landmark crops. The app maps the full mesh back into the original photo and checks for duplicate wearers. These extra passes reuse the bundled models and have per-pass time and crop limits. Detection can stop early under load. Camera, GIF and video scans retain their existing per-view limit of eight.

## Fitting a previously missed profile

The last still-photo pass reuses the existing full-frame YuNet scan. Only this pass can see proposals down to 0.70. A narrow eye span and a sideways nose offset must agree on a separate wearer. Crops from group tiles can cut off the chin or nose, so they cannot trigger this pass. Earlier fits keep their order, coordinates and visibility. The probe, camera and animation paths skip this step.

The website requests two small weight files only when a candidate survives those checks. Both use the same JavaScript implementation in [profile-points.mjs](../assets/vision/profile-points.mjs), with 48 × 48 grayscale inputs and no separate runtime.

- The 231,600-byte model evaluates three crop sizes in a common right-facing orientation. It estimates profile support and the positions and visibility of the near eye, nose tip, lip seam, ear and chin. The ear and chin constrain orientation and never become extra controls.
- The 89,516-byte model predicts three 12 × 12 heatmaps. The app compares the local peaks in three new framings with the first estimates. A weak eye, contradictory geometry or two unsupported lower features cause the app to skip the proposal. An uncertain nose or mouth stays individually hidden. The projected far eye orients the four-point editor and receives no paint.

At most eight proposals get these checks. The pass has a 900 ms time budget and yields between proposals. Very dark images, steep downward turns, objects over the lips and glasses can still interfere. The scores measure agreement and local support. They are uncalibrated.

### Training and attribution

[Training records](profile-training.json) list the original photographer, source link, provider license, download URL and SHA-256 of each of the 1,284 [Open Images validation](https://storage.googleapis.com/openimages/web/download_v7.html) photos used for the two models. Image licenses are listed by Open Images as [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). Original box annotations are by Google LLC under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Training uses resampled grayscale crops, reflections, geometric and photometric augmentation, and 159 manually marked side views from 141 photos. Additional face and background crops supply negatives. The model contains learned coefficients. No training photos, paths or training metadata are shipped to the website.

Each crop records its center and side length in source pixels. Apply the horizontal flip after cropping. The optional five positions are percentages of that oriented square, ordered eye, nose, mouth, ear, chin. A null point is unavailable. The first model learns profile support, visibility and offsets. The second uses only positive crops and learns a local response for each paintable feature. Both training scripts fold batch normalization into convolution weights and write little-endian float32 coefficients, then print a numerical reference probe.

For a local rebuild, place the original photos under a directory named by `SOURCE` as `<id>.jpg`. Use the recorded URLs and keep the attribution file with the photos. Run from the repository root in a Python environment with PyTorch, NumPy, Pillow and OpenCV. The reference run used CPU training on Apple silicon, Python 3.12, torch 2.15.0, NumPy 2.5.5, Pillow 13.0.0 and OpenCV 5.1.0. Different libraries can produce different weights. When retraining, update the matching numerical reference tests and evaluate against untouched images.

```sh
python3 detector/train-profile-points.py detector/profile-training.json "$SOURCE" /tmp/profile-points.bin
python3 detector/train-profile-local.py detector/profile-training.json "$SOURCE" /tmp/profile-local.bin
node --test tests/profile-points.test.cjs tests/yunet-fit.test.cjs
```

## Still-photo occlusion model

The optional segmentation pass uses the shared MediaPipe CPU runtime. The web build requests the 3,027,325-byte weights only when a still has likely interference around its landmarks. The offline HTML embeds these weights. No user image needs to leave the browser. The adapter expands the weights to 16,371,837 bytes in memory, then caches the segmenter. A failed download or unsupported runtime leaves the usual fit available.

The input is a crop around each selected face. The mask classifies surfaces, and cannot distinguish people in the same class. The renderer compares neighboring face outlines separately and masks the selected wearer's pigment in source coordinates. Detector coordinates remain editable. Some obstructions can still be missed, especially if the first fit spans two people.

To reproduce the packed asset with Python 3.12 and NumPy 2.3.5, download the original Selfie Multiclass v1 weights from the URL in [the model notices](../assets/vision/THIRD-PARTY.txt) and run from the project root.

```sh
python3 detector/pack-surface.py selfie_multiclass_256x256.tflite assets/vision/surface.bin
node --test tests/surface.test.cjs tests/comic-stills.test.cjs
```

The packer checks both source and output hashes. The unit tests also check the browser decoder's expanded bytes, semantic mask logic and both orientations of a one-eyed drawing.
