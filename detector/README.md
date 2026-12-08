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
