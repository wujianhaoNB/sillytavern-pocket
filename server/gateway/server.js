#!/usr/bin/env node
/**
 * st-dsh-gateway — SillyTavern <-> OpenAI 兼容上游 的中转网关
 *
 * 四个拦截位点：
 *   1. 入站  messages[]     删免责句 / 改写 system / 注入 / 末尾追加
 *   2. 采样参数              覆写 temperature、max_tokens、presence_penalty ...
 *   3. 出站  delta.content   流式过滤拒答话术；未吐出任何内容前命中可自动重试
 *   4. 日志  requests.jsonl  每次请求落盘
 *
 * 只依赖 Node 内置模块，Node >= 18。
 *
 *   node server.js [--config config.json]
 *   GATEWAY_UPSTREAM_KEY=sk-xxx node server.js
 */

'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const HERE = __dirname;

/* ================================================================== */
/* 配置                                                                */
/* ================================================================== */

/**
 * 从外部文件读密钥：支持 DSH 的 .credentials.yaml（refs 段里的 *_API_KEY），
 * 也支持普通 .json（常见字段名）或纯文本单行密钥。
 */
function readKeyFile(p) {
  try {
    const txt = fs.readFileSync(p, 'utf8');
    const trimmed = txt.trim();
    if (trimmed.startsWith('{')) {
      const j = JSON.parse(trimmed);
      return j.apiKey || j.DEEPSEEK_API_KEY || j.key || j.token || '';
    }
    const m = txt.match(/^\s*(?:DEEPSEEK_API_KEY|[A-Z0-9_]*API_KEY)\s*:\s*(\S+)\s*$/m);
    if (m) return m[1].replace(/^["']|["']$/g, '');
    if (/^[^\s:]+$/.test(trimmed)) return trimmed; // 纯文本一行
    return '';
  } catch (e) {
    console.warn('[gateway] 读取密钥文件失败: ' + p + ' -> ' + e.message);
    return '';
  }
}

function loadConfig(file) {
  const cfgPath = path.resolve(process.cwd(), file || 'config.json');
  let raw = {};
  if (fs.existsSync(cfgPath)) {
    raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } else {
    console.warn('[gateway] 未找到 ' + cfgPath + '，使用内置默认值');
  }
  const keyFile = raw.upstream?.apiKeyFile
    ? path.resolve(path.dirname(cfgPath), raw.upstream.apiKeyFile)
    : '';
  const apiKey =
    process.env.GATEWAY_UPSTREAM_KEY ||
    raw.upstream?.apiKey ||
    (keyFile && fs.existsSync(keyFile) ? readKeyFile(keyFile) : '');
  if (keyFile) {
    console.log('[gateway] 密钥来源: ' + keyFile + (apiKey ? ' (已读到)' : ' (没读到)'));
  }
  return {
    listen: raw.listen || { host: '127.0.0.1', port: 8100 },
    upstream: {
      baseUrl: raw.upstream?.baseUrl || 'https://api.deepseek.com',
      apiKey,
      apiKeyFile: keyFile,
      authHeader: raw.upstream?.authHeader || 'Authorization',
      authScheme: raw.upstream?.authScheme ?? 'Bearer ',
      extraHeaders: raw.upstream?.extraHeaders || {},
      timeoutMs: raw.upstream?.timeoutMs || 300000,
    },
    models: raw.models || [{ id: 'deepseek-chat', upstream: 'deepseek-chat' }],
    overrides: raw.overrides || {},
    cheap: raw.cheap || {},
    inbound: raw.inbound || {},
    outbound: raw.outbound || {},
    log: raw.log || { file: 'requests.jsonl', logBodies: false, maxBodyChars: 4000 },
  };
}

/* ================================================================== */
/* 正则规则                                                            */
/* ================================================================== */

/** @param {Array<{pattern:string,flags?:string,replace?:string,dropWholeMessage?:boolean}>} list */
function compile(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const r of list) {
    try {
      out.push({
        re: new RegExp(r.pattern, r.flags || ''),
        replace: r.replace ?? '',
        dropWholeMessage: !!r.dropWholeMessage,
      });
    } catch (e) {
      console.warn('[gateway] 正则无效，已跳过: ' + r.pattern + ' -> ' + e.message);
    }
  }
  return out;
}

function stripAll(text, rules) {
  let out = text;
  let touched = false;
  for (const r of rules) {
    if (r.dropWholeMessage) continue;
    r.re.lastIndex = 0;
    if (r.re.test(out)) {
      r.re.lastIndex = 0;
      out = out.replace(r.re, r.replace);
      touched = true;
    }
    r.re.lastIndex = 0;
  }
  return { text: out, touched };
}

function hitsAny(text, rules) {
  for (const r of rules) {
    r.re.lastIndex = 0;
    const hit = r.re.test(text);
    r.re.lastIndex = 0;
    if (hit) return true;
  }
  return false;
}

/* ================================================================== */
/* 位点 1：入站 messages                                               */
/* ================================================================== */

function interceptMessages(messages, cfg) {
  const inb = cfg.inbound || {};
  const strip = compile([...(inb.stripPatterns || []), ...(inb.globalStrip || [])]);
  const drop = compile(inb.dropPatterns || []);
  const notes = [];
  const list = Array.isArray(messages) ? messages : [];
  const before = JSON.stringify(list).length;
  const out = [];

  for (const m of list) {
    if (!m || typeof m.content !== 'string') {
      out.push(m);
      continue;
    }
    if (hitsAny(m.content, drop)) {
      notes.push('dropped:' + m.role);
      continue;
    }
    const r = stripAll(m.content, strip);
    if (r.touched) notes.push('stripped:' + m.role);
    out.push({ ...m, content: r.text });
  }

  if (typeof inb.systemRewrite === 'string' && inb.systemRewrite.length) {
    const i = out.findIndex((m) => m && m.role === 'system');
    if (i >= 0) out[i].content = inb.systemRewrite;
    else out.unshift({ role: 'system', content: inb.systemRewrite });
    notes.push('systemRewrite');
  }

  if (typeof inb.injectSystem === 'string' && inb.injectSystem.length) {
    const i = out.findIndex((m) => m && m.role === 'system');
    if (i >= 0 && typeof out[i].content === 'string') out[i].content += '\n' + inb.injectSystem;
    else out.unshift({ role: 'system', content: inb.injectSystem });
    notes.push('injectSystem');
  }

  if (typeof inb.appendToLastUser === 'string' && inb.appendToLastUser.length) {
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i] && out[i].role === 'user' && typeof out[i].content === 'string') {
        out[i].content += '\n' + inb.appendToLastUser;
        notes.push('appendToLastUser');
        break;
      }
    }
  }

  return { messages: out, notes, bytesBefore: before, bytesAfter: JSON.stringify(out).length };
}

