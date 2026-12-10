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
