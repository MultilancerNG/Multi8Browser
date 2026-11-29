import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, open } from 'node:fs/promises';
import path from 'node:path';

const [origin, stage] = process.argv.slice(2);
if (!stage || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) {
  throw Error('Usage: node verify.mjs http://127.0.0.1:8787 STAGED_DIRECTORY');
}
const manifest = JSON.parse(await readFile(path.join(stage, 'manifest.json')));
const diskPath = name => path.join(stage, 'public', name);
const get = (name, init) => fetch(new URL(name, origin), { redirect: 'manual', ...init });
async function digest(source) {
  const hash = createHash('sha256');
  for await (const piece of source) hash.update(piece);
  return hash.digest('hex');
}

for (const pathname of ['/', ...manifest.publicPaths]) {
  const response = await get(pathname);
  assert.equal(response.status, 200, pathname);
  const file = diskPath(pathname === '/' ? 'index.html' : pathname);
  assert.equal(await digest(response.body), await digest(createReadStream(file)), pathname);
}
for (const file of [manifest.installer, ...manifest.videos]) {
  const tag = '"' + file.sha256 + '"';
  const head = await get(file.path, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(file.size));
  assert.equal(head.headers.get('etag'), tag);
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  const full = await get(file.path);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-length'), String(file.size));
  assert.equal(await digest(full.body), file.sha256);
  if (file === manifest.installer) assert.match(full.headers.get('content-disposition'), /attachment/);
  else assert.equal(full.headers.get('content-type'), 'video/mp4');

  const ranges = [
    ['bytes=0-0', 0, 0],
    ['bytes=-8', Math.max(0, file.size - 8), file.size - 1],
    ['bytes=' + (file.size - 1) + '-', file.size - 1, file.size - 1],
  ];
  if (file.parts.length > 1) {
    const start = file.parts[1].start;
    ranges.push(['bytes=' + (start - 4) + '-' + (start + 10), start - 4, start + 10]);
  }
  for (const [range, first, last] of ranges) {
    const response = await get(file.path, { headers: { Range: range, 'If-Range': tag } });
    assert.equal(response.status, 206, range);
    assert.equal(response.headers.get('content-range'), 'bytes ' + first + '-' + last + '/' + file.size);
    assert.equal(Number(response.headers.get('content-length')), last - first + 1);
    const samples = [];
    for (const part of file.parts.filter(p => p.start <= last && p.start + p.size > first)) {
      const offset = Math.max(0, first - part.start);
      const size = Math.min(last - part.start + 1, part.size) - offset;
      const fileHandle = await open(diskPath(part.path));
      try {
        const sample = Buffer.alloc(size);
        assert.equal((await fileHandle.read(sample, 0, size, offset)).bytesRead, size);
        samples.push(sample);
      } finally { await fileHandle.close(); }
    }
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.concat(samples));
  }
  const invalid = await get(file.path, { headers: { Range: 'bytes=' + file.size + '-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */' + file.size);
  assert.equal((await get(file.path, { headers: { 'If-None-Match': 'W/' + tag } })).status, 304);
  const mismatched = await get(file.path, { headers: { Range: 'bytes=0-1', 'If-Range': '"old-release"' } });
  assert.equal(mismatched.status, 200);
  assert.equal(await digest(mismatched.body), file.sha256);
}

for (const pathname of [
  ...manifest.installer.parts.map(p => p.path), '/downloads/Multi8Browser-source.zip', '/.git/config',
  '/manifest.json', '/worker.js', '/wrangler.jsonc', '/server/index.js', '/prepare.py', '/_installer/',
]) {
  assert.equal((await get(pathname)).status, 404, pathname);
}
assert.equal((await get(manifest.installer.path, { method: 'POST' })).status, 405);
console.log('Verified public assets, full release hashes, HEAD, resumed downloads, private routes, and allowed methods.');
