"""Build the optional 48px, right-facing still-profile detector. See README.md."""
import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn
from torch.nn.functional import binary_cross_entropy_with_logits as bce

cv2.setNumThreads(1)
torch.set_num_threads(4)
torch.manual_seed(20261213)
rng = np.random.default_rng(20261213)
manifest, source, output = map(Path, sys.argv[1:])
data = json.loads(manifest.read_text())
for item in data['images']:
    assert hashlib.sha256((source / (item['id'] + '.jpg')).read_bytes()).hexdigest() == item['sha']


def load_crop(row):
    size = row['s']
    transform = (size / 160, 0, row['x'] - size/2, 0, size / 160, row['y'] - size/2)
    with Image.open(source / (row['id'] + '.jpg')) as im:
        im = im.convert('L').transform((160, 160), Image.Transform.AFFINE, transform, Image.Resampling.BILINEAR)
    return np.array(ImageOps.mirror(im) if row['flip'] else im)


# Coordinates are in crop percentages. Missing points have no regression loss.
rows = sorted(data['crops'], key=lambda row: 'pts' not in row)
positive = [r for r in rows if 'pts' in r]
points = np.array([[pt or [0,0] for pt in r['pts']] for r in positive], np.float32) / 100
prior = np.array([[.58,.37],[.76,.55],[.63,.68],[.18,.39],[.59,.86]], np.float32)
images = list(map(load_crop, rows))
print(len(positive), 'profiles in', len(rows), 'crops', flush=True)


def batch():
    # Profile, opposite orientation, frontal or background.
    idx = np.r_[rng.integers(len(positive), size=40), rng.integers(len(positive), len(rows), size=24)]
    chips = np.empty((64, 48, 48), dtype=np.float32)
    labels = np.zeros((64, 16), dtype=np.float32)
    labels[:32, 0] = 1
    noise = rng.normal(size=(64,48,48)).astype(np.float32)
    for i, (j, params) in enumerate(zip(idx, rng.random((64,10)))):
        angle, scale, x, y, blur, flip, occlude, u, v, value = params
        mat = cv2.getRotationMatrix2D((.5,.5), (angle-.5)*42, .78 + scale*.45)
        mat[:,2] += [(x-.5)*.18, (y-.5)*.18]
        if i >= 32 and (i < 40 or flip > .5):
            mat[0] *= -1
            mat[0,2] += 1
        # Gaussian blur before sampling simulates browser downsampling.
        src = images[j]
        if blur > .20:
            src = cv2.GaussianBlur(src, (9,9), .7 + blur*1.65)
        m = mat.copy()
        m[:,:2] *= 48/160
        m[:,2] = m[:,2]*48 + m[:,:2].sum(axis=1)/2 - .5
        chips[i] = cv2.warpAffine(src, m, (48,48), borderMode=cv2.BORDER_REPLICATE if flip>.25 else cv2.BORDER_CONSTANT)
        if i >= 32:
            continue
        pts = points[j] @ mat[:,:2].T + mat[:,2]
        visible = (points[j][:,0]>0) & (pts.min(axis=1)>.01) & (pts.max(axis=1)<.99)
        if occlude < .24:
            cx, cy = int(40*u), int(40*v)
            chips[i,cy:cy+10,cx:cx+14] = value*255
            visible &= ~((np.abs(pts*48 - [cx+7,cy+5]) < [7,5]).all(axis=1))
        labels[i,1:6] = visible
        labels[i,6:] = ((pts-prior)/.16).flatten()
    chips += noise * rng.uniform(0,6)
    chips -= chips.mean(axis=(1,2), keepdims=True)
    chips /= chips.std(axis=(1,2), keepdims=True).clip(min=20)
    return torch.from_numpy(chips[:,None]), torch.from_numpy(labels)


layers = []
for a,b in [(1,12), (12,20), (20,32), (32,48)]:
    layers += [nn.Conv2d(a,b,3,stride=2,padding=1,bias=False), nn.BatchNorm2d(b), nn.ReLU()]
model = nn.Sequential(*layers, nn.Flatten(), nn.Linear(432,80), nn.ReLU(), nn.Dropout(.15), nn.Linear(80,16))
optimizer = torch.optim.AdamW(model.parameters(), lr=.002)
steps = 1550
scheduler = torch.optim.lr_scheduler.OneCycleLR(optimizer, .003, total_steps=steps, pct_start=.08)
for step in range(steps):
    x, target = batch()
    result = model(x)
    cls = bce(result[:,0], target[:,0])
    mask = target[:32,1:6]
    vis = bce(result[:32,1:6], mask)
    diff = (result[:32,6:] - target[:32,6:]).reshape(32,5,2)
    weight = mask * torch.tensor([1.5,1.5,1.5,.5,.6])
    location = (torch.sqrt((diff**2).sum(2)+.01)*weight).sum()/weight.sum()
    loss = cls + .28*vis + 2.1*location
    optimizer.zero_grad()
    loss.backward()
    optimizer.step()
    scheduler.step()
    if step % 150 == 0:
        print(step, *(round(e.item(),4) for e in [cls,vis,location]), flush=True)

model.eval()
layers = [torch.nn.utils.fusion.fuse_conv_bn_eval(model[i],model[i+1]) for i in range(0,12,3)]
layers += [model[13],model[16]]
with output.open('wb') as out:
    for layer in layers:
        for tensor in [layer.weight,layer.bias]:
            out.write(tensor.detach().numpy().astype('<f4').tobytes())
probe = torch.arange(2304).reshape(1,1,48,48)%71 / 20 - 1.75
print('Test vector',model(probe).detach().tolist())
