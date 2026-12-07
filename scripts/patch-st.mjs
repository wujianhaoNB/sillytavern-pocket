#!/usr/bin/env node
/**
 * 给塞进 App 的酒馆打三处补丁：
 *   1. import.meta.dirname  →  Node 18 不认（仅 Node 21+）
 *   2. tiktoken             →  原生 .node 在 iOS 上不存在，换成纯 JS 桩
 *   3. sillytavern-transformers →  onnx 后端跑不了，换成抛错桩
 *
 * 幂等：重复跑不会叠加改动。
 */
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const APP = path.join(ROOT, 'nodejs-project', 'app');
const STUB_DIR = path.join(HERE, 'stub');

const report = [];

if (!fs.existsSync(APP)) {
  console.error('先跑 scripts/prepare-st.mjs');
  process.exit(1);
}

/* ---------------- 1. import.meta.dirname ---------------- */

function walkJs(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      walkJs(p, out);
    } else if (e.name.endsWith('.js') || e.name.endsWith('.mjs')) {
      out.push(p);
    }
  }
  return out;
}

let patchedDirname = 0;
for (const file of walkJs(path.join(APP, 'src')).concat(walkJs(APP).filter((f) => f.endsWith('server.js')))) {
  let src;
  try {
    src = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (!src.includes('import.meta.dirname')) continue;

  const rel = path.relative(APP, file);
  src = src.replace(/^\uFEFF/, ''); // 去 BOM，否则 ^import 匹配不到
  src = src.replace(/import\.meta\.dirname/g, '__pocketDirname(import.meta.url)');

  const helper = `
import { fileURLToPath as __pocketFileURLToPath } from 'node:url';
import { dirname as __pocketDirnameOf } from 'node:path';
const __pocketDirname = (u) => __pocketDirnameOf(__pocketFileURLToPath(u));
`;
  // 插在第一个 import 行之后；找不到就放文件最前（ESM import 会提升，两种都合法）
  const idx = src.search(/^import .*;$/m);
  if (idx >= 0) {
    const end = src.indexOf('\n', idx);
    const cut = end >= 0 ? end + 1 : src.length;
    src = src.slice(0, cut) + helper + src.slice(cut);
  } else {
    src = helper + src;
  }

  fs.writeFileSync(file, src, 'utf8');
  patchedDirname++;
  report.push('import.meta.dirname → ' + rel);
}

/* ---------------- 2/3. 原生依赖换桩 ---------------- */

function stubPackage(pkgName, stubFile) {
  const candidates = [
    path.join(APP, 'node_modules', pkgName),
    path.join(APP, 'node_modules', '@' + (pkgName.split('/')[0] || ''), pkgName.split('/')[1] || ''),
  ];
  let target = null;
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      target = c;
      break;
    }
  }
  if (!target) {
    // 没装就造一个
    target = path.join(APP, 'node_modules', pkgName);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });

  const pkgJson = {
    name: pkgName,
    version: '0.0.0-pocket-stub',
    type: 'module',
    main: 'index.js',
    exports: { '.': './index.js' },
  };
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(pkgJson, null, 2));
  fs.copyFileSync(path.join(STUB_DIR, stubFile), path.join(target, 'index.js'));

  report.push('换桩 → ' + pkgName);
}

stubPackage('tiktoken', 'tiktoken-stub.js');
stubPackage('sillytavern-transformers', 'transformers-stub.js');

/* ---------------- 4. 清掉误带进来的原生二进制 ---------------- */

let removedNative = 0;
(function dropNative(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) dropNative(p);
    else if (e.name.endsWith('.node')) {
      fs.rmSync(p, { force: true });
      removedNative++;
    }
  }
})(path.join(APP, 'node_modules'));

/* ---------------- 5. 报告 ---------------- */

console.log('补丁结果：');
console.log('  import.meta.dirname 替换: ' + patchedDirname + ' 处');
console.log('  原生 .node 清理: ' + removedNative + ' 个');
for (const line of report) console.log('  - ' + line);

const flag = path.join(APP, '.pocket-patched');
fs.writeFileSync(flag, new Date().toISOString());