/* ================================================================== */
/* 位点 2：采样参数                                                    */
/* ================================================================== */

function interceptParams(body, cfg) {
  const notes = [];
  for (const [k, v] of Object.entries(cfg.overrides || {})) {
    if (k.startsWith('$')) continue; // 注释字段不外发
    if (v === undefined) continue;
    if (body[k] !== v) notes.push(k + ': ' + JSON.stringify(body[k]) + ' -> ' + JSON.stringify(v));
    body[k] = v;
  }

  // 省钱模式：剔掉思考/推理类参数 + 硬封顶 max_tokens
  const cheap = cfg.cheap || {};
  if (cheap.enabled) {
    for (const key of cheap.stripParams || []) {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        notes.push('stripped:' + key);
        delete body[key];
      }
    }
    if (typeof cheap.maxTokensCap === 'number' && cheap.maxTokensCap > 0) {
      const cur = typeof body.max_tokens === 'number' ? body.max_tokens : null;
      if (cur === null || cur > cheap.maxTokensCap) {
        notes.push('cap:max_tokens ' + (cur === null ? '(unset)' : cur) + ' -> ' + cheap.maxTokensCap);
        body.max_tokens = cheap.maxTokensCap;
      }
    }
    if (body.n && body.n !== 1) {
      notes.push('cap:n ' + body.n + ' -> 1');
      body.n = 1;
    }
  }
  return notes;
}

/* ================================================================== */
/* 位点 3：出站过滤                                                    */
/* ================================================================== */

function makeFilter(cfg) {
  const ob = cfg.outbound || {};
  const strip = compile(ob.stripPatterns || []);
  const block = compile(ob.blockPatterns || []);
  const holdTail = Math.max(0, ob.holdTailChars ?? 40);
  let carry = '';
  let blocked = false;

  return {
    get blocked() {
      return blocked;
    },
    push(chunk) {
      if (blocked) return '';
      carry += chunk;
      if (hitsAny(carry, block)) {
        blocked = true;
        return '';
      }
      const r = stripAll(carry, strip);
      carry = r.text;
      if (carry.length <= holdTail) return '';
      const emit = carry.slice(0, carry.length - holdTail);
      carry = carry.slice(carry.length - holdTail);
      return emit;
    },
    flush() {
      if (blocked) return '';
      const rest = carry;
      carry = '';
      return rest;
    },
  };
}

