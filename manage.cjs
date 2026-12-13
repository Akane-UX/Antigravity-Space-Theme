#!/usr/bin/env node
/* SpaceGravity-X01 — Safe, 100% Local Offline ASAR Patcher for Antigravity
 * Usage: node manage.cjs <status|verify|install|restore|uninstall> [app-or-asar-path]
 * Zero network calls, zero auto-update, zero background daemons.
 */
'use strict';

if (process.versions && process.versions.electron) process.noAsar = true;

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const os = require('os');

const MOD_VERSION = '0.1.0-x01';
const MARKER_BEGIN = '// BEGIN SPACEGRAVITY-X01';
const MARKER_END = '// END SPACEGRAVITY-X01';
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function isFile(p) {
  try {
    return Boolean(p) && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveArchive(customArg) {
  const custom = customArg || process.argv[3] || process.env.ANTIGRAVITY_ASAR || process.env.ANTIGRAVITY_APP_PATH;
  if (custom) {
    const resolved = path.resolve(custom);
    if (isFile(resolved)) return resolved;
    const nested = [
      path.join(resolved, 'resources', 'app.asar'),
      path.join(resolved, 'Contents', 'Resources', 'app.asar'),
      path.join(resolved, 'app.asar'),
    ].find(isFile);
    if (nested) return nested;
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        return path.join(resolved, 'app.asar');
      }
    } catch {}
    return resolved;
  }

  const candidates =
    process.platform === 'linux'
      ? [
          '/data/Applications/antigravity/resources/app.asar',
          '/data/Applications/Antigravity/resources/app.asar',
          '/opt/Antigravity/resources/app.asar',
          '/opt/antigravity/resources/app.asar',
          '/usr/lib/antigravity/resources/app.asar',
          '/usr/lib/Antigravity/resources/app.asar',
          '/usr/share/antigravity/resources/app.asar',
          '/usr/share/Antigravity/resources/app.asar',
          path.join(os.homedir(), '.local', 'share', 'antigravity', 'resources', 'app.asar'),
          path.join(os.homedir(), '.local', 'share', 'Antigravity', 'resources', 'app.asar'),
        ]
      : process.platform === 'darwin'
      ? [
          '/Applications/Antigravity.app/Contents/Resources/app.asar',
          path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar'),
        ]
      : process.platform === 'win32'
      ? [
          ...(process.env.LOCALAPPDATA
            ? [
                path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'resources', 'app.asar'),
                path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar'),
              ]
            : []),
          ...(process.env.ProgramFiles
            ? [
                path.join(process.env.ProgramFiles, 'Antigravity', 'resources', 'app.asar'),
                path.join(process.env.ProgramFiles, 'antigravity', 'resources', 'app.asar'),
              ]
            : []),
        ]
      : [];

  return candidates.find(isFile) || candidates[0] || '';
}

const appDirOf = (archive) => path.dirname(path.dirname(archive || ''));

function parseAsar(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.readUInt32LE(0) !== 4) {
    throw Error('Unexpected ASAR header format');
  }
  const dataStart = 8 + bytes.readUInt32LE(4);
  const headerLen = bytes.readUInt32LE(12);
  if (dataStart < 16 || dataStart > bytes.length || 16 + headerLen > dataStart) {
    throw Error('Corrupt ASAR header bounds');
  }
  const header = JSON.parse(bytes.subarray(16, 16 + headerLen).toString('utf8'));
  return { header, dataStart };
}

function listEntries(header) {
  const map = new Map();
  (function walk(tree, prefix) {
    for (const [name, item] of Object.entries(tree.files || {})) {
      const full = prefix ? `${prefix}/${name}` : name;
      if (item.files) walk(item, full);
      else map.set(full, item);
    }
  })(header, '');
  return map;
}

