import { createBrotliCompress, createGzip } from 'zlib'

export {
  getEncoding,
  createCompressor,
  isCompressible,
}

function isCompressible(contentType) {
  return /^(text\/[^;]+|application\/(javascript|json|ld\+json|xml|xhtml\+xml|vnd\.mozilla\.xul\+xml)|image\/svg\+xml)(;|$)/i.test(contentType)
}

function getEncoding(header, canCompress) {
  if (header === undefined) return 'identity'

  const qualities = parseEncodingQualities(header)
  const wildcard = qualities.get('*')
  const identity = qualities.get('identity') ?? (wildcard === 0 ? 0 : 1)

  if (canCompress) {
    const brotli = qualities.get('br') ?? wildcard ?? 0
    const gzip = qualities.get('gzip') ?? wildcard ?? 0
    const bestQuality = Math.max(brotli, gzip)
    if (bestQuality > 0 && (!qualities.has('identity') || bestQuality >= identity)) {
      return brotli >= gzip ? 'br' : 'gzip'
    }
  }
  return identity > 0 ? 'identity' : null
}

function parseEncodingQualities(header) {
  const qualities = new Map()
  for (const entry of header.split(',')) {
    const [name, ...parameters] = entry.trim().toLowerCase().split(';')
    if (!name) continue
    let quality = 1
    if (parameters.length) {
      const match = parameters.join(';').trim().match(/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/)
      quality = match ? Number(match[1]) : 0
    }
    qualities.set(name.trim(), quality)
  }
  return qualities
}

function createCompressor(encoding, response) {
  const compressor = encoding === 'br' ? createBrotliCompress() : createGzip()
  compressor.on('error', () => response.destroy())
  response.on('close', () => compressor.destroy())
  compressor.pipe(response)
  return compressor
}
