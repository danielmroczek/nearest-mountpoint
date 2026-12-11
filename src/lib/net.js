import http from 'http';
import https from 'https';
import net from 'net';

/**
 * NTRIP casters expect the User-Agent to start with "NTRIP" (NTRIP v1 convention).
 */
export const NTRIP_USER_AGENT = 'NTRIP NearestMountpoint/1.0';

/**
 * Fetches a URL using HTTP/HTTPS with headers.
 * @param {string} url - The URL to fetch.
 * @param {Object} [headers={}] - Optional headers to include in the request.
 * @returns {Promise<{data: string, timestamp: string}>}
 */
export async function fetchHttp(url, headers = {}) {
  return await new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const request = lib.get(url, { headers }, (response) => {
      let responseDate;
      try {
        responseDate = new Date(response.headers.date).toISOString();
      } catch {
        responseDate = new Date().toISOString();
      }
      console.log(`Response received at: ${responseDate}`);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        return reject(new Error('statusCode=' + response.statusCode));
      }
      let data = '';
      response.on('data', chunk => data += chunk);
      response.on('end', () => resolve({ data, timestamp: responseDate }));
    });
    request.on('error', reject);
  });
}

function getHeader(headers, name) {
  const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : headers[key];
}

function hasHeader(headers, name) {
  return getHeader(headers, name) !== undefined;
}

function deleteHeader(headers, name) {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) delete headers[key];
  }
}

/**
 * NTRIP v1 casters respond in a HTTP/0.9-like fashion: the status line is
 * e.g. "SOURCETABLE 200 OK" instead of "HTTP/1.0 200 OK", or is omitted
 * entirely with the source table used as the body.
 * @param {string} line
 * @returns {number|null} HTTP-like status code, or null when the line is not a status line
 */
function parseStatusLine(line) {
  const match = line.match(/^(?:HTTP\/\d(?:\.\d)?\s+)?(?:[A-Za-z][\w-]*\s+)?(\d{3})\b/);
  if (match) return parseInt(match[1], 10);
  if (/^(?:ERROR|UNAUTHORIZED|BAD\s+REQUEST)\b/i.test(line)) return 400;
  return null;
}

function decodeChunked(buffer) {
  const chunks = [];
  let offset = 0;

  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd === -1) break;

    const size = parseInt(buffer.subarray(offset, lineEnd).toString('ascii').split(';')[0].trim(), 16);
    if (!Number.isFinite(size) || size <= 0) break;

    const start = lineEnd + 2;
    chunks.push(buffer.subarray(start, start + size));
    offset = start + size + 2;
  }

  return Buffer.concat(chunks);
}

function parseNtripResponse(buffer) {
  const firstLineEnd = buffer.indexOf('\r\n');
  const firstLine = (firstLineEnd === -1 ? buffer : buffer.subarray(0, firstLineEnd)).toString('utf8');
  const statusCode = parseStatusLine(firstLine);

  if (statusCode === null) {
    // Plain HTTP/0.9 response: everything received is the source table.
    return { statusCode: null, statusLine: '', headers: {}, body: buffer.toString('utf8') };
  }

  const headerEnd = buffer.indexOf('\r\n\r\n');
  const headerBlock = (headerEnd === -1 ? buffer.subarray(firstLineEnd + 2) : buffer.subarray(0, headerEnd)).toString('utf8');
  let body = headerEnd === -1 ? Buffer.alloc(0) : buffer.subarray(headerEnd + 4);

  const headers = {};
  const [statusLine, ...headerLines] = headerBlock.split('\r\n');
  for (const line of headerLines) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }

  const transferEncoding = getHeader(headers, 'Transfer-Encoding');
  if (transferEncoding && /chunked/i.test(transferEncoding)) {
    body = decodeChunked(body);
  } else {
    const contentLength = parseInt(getHeader(headers, 'Content-Length'), 10);
    if (Number.isFinite(contentLength) && contentLength >= 0 && body.length > contentLength) {
      body = body.subarray(0, contentLength);
    }
  }

  return { statusCode, statusLine, headers, body: body.toString('utf8') };
}

/**
 * Fetches an NTRIP source table using the HTTP/0.9-style protocol used by
 * NTRIP v1 (HTTP/1.0 request, status line without HTTP version).
 * The Ntrip-Version header is deliberately not sent: some casters (e.g. RTK2Go)
 * reject it with 400 Bad Request when serving a source table this way.
 * Only supports HTTP (not HTTPS).
 * @param {string} url - The URL to fetch.
 * @param {Object} [headers={}] - Optional headers to include in the request.
 * @param {Object} [options={}] - Options object, e.g. {timeoutMs: number, retries: number, retryIntervalMs: number}
 * @returns {Promise<{data: string, timestamp: string, headers: Object}>}
 */