function readPackedText(bytes, relPath) {
  const { header, dataStart } = parseAsar(bytes);
  const item = listEntries(header).get(relPath);
  if (!item || item.unpacked || item.link) return null;
  const off = Number(item.offset);
  const size = Number(item.size);
  if (!Number.isFinite(off) || !Number.isFinite(size) || off < 0 || size < 0 || dataStart + off + size > bytes.length) {
    throw Error(`Invalid ASAR offset/size for ${relPath}`);
  }
  return bytes.subarray(dataStart + off, dataStart + off + size).toString('utf8');
}

function scanFuseWire(buf, limit = buf.length, state = { seenOff: false, seenUnknown: false }) {
  let pos = 0;
  while ((pos = buf.indexOf(FUSE_SENTINEL, pos)) >= 0 && pos < limit) {
    const wire = pos + FUSE_SENTINEL.length;
    pos++;
    if (wire + 2 > buf.length || buf[wire] !== 1) {
      state.seenUnknown = true;
      continue;
    }
    const len = buf[wire + 1];
    if (len <= 4 || wire + 2 + len > buf.length) {
      state.seenUnknown = true;
      continue;
    }
    const flag = buf.subarray(wire + 2, wire + 2 + len).toString('latin1')[4];
    if (flag === '1') return 'on';
    if (flag === '0') state.seenOff = true;
    else state.seenUnknown = true;
  }
  return null;
}

