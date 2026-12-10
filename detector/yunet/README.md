# Rebuilding the YuNet fallback

The checked-in detector runs the March 2023 OpenCV Zoo YuNet face model in a Web Worker. This directory contains its build-time tools. A normal Clown Booth build uses the generated files in `assets/yunet/`.

## Reproduce the model

From this directory, use Node.js 22 and npm. Download the [original ONNX weights](https://media.githubusercontent.com/media/opencv/opencv_zoo/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx) and pass their local path to the converter.

```sh
npm ci
npm run build -- /path/to/face_detection_yunet_2023mar.onnx
```

The converter verifies the source SHA-256 digest before compiling. These are the reproducible SHA-256 digests under Node 22.15.1 with the checked-in lockfile.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| Original ONNX | 232,589 | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| weights.bin | 60,012 | `9bdfdc34a83303f99ca3300deb2029fa4303c8a149bbe36bcea6e9b69ab69112` |
| model.wasm | 3,362 | `f4c53625bb9376d56db8574321cbb315c71997ab049346c19a2969120e7f4969` |

## Representation

The converter packs convolution weights as symmetric 8-bit values with one scale per output channel. Scales and biases use 16-bit floats. At startup the worker expands the weights once for float32 arithmetic. The converter also compiles the fixed graph into WebAssembly SIMD kernels and assigns reusable activation buffers. The 640 × 640 letterboxed input fits the same coordinate transform as the reference model.

Each proposal contains a box, confidence, both eye centers, the nose, and both mouth corners in source pixels. The decoder applies a confidence threshold of 0.90 and overlap suppression at IoU 0.30. The app decides whether to turn a proposal into paint placement.

The upstream MIT terms accompany the generated assets in [LICENSE.txt](../../assets/yunet/LICENSE.txt).
