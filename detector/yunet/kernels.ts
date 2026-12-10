// AssemblyScript kernels for the fixed YuNet graph. Activations use pixel-major
// float32 channels padded to four lanes. Static addresses are planned at build.
export function first(input: usize, dst: usize, weight: usize, bias: usize, width: i32): void {
  const outWidth = width / 2;
  for (let y = 0; y < outWidth; y++) {
    for (let x = 0; x < outWidth; x++) {
      let a = v128.load(bias), b = v128.load(bias + 16);
      let c = v128.load(bias + 32), d = v128.load(bias + 48);
      for (let ky = 0; ky < 3; ky++) {
        const iy = 2*y + ky - 1;
        if (iy < 0 || iy >= width) continue;
        for (let kx = 0; kx < 3; kx++) {
          const ix = 2*x + kx - 1;
          if (ix < 0 || ix >= width) continue;
          const rgba = input + 4*(iy*width + ix);
          let kernel = weight + (ky*3+kx)*3*64;
          for (let ch = 0; ch < 3; ch++, kernel += 64) {
            const pixel = f32x4.splat(<f32>load<u8>(rgba + 2-ch));
            a = f32x4.add(a, f32x4.mul(pixel, v128.load(kernel)));
            b = f32x4.add(b, f32x4.mul(pixel, v128.load(kernel+16)));
            c = f32x4.add(c, f32x4.mul(pixel, v128.load(kernel+32)));
            d = f32x4.add(d, f32x4.mul(pixel, v128.load(kernel+48)));
          }
        }
      }
      const ptr = dst + 64*(y*outWidth+x), zero = f32x4.splat(0);
      v128.store(ptr, f32x4.max(a, zero));
      v128.store(ptr+16, f32x4.max(b, zero));
      v128.store(ptr+32, f32x4.max(c, zero));
      v128.store(ptr+48, f32x4.max(d, zero));
    }
  }
}

// Mix channels at each pixel. Sixteen outputs per iteration reuse each scalar
// input across the four SIMD registers in the backbone. Heads may be smaller.
export function pointwise(input: usize, dst: usize, weight: usize, bias: usize,
                          pixels: i32, cin: i32, cout: i32): void {
  for (let p = 0; p < pixels; p++) {
    let oc = 0;
    for (; oc + 16 <= cout; oc += 16) {
      const base = bias + oc*4;
      let a = v128.load(base), b = v128.load(base+16);
      let c = v128.load(base+32), d = v128.load(base+48);
      let k = weight + oc*4;
      for (let ic = 0; ic < cin; ic++, k += cout*4) {
        const v = f32x4.splat(load<f32>(input+ic*4));
        a = f32x4.add(a, f32x4.mul(v,v128.load(k)));
        b = f32x4.add(b, f32x4.mul(v,v128.load(k+16)));
        c = f32x4.add(c, f32x4.mul(v,v128.load(k+32)));
        d = f32x4.add(d, f32x4.mul(v,v128.load(k+48)));
      }
      const q = dst + oc*4;
      v128.store(q,a); v128.store(q+16,b); v128.store(q+32,c); v128.store(q+48,d);
    }
    for (; oc < cout; oc += 4) {
      let a = v128.load(bias + oc*4), k = weight + oc*4;
      for (let ic = 0; ic < cin; ic++, k += cout*4) {
        a = f32x4.add(a, f32x4.mul(f32x4.splat(load<f32>(input+ic*4)),v128.load(k)));
      }
      v128.store(dst+oc*4,a);
    }
    input += cin*4;
    dst += cout*4;
  }
}

export function depthwise(input: usize, dst: usize, weight: usize, bias: usize,
                          width: i32, channels: i32, relu: bool): void {
  const step = channels*4, row = width*step;
  const zero = f32x4.splat(0);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = input + y*row + x*step;
      for (let ch = 0; ch < step; ch += 16) {
        let sum = v128.load(bias+ch);
        for (let ky = -1; ky <= 1; ky++) {
          if (y+ky < 0 || y+ky >= width) continue;
          let k = weight + 3*(ky+1)*step + ch;
          const q = pixel + ky*row + ch;
          if (x > 0) sum = f32x4.add(sum,f32x4.mul(v128.load(q-step),v128.load(k)));
          sum = f32x4.add(sum,f32x4.mul(v128.load(q),v128.load(k+step)));
          if (x+1 < width) sum = f32x4.add(sum,f32x4.mul(v128.load(q+step),v128.load(k+2*step)));
        }
        v128.store(dst+ch,relu ? f32x4.max(sum,zero) : sum);
      }
      dst += step;
    }
  }
}

export function maxpool(input: usize, dst: usize, width: i32, channels: i32): void {
  const step = channels*4, row = width*step;
  for (let y = 0; y < width; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const pixel = input + y*row + x*step;
      for (let ch = 0; ch < step; ch += 16) {
        const q = pixel+ch;
        const a = f32x4.max(v128.load(q),v128.load(q+step));
        const b = f32x4.max(v128.load(q+row),v128.load(q+row+step));
        v128.store(dst+ch,f32x4.max(a,b));
      }
      dst += step;
    }
  }
}

// Combine a lateral feature map with its nearest-neighbor upsampled parent.
export function upsampleAdd(lateral: usize, low: usize, dst: usize, width: i32, channels: i32): void {
  const step = channels*4;
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const q = low + ((y>>1)*(width>>1) + (x>>1))*step;
      for (let ch = 0; ch < step; ch += 16) {
        v128.store(dst+ch,f32x4.add(v128.load(lateral+ch),v128.load(q+ch)));
      }
      dst += step;
      lateral += step;
    }
  }
}