export async function fetchNtripV1(url, headers = {}, options = {}) {
  const retries = options.retries ?? 3;
  const retryIntervalMs = options.retryIntervalMs ?? 3000;
  const timeoutMs = options.timeoutMs || 5000;

  const attemptFetch = (attempt = 1) =>
    new Promise((resolve, reject) => {
      let settled = false;
      let client;
      const chunks = [];

      const failAndRetry = (err) => {
        if (attempt < retries) {
          console.warn(`NTRIP fetch attempt ${attempt} failed, retrying...: ${err.message}`);
          setTimeout(() => {
            attemptFetch(attempt + 1).then(resolve, reject);
          }, retryIntervalMs);
        } else {
          reject(err);
        }
      };

      const finalize = () => {
        if (settled) return;
        settled = true;
        client.destroy();

        const buffer = Buffer.concat(chunks);
        if (buffer.length === 0) {
          failAndRetry(new Error('Empty response'));
          return;
        }

        try {
          const { statusCode, statusLine, headers: responseHeaders, body } = parseNtripResponse(buffer);

          if (statusCode !== null && (statusCode < 200 || statusCode >= 300)) {
            const suffix = statusLine ? ` (${statusLine})` : '';
            failAndRetry(new Error(`statusCode=${statusCode}${suffix}`));
            return;
          }

          const dateHeader = getHeader(responseHeaders, 'Date');
          const parsedDate = dateHeader ? new Date(dateHeader) : null;
          const timestamp = parsedDate && !isNaN(parsedDate) ? parsedDate.toISOString() : new Date().toISOString();

          resolve({ data: body, timestamp, headers: responseHeaders });
        } catch (err) {
          failAndRetry(err);
        }
      };

      try {
        const { hostname, port, pathname, search, protocol } = new URL(url);

        if (protocol === 'https:') {
          return reject(new Error('HTTPS protocol is not supported in NTRIP v1 mode'));
        }

        const requestPath = `${pathname || '/'}${search || ''}`;
        const requestHeaders = { ...headers };
        deleteHeader(requestHeaders, 'Ntrip-Version');
        if (!hasHeader(requestHeaders, 'host')) {
          requestHeaders.Host = port ? `${hostname}:${port}` : hostname;
        }
        if (!hasHeader(requestHeaders, 'user-agent')) {
          requestHeaders['User-Agent'] = NTRIP_USER_AGENT;
        }
        if (!hasHeader(requestHeaders, 'accept')) {
          requestHeaders.Accept = '*/*';
        }

        client = net.createConnection({ host: hostname, port: port || 80 }, () => {
          // Send the request as a single write: some casters (e.g. RTK2Go) reset
          // the connection when the request headers arrive in separate packets.
          let request = `GET ${requestPath} HTTP/1.0\r\n`;
          for (const [key, value] of Object.entries(requestHeaders)) {
            request += `${key}: ${value}\r\n`;
          }
          request += '\r\n';
          client.write(request);
        });

        client.setTimeout(timeoutMs, () => {
          if (settled) return;
          if (chunks.length > 0) {
            finalize();
          } else {
            settled = true;
            client.destroy();
            failAndRetry(new Error(`NTRIP fetch timed out after ${timeoutMs}ms`));
          }
        });

        client.on('data', chunk => {
          chunks.push(chunk);
        });

        client.on('end', finalize);
        client.on('close', finalize);

        client.on('error', err => {
          if (!settled) {
            settled = true;
            client.destroy();
            failAndRetry(err);
          }
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          if (client) client.destroy();
          reject(err);
        }
      }
    });

  return attemptFetch(1);
}

/**
 * Fetches a URL using the NTRIP (HTTP/0.9-style) protocol, falling back to HTTP/HTTPS if needed.
 * @param {string} url - The URL to fetch.
 * @param {Object} [headers={}] - Optional headers to include in the request.
 * @param {Object} [options={}] - Options object, e.g. {http09TimeoutMs: number}
 * @returns {Promise<{data: string, timestamp: string, headers?: Object}>}
 */
export async function fetchUrl(url, headers = {}, options = {}) {
  const requestHeaders = { 'User-Agent': NTRIP_USER_AGENT, ...headers };
  try {
    const timeoutMs = options.http09TimeoutMs || 5000;
    console.log(`Fetching URL (NTRIP v1): ${url}`);
    return await fetchNtripV1(url, requestHeaders, {
      timeoutMs,
      retries: options.retries ?? 3,
      retryIntervalMs: options.retryIntervalMs ?? 3000
    });
  } catch (err) {
    console.warn(`NTRIP v1 fetch failed, trying HTTP/HTTPS: ${err.message}`);
    return await fetchHttp(url, requestHeaders);
  }
}
/**
 * Get location data from OpenStreetMap Nominatim for given coordinates
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {number} delay - Delay in ms to respect Nominatim usage policy
 * @param {string} streamName - The name of the stream being processed
 * @returns {Promise<Object>} Location data
 */

export async function getLocationFromNominatim(lat, lon, delay = 1000, streamName = 'Unknown') {
  // Add delay to respect Nominatim usage policy
  await new Promise(resolve => setTimeout(resolve, delay));

  console.log(`Requesting Nominatim data for: ${streamName} at coordinates [${lat}, ${lon}]`);

  const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10`;

  try {
    const { data } = await fetchHttp(url, {
      'User-Agent': 'NearestMountpoint/1.0',
      'Accept': 'application/json'
    });

    // Parse the JSON response and return it directly
    const locationData = JSON.parse(data);
    return locationData;
  } catch (error) {
    console.warn(`Failed to get location data for ${streamName} [${lat},${lon}]: ${error.message}`);
    return null;
  }
}