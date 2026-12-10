# Face placement on held-out head poses

We ran the same still-image entry point as the editor in Chromium on the second session of the Pointing’04 Head Pose Image Database. We selected all 15 participants, level heads, and nine labeled horizontal angles before looking at the results. No benchmark portraits ship with the website. [Gourier, Hall and Crowley dataset](http://crowley-coutaz.fr/Head%20Pose%20Image%20Database.html)

A localization counts when the mean of the four proposed anchors falls inside the dataset's labeled face rectangle. The stricter column also requires that the editor return exactly one face. The dataset provides box and pose labels, so these counts measure localization. The eye spot check below addresses placement separately.

| Absolute labeled pan | Portraits | Face localized | Exactly one, localized | YuNet alone, localized |
| --- | ---: | ---: | ---: | ---: |
| 0° | 15 | 15 | 15 | 15 |
| 30° | 30 | 30 | 30 | 30 |
| 60° | 30 | 30 | 29 | 29 |
| 75° | 30 | 29 | 28 | 27 |
| 90° | 30 | 24 | 21 | 26 |

The earlier release localized 23/30 level-head full profiles. The added mirrored pass brought that to 24/30. We also held back 60 more portraits from the same 15 people, this time combining ±75° or ±90° yaw with 15° of up or down pitch. The previous release localized 51/60. The new release localized 54/60.

For a visible-eye spot check we alternated left and right full profiles by participant. We marked the nearer eye on the source images before viewing the predictions. One eye was too obscured to label. Of the 14 scorable portraits, 9 had a painted eye within 12% of the annotated face width of the reference click, 2 landed farther away and 3 yielded no face. A single reviewer's clicks give an approximate measure of placement.

We also ran the March 2023 YuNet model with ONNX Runtime Web 1.20.1 in Chromium. Inputs used BGR channels, the longer dimension scaled to 640 and black padding. The score threshold was 0.90 and NMS IoU threshold was 0.30. YuNet recovered five of the seven full profiles missed by the original release and missed two that the original release located. Its WebAssembly runtime added about 11 MiB before compression. This release uses the mirrored pass, which reuses the existing runtime. The app already runs MediaPipe's 478-point face landmarker and the sparse BlazeFace model locally. [YuNet model](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) · [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) · [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js)

## Repeating the evaluation

Build the offline edition with `npm run build`, provide a local installation of Playwright with Chromium and extract the original dataset. Set `PLAYWRIGHT_MODULE` to the Playwright package directory if it is installed separately. The runner prints one CSV row per image.

```sh
node tests/evaluate-poses.cjs /path/to/extracted-dataset > poses.csv
node tests/evaluate-poses.cjs /path/to/extracted-dataset --tilted > tilted.csv
```

The source archive used for this run had SHA-256 `5629cb428f38c65ba0220f480ea53ba859f56fbfc5a34e7396a981f0485ed209`.

## Illustrated faces and animation

The supplied development GIF has 185 frames. The new fit traces the exposed lips on 55 of 55 rear-view frames, left all 28 phone-only frames clear, and preserved pupils throughout a 29-frame eye close-up. Those numbers describe this GIF. Separate regression fixtures cover independent drawn faces, mirrored and rolled muzzle silhouettes, occluding straws, and ear, button and chart negatives. Those fixtures cannot establish accuracy for every drawing style. On nine other illustrations the pipeline still missed two and produced misplaced proposals on two.

## Compact YuNet trial

The [trial editor](https://clownbooth.com/?yunet=1) tries YuNet when the existing face, profile, and drawing fitters return no faces. It uses the proposed box to try the 478-point mesh again. When the mesh is inconclusive on a steep profile, an eye needs local image contrast before it receives paint. The original trial only considered frames where all fitters missed. The current trial can also check an existing sparse fit when both eye marks nearly overlap and the nose projects sideways. It tapers the far eye when an independent, unambiguous YuNet fit agrees. Measured illustration contours and full mesh fits bypass this check.

The four lazily fetched files total 67,375 bytes (65.8 KiB) as built, including the worker, loader, WebAssembly and weights. Compressing each file locally gave 58.1 KiB with gzip level 9 and 57.3 KiB with Brotli quality 6. The shared studio JavaScript grew by 1.4 KiB gzipped. The earlier general ONNX runtime's WebAssembly file alone measured 10.73 MiB raw, 2.84 MiB gzipped and 2.14 MiB with Brotli. These are transfer-size estimates. The offline HTML embeds its assets.

We compared the 60,012-byte symmetric 8-bit weights to the original YuNet in Chromium on the 135 level-head portraits above. The two versions had the same detection count on every portrait. Across the 635 proposed landmarks, the 95th percentile displacement was 1.2 source pixels and the largest was 12.8 pixels. Using 7-bit weights saved 6.5 KiB but moved an anchor almost eight pixels on a previously missed profile. [Model and build details](../detector/yunet/README.md)

The editor comparison uses the normal upload control in Chromium. A localized face has its four-point center inside the annotated face rectangle. The 60 compound-angle images are from the same people as the level-head set, with a new set of views.

| Chromium photo uploads | Ordinary editor | With YuNet |
| --- | ---: | ---: |
| Level-head portraits localized | 128/135 | 132/135 |
| Steep yaw with 30° up or down pitch, localized | 50/60 | 54/60 |
| Near eye within 12% of face width on scorable compound full profiles | 18/24 | 19/24 |

All four newly recovered level-head profiles had the painted eye's anchor within 12% of face width of a manual eye annotation. We marked the near eye before running the trial. Of the 30 compound full profiles, six had no reliable eye label. All 179 previously detected portraits produced the same rendered pixels. Of 11 no-face controls uploaded as independent stills, both versions marked the same five illustrated phone close-ups. The full animated phone sequence stayed clear in both versions. On a separate WebKit spot check, the trial recovered three profiles and both versions suggested two overlapping faces on a fourth.

On a constructed 2.7-second sequence containing moving profiles and cuts to blank frames, we compared the painted output frame by frame. GIF coverage rose from 13/18 to 18/18 face frames. The visible eye was within 12% of the face width on 17/18 trial frames, up from 13/18. Both versions kept all nine blank frames clear. In MP4 export, coverage rose from 22/43 to 43/43 face frames. One blank frame had stray paint in the original export and none in the trial. The exported H.264 video and AAC audio both ran 2.7 seconds. Repeated frames of the same two subjects measure continuity on this clip.

We also exported the supplied 185-frame illustrated GIF with the same styles in both editors, forcing Classic on the three frames around the reported smile. The two decoded GIFs had identical pixels on all 185 frames, including the mouth. Frame delays and loop count matched. YuNet provides no lip correction where the illustration fitter already found a face.

For the follow-up visibility check, we uploaded the same 208 inputs in Chromium and compared against the original YuNet trial. The far-eye opacity changed on three steep profiles. All four guides on those faces stayed at the same coordinates and the other 205 canvases were pixel-identical. The 185-frame cartoon GIF also remained identical when exported without manual edits.

To compare locally, run the pose evaluator once with each command below and repeat with the optional `--yunet` flag.

```sh
node tests/evaluate-poses.cjs /path/to/extracted-dataset
node tests/evaluate-poses.cjs /path/to/extracted-dataset --compound
```

## Review every frame of an animated GIF

Build the offline edition, then pass the original GIF and a fresh output directory to the review runner. It uploads the file in offline Chromium, lets the default makeup finish, and clicks **Download GIF**. Supply a local Playwright installation as for the pose evaluator.

```sh
npm run build
node tests/evaluate-gif.cjs /path/to/original-cartoon.gif /tmp/clownbooth-cartoon-review
```

`painted.gif` is the downloaded animation. Each numbered JPEG pairs the source with the painted image at the same frame and scale. Captions use one-based frame numbers and elapsed seconds. `frames.json` uses zero-based indices and records the time, delay, and list of paint calls for every frame. Each call includes the look, the four anchors in working-image pixels, feature opacities, and whether the painter received measured eye or lip contours. A paint call records a proposed face. Inspect the pictures to judge whether the marks reached the intended features.

Run the same command into a second directory after a tracking change. The JSON includes SHA-256 hashes for the input, offline build, and downloaded result so two reviews can be compared. Keep the source media and review outputs outside the repository.

Check the reviewed scene labels for the original 185-frame cartoon with the following command.

```sh
node tests/check-cartoon-gif.cjs /tmp/clownbooth-cartoon-review/frames.json
```

The checker verifies the source hash and the decoded export length. It expects one painted portrait on frames 1–8, a single eye on the entering character on 18–24, two separated faces on 26–29, the right character’s measured lip contour across the crop on 34–39, eyes alone on 74–102, an unpainted ticker cutaway on 103–130, and a painted mouth alone on 131–185. It compares the entering eye on frames 19–24 with pupil centers read from the original. On 18, the center is just beyond the right edge and only part of the eyelid is in view. It checks each character’s look throughout the clip and visible anchors against the image bounds, allowing the exiting character’s far-left eye to leave the image. Use the sheets to inspect the beginning and end of each track, the mouth contour, and the appearance of the exported paint. The right character’s Pierrot brow is subtle. Compare the area just above its pupil to confirm that the encoded frames actually contain paint. These labels are local evaluation data.

On frames 31–38, the first character’s last eye stays partly visible at the left edge. We aligned the unpainted eye crops to frame 30 to estimate its center, including on frames where the center falls outside the picture. The camera briefly moves back toward her on 33 and 38. The checker requires the remaining eye within eight source pixels of its estimated center on each of the eight frames, with her other three features hidden. The runner also counts teal Classic paint pixels in the decoded eye crop. They must appear on every frame from 31 through 38 and disappear on 39. Frames 39–42 must contain only the second character.

The cartoon check also covers the opening face, the nose entering on frames 27 and 29, the second character’s zoom, and the eye close-up. We measured displacement from high-contrast patches in adjacent unpainted frames at the original resolution. A painted feature must move within four pixels of the measured displacement on each labeled pair. Frames 144–146 sample the same upper-lip interior in the decoded export to catch a shift from plum to brown during GIF quantization. The browser runner compares every displayed frame’s duration and the animation’s loop count with the original GIF.

### Photographic head turn

The 31-frame, 220×257 head-turn fixture has one person throughout. Use the original, unpainted GIF. The checker verifies the source hash. Run these commands for the default upload, then repeat with `single` or `group` as the review runner’s final argument and a fresh output directory.

```sh
node tests/evaluate-gif.cjs /path/to/original-profile.gif /tmp/clownbooth-profile-review
node tests/check-profile-gif.cjs /tmp/clownbooth-profile-review/frames.json
```

The near pupil was marked in each source frame. The checker requires one wearer and visible Classic eye paint near that pupil in the decoded download. On frames 14–21 it also checks that the far eye is hidden. Later frames with ambiguous far-eye visibility are scored on the near eye only.
