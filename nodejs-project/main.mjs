/**
 * 引擎入口（在 NodeMobile 里跑）
 *
 * 顺序：
 *   1. 校验沙盒目录
 *   2. 补 config.yaml（只补缺的项，不覆盖已有）
 *   3. 起网关 :8100（省钱 / 拦截 / 日志）
 *   4. 起酒馆 :8000
 *
 * 全程只依赖 Node 内置模块 + 包内文件，不联网安装任何东西。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const HOME = process.env.POCKET_HOME || process.cwd();
const ST_DIR = process.env.POCKET_ST_DIR || path.join(HOME, 'st');
const GW_CFG = process.env.POCKET_GATEWAY_CONFIG || path.join(HOME, 'gateway-config.json');

function log(...args) {
  console.log('[pocket]', ...args);
}

function fail(err) {
  console.error('[pocket] FATAL', err && err.stack ? err.stack : err);
}

process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

/* ---------------- 1. 目录 ---------------- */

if (!fs.existsSync(path.join(ST_DIR, 'server.js'))) {
  fail(new Error('找不到酒馆源码：' + ST_DIR));
  process.exit(1);
}

const dataDir = path.join(ST_DIR, 'data');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'default-user'), { recursive: true });

/* ---------------- 2. config.yaml ---------------- */

const cfgPath = path.join(ST_DIR, 'config.yaml');
const wanted = {
  dataRoot: './data',
  listen: true,
  port: 8000,
  whitelistMode: false,
  protocol: { ipv4: true, ipv6: false },
  browserLaunch: { enabled: false },
  enableUserAccounts: false,
  enableServerPlugins: false,
  securityOverride: false,
};

if (!fs.existsSync(cfgPath)) {
  const yaml = [
    '# 由酒馆口袋版生成；只写必要的几项，其余走 ST 默认值',
    'dataRoot: ./data',
    'listen: true',
    'listenAddress:',
    '  ipv4: 127.0.0.1',
    '  ipv6: "[::]"',
    'protocol:',
    '  ipv4: true',
    '  ipv6: false',
    'port: 8000',
    'browserLaunch:',
    '  enabled: false',
    'whitelistMode: false',
    'enableUserAccounts: false',
    'enableServerPlugins: false',
    'securityOverride: false',
    'enableKeepAlive: false',
    'heartbeatInterval: 0',
    '',
  ].join('\n');
  fs.writeFileSync(cfgPath, yaml, 'utf8');
  log('已生成 config.yaml');
} else {
  log('沿用已有 config.yaml');
}

/* ---------------- 3. 网关 ---------------- */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const gwMain = path.join(HERE, 'gateway', 'server.js');
const gwDir = path.dirname(gwMain);

if (fs.existsSync(gwMain)) {
  // 网关是 CJS，且用 __dirname 定位默认日志；这里用绝对配置覆盖
  process.argv = ['node', gwMain, '--config', GW_CFG];
  process.chdir(gwDir);
  try {
    require(gwMain);
    log('网关已启动 :8100');
  } catch (e) {
    fail(e);
  }
} else {
  log('跳过网关（未打包）');
}

/* ---------------- 4. 酒馆 ---------------- */

process.chdir(ST_DIR);
log('工作目录:', process.cwd());

try {
  await import(pathToFileURL(path.join(ST_DIR, 'server.js')).href);
  log('酒馆已启动 :8000');
} catch (e) {
  fail(e);
  process.exit(1);
}

/* ---------------- 5. 心跳日志 ---------------- */

setInterval(() => {
  const mem = Math.round(process.memoryUsage().rss / 1024 / 1024);
  log('alive rss=' + mem + 'MB');
}, 5 * 60 * 1000);
