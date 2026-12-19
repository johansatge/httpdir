// This is a comment to be tested

import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import path from 'path'
import os from 'os'
import http from 'http'
import { brotliDecompressSync, gunzipSync } from 'zlib'
import { promises as fsp } from 'fs'
import * as httpdir from '../src/server.js'

function start(server) {
  return new Promise((resolve, reject) => {
    server.onStart(resolve)
    server.onError(reject)
    server.start()
  })
}

function waitForResponse(server) {
  return new Promise((resolve) => server.onResponse(resolve))
}

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8484 })
    await start(server)
  })
  afterAll(() => server.stop())
  test('Fires onResponse() when a resource is fetched', async () => {
    const responsePromise = waitForResponse(server)
    fetch('http://localhost:8484/favicon.ico')
    const { requestedPath, requestedMethod, httpCode } = await responsePromise
    expect(requestedPath).toEqual('/favicon.ico')
    expect(requestedMethod).toEqual('GET')
    expect(httpCode).toEqual(200)
  })
})

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8585, basePath: 'test' })
    await start(server)
  })
  afterAll(() => server.stop())
  test('Serves a directory', async () => {
    const response = await fetch('http://localhost:8585')
    const html = await response.text()
    expect(html).toContain('href="errors.test.js"')
    expect(html).toContain('href="responses.test.js"')
    expect(response.headers.get('content-type')).toEqual('text/html')
  })
  test.each([
    ['gzip', 'gzip', gunzipSync],
    ['br, gzip', 'br', brotliDecompressSync],
  ])('Compresses directory listings for %s', async (acceptEncoding, encoding, decompress) => {
    const identity = await fetch('http://localhost:8585', { headers: { 'Accept-Encoding': 'identity' } })
    const html = await identity.text()
    const result = await new Promise((resolve, reject) => {
      http.get('http://localhost:8585', { headers: { 'Accept-Encoding': acceptEncoding } }, (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => resolve({ response, body: Buffer.concat(chunks) }))
        response.on('error', reject)
      }).on('error', reject)
    })
    expect(result.response.statusCode).toEqual(200)
    expect(result.response.headers['content-encoding']).toEqual(encoding)
    expect(result.response.headers.vary).toEqual('Accept-Encoding')
    expect(decompress(result.body).toString()).toEqual(html)
  })
  test('Rejects directory listings when no encoding is acceptable', async () => {
    const response = await fetch('http://localhost:8585', {
      headers: { 'Accept-Encoding': 'br;q=0, gzip;q=0, identity;q=0' },
    })
    expect(response.status).toEqual(406)
    expect(response.headers.get('vary')).toEqual('Accept-Encoding')
  })
})

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8686, basePath: 'test' })
    await start(server)
  })
  afterAll(() => server.stop())
  test('Serves a file', async () => {
    const response = await fetch('http://localhost:8686/responses.test.js', { headers: { 'Accept-Encoding': 'identity' } })
    const js = await response.text()
    const fileStat = await fsp.stat(path.join(import.meta.dirname, 'responses.test.js'))
    expect(response.status).toEqual(200)
    expect(js).toContain('This is a comment to be tested')
    expect(response.headers.get('content-type')).toEqual('application/javascript; charset=utf-8')
    expect(response.headers.get('content-length')).toEqual(String(fileStat.size))
    expect(response.headers.get('accept-ranges')).toEqual('bytes')
  })
  test.each([
    ['gzip', 'gzip'],
    ['br, gzip', 'br'],
    ['br;q=0.3, gzip;q=0.8', 'gzip'],
    ['br;q=0, gzip;q=1', 'gzip'],
    ['br;q=0, *;q=1', 'gzip'],
    ['gzip;q=0.5, identity;q=1', null],
    ['gzip;q=0, br;q=0', null],
  ])('Negotiates compression for %s', async (acceptEncoding, expectedEncoding) => {
    const response = await fetch('http://localhost:8686/responses.test.js', {
      headers: { 'Accept-Encoding': acceptEncoding },
    })
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-encoding')).toEqual(expectedEncoding)
    expect(response.headers.get('vary')).toEqual('Accept-Encoding')
    if (expectedEncoding) expect(response.headers.get('content-length')).toBeNull()
    expect(await response.text()).toContain('This is a comment to be tested')
  })
  test('Rejects a request when no available encoding is acceptable', async () => {
    const response = await fetch('http://localhost:8686/responses.test.js', {
      headers: { 'Accept-Encoding': 'gzip;q=0, br;q=0, identity;q=0' },
    })
    expect(response.status).toEqual(406)
    expect(response.headers.get('vary')).toEqual('Accept-Encoding')
  })
})

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8787, basePath: 'test' })
    await start(server)
  })
  afterAll(() => server.stop())
  test('Serves a file with bytes range support', async () => {
    const response = await fetch('http://localhost:8787/responses.test.js', {
      headers: { Range: 'bytes=2-100', 'Accept-Encoding': 'br, gzip' }
    })
    const js = await response.text()
    const fileStat = await fsp.stat(path.join(import.meta.dirname, 'responses.test.js'))
    expect(response.status).toEqual(206)
    expect(js).toContain('This is a comment to be tested')
    expect(response.headers.get('content-type')).toEqual('application/javascript; charset=utf-8')
    expect(response.headers.get('content-length')).toEqual('99')
    expect(response.headers.get('content-range')).toEqual(`bytes 2-100/${fileStat.size}`)
    expect(response.headers.get('accept-ranges')).toEqual('bytes')
    expect(response.headers.get('content-encoding')).toBeNull()
  })
})

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8888, basePath: 'test' })
    await start(server)
  })
  afterAll(() => server.stop())
  test('Serves an error if bytes range is invalid', async () => {
    const response = await fetch('http://localhost:8888/responses.test.js', {
      headers: { Range: 'bytes=10000-20000' }
    })
    const fileStat = await fsp.stat(path.join(import.meta.dirname, 'responses.test.js'))
    expect(response.status).toEqual(416)
    expect(response.headers.get('content-range')).toEqual(`bytes */${fileStat.size}`)
  })
})

