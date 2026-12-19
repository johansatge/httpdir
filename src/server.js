import { promises as fsp } from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { serveDirectory } from './serveDirectory.js'
import { serveFavicon, serveFile } from './serveFile.js'
import { HttpError } from './httpError.js'

export {
  createServer,
}

function createServer({ basePath = '.', httpPort = 8080 } = {}) {

  basePath = typeof basePath === 'string' ? path.resolve(basePath) : null
  httpPort = parseInt(httpPort)

  const callbacks = {
    onStart: () => {},
    onStop: () => {},
    onResponse: () => {},
    onError: () => {},
  }
  const registerCallback = (name, callback) => {
    if (typeof callback === 'function') {
      callbacks[name] = callback
    }
  }

  const server = http.createServer()
  server.on('request', onServerRequest)
  server.on('error', onServerError)

  return {
    start: startServer,
    stop: stopServer,
    onStart: (callback) => { registerCallback('onStart', callback) },
    onStop: (callback) => { registerCallback('onStop', callback) },
    onResponse: (callback) => { registerCallback('onResponse', callback) },
    onError: (callback) => { registerCallback('onError', callback) },
  }

  async function startServer() {
    if (!Number.isInteger(httpPort) || httpPort <= 1024) {
      callbacks.onError(new Error('Invalid port number'))
      return
    }
    if (typeof basePath !== 'string' || basePath.length === 0) {
      callbacks.onError(new Error('Invalid base path'))
      return
    }
    try {
      basePath = await fsp.realpath(basePath)
    } catch(error) {
      callbacks.onError(new Error('Invalid base path'))
      return
    }
    server.listen(httpPort, () => {
      callbacks.onStart({ basePath, httpPort, urls: getUrls() })
    })
  }

  function getUrls() {
    const nets = os.networkInterfaces()
    const urls = [`http://localhost:${httpPort}`]
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4') {
          urls.push(`http://${net.address}:${httpPort}`)
        }
      }
    }
    return urls
  }

  function stopServer() {
    server.close(callbacks.onStop)
  }

  function onServerError(error) {
    callbacks.onError(error)
  }

  async function onServerRequest(request, response) {
    const parsedUrl = new URL(request.url, `http://${request.headers.host}/`)
    const requestedPath = decodeURIComponent(parsedUrl.pathname)
    try {
      // GET requests allowed
      if (request.method !== 'GET') {
        throw new HttpError(`Method not allowed ${request.method}`, 405)
      }
      // Project favicon
      if (requestedPath === '/favicon.ico') {
        const { httpCode } = await serveFavicon({ basePath, request, response })
        callbacks.onResponse({ requestedPath, requestedMethod: 'GET', httpCode })
        return
      }
      // Resolve real path (follows symlinks), 404 if not found
      let realPath
      try {
        realPath = await fsp.realpath(path.join(basePath, requestedPath))
      } catch(error) {
        throw new HttpError(`Resource ${requestedPath} not found`, 404)
      }
      // Block access outside the base directory, including via symlinks
      if (realPath !== basePath && !realPath.startsWith(basePath + path.sep)) {
        throw new HttpError('Resource not allowed', 403)
      }
      const fileStat = await fsp.stat(realPath)
      // Serve a directory listing
      if (fileStat.isDirectory()) {
        const { httpCode } = await serveDirectory({ basePath, requestedPath, request, response })
        callbacks.onResponse({ requestedPath, requestedMethod: 'GET', httpCode })
        return
      }
      // Serve a file from disk
      if (fileStat.isFile()) {
        const { httpCode } = await serveFile({ basePath, requestedPath, fileStat, request, response })
        callbacks.onResponse({ requestedPath, requestedMethod: 'GET', httpCode })
        return
      }
      // Other
      throw new HttpError(`Resource ${requestedPath} is neither a file or directory`, 404)
    } catch(error) {
      response.writeHead(error.httpCode || 500, { 'Content-Type': 'text/plain' })
      response.end(error.message)
      callbacks.onResponse({
        requestedPath,
        requestedMethod: request.method,
        httpCode: error.httpCode || 500,
      })
    }
  }
}
