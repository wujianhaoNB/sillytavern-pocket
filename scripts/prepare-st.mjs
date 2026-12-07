#!/usr/bin/env node
/**
 * 把 SillyTavern 源码 + 生产依赖塞进 nodejs-project/app
 *
 *   node scripts/prepare-st.mjs                 # 从 GitHub 拉 1.18.0
 *   node scripts/prepare-st.mjs --from D:\SillyTavern   # 用本地这份（推荐，版本一致）
 *   node scripts/prepare-st.mjs --skip-install  # 已经有 node_modules 时跳过 npm ci
 */
'use strict';

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const APP = path.join(ROOT, 'nodejs-project', 'app');
const VERSION = process.env.ST_VERSION || '1.18.0';

const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from');
const localSource = fromIdx >= 0 ? args[fromIdx + 1] : null;
const skipInstall = args.includes('--skip-install');

function run(cmd, cmdArgs, cwd) {
  console.log('$ ' + cmd + ' ' + cmdArgs.join(' '));
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
}

/* ---------- 1. 取源码 ---------- */

if (fs.existsSync(APP)) {
  console.log('清理旧目录: ' + APP);
  fs.rmSync(APP, { recursive: true, force: true });
}
fs.mkdirSync(path.dirname(APP), { recursive: true });

if (localSource) {
  const src = path.resolve(localSource);
  if (!fs.existsSync(path.join(src, 'server.js'))) throw new Error('本地目录不像 SillyTavern: ' + src);
  console.log('从本地复制: ' + src);
  // 只复制运行必需的东西，避免把 .git / chats 拖进来
  const keep = ['server.js', 'package.json', 'package-lock.json', 'src', 'public', 'default', 'plugins.js', 'recover.js', 'index.d.ts'];
  fs.mkdirSync(APP, { recursive: true });
  for (const name of keep) {
    const s = path.join(src, name);
    if (!fs.existsSync(s)) continue;
    fs.cpSync(s, path.join(APP, name), { recursive: true });
  }
  // 本地已有 node_modules 时直接搬过来，省掉一次 npm ci
  const nm = path.join(src, 'node_modules');
  if (fs.existsSync(nm)) {
    console.log('复用本地 node_modules（约 ' + Math.round(dirSize(nm) / 1024 / 1024) + ' MB）');
    fs.cpSync(nm, path.join(APP, 'node_modules'), { recursive: true });
  }
} else {
  console.log('从 GitHub 克隆 SillyTavern ' + VERSION);
  run('git', ['clone', '--depth', '1', '--branch', VERSION,
    'https://github.com/SillyTavern/SillyTavern.git', APP], ROOT);
}

/* ---------- 2. 装依赖 ---------- */

const hasNodeModules = fs.existsSync(path.join(APP, 'node_modules', 'express'));
if (!skipInstall && !hasNodeModules) {
  console.log('安装生产依赖（忽略原生构建脚本）');
  run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], APP);
} else {
  console.log('跳过 npm 安装（' + (hasNodeModules ? '依赖已存在' : '--skip-install') + '）');
}

/* ---------- 3. 打补丁 ---------- */

run('node', [path.join(HERE, 'patch-st.mjs')], ROOT);

console.log('完成。目录大小: ' + Math.round(dirSize(APP) / 1024 / 1024) + ' MB');

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += fs.statSync(p).size;
        } catch {}
      }
    }
  }
  return total;
}