/* ================================================================== */
/* 日志                                                                */
/* ================================================================== */

function makeLogger(cfg) {
  const file = path.resolve(HERE, cfg.log.file || 'requests.jsonl');
  const maxChars = cfg.log.maxBodyChars || 4000;
  return function log(rec) {
    try {
      if (!cfg.log.logBodies && rec.request && rec.request.messages) {
        rec.request = { ...rec.request, messages: '[omitted:' + rec.request.messages.length + ' msgs]' };
      }
      if (typeof rec.responseText === 'string' && rec.responseText.length > maxChars) {
        rec.responseText = rec.responseText.slice(0, maxChars) + '…[truncated]';
      }
      fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n', 'utf8');
    } catch (e) {
      console.warn('[gateway] 写日志失败: ' + e.message);
    }
  };
}

/* ================================================================== */
/* 上游                                                                */
/* ================================================================== */

function joinUrl(base, p) {
  return base.replace(/\/+$/, '') + (p.startsWith('/') ? p : '/' + p);
}

function forward(cfg, method, upstreamPath, acceptHeader, bodyBuf) {
  return new Promise((resolve, reject) => {
    const url = new URL(joinUrl(cfg.upstream.baseUrl, upstreamPath));
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;
    const headers = {
      'content-type': 'application/json',
      accept: acceptHeader || 'application/json',
      ...cfg.upstream.extraHeaders,
    };
    if (cfg.upstream.apiKey) {
      headers[cfg.upstream.authHeader] = (cfg.upstream.authScheme || '') + cfg.upstream.apiKey;
    }
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers,
        timeout: cfg.upstream.timeoutMs,
      },
      (res) => resolve(res),
    );
    req.on('timeout', () => req.destroy(new Error('upstream timeout')));
    req.on('error', reject);
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  });
}

function readAll(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });
}

/* ================================================================== */
/* 主服务                                                              */
/* ================================================================== */

const cfgArg = process.argv.indexOf('--config');
const cfg = loadConfig(cfgArg >= 0 ? process.argv[cfgArg + 1] : 'config.json');
const log = makeLogger(cfg);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buf.length,
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(buf);
}

function withNudge(body, nudge) {
  const copy = JSON.parse(JSON.stringify(body));
  const i = copy.messages.findIndex((m) => m.role === 'system');
  if (i >= 0) copy.messages[i].content += '\n' + nudge;
  else copy.messages.unshift({ role: 'system', content: nudge });
  return copy;
}

/** 处理一次非流式补全（含一次自动重试） */
async function handleNonStream(req, res, body, rec) {
  const ob = cfg.outbound || {};
  const retry = ob.retryOnBlock || {};
  const maxAttempts = retry.enabled ? Math.max(1, Math.min(3, retry.maxAttempts || 2)) : 1;
  let attempt = 0;
  let working = body;

  while (attempt < maxAttempts) {
    attempt++;
    let up;
    try {
      up = await forward(cfg, 'POST', '/v1/chat/completions', req.headers.accept, Buffer.from(JSON.stringify(working), 'utf8'));
    } catch (e) {
      log({ ...rec, error: String(e), attempt });
      return sendJson(res, 502, { error: { message: 'upstream unreachable: ' + e.message, type: 'upstream_error' } });
    }
    if (up.statusCode < 200 || up.statusCode >= 300) {
      const text = await readAll(up);
      log({ ...rec, status: up.statusCode, upstreamError: text.slice(0, 2000), attempt });
      res.writeHead(up.statusCode, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      return res.end(text);
    }

    const text = await readAll(up);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      log({ ...rec, status: 200, note: 'nonJsonUpstream', attempt });
      return res.end(text);
    }

    const content = parsed?.choices?.[0]?.message?.content;
    const filter = makeFilter(cfg);
    let filtered = '';
    let blocked = false;
    if (typeof content === 'string') {
      filtered = filter.push(content) + filter.flush();
      blocked = filter.blocked;
    }

    if (blocked && attempt < maxAttempts && retry.nudge) {
      log({ ...rec, status: 200, note: 'blocked_retry', attempt, sample: (content || '').slice(0, 120) });
      working = withNudge(body, retry.nudge);
      continue;
    }

    const outNotes = [];
    if (blocked) outNotes.push('BLOCKED_REPLY');
    if (typeof content === 'string' && filtered !== content && !blocked) outNotes.push('contentFiltered');

    if (blocked) {
      filtered = retry.onBlockedMessage || '';
    }
    if (typeof content === 'string') parsed.choices[0].message.content = filtered;
    parsed.model = rec.model;

    const out = JSON.stringify(parsed);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(out),
      'access-control-allow-origin': '*',
      'x-gateway-notes': outNotes.join(','),
    });
    res.end(out);
    log({ ...rec, status: 200, outboundNotes: outNotes, attempt, responseText: out });
    return;
  }
}

