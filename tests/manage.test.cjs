'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const mgr = require(path.join(ROOT, 'manage.cjs'));
const ideMgr = require(path.join(ROOT, 'manage-ide.cjs'));

function buildSyntheticAsar(filesObj) {
  const header = { files: {} };
  const chunks = [];
  let offset = 0;

  function insertPath(tree, parts, buf) {
    const [head, ...rest] = parts;
    if (rest.length === 0) {
      const hash = mgr.sha256(buf);
      tree.files[head] = {
        size: buf.length,
        offset: String(offset),
        integrity: {
          algorithm: 'SHA256',
          hash,
          blockSize: 4194304,
          blocks: buf.length ? [hash] : [],
        },
      };
      offset += buf.length;
      chunks.push(buf);
    } else {
      if (!tree.files[head]) tree.files[head] = { files: {} };
      insertPath(tree.files[head], rest, buf);
    }
  }

  for (const [rel, text] of Object.entries(filesObj)) {
    insertPath(header, rel.split('/'), Buffer.from(text, 'utf8'));
  }

  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const padded = Math.ceil((4 + json.length) / 4) * 4;
  const head = Buffer.alloc(4 + padded);
  head.writeUInt32LE(padded, 0);
  head.writeUInt32LE(json.length, 4);
  json.copy(head, 8);

  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeUInt32LE(4, 0);
  sizeBuf.writeUInt32LE(head.length, 4);
  return Buffer.concat([sizeBuf, head, ...chunks]);
}

function writeFakeApp(tmpDir, { fuseFlag = '0', productName = 'Antigravity', preloadSrc = 'const electronNativeAPI = {};\n' } = {}) {
  const resDir = path.join(tmpDir, 'resources');
  fs.mkdirSync(resDir, { recursive: true });
  const archivePath = path.join(resDir, 'app.asar');
  const asarBuf = buildSyntheticAsar({
    'package.json': JSON.stringify({ productName, version: '2.99.0', main: 'dist/main.js' }),
    'dist/preload.js': preloadSrc,
    'dist/main.js': 'console.log("main");\n',
  });
  fs.writeFileSync(archivePath, asarBuf);

  const exeName = process.platform === 'win32' ? 'Antigravity.exe' : 'antigravity';
  const fuseSentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
  const fuseWire = Buffer.concat([fuseSentinel, Buffer.from([1, 6]), Buffer.from(`0000${fuseFlag}0`, 'latin1')]);
  fs.writeFileSync(path.join(tmpDir, exeName), Buffer.concat([Buffer.alloc(64), fuseWire, Buffer.alloc(64)]));

  return { archivePath, asarBuf };
}