function checkAsarIntegrityFuse(targetDir) {
  const exe =
    process.platform === 'darwin'
      ? path.join(targetDir, 'Frameworks', 'Electron Framework.framework', 'Electron Framework')
      : process.platform === 'win32'
      ? path.join(targetDir, 'Antigravity.exe')
      : [path.join(targetDir, 'antigravity'), path.join(targetDir, 'Antigravity')].find(isFile) ||
        path.join(targetDir, 'antigravity');

  if (!isFile(exe)) return 'unknown';

  const state = { seenOff: false, seenUnknown: false };
  let fd;
  try {
    fd = fs.openSync(exe, 'r');
    const CHUNK = 4 * 1024 * 1024;
    const TAIL = 512;
    const buf = Buffer.allocUnsafe(CHUNK + TAIL);
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      const eof = n < buf.length;
      const limit = eof ? n : n - TAIL;
      const hit = scanFuseWire(buf.subarray(0, n), limit, state);
      if (hit === 'on') return 'on';
      if (eof) break;
      pos += limit;
    }
    return !state.seenUnknown && state.seenOff ? 'off' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function signedMacBundle(archive) {
  if (process.platform !== 'darwin') return null;
  const resources = path.dirname(archive);
  const contents = path.dirname(resources);
  const bundle = path.dirname(contents);
  if (
    path.basename(archive) !== 'app.asar' ||
    path.basename(resources) !== 'Resources' ||
    path.basename(contents) !== 'Contents' ||
    !bundle.endsWith('.app')
  ) {
    return null;
  }
  return isFile(path.join(contents, '_CodeSignature', 'CodeResources')) ? bundle : null;
}

function compilesAsCommonJS(source, filename) {
  try {
    new vm.Script(`(function (exports, require, module, __filename, __dirname) {\n${source}\n})`, { filename });
    return true;
  } catch {
    return false;
  }
}

function buildPayload(sourceDir = __dirname) {
  const sceneSrc = fs.readFileSync(path.join(sourceDir, 'space-scene.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(sourceDir, 'space-ui.js'), 'utf8');
  return `\n\n${MARKER_BEGIN} (v${MOD_VERSION})\n;\n${sceneSrc}\n;\n${uiSrc}\n${MARKER_END}\n`;
}

function inspectArchive(originalBytes, payload, targetDir) {
  const errors = [];
  const warnings = [];
  let pkg = {};
  try {
    pkg = JSON.parse(readPackedText(originalBytes, 'package.json') || '{}');
  } catch {}

  const preload = readPackedText(originalBytes, 'dist/preload.js');

  if (pkg.productName !== 'Antigravity') {
    errors.push('package.json does not describe Antigravity');
  }
  if (preload === null) {
    errors.push('dist/preload.js is missing or not packed in app.asar');
  }
  if (preload && preload.includes(MARKER_BEGIN)) {
    errors.push('app.asar already contains SpaceGravity-X01 without a matching backup; restore or reinstall Antigravity first');
  }
  if (preload !== null && !compilesAsCommonJS(preload + payload, 'dist/preload.js')) {
    errors.push('patched dist/preload.js failed JavaScript syntax compilation check');
  }

  const fuse = checkAsarIntegrityFuse(targetDir);
  if (fuse === 'on') {
    errors.push('Electron EnableEmbeddedAsarIntegrityValidation fuse is ON for this build; refusing to patch');
  } else if (fuse === 'unknown') {
    if (process.platform === 'darwin') {
      errors.push('could not verify macOS Electron ASAR integrity fuse; refusing to patch');
    } else {
      warnings.push('could not read Electron fuses from application binary');
    }
  }

  if (preload !== null && !preload.includes('electronNativeAPI')) {
    warnings.push('dist/preload.js does not expose electronNativeAPI; native titlebar overlay tinting will be skipped');
  }

  return {
    version: pkg.version || 'unknown',
    fuse,
    errors,
    warnings,
  };
}

function repackAsar(originalBytes, payload) {
  const { header, dataStart } = parseAsar(originalBytes);
  const chunks = [];
  let offset = 0;

  function walk(tree, prefix = '') {
    for (const [name, item] of Object.entries(tree.files || {})) {
      const full = prefix ? `${prefix}/${name}` : name;
      if (item.files) {
        walk(item, full);
        continue;
      }
      if (item.unpacked || item.link) continue;

      const off = Number(item.offset);
      const sz = Number(item.size);
      if (!Number.isFinite(off) || !Number.isFinite(sz) || off < 0 || sz < 0 || dataStart + off + sz > originalBytes.length) {
        throw Error(`Unexpected ASAR layout at ${full}`);
      }

      let content = originalBytes.subarray(dataStart + off, dataStart + off + sz);
      if (full === 'dist/preload.js') {
        content = Buffer.concat([content, Buffer.from(payload, 'utf8')]);
        const blockSize = (item.integrity && item.integrity.blockSize) || 4194304;
        const blocks = [];
        for (let i = 0; i < content.length; i += blockSize) {
          blocks.push(sha256(content.subarray(i, i + blockSize)));
        }
        item.integrity = {
          algorithm: 'SHA256',
          hash: sha256(content),
          blockSize,
          blocks,
        };
      }

      item.offset = String(offset);
      item.size = content.length;
      offset += content.length;
      chunks.push(content);
    }
  }

  walk(header);

  const json = Buffer.from(JSON.stringify(header));
  const padded = Math.ceil((4 + json.length) / 4) * 4;
  const head = Buffer.alloc(4 + padded);
  head.writeUInt32LE(padded, 0);
  head.writeUInt32LE(json.length, 4);
  json.copy(head, 8);

  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeUInt32LE(4, 0);
  sizeBuf.writeUInt32LE(head.length, 4);

  const output = Buffer.concat([sizeBuf, head, ...chunks]);

  // Verify every packed entry & SHA-256 block hash in rebuilt archive
  const decoded = parseAsar(output);
  (function verify(tree) {
    for (const item of Object.values(tree.files || {})) {
      if (item.files) {
        verify(item);
        continue;
      }
      if (item.unpacked || item.link) continue;
      const start = decoded.dataStart + Number(item.offset);
      const data = output.subarray(start, start + item.size);
      if (data.length !== item.size) throw Error('Repacked ASAR verification failed (size mismatch)');
      if (item.integrity) {
        if (sha256(data) !== item.integrity.hash) throw Error('Repacked ASAR verification failed (file hash mismatch)');
        if (Array.isArray(item.integrity.blocks)) {
          const bs = item.integrity.blockSize || 4194304;
          if (data.length > 0 && Math.ceil(data.length / bs) !== item.integrity.blocks.length) {
            throw Error('Repacked ASAR verification failed (block count mismatch)');
          }
          for (let i = 0, bi = 0; i < data.length; i += bs, bi++) {
            if (sha256(data.subarray(i, i + bs)) !== item.integrity.blocks[bi]) {
              throw Error('Repacked ASAR verification failed (block hash mismatch)');
            }
          }
        }
      }
    }
  })(decoded.header);

  return output;
}

function permissionError(target, action) {
  if (process.platform === 'win32') {
    return Error(`Permission denied writing to ${target}. Close Antigravity and run PowerShell as Administrator.`);
  }
  return Error(`Permission denied writing to ${target}. Run with: sudo node manage.cjs ${action}`);
}

function writeAtomic(target, data, action) {
  const tmp = `${target}.spacegravity.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, target);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    if (e.code === 'EBUSY') {
      throw Error('app.asar is currently in use. Close Antigravity completely and try again.');
    }
    if (e.code === 'EACCES' || e.code === 'EPERM') {
      throw permissionError(target, action);
    }
    throw e;
  }
}

function readReceipt(receiptPath, backupPath) {
  if (!isFile(receiptPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
    return parsed;
  } catch {
    throw Error(`Corrupt receipt at ${receiptPath}; inspect or restore from ${backupPath}`);
  }
}

function runCli(argv = process.argv.slice(2), sourceDir = __dirname) {
  let action = argv[0];
  if (action === 'uninstall') action = 'restore';
  if (!['status', 'verify', 'install', 'restore'].includes(action)) {
    throw Error('Usage: node manage.cjs <status|verify|install|restore|uninstall> [app-or-asar-path]');
  }

  const archive = resolveArchive(argv[1]);
  if (!archive || !isFile(archive)) {
    throw Error(`Antigravity app.asar not found (checked: ${archive || 'default locations'}). Pass the path explicitly.`);
  }

  const macBundle = signedMacBundle(archive);
  if (action === 'install' && macBundle) {
    throw Error('Refusing to patch signed macOS .app bundle (breaks code signature).');
  }

  const appDir = appDirOf(archive);
  const backupPath = `${archive}.spacegravity.backup`;
  const receiptPath = `${archive}.spacegravity.json`;

  const currentBytes = fs.readFileSync(archive);
  const currentHash = sha256(currentBytes);
  const receipt = readReceipt(receiptPath, backupPath);

  if (action === 'restore') {
    if (!receipt || !isFile(backupPath)) {
      throw Error(`No SpaceGravity-X01 backup found at ${backupPath}`);
    }
    if (currentHash === receipt.original) {
      console.log('Original Antigravity archive is already restored.');
      return { action, restored: false, alreadyOriginal: true };
    }
    if (currentHash !== receipt.patched) {
      throw Error('app.asar changed since installation (likely an official Antigravity update already replaced it). Refusing to overwrite.');
    }
    const backupBytes = fs.readFileSync(backupPath);
    if (sha256(backupBytes) !== receipt.original) {
      throw Error('Backup SHA-256 checksum mismatch! Refusing to restore.');
    }
    writeAtomic(archive, backupBytes, 'restore');
    console.log(`Restored original Antigravity ${receipt.version || ''} archive (${archive}). Reopen Antigravity.`);
    return { action, restored: true };
  }

  // Determine clean baseline archive
  let originalBytes = currentBytes;
  let state = 'not installed';
  if (receipt && currentHash === receipt.patched) {
    if (!isFile(backupPath)) {
      throw Error(`SpaceGravity-X01 is installed, but backup is missing at ${backupPath}`);
    }
    originalBytes = fs.readFileSync(backupPath);
    if (sha256(originalBytes) !== receipt.original) {
      throw Error('Original backup SHA-256 checksum mismatch');
    }
    state = `installed (v${receipt.modVersion || '?'})`;
  } else if (receipt && currentHash !== receipt.original) {
    state = 'removed by an Antigravity update';
  }

  const payload = buildPayload(sourceDir);
  const report = inspectArchive(originalBytes, payload, appDir);
  const label = `Antigravity ${report.version} (${archive})`;

  for (const w of report.warnings) {
    console.warn(`Note: ${w}.`);
  }

  if (action === 'status') {
    console.log(`${label}: SpaceGravity-X01 is ${state}.`);
    console.log(`Electron ASAR integrity fuse: ${report.fuse}.`);
    if (report.errors.length) {
      console.log(`Cannot patch:\n - ${report.errors.join('\n - ')}`);
    } else {
      console.log('Ready to patch.');
    }
    return { action, state, report };
  }

  if (report.errors.length) {
    throw Error(`Cannot patch ${label}:\n - ${report.errors.join('\n - ')}`);
  }

  const patchedBytes = repackAsar(originalBytes, payload);
  const patchedHash = sha256(patchedBytes);

  if (action === 'verify') {
    console.log(`${label}: dry-run repack & SHA-256 block verification passed. No files were modified.`);
    return { action, verified: true, report, patchedHash };
  }

  if (currentHash === patchedHash) {
    console.log(`SpaceGravity-X01 v${MOD_VERSION} is already up-to-date on ${label}.`);
    return { action, installed: false, upToDate: true };
  }

  let createdBackup = false;
  let movedOldBackup = '';
  let swapped = false;

  try {
    if (isFile(backupPath) && sha256(fs.readFileSync(backupPath)) !== sha256(originalBytes)) {
      const archivedOld = `${backupPath}.${(receipt && receipt.version) || 'prev'}-${Date.now()}`;
      try {
        fs.renameSync(backupPath, archivedOld);
      } catch (e) {
        if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(archivedOld, 'install');
        throw e;
      }
      movedOldBackup = archivedOld;
    }

    if (!isFile(backupPath)) {
      try {
        fs.writeFileSync(backupPath, originalBytes, { flag: 'wx' });
      } catch (e) {
        if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(backupPath, 'install');
        throw e;
      }
      createdBackup = true;
    }

    const nextReceipt = {
      mod: 'SpaceGravity-X01',
      modVersion: MOD_VERSION,
      version: report.version,
      original: sha256(originalBytes),
      patched: patchedHash,
      installedAt: new Date().toISOString(),
      backup: backupPath,
    };

    writeAtomic(archive, patchedBytes, 'install');
    swapped = true;
    writeAtomic(receiptPath, JSON.stringify(nextReceipt, null, 2), 'install');

    console.log(`Installed SpaceGravity-X01 v${MOD_VERSION} on ${label}.`);
    console.log(`Verified backup saved at: ${backupPath}`);
    console.log('Reopen Antigravity and press Ctrl+Alt+G to open SpaceGravity controls.');
    return { action, installed: true, patchedHash };
  } catch (err) {
    if (swapped) {
      try {
        writeAtomic(archive, originalBytes, 'install');
      } catch {}
    }
    if (createdBackup) {
      try {
        fs.unlinkSync(backupPath);
      } catch {}
    }
    if (movedOldBackup) {
      try {
        fs.renameSync(movedOldBackup, backupPath);
      } catch {}
    }
    throw err;
  }
}

if (require.main === module) {
  try {
    runCli();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  MOD_VERSION,
  MARKER_BEGIN,
  MARKER_END,
  sha256,
  resolveArchive,
  parseAsar,
  readPackedText,
  checkAsarIntegrityFuse,
  inspectArchive,
  repackAsar,
  buildPayload,
  runCli,
};