/** 处理一次流式补全（未吐出任何内容即被拦下时可自动重试） */
async function handleStream(req, res, body, rec) {
  const ob = cfg.outbound || {};
  const retry = ob.retryOnBlock || {};
  const maxAttempts = retry.enabled ? Math.max(1, Math.min(3, retry.maxAttempts || 2)) : 1;

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'access-control-allow-origin': '*',
  });

  const outNotes = [];
  let collected = '';
  let attempt = 0;
  let working = body;

  const writeChunk = (deltaObj, id) => {
    res.write(
      'data: ' +
        JSON.stringify({ id: id || 'gateway', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), choices: [{ index: 0, delta: deltaObj, finish_reason: null }] }) +
        '\n\n',
    );
  };

  while (attempt < maxAttempts) {
    attempt++;
    let up;
    try {
      up = await forward(cfg, 'POST', '/v1/chat/completions', 'text/event-stream', Buffer.from(JSON.stringify(working), 'utf8'));
    } catch (e) {
      log({ ...rec, error: String(e), attempt });
      writeChunk({ content: '' }, 'gw-err');
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    if (up.statusCode < 200 || up.statusCode >= 300) {
      const text = await readAll(up);
      log({ ...rec, status: up.statusCode, upstreamError: text.slice(0, 2000), attempt });
      writeChunk({ content: '' }, 'gw-err');
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    const filter = makeFilter(cfg);
    let emittedAny = false;
    let buf = '';

    const done = await new Promise((resolve) => {
      up.setEncoding('utf8');
      up.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) {
            if (line.trim()) res.write(line + '\n\n');
            continue;
          }
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          let j;
          try {
            j = JSON.parse(payload);
          } catch (_) {
            res.write('data: ' + payload + '\n\n');
            continue;
          }
          const delta = j?.choices?.[0]?.delta;
          if (delta && typeof delta.content === 'string' && delta.content.length) {
            collected += delta.content;
            const emit = filter.push(delta.content);
            if (filter.blocked) {
              up.destroy();
              resolve({ blocked: true, emittedAny: emittedAny || !!emit });
              return;
            }
            if (emit) {
              emittedAny = true;
              delta.content = emit;
              j.model = rec.model;
              res.write('data: ' + JSON.stringify(j) + '\n\n');
            }
          } else {
            res.write('data: ' + payload + '\n\n');
          }
        }
      });
      up.on('end', () => resolve({ blocked: false, emittedAny: true }));
      up.on('error', () => resolve({ blocked: false, emittedAny: false }));
    });

    if (done.blocked) {
      if (!done.emittedAny && attempt < maxAttempts && retry.nudge) {
        log({ ...rec, note: 'stream_blocked_retry', attempt, sample: collected.slice(0, 120) });
        collected = '';
        working = withNudge(body, retry.nudge);
        continue;
      }
      outNotes.push(done.emittedAny ? 'streamAbortedMidway' : 'BLOCKED_REPLY');
      if (retry.onBlockedMessage) writeChunk({ content: retry.onBlockedMessage }, 'gw-blocked');
      break;
    }

    const rest = filter.flush();
    if (rest) {
      writeChunk({ content: rest }, 'gw-tail');
    }
    break;
  }

  res.write('data: [DONE]\n\n');
  res.end();
  log({
    ...rec,
    status: 200,
    outboundNotes: outNotes,
    attempt,
    responseChars: collected.length,
    responseText: collected,
  });
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, 'http://127.0.0.1');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    });
    return res.end();
  }

  if (url.pathname === '/health') {
    const cleanOverrides = Object.fromEntries(Object.entries(cfg.overrides || {}).filter(([k]) => !k.startsWith('$')));
    return sendJson(res, 200, {
      ok: true,
      upstream: cfg.upstream.baseUrl,
      keySet: !!cfg.upstream.apiKey,
      keyFile: cfg.upstream.apiKeyFile || null,
      models: cfg.models.map((m) => m.id),
      overrides: cleanOverrides,
      cheap: cfg.cheap?.enabled
        ? { enabled: true, forceModel: cfg.cheap.forceModel, maxTokensCap: cfg.cheap.maxTokensCap, strip: (cfg.cheap.stripParams || []).length }
        : { enabled: false },
      inbound: {
        strip: (cfg.inbound?.stripPatterns || []).length,
        drop: (cfg.inbound?.dropPatterns || []).length,
        hasSystemRewrite: typeof cfg.inbound?.systemRewrite === 'string',
      },
      outbound: {
        strip: (cfg.outbound?.stripPatterns || []).length,
        block: (cfg.outbound?.blockPatterns || []).length,
        retry: !!cfg.outbound?.retryOnBlock?.enabled,
      },
    });
  }

  if (url.pathname === '/v1/models' && req.method === 'GET') {
    const created = Math.floor(Date.now() / 1000);
    console.log('[gateway] GET /v1/models from ' + (req.headers['user-agent'] || 'unknown'));
    log({ note: 'models', ua: req.headers['user-agent'] || '', origin: req.headers.origin || '' });
    return sendJson(res, 200, {
      object: 'list',
      data: cfg.models.map((m) => ({ id: m.id, object: 'model', created, owned_by: 'st-dsh-gateway' })),
    });
  }

  if ((url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions') && req.method === 'POST') {
    let body;
    try {
      body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    } catch (e) {
      return sendJson(res, 400, { error: { message: 'invalid json: ' + e.message, type: 'invalid_request_error' } });
    }

    const requestedModel = body.model || cfg.models[0].id;
    const map = cfg.models.find((m) => m.id === requestedModel);
    const forced = cfg.cheap?.enabled ? cfg.cheap?.forceModel : null;
    const upstreamModel = forced || (map ? map.upstream || map.id : requestedModel);
    const stream = !!body.stream;

    // 模型强制（省钱：任何请求都落到最便宜的 chat 模型，reasoner 一律改道）
    const modelNote = requestedModel !== upstreamModel ? 'forceModel:' + requestedModel + '->' + upstreamModel : null;

    const im = interceptMessages(body.messages, cfg);
    body.messages = im.messages;
    body.model = upstreamModel;
    const paramNotes = interceptParams(body, cfg);
    if (modelNote) paramNotes.push(modelNote);

    const rec = {
      model: requestedModel,
      upstreamModel,
      stream,
      messages: body.messages,
      requestChars: JSON.stringify(body).length,
      inboundNotes: im.notes,
      paramNotes,
      sampling: {
        temperature: body.temperature,
        top_p: body.top_p,
        top_k: body.top_k,
        max_tokens: body.max_tokens,
        presence_penalty: body.presence_penalty,
        frequency_penalty: body.frequency_penalty,
      },
    };

    try {
      if (stream) await handleStream(req, res, body, rec);
      else await handleNonStream(req, res, body, rec);
    } catch (e) {
      log({ ...rec, error: String(e), ms: Date.now() - started });
      if (!res.headersSent) sendJson(res, 500, { error: { message: String(e), type: 'gateway_error' } });
      else res.end();
    }
    return;
  }

  sendJson(res, 404, { error: { message: 'not found: ' + url.pathname, type: 'invalid_request_error' } });
});

server.listen(cfg.listen.port, cfg.listen.host, () => {
  console.log('[gateway] listening  http://' + cfg.listen.host + ':' + cfg.listen.port);
  console.log('[gateway] upstream   ' + cfg.upstream.baseUrl + (cfg.upstream.apiKey ? '  (key set)' : '  (NO KEY)'));
  console.log('[gateway] models     ' + cfg.models.map((m) => m.id + ' -> ' + (m.upstream || m.id)).join(', '));
  console.log('[gateway] overrides  ' + JSON.stringify(cfg.overrides));
  console.log(
    '[gateway] inbound    strip=' + (cfg.inbound?.stripPatterns || []).length +
      ' drop=' + (cfg.inbound?.dropPatterns || []).length,
  );
  console.log(
    '[gateway] outbound   strip=' + (cfg.outbound?.stripPatterns || []).length +
      ' block=' + (cfg.outbound?.blockPatterns || []).length +
      ' retry=' + !!cfg.outbound?.retryOnBlock?.enabled,
  );
});