describe('Server', () => {
  let server
  beforeAll(async () => {
    server = httpdir.createServer({ httpPort: 8989, basePath: 'test' })
    await start(server)
  })
  afterAll(async () => {
    server.stop()
  })
  test('Serves a UTF-8 file with charset=utf-8 in Content-Type', async () => {
    const response = await fetch('http://localhost:8989/responses.test.js')
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-type')).toEqual('application/javascript; charset=utf-8')
  })
})

describe('Server', () => {
  let server
  const fixturePath = path.join(import.meta.dirname, 'fixture-latin1.txt')
  beforeAll(async () => {
    await fsp.writeFile(fixturePath, Buffer.from([0x48, 0x65, 0x6C, 0x6C, 0x6F, 0x20, 0xE9, 0xE0, 0xF4]))
    server = httpdir.createServer({ httpPort: 9090, basePath: 'test' })
    await start(server)
  })
  afterAll(async () => {
    await fsp.unlink(fixturePath)
    server.stop()
  })
  test('Serves a non-UTF-8 file without charset in Content-Type', async () => {
    const response = await fetch('http://localhost:9090/fixture-latin1.txt')
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-type')).toEqual('text/plain')
  })
})

describe('Server', () => {
  let server
  let tmpDir
  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'httpdir-test-'))
    await fsp.writeFile(path.join(tmpDir, '<foo>.txt'), 'hello')
    await fsp.writeFile(path.join(tmpDir, 'file"name.txt'), 'hello')
    await fsp.writeFile(path.join(tmpDir, 'image.png'), Buffer.alloc(2048))
    server = httpdir.createServer({ basePath: tmpDir, httpPort: 9393 })
    await start(server)
  })
  afterAll(async () => {
    server.stop()
    await fsp.rm(tmpDir, { recursive: true })
  })
  test('Encodes < and > in file names in the directory listing without double-encoding', async () => {
    const response = await fetch('http://localhost:9393/')
    const html = await response.text()
    expect(html).toContain('&lt;foo&gt;.txt')
    expect(html).not.toContain('&amp;lt;')
  })
  test('Serves a file with < and > in its name', async () => {
    const response = await fetch('http://localhost:9393/%3Cfoo%3E.txt')
    expect(response.status).toEqual(200)
    expect(await response.text()).toEqual('hello')
  })
  test('Encodes " in file names inside href attributes in the directory listing', async () => {
    const response = await fetch('http://localhost:9393/')
    const html = await response.text()
    expect(html).toContain('href="file%22name.txt"')
  })
  test('Serves a file with " in its name', async () => {
    const response = await fetch('http://localhost:9393/file%22name.txt')
    expect(response.status).toEqual(200)
    expect(await response.text()).toEqual('hello')
  })
  test('Compresses small text files', async () => {
    const response = await fetch('http://localhost:9393/%3Cfoo%3E.txt', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    })
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-encoding')).toEqual('br')
    expect(await response.text()).toEqual('hello')
  })
  test('Does not compress already compressed files', async () => {
    const response = await fetch('http://localhost:9393/image.png', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    })
    expect(response.status).toEqual(200)
    expect(response.headers.get('content-encoding')).toBeNull()
    await response.arrayBuffer()
  })
})

describe('Server', () => {
  let server
  let tmpDir
  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'httpdir-test-'))
    await fsp.symlink('/nonexistent/path', path.join(tmpDir, 'broken-link'))
    server = httpdir.createServer({ basePath: tmpDir, httpPort: 9595 })
    await start(server)
  })
  afterAll(async () => {
    server.stop()
    await fsp.rm(tmpDir, { recursive: true })
  })
  test('Passes httpCode 500 to onResponse callback for unexpected errors', async () => {
    const responsePromise = waitForResponse(server)
    fetch('http://localhost:9595/')
    const { httpCode } = await responsePromise
    expect(httpCode).toEqual(500)
  })
})
