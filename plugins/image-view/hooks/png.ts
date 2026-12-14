// PNG reading for the half-block thumbnails. A mod has no zlib, so this carries a small
// inflate. Rows are averaged into the thumbnail as they are unfiltered, so a large screenshot
// never sits in memory as full RGBA.

import type { Size } from './fit'

export type Thumb = { width: number; height: number; rgb: Uint8Array }

/** The longest side of a thumbnail, in pixels: more than a tile ever shows. */
const THUMB_SIDE = 96
/** The gray transparent pixels are laid over: the dark of most terminal themes. */
const BACKDROP = 0x1e
/** The most raw scanline bytes decoded (an 8k x 8k RGBA picture). */
const MAX_RAW_BYTES = 256 * 1024 * 1024

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Width and height from a PNG's first 24 bytes (signature and IHDR), or null if not a PNG. */
export function pngSize(head: Uint8Array): Size | null {
  if (head.length < 24 || SIGNATURE.some((byte, i) => head[i] !== byte)) return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

// ---- inflate (RFC 1950 / 1951) ----

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DISTANCE_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
/** The order code length code lengths are sent in. */
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

/** A canonical Huffman code as a table indexed by the next `bits` input bits: (length << 16) | symbol. */
type Code = { table: Uint32Array; bits: number }

function buildCode(lengths: ArrayLike<number>): Code {
  let bits = 1
  const perLength = new Uint16Array(16)
  for (let s = 0; s < lengths.length; s++) {
    perLength[lengths[s]!]!++
    bits = Math.max(bits, lengths[s]!)
  }
  // The first code of each length, as RFC 1951 3.2.2 numbers them.
  const firstCode = new Uint16Array(16)
  let code = 0
  for (let len = 1; len < 16; len++) {
    code = (code + (len === 1 ? 0 : perLength[len - 1]!)) << 1
    firstCode[len] = code
  }
  const table = new Uint32Array(1 << bits)
  for (let s = 0; s < lengths.length; s++) {
    const len = lengths[s]!
    if (len === 0) continue
    // Codes arrive most significant bit first: reverse it to index by the bits as read.
    let forward = firstCode[len]!++
    let reversed = 0
    for (let i = 0; i < len; i++) {
      reversed = (reversed << 1) | (forward & 1)
      forward >>= 1
    }
    for (let i = reversed; i < table.length; i += 1 << len) table[i] = (len << 16) | s
  }
  return { table, bits }
}

let fixedCodes: { literals: Code; distances: Code } | undefined

function fixed(): { literals: Code; distances: Code } {
  if (fixedCodes === undefined) {
    const lengths = new Uint8Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288)
    fixedCodes = { literals: buildCode(lengths), distances: buildCode(new Uint8Array(30).fill(5)) }
  }
  return fixedCodes
}

