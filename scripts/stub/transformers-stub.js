/**
 * sillytavern-transformers 桩（onnx 后端在 iOS 上跑不起来）
 * 影响范围：本地向量化（embeddings）。云端能力（LLM 对话）完全不受影响。
 */

function notAvailable(what) {
  throw new Error(
    '[pocket] ' + what + ' 在 iOS 包里不可用：本地向量化需要 onnxruntime，已剔除。' +
    '需要在酒馆里把向量化源切到远端（如 OpenAI/自定义 embedding 接口）。'
  );
}

export const env = {
  backends: { onnx: { wasm: {} } },
  allowRemoteModels: true,
  allowLocalModels: false,
};

export class RawImage {
  constructor() {}
}

export function pipeline() {
  notAvailable('transformers.pipeline');
}

export default { env, pipeline, RawImage };