test('Static security audit: zero network, zero child_process, zero sensitive file access', () => {
  const files = ['manage.cjs', 'manage-ide.cjs', 'space-scene.js', 'space-ui.js', 'space-ide-ui.js'];
  const forbidden = [
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bWebSocket\b/,
    /https?:\/\//i,
    /\bchild_process\b/,
    /\bexecSync\b|\bexecFile\b|\bspawn\b/,
    /\.pbtxt\b/,
    /\bcsrfToken\b/i,
    /\beval\s*\(/,
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8').replaceAll('http://www.w3.org/2000/svg', '');
    for (const pat of forbidden) {
      assert.equal(pat.test(src), false, `Forbidden pattern ${pat} matched in ${f}`);
    }
  }
});

test('inspectArchive passes valid synthetic Antigravity ASAR with fuse off and compiles real payload', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-test-ok-'));
  try {
    const { asarBuf } = writeFakeApp(tmpDir, { fuseFlag: '0' });
    const payload = mgr.buildPayload(ROOT);
    const report = mgr.inspectArchive(asarBuf, payload, tmpDir);
    assert.equal(report.version, '2.99.0');
    assert.equal(report.fuse, 'off');
    assert.deepEqual(report.errors, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inspectArchive refuses Electron ASAR integrity fuse ON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-test-fuse-'));
  try {
    const { asarBuf } = writeFakeApp(tmpDir, { fuseFlag: '1' });
    const payload = mgr.buildPayload(ROOT);
    const report = mgr.inspectArchive(asarBuf, payload, tmpDir);
    assert.equal(report.fuse, 'on');
    assert.ok(report.errors.some((e) => /AsarIntegrityValidation fuse is ON/i.test(e)));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Full CLI lifecycle: verify -> install -> idempotent install -> status -> restore (byte-exact)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-test-cli-'));
  try {
    const { archivePath, asarBuf } = writeFakeApp(tmpDir, { fuseFlag: '0' });
    const originalHash = mgr.sha256(asarBuf);

    // 1. verify (dry-run, must not modify archive)
    const v = mgr.runCli(['verify', archivePath], ROOT);
    assert.equal(v.verified, true);
    assert.equal(mgr.sha256(fs.readFileSync(archivePath)), originalHash);

    // 2. install
    const inst1 = mgr.runCli(['install', archivePath], ROOT);
    assert.equal(inst1.installed, true);
    const patchedBytes = fs.readFileSync(archivePath);
    assert.notEqual(mgr.sha256(patchedBytes), originalHash);
    const patchedPreload = mgr.readPackedText(patchedBytes, 'dist/preload.js');
    assert.ok(patchedPreload.includes(mgr.MARKER_BEGIN));
    assert.ok(patchedPreload.includes('__sgSpaceEngine'));
    assert.ok(patchedPreload.includes('spaceGravityPrefs.v1'));

    // 3. idempotent install
    const inst2 = mgr.runCli(['install', archivePath], ROOT);
    assert.equal(inst2.upToDate, true);

    // 4. status
    const st = mgr.runCli(['status', archivePath], ROOT);
    assert.ok(st.state.startsWith('installed'));

    // 5. restore -> must match original bytes 100%
    const rest = mgr.runCli(['restore', archivePath], ROOT);
    assert.equal(rest.restored, true);
    assert.equal(mgr.sha256(fs.readFileSync(archivePath)), originalHash);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Antigravity IDE UI uses zero innerHTML (Trusted Types CSP compliant)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'space-ide-ui.js'), 'utf8');
  assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(src), false);
});

test('Full IDE CLI lifecycle: verify -> install -> status -> restore (byte-exact)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ide-test-'));
  try {
    const wbDir = path.join(tmpDir, 'resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench');
    fs.mkdirSync(wbDir, { recursive: true });
    const htmlPath = path.join(wbDir, 'workbench.html');
    const original = '<!DOCTYPE html><html><head></head><body></body><script src="./workbench.js" type="module"></script></html>\n';
    fs.writeFileSync(htmlPath, original, 'utf8');
    const origHash = mgr.sha256(Buffer.from(original, 'utf8'));

    const v = ideMgr.runIdeCli(['verify', tmpDir], ROOT);
    assert.equal(v.verified, true);
    assert.equal(mgr.sha256(fs.readFileSync(htmlPath)), origHash);

    const inst = ideMgr.runIdeCli(['install', tmpDir], ROOT);
    assert.equal(inst.installed, true);
    const patched = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(patched.includes(ideMgr.MARKER_BEGIN));
    assert.ok(fs.existsSync(path.join(wbDir, 'spacegravity-scene.js')));
    assert.ok(fs.existsSync(path.join(wbDir, 'spacegravity-ide-ui.js')));

    const st = ideMgr.runIdeCli(['status', tmpDir], ROOT);
    assert.ok(st.state.startsWith('installed'));

    const rest = ideMgr.runIdeCli(['restore', tmpDir], ROOT);
    assert.equal(rest.restored, true);
    assert.equal(mgr.sha256(fs.readFileSync(htmlPath)), origHash);
    assert.equal(fs.existsSync(path.join(wbDir, 'spacegravity-scene.js')), false);
    assert.equal(fs.existsSync(path.join(wbDir, 'spacegravity-ide-ui.js')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