/** A zlib stream inflated into exactly `size` bytes; null when it is malformed or comes up short. */
export function inflate(input: Uint8Array, size: number): Uint8Array | null {
  if (input.length < 2 || (input[0]! & 0x0f) !== 8) return null
  const out = new Uint8Array(size)
  let outAt = 0
  let inAt = 2
  let held = 0
  let heldBits = 0

  const fill = (n: number) => {
    while (heldBits < n) {
      held |= (inAt < input.length ? input[inAt]! : 0) << heldBits
      inAt++
      heldBits += 8
    }
  }
  const bits = (n: number) => {
    if (n === 0) return 0
    fill(n)
    const value = held & ((1 << n) - 1)
    held >>>= n
    heldBits -= n
    return value
  }
  const symbol = (code: Code) => {
    if (inAt > input.length + 4) return -1 // well past the end: truncated
    fill(code.bits)
    const entry = code.table[held & ((1 << code.bits) - 1)]!
    const len = entry >>> 16
    if (len === 0) return -1
    held >>>= len
    heldBits -= len
    return entry & 0xffff
  }

  for (let isLast = false; !isLast; ) {
    isLast = bits(1) === 1
    const type = bits(2)
    if (type === 0) {
      bits(heldBits & 7) // to the byte boundary
      const length = bits(16)
      if ((bits(16) ^ 0xffff) !== length || outAt + length > size) return null
      for (let i = 0; i < length; i++) out[outAt++] = bits(8)
      if (inAt > input.length + 4) return null
      continue
    }
    let literals: Code
    let distances: Code
    if (type === 1) ({ literals, distances } = fixed())
    else if (type === 2) {
      const literalCount = bits(5) + 257
      const distanceCount = bits(5) + 1
      const lengthCodeCount = bits(4) + 4
      const lengthCodeLengths = new Uint8Array(19)
      for (let i = 0; i < lengthCodeCount; i++) lengthCodeLengths[CODE_ORDER[i]!] = bits(3)
      const lengthCode = buildCode(lengthCodeLengths)
      const lengths = new Uint8Array(literalCount + distanceCount)
      for (let i = 0; i < lengths.length; ) {
        const s = symbol(lengthCode)
        if (s < 0) return null
        if (s < 16) {
          lengths[i++] = s
          continue
        }
        if (s === 16 && i === 0) return null
        const value = s === 16 ? lengths[i - 1]! : 0
        const repeat = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7)
        if (i + repeat > lengths.length) return null
        lengths.fill(value, i, i + repeat)
        i += repeat
      }
      literals = buildCode(lengths.subarray(0, literalCount))
      distances = buildCode(lengths.subarray(literalCount))
    } else return null

    for (;;) {
      const s = symbol(literals)
      if (s < 0) return null
      if (s < 256) {
        if (outAt >= size) return null
        out[outAt++] = s
      } else if (s === 256) break
      else {
        const l = s - 257
        if (l >= LENGTH_BASE.length) return null
        const length = LENGTH_BASE[l]! + bits(LENGTH_BITS[l]!)
        const d = symbol(distances)
        if (d < 0 || d >= DISTANCE_BASE.length) return null
        const distance = DISTANCE_BASE[d]! + bits(DISTANCE_BITS[d]!)
        if (distance > outAt || outAt + length > size) return null
        // Byte by byte: a copy may overlap what it writes.
        for (let i = 0; i < length; i++, outAt++) out[outAt] = out[outAt - distance]!
      }
    }
  }
  return outAt === size ? out : null
}

// ---- PNG to thumbnail ----

/** Samples per pixel by color type: gray, -, RGB, palette, gray + alpha, -, RGBA. */
const SAMPLES = [1, 0, 3, 1, 2, 0, 4]

type Header = { width: number; height: number; depth: number; colorType: number }
type Chunks = { header: Header; palette: Uint8Array; paletteAlpha: Uint8Array; data: Uint8Array }

/** The chunks a thumbnail needs, or null for a malformed, interlaced or unsupported PNG. */
function readChunks(png: Uint8Array): Chunks | null {
  if (png.length < 33 || SIGNATURE.some((byte, i) => png[i] !== byte)) return null
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let header: Header | undefined
  let palette: Uint8Array = new Uint8Array(0)
  let paletteAlpha: Uint8Array = new Uint8Array(0)
  const parts: Uint8Array[] = []
  for (let at = 8; at + 8 <= png.length; ) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8))
    const body = png.subarray(at + 8, at + 8 + length)
    if (body.length < length) return null
    if (type === 'IHDR' && length >= 13) {
      // Compression, filter method and interlace must all be 0: deflate, adaptive, none.
      if (body[10] !== 0 || body[11] !== 0 || body[12] !== 0) return null
      header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: body[8]!, colorType: body[9]! }
    } else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') paletteAlpha = body
    else if (type === 'IDAT') parts.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  if (header === undefined || header.width === 0 || header.height === 0) return null
  if (!SAMPLES[header.colorType] || ![1, 2, 4, 8, 16].includes(header.depth)) return null
  if (header.colorType === 3 && (palette.length === 0 || header.depth === 16)) return null
  const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    data.set(part, offset)
    offset += part.length
  }
  return { header, palette, paletteAlpha, data }
}

