import manifest from './manifest.json';

const publicPaths = new Set(manifest.publicPaths);
const installer = manifest.installer;
const videos = new Map(manifest.videos.map(video => [video.path, video]));

function rangeFor(value, size) {
  if (value.length > 128) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const fileSize = BigInt(size);
  if (!match[1]) {
    const length = BigInt(match[2]);
    if (!length) return null;
    return [length < fileSize ? Number(fileSize - length) : 0, size - 1];
  }
  const first = BigInt(match[1]);
  const last = match[2] ? BigInt(match[2]) : fileSize - 1n;
  if (first >= fileSize || last < first) return null;
  return [Number(first), Number(last < fileSize ? last : fileSize - 1n)];
}

function assetRequest(request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = '';
  return new Request(url, { method: request.method, headers: request.headers });
}

// The body remains streamed even for a full download. The fixed-length writer lets
// workerd generate Content-Length, including when a range crosses part boundaries.
async function joinParts(assets, origin, parts, first, last, writer) {
  try {
    for (const part of parts) {
      const response = await assets.fetch(new URL(part.path, origin));
      if (!response.ok || !response.body) throw new Error('Installer part unavailable.');
      const reader = response.body.getReader();
      let position = part.start;
      try {
        while (position <= last) {
          const { done, value } = await reader.read();
          if (done) break;
          const end = position + value.byteLength;
          if (end > part.start + part.size) throw new Error('Unexpected installer part length.');
          const from = Math.max(0, first - position);
          const to = Math.min(value.byteLength, last - position + 1);
          if (to > from) await writer.write(value.subarray(from, to));
          position = end;
        }
        if (position < Math.min(last + 1, part.start + part.size)) throw new Error('Truncated installer part.');
      } finally {
        await reader.cancel().catch(() => {});
      }
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => {});
  }
}

function serveBytes(request, env, ctx, file) {
  const isInstaller = file === installer;
  const tag = '"' + file.sha256 + '"';
  const headers = new Headers({
    'Content-Type': isInstaller ? 'application/octet-stream' : 'video/mp4',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=0, must-revalidate, no-transform',
    'Accept-Ranges': 'bytes',
    ETag: tag,
  });
  if (isInstaller) headers.set('Content-Disposition', 'attachment; filename="Multi8Browser-Setup.exe"');
  const validator = request.headers.get('If-None-Match');
  if (validator?.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === tag)) {
    return new Response(null, { status: 304, headers });
  }
  const range = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  const partial = request.method === 'GET' && !!range && (!ifRange || ifRange === tag);
  const interval = partial ? rangeFor(range, file.size) : [0, file.size - 1];
  if (!interval) {
    headers.set('Content-Range', 'bytes */' + file.size);
    return new Response(null, { status: 416, headers });
  }
  const [first, last] = interval;
  const length = last - first + 1;
  headers.set('Content-Length', String(length));
  if (partial) headers.set('Content-Range', 'bytes ' + first + '-' + last + '/' + file.size);
  if (request.method === 'HEAD') return new Response(null, { headers });
  const body = new FixedLengthStream(length);
  const parts = file.parts.filter(part => part.start <= last && part.start + part.size > first);
  ctx.waitUntil(joinParts(env.ASSETS, request.url, parts, first, last, body.writable.getWriter()));
  return new Response(body.readable, { status: partial ? 206 : 200, headers });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const path = new URL(request.url).pathname;
    if (path === installer.path) return serveBytes(request, env, ctx, installer);
    if (videos.has(path)) return serveBytes(request, env, ctx, videos.get(path));
    const publicPath = path === '/' ? '/index.html' : path;
    if (!publicPaths.has(publicPath)) return new Response('Page not found', { status: 404 });
    return env.ASSETS.fetch(assetRequest(request, publicPath));
  },
};
