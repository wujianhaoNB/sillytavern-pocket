/**
 * tiktoken 纯 JS 桩（iOS 上没有对应原生二进制）
 * 只在「本地 tokenizer」端点被调到，接入云端模型（DeepSeek）时不会走到这里。
 */

export class Tiktoken {
  constructor(encoding = 'cl100k_base') {
    this.encoding = encoding;
  }
  encode(text) {
    // 粗略估：中文 1 字 ≈ 1 token，英文 4 字符 ≈ 1 token
    return roughTokens(text);
  }
  decode(tokens) {
    if (Array.isArray(tokens)) return tokens.map(() => '').join('');
    return '';
  }
  free() {}
}

export function get_encoding(name = 'cl100k_base') {
  return new Tiktoken(name);
}

export class TiktokenModel {
  constructor(model = 'gpt-4') {
    this.model = model;
  }
  encode(text) {
    return roughTokens(text);
  }
  free() {}
}

export function encoding_for_model(model = 'gpt-4') {
  return new TiktokenModel(model);
}

function roughTokens(text) {
  const s = String(text ?? '');
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = s.length - cjk;
  const n = cjk + Math.ceil(rest / 4);
  return Array.from({ length: n }, (_, i) => i);
}

export default { Tiktoken, get_encoding, encoding_for_model, TiktokenModel };
