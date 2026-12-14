"""Pack the pinned MediaPipe Selfie Multiclass model for assets/vision/surface.mjs.

Run with Python 3.12 and NumPy 2.3.5. The upstream URL and notices are in
assets/vision/THIRD-PARTY.txt. This is an offline build tool only.
"""

import argparse
import hashlib
from pathlib import Path
import struct

import numpy as np


SOURCE_SHA256 = 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0'
PACKED_SHA256 = '635d5fcd95acef6649deeca943f7f553e1429337e145302872a38fc73694c22d'
BITS = 5
LEVELS = 1 << BITS
BLOCK = 64
BLOCK_BYTES = 4 * BLOCK


def weight_ranges(data):
    """Read the TFLite model's FLOAT32 tensor ranges from its FlatBuffer."""
    def u16(pos):
        return struct.unpack_from('<H', data, pos)[0]

    def u32(pos):
        return struct.unpack_from('<I', data, pos)[0]

    def field(table, index):
        # Vtables can be shared, so this displacement is signed.
        vtable = table - struct.unpack_from('<i', data, table)[0]
        slot = 4 + index * 2
        delta = u16(vtable + slot) if slot + 2 <= u16(vtable) else 0
        return table + delta if delta else None

    def vector(table, index):
        slot = field(table, index)
        if slot is None:
            return 0, 0
        start = slot + u32(slot)
        return start + 4, u32(start)

    def tables(table, index):
        start, count = vector(table, index)
        for pos in range(start, start + 4 * count, 4):
            yield pos + u32(pos)

    model = u32(0)
    buffers = [vector(buffer, 0) for buffer in tables(model, 4)]
    ranges = set()
    for graph in tables(model, 2):
        for tensor in tables(graph, 0):
            kind = field(tensor, 1)
            if kind is not None and data[kind] != 0:  # FLOAT32 is the default.
                continue
            slot = field(tensor, 2)
            if slot is None:
                continue
            start, size = buffers[u32(slot)]
            if size >= 32768 and size % BLOCK_BYTES == 0:
                ranges.add((start, size))
    return sorted(ranges)


def quantize(weights):
    """Fit a shared codebook, then alternate nearest codes and block scales."""
    scales = np.sqrt((weights ** 2).mean(axis=1)).clip(min=1e-7)
    samples = (weights / scales[:, None]).ravel()[::17].astype(np.float64)
    centers = np.linspace(-3, 3, LEVELS)
    for _ in range(65):
        codes = np.searchsorted((centers[:-1] + centers[1:]) / 2, samples)
        totals = np.bincount(codes, weights=samples, minlength=LEVELS)
        counts = np.bincount(codes, minlength=LEVELS)
        np.divide(totals, counts, out=centers, where=counts > 0)

    centers = centers.astype('<f4')
    boundaries = (centers[:-1] + centers[1:]) / 2
    for _ in range(3):
        codes = np.searchsorted(boundaries, weights / scales[:, None]).astype('u1')
        values = centers[codes]
        scales = ((values * weights).sum(axis=1) / (values ** 2).sum(axis=1)).clip(min=1e-7)

    # Each 42-byte block holds a little-endian binary16 scale followed
    # by 64 five-bit indices, least significant bit first.
    bits = (codes[:, :, None] >> np.arange(BITS, dtype='u1')) & 1
    packed = np.packbits(bits.reshape(len(scales), -1), axis=1, bitorder='little')
    blocks = np.hstack((scales.astype('<f2').view('u1').reshape(-1, 2), packed))
    return centers, blocks


def pack(data):
    if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError('Expected the original float32 v1 model listed in THIRD-PARTY.txt')
    ranges = weight_ranges(data)
    weights = np.concatenate([
        np.frombuffer(data, dtype='<f4', offset=start, count=size // 4)
        for start, size in ranges
    ]).reshape(-1, BLOCK)
    centers, blocks = quantize(weights)
    output = bytearray(struct.pack('<4sIII', b'CSM1', len(data), len(ranges), BITS))
    output.extend(centers.tobytes())

    # Preserve all graph data, metadata and smaller tensors verbatim.
    cursor = block = 0
    for start, size in ranges:
        output.extend(struct.pack('<II', start, size))
        output.extend(data[cursor:start])
        count = size // BLOCK_BYTES
        output.extend(blocks[block:block + count].tobytes())
        block += count
        cursor = start + size
    output.extend(data[cursor:])
    if hashlib.sha256(output).hexdigest() != PACKED_SHA256:
        raise ValueError('Packed weights differ from the reference. Check the NumPy version.')
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='original selfie_multiclass_256x256.tflite')
    parser.add_argument('output', type=Path, help='destination for the packed surface.bin')
    args = parser.parse_args()
    try:
        if args.output.exists() and args.output.samefile(args.source):
            parser.error('Specify a different path for the packed weights.')
        output = pack(args.source.read_bytes())
        args.output.write_bytes(output)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f'{PACKED_SHA256}  {args.output} ({len(output):,} bytes)')


if __name__ == '__main__':
    main()