/** Undoes one scanline's filter in place in `line`, given the line above; false for an unknown filter. */
function unfilter(filter: number, source: Uint8Array, line: Uint8Array, above: Uint8Array, step: number): boolean {
  if (filter > 4) return false
  for (let i = 0; i < line.length; i++) {
    const a = i >= step ? line[i - step]! : 0
    const b = above[i]!
    const c = i >= step ? above[i - step]! : 0
    let predictor = 0
    if (filter === 1) predictor = a
    else if (filter === 2) predictor = b
    else if (filter === 3) predictor = (a + b) >> 1
    else if (filter === 4) {
      const p = a + b - c
      const pa = Math.abs(p - a)
      const pb = Math.abs(p - b)
      const pc = Math.abs(p - c)
      predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
    }
    line[i] = (source[i]! + predictor) & 0xff
  }
  return true
}

/**
 * A PNG shrunk to an RGB thumbnail whose longest side is at most THUMB_SIDE, transparent pixels
 * laid over a dark gray; null when it isn't a PNG, is interlaced or is malformed.
 */
export function decodeThumb(png: Uint8Array): Thumb | null {
  const chunks = readChunks(png)
  if (chunks === null) return null
  const { header, palette, paletteAlpha } = chunks
  const { width, height, depth, colorType } = header
  const samples = SAMPLES[colorType]!
  const bitsPerPixel = samples * depth
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  if ((stride + 1) * height > MAX_RAW_BYTES) return null
  const raw = inflate(chunks.data, (stride + 1) * height)
  if (raw === null) return null

  const scale = Math.min(1, THUMB_SIDE / Math.max(width, height))
  const thumbWidth = Math.max(1, Math.round(width * scale))
  const thumbHeight = Math.max(1, Math.round(height * scale))
  const sums = new Float64Array(thumbWidth * thumbHeight * 3)
  const counts = new Uint32Array(thumbWidth * thumbHeight)
  const thumbX = new Uint16Array(width)
  for (let x = 0; x < width; x++) thumbX[x] = Math.min(thumbWidth - 1, Math.floor((x * thumbWidth) / width))

  const maxSample = (1 << Math.min(depth, 8)) - 1
  // Gray below 8 bits is stretched to 0..255; 16-bit samples keep their high byte.
  const grayScale = depth >= 8 ? 1 : 255 / maxSample
  let line = new Uint8Array(stride)
  let above = new Uint8Array(stride)
  const sampleAt = (x: number, k: number) => {
    const index = x * samples + k
    if (depth === 8) return line[index]!
    if (depth === 16) return line[index * 2]!
    const bit = index * depth
    return (line[bit >> 3]! >> (8 - depth - (bit & 7))) & maxSample
  }

  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    if (!unfilter(raw[start]!, raw.subarray(start + 1, start + 1 + stride), line, above, Math.max(1, bitsPerPixel >> 3))) return null
    const rowBase = Math.min(thumbHeight - 1, Math.floor((y * thumbHeight) / height)) * thumbWidth
    for (let x = 0; x < width; x++) {
      let r: number
      let g: number
      let b: number
      let alpha = 255
      if (colorType === 3) {
        const entry = sampleAt(x, 0)
        r = palette[entry * 3] ?? 0
        g = palette[entry * 3 + 1] ?? 0
        b = palette[entry * 3 + 2] ?? 0
        alpha = paletteAlpha[entry] ?? 255
      } else if (colorType === 2 || colorType === 6) {
        r = sampleAt(x, 0)
        g = sampleAt(x, 1)
        b = sampleAt(x, 2)
        if (colorType === 6) alpha = sampleAt(x, 3)
      } else {
        r = g = b = Math.round(sampleAt(x, 0) * grayScale)
        if (colorType === 4) alpha = sampleAt(x, 1)
      }
      if (alpha < 255) {
        const behind = BACKDROP * (255 - alpha)
        r = (r * alpha + behind) / 255
        g = (g * alpha + behind) / 255
        b = (b * alpha + behind) / 255
      }
      const cell = rowBase + thumbX[x]!
      sums[cell * 3] = sums[cell * 3]! + r
      sums[cell * 3 + 1] = sums[cell * 3 + 1]! + g
      sums[cell * 3 + 2] = sums[cell * 3 + 2]! + b
      counts[cell]!++
    }
    ;[line, above] = [above, line]
  }

  const rgb = new Uint8Array(sums.length)
  for (let i = 0; i < sums.length; i++) rgb[i] = Math.round(sums[i]! / (counts[Math.floor(i / 3)] || 1))
  return { width: thumbWidth, height: thumbHeight, rgb }
}
