#!/usr/bin/env node
/* SpaceGravity-X01 — Safe Local Offline Patcher for Antigravity IDE (VS Code / Code-OSS)
 * Usage: node manage-ide.cjs <status|verify|install|restore|uninstall> [ide-root-or-workbench-html]
 * Zero network calls, zero auto-update, zero product.json tampering.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

const MOD_VERSION = '0.1.0-x01';
const MARKER_BEGIN = '<!-- BEGIN SPACEGRAVITY-X01 -->';
const MARKER_END = '<!-- END SPACEGRAVITY-X01 -->';
const SCENE_DEST = 'spacegravity-scene.js';
const UI_DEST = 'spacegravity-ide-ui.js';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function isFile(p) {
  try {
    return Boolean(p) && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveWorkbenchHtml(customArg) {
  const custom = customArg || process.argv[3] || process.env.ANTIGRAVITY_IDE_PATH;
  const relWorkbench = path.join('resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench', 'workbench.html');

  if (custom) {
    const resolved = path.resolve(custom);
    if (isFile(resolved)) return resolved;
    const nested = [
      path.join(resolved, relWorkbench),
      path.join(resolved, 'workbench.html'),
    ].find(isFile);
    if (nested) return nested;
    return resolved;
  }

  const candidates = [
    path.join('/data/Applications/antigravity-ide', relWorkbench),
    path.join('/opt/antigravity-ide', relWorkbench),
    path.join('/usr/lib/antigravity-ide', relWorkbench),
    path.join('/usr/share/antigravity-ide', relWorkbench),
  ];

  return candidates.find(isFile) || candidates[0];
}

function compilesScript(source, filename) {
  try {
    new vm.Script(source, { filename });
    return true;
  } catch {
    return false;
  }
}

function injectHtml(originalHtml) {
  const snippet = [
    MARKER_BEGIN,
    `<script src="./${SCENE_DEST}"></script>`,
    `<script src="./${UI_DEST}"></script>`,
    MARKER_END,
  ].join('\n');

  if (/<\/html>\s*$/i.test(originalHtml)) {
    return originalHtml.replace(/<\/html>\s*$/i, `${snippet}\n</html>\n`);
  }
  return `${originalHtml}\n${snippet}\n`;
}

function permissionError(target, action) {
  return Error(`Permission denied writing to ${target}. Run with: sudo node manage-ide.cjs ${action}`);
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
    if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(target, action);
    throw e;
  }
}

function readReceipt(receiptPath) {
  if (!isFile(receiptPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
    return parsed;
  } catch {
    throw Error(`Corrupt IDE receipt at ${receiptPath}`);
  }
}

function runIdeCli(argv = process.argv.slice(2), sourceDir = __dirname) {
  let action = argv[0];
  if (action === 'uninstall') action = 'restore';
  if (!['status', 'verify', 'install', 'restore'].includes(action)) {
    throw Error('Usage: node manage-ide.cjs <status|verify|install|restore|uninstall> [ide-root-or-workbench-html]');
  }

  const htmlPath = resolveWorkbenchHtml(argv[1]);
  if (!isFile(htmlPath)) {
    throw Error(`Antigravity IDE workbench.html not found (checked: ${htmlPath}).`);
  }

  const workbenchDir = path.dirname(htmlPath);
  const backupPath = `${htmlPath}.spacegravity.backup`;
  const receiptPath = `${htmlPath}.spacegravity.json`;
  const sceneDestPath = path.join(workbenchDir, SCENE_DEST);
  const uiDestPath = path.join(workbenchDir, UI_DEST);

  const currentBytes = fs.readFileSync(htmlPath);
  const currentHash = sha256(currentBytes);
  const receipt = readReceipt(receiptPath);

  if (action === 'restore') {
    if (!receipt || !isFile(backupPath)) {
      throw Error(`No SpaceGravity-X01 IDE backup found at ${backupPath}`);
    }
    const backupBytes = fs.readFileSync(backupPath);
    if (sha256(backupBytes) !== receipt.original) {
      throw Error('Backup SHA-256 checksum mismatch! Refusing to restore.');
    }
    if (currentHash !== receipt.original) {
      if (currentHash !== receipt.patched) {
        throw Error('workbench.html changed since installation (likely an IDE update). Refusing to overwrite.');
      }
      writeAtomic(htmlPath, backupBytes, 'restore');
    }
    for (const p of [sceneDestPath, uiDestPath]) {
      if (isFile(p)) {
        try {
          fs.unlinkSync(p);
        } catch (e) {
          if (e.code === 'EACCES' || e.code === 'EPERM') throw permissionError(p, 'restore');
          throw e;
        }
      }
    }
    console.log(`Restored original Antigravity IDE workbench.html (${htmlPath}). Reopen Antigravity IDE.`);
    return { action, restored: true };
  }

  const sceneSrc = fs.readFileSync(path.join(sourceDir, 'space-scene.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(sourceDir, 'space-ide-ui.js'), 'utf8');

  const errors = [];
  if (!compilesScript(sceneSrc, 'space-scene.js')) errors.push('space-scene.js failed syntax check');
  if (!compilesScript(uiSrc, 'space-ide-ui.js')) errors.push('space-ide-ui.js failed syntax check');

  let originalBytes = currentBytes;
  let state = 'not installed';
  if (receipt && currentHash === receipt.patched) {
    if (!isFile(backupPath)) throw Error(`Backup missing at ${backupPath}`);
    originalBytes = fs.readFileSync(backupPath);
    if (sha256(originalBytes) !== receipt.original) throw Error('Original backup SHA-256 mismatch');
    state = `installed (v${receipt.modVersion || '?'})`;
  } else if (receipt && currentHash !== receipt.original) {
    state = 'removed by an IDE update';
  }

  const originalHtml = originalBytes.toString('utf8');
  if (!originalHtml.includes('workbench.js')) {
    errors.push('target HTML does not appear to be Antigravity IDE workbench.html');
  }
  if (originalHtml.includes(MARKER_BEGIN)) {
    errors.push('workbench.html already contains SpaceGravity-X01 without a matching backup');
  }

  if (action === 'status') {
    console.log(`Antigravity IDE (${htmlPath}): SpaceGravity-X01 is ${state}.`);
    console.log(errors.length ? `Cannot patch:\n - ${errors.join('\n - ')}` : 'Ready to patch.');
    return { action, state, errors };
  }

  if (errors.length) {
    throw Error(`Cannot patch Antigravity IDE:\n - ${errors.join('\n - ')}`);
  }

  const patchedHtml = injectHtml(originalHtml);
  const patchedBytes = Buffer.from(patchedHtml, 'utf8');
  const patchedHash = sha256(patchedBytes);

  if (action === 'verify') {
    console.log(`Antigravity IDE (${htmlPath}): dry-run syntax & HTML injection verified. No files were modified.`);
    return { action, verified: true, patchedHash };
  }

  if (!isFile(backupPath) || sha256(fs.readFileSync(backupPath)) !== sha256(originalBytes)) {
    writeAtomic(backupPath, originalBytes, 'install');
  }

  writeAtomic(sceneDestPath, Buffer.from(sceneSrc, 'utf8'), 'install');
  writeAtomic(uiDestPath, Buffer.from(uiSrc, 'utf8'), 'install');
  writeAtomic(htmlPath, patchedBytes, 'install');

  const nextReceipt = {
    mod: 'SpaceGravity-X01-IDE',
    modVersion: MOD_VERSION,
    original: sha256(originalBytes),
    patched: patchedHash,
    installedAt: new Date().toISOString(),
    backup: backupPath,
  };
  writeAtomic(receiptPath, JSON.stringify(nextReceipt, null, 2), 'install');

  console.log(`Installed SpaceGravity-X01 v${MOD_VERSION} on Antigravity IDE (${htmlPath}).`);
  console.log(`Verified backup saved at: ${backupPath}`);
  console.log('Reopen Antigravity IDE and press Ctrl+Alt+G (or click Space at bottom-right).');
  return { action, installed: true, patchedHash };
}

if (require.main === module) {
  try {
    runIdeCli();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  MOD_VERSION,
  MARKER_BEGIN,
  MARKER_END,
  resolveWorkbenchHtml,
  injectHtml,
  runIdeCli,
};
