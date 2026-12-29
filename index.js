// src/shared/protocol.ts
var PLUGIN_NAME = "prompt-optimizer";
var RPC_PREFIX = "/prompt-optimizer";
var OPTIMIZE_ENDPOINT = "optimize";
var MAX_DRAFT_CHARS = 8e3;
var MAX_SESSION_ID_CHARS = 256;
var MAX_OUTPUT_TOKENS = 4096;
var MAX_OUTPUT_CHARS = 128 * 1024;
var MAX_BODY_BYTES = 64 * 1024;
var CALL_TIMEOUT_MS = 9e4;
function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } };
}
function validateOptimizePayload(payload) {
  if (!payload || typeof payload !== "object") {
    return failure("invalid-request", "\u8BF7\u6C42\u53C2\u6570\u65E0\u6548");
  }
  const value = payload;
  const sessionId = typeof value.sessionId === "string" ? value.sessionId.trim() : "";
  if (!sessionId || sessionId.length > MAX_SESSION_ID_CHARS) {
    return failure("invalid-session", "\u4F1A\u8BDD\u6807\u8BC6\u65E0\u6548");
  }
  if (typeof value.draft !== "string") {
    return failure("invalid-draft", "\u63D0\u793A\u8BCD\u5185\u5BB9\u65E0\u6548");
  }
  const draft = value.draft.trim();
  if (!draft) return failure("empty-draft", "\u8BF7\u5148\u8F93\u5165\u8981\u4F18\u5316\u7684\u63D0\u793A\u8BCD");
  if (draft.length > MAX_DRAFT_CHARS) {
    return failure("draft-too-long", `\u63D0\u793A\u8BCD\u8FC7\u957F\uFF0C\u8BF7\u63A7\u5236\u5728 ${MAX_DRAFT_CHARS} \u5B57\u7B26\u4EE5\u5185`);
  }
  return { ok: true, sessionId, draft };
}

// src/host/http.ts
function abortError() {
  const error = new Error("request aborted");
  error.name = "AbortError";
  return error;
}
function readBody(req, limit, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    let settled = false;
    let cleanup = () => {
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value ?? null);
    };
    const onData = (chunk) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => {
      finish(null, tooLarge ? null : Buffer.concat(chunks).toString("utf8"));
    };
    const onError = (error) => finish(error);
    const onAborted = () => finish(abortError());
    const onAbort = () => finish(abortError());
    cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      req.removeListener?.("data", onData);
      req.removeListener?.("end", onEnd);
      req.removeListener?.("error", onError);
      req.removeListener?.("aborted", onAborted);
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
function jsonResponse(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text)
  });
  res.end(text);
}
function isResponseClosed(res) {
  return res.destroyed === true;
}

// src/host/prompt.ts
var SYSTEM_PROMPT = `You are a prompt optimization engine. Rewrite the user's draft so an AI assistant can understand the user's true intent more accurately and complete it more reliably.

Rules:
- Preserve the draft's original language; if the draft mixes languages, keep that mix.
- Preserve every explicit fact, requirement, constraint, name, number, date, path, URL, code snippet, command, file name, and formatting intent. Never invent missing facts, requirements, tools, data, or context.
- Do not answer or execute the draft; only rewrite it as a prompt.
- Clarify vague wording, remove filler and repetition, and organize the request into clear, direct, well-structured instructions. Add structure only when it genuinely improves understanding; keep casual or very short prompts natural and concise.
- If a critical detail is truly ambiguous, state the ambiguity as a brief point to confirm instead of guessing a concrete value. Never fabricate an answer.
- Stay proportional to the draft: do not add unrelated sections, examples, boilerplate, or a role the user did not ask for.
- Output only the optimized prompt text. Do not add explanations, labels, quotes, or Markdown code fences around it.`;
function cleanOptimizedText(value) {
  let out = typeof value === "string" ? value.trim() : "";
  if (!out) return "";
  const fenced = /^```[^\n]*\r?\n([\s\S]*?)\r?\n```$/.exec(out);
  if (fenced) out = fenced[1].trim();
  out = out.replace(
    /^(?:优化后的?提示词|优化结果|优化后的提示词如下|Optimized prompt(?: below)?)\s*[:：]\s*/i,
    ""
  );
  return out.trim();
}

// src/host/optimize.ts
function getService(ctx, serviceName) {
  if (typeof ctx.get === "function") {
    const value = ctx.get(serviceName);
    if (value !== void 0) return value;
  }
  return ctx[serviceName];
}
function logWarn(ctx, message) {
  try {
    const logger = ctx.logger;
    if (logger && typeof logger.warn === "function") logger.warn(message);
  } catch {
  }
}
function isAbortSignal(value) {
  if (!value || typeof value !== "object") return false;
  const signal = value;
  return typeof signal.aborted === "boolean" && typeof signal.addEventListener === "function" && typeof signal.removeEventListener === "function";
}
async function optimizeDraft(ctx, sessionId, draft, externalSignal) {
  const ext = isAbortSignal(externalSignal) ? externalSignal : void 0;
  if (ext?.aborted) return failure("aborted", "\u4F18\u5316\u5DF2\u53D6\u6D88");
  const agents = getService(ctx, "agents");
  const llm = getService(ctx, "llm");
  if (!agents || typeof agents.get !== "function") {
    return failure("service-unavailable", "\u667A\u80FD\u4F53\u670D\u52A1\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
  }
  if (!llm || typeof llm.resolveCallConfig !== "function" || typeof llm.prepareCall !== "function") {
    return failure("service-unavailable", "\u6A21\u578B\u670D\u52A1\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
  }
  let agent;
  try {
    agent = agents.get(sessionId);
  } catch {
    agent = void 0;
  }
  if (!agent) return failure("session-not-found", "\u5F53\u524D\u4F1A\u8BDD\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u4F1A\u8BDD\u540E\u518D\u8BD5");
  let selection;
  try {
    selection = agent.model?.current?.();
  } catch {
    selection = void 0;
  }
  const provider = typeof selection?.provider === "string" ? selection.provider : "";
  const model = typeof selection?.model === "string" ? selection.model : "";
  if (!provider || !model) {
    return failure("model-unavailable", "\u5F53\u524D\u4F1A\u8BDD\u5C1A\u672A\u9009\u62E9\u6A21\u578B\uFF0C\u8BF7\u5148\u5728\u8F93\u5165\u6846\u9009\u62E9\u6A21\u578B");
  }
  const callConfig = { provider, model, maxTokens: MAX_OUTPUT_TOKENS };
  if (typeof selection?.reasoningEffort === "string" && selection.reasoningEffort) {
    callConfig.reasoningEffort = selection.reasoningEffort;
  }
  const controller = new AbortController();
  let timedOut = false;
  let outputTooLong = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CALL_TIMEOUT_MS);
  if (typeof timer.unref === "function") timer.unref();
  const abortFromExternal = () => {
    controller.abort();
  };
  if (ext) {
    if (ext.aborted) controller.abort();
    else ext.addEventListener("abort", abortFromExternal, { once: true });
  }
  const abortedResult = () => timedOut ? failure("timeout", "\u4F18\u5316\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5") : failure("aborted", "\u4F18\u5316\u5DF2\u53D6\u6D88");
  try {
    const base = await llm.resolveCallConfig(callConfig, controller.signal);
    if (controller.signal.aborted) return abortedResult();
    const prepared = await llm.prepareCall(base, controller.signal);
    if (controller.signal.aborted) return abortedResult();
    let text = "";
    let finishReason;
    const stream = prepared.stream({
      ...prepared.config,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: [{ type: "text", text: draft }] }],
      signal: controller.signal
    });
    for await (const chunk of stream) {
      if (controller.signal.aborted) break;
      if (chunk?.type === "text-delta" && typeof chunk.text === "string") {
        if (text.length + chunk.text.length > MAX_OUTPUT_CHARS) {
          outputTooLong = true;
          controller.abort();
          break;
        }
        text += chunk.text;
      } else if (chunk?.type === "finish") {
        finishReason = chunk.reason;
      }
    }
    if (outputTooLong) {
      return failure("output-too-long", "\u4F18\u5316\u7ED3\u679C\u8FC7\u957F\uFF0C\u8BF7\u7F29\u77ED\u63D0\u793A\u8BCD\u540E\u91CD\u8BD5");
    }
    if (timedOut) return failure("timeout", "\u4F18\u5316\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
    if (ext?.aborted || controller.signal.aborted) return failure("aborted", "\u4F18\u5316\u5DF2\u53D6\u6D88");
    const kind = finishReason?.kind;
    if (kind === "aborted") return failure("aborted", "\u4F18\u5316\u5DF2\u53D6\u6D88");
    if (kind === "max-tokens") return failure("max-tokens", "\u4F18\u5316\u7ED3\u679C\u88AB\u622A\u65AD\uFF0C\u8BF7\u7F29\u77ED\u63D0\u793A\u8BCD\u540E\u91CD\u8BD5");
    if (kind === "error") {
      const code = finishReason?.failure?.code;
      logWarn(ctx, `[prompt-optimizer] model error: ${typeof code === "string" ? code : "unknown"}`);
      return failure("model-error", "\u6A21\u578B\u8C03\u7528\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u5F53\u524D\u4F1A\u8BDD\u6240\u9009\u6A21\u578B\u540E\u91CD\u8BD5");
    }
    if (kind !== "stop") return failure("model-error", "\u6A21\u578B\u672A\u6B63\u5E38\u5B8C\u6210\u4F18\u5316\uFF0C\u8BF7\u91CD\u8BD5");
    const prompt = cleanOptimizedText(text);
    if (!prompt) return failure("empty-result", "\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE\u53EF\u7528\u7684\u4F18\u5316\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5");
    return { ok: true, value: { prompt } };
  } catch (error) {
    if (outputTooLong) {
      return failure("output-too-long", "\u4F18\u5316\u7ED3\u679C\u8FC7\u957F\uFF0C\u8BF7\u7F29\u77ED\u63D0\u793A\u8BCD\u540E\u91CD\u8BD5");
    }
    if (timedOut) return failure("timeout", "\u4F18\u5316\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
    if (ext?.aborted || controller.signal.aborted || error?.name === "AbortError") {
      return failure("aborted", "\u4F18\u5316\u5DF2\u53D6\u6D88");
    }
    const record = error;
    const code = typeof record?.code === "string" ? record.code : typeof record?.name === "string" ? record.name : "error";
    logWarn(ctx, `[prompt-optimizer] optimization failed: ${code}`);
    return failure("model-error", "\u6A21\u578B\u8C03\u7528\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u5F53\u524D\u4F1A\u8BDD\u6240\u9009\u6A21\u578B\u540E\u91CD\u8BD5");
  } finally {
    clearTimeout(timer);
    ext?.removeEventListener?.("abort", abortFromExternal);
  }
}
async function handleOptimize(ctx, payload, signal) {
  const validation = validateOptimizePayload(payload);
  if (!validation.ok) return validation;
  return optimizeDraft(ctx, validation.sessionId, validation.draft, signal);
}

// src/host/route.ts
function createHandler(ctx) {
  return (endpoint, payload, signal) => {
    if (endpoint !== OPTIMIZE_ENDPOINT) {
      return Promise.resolve(failure("unknown-endpoint", "\u672A\u77E5\u7684\u63D0\u793A\u8BCD\u4F18\u5316\u64CD\u4F5C"));
    }
    return handleOptimize(ctx, payload, signal);
  };
}
function createLegacyHandler(ctx) {
  const handle = createHandler(ctx);
  return async (endpoint, payload, signal, peer) => {
    if (peer?.principal?.kind !== "owner") {
      return failure("forbidden", "\u4EC5\u5BBF\u4E3B\u6240\u6709\u8005\u53EF\u4EE5\u4F18\u5316\u63D0\u793A\u8BCD");
    }
    return handle(endpoint, payload, signal);
  };
}
function createRouteHandler(ctx, options = {}) {
  const handle = createHandler(ctx);
  return async (req, res, peer) => {
    const controller = new AbortController();
    const abortRequest = () => {
      if (!controller.signal.aborted) controller.abort();
    };
    const onResClose = () => {
      if (res.writableEnded !== true) abortRequest();
    };
    const onReqAborted = () => abortRequest();
    if (typeof res.on === "function") res.on("close", onResClose);
    if (typeof req.on === "function") req.on("aborted", onReqAborted);
    const cleanup = () => {
      if (typeof res.off === "function") res.off("close", onResClose);
      else res.removeListener?.("close", onResClose);
      if (typeof req.off === "function") req.off("aborted", onReqAborted);
      else req.removeListener?.("aborted", onReqAborted);
    };
    try {
      const url = new URL(req.url ?? "/", "http://dsh.internal");
      const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : "";
      if (endpoint !== OPTIMIZE_ENDPOINT) {
        res.writeHead(404);
        res.end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405);
        res.end();
        return;
      }
      if (options.requireOwnerPeer === true) {
        if (peer?.principal?.kind !== "owner") {
          res.writeHead(403);
          res.end("forbidden");
          return;
        }
      } else {
        const rejection = ctx.connection.requestRejection?.({ headers: req.headers });
        if (rejection !== void 0) {
          res.writeHead(rejection);
          res.end(rejection === 401 ? "unauthorized" : "forbidden");
          return;
        }
      }
      const contentType = String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
      if (contentType !== "application/json") {
        res.writeHead(415);
        res.end();
        return;
      }
      let raw;
      try {
        raw = await readBody(req, MAX_BODY_BYTES, controller.signal);
      } catch {
        if (!controller.signal.aborted) {
          res.writeHead(400);
          res.end();
        }
        return;
      }
      if (raw === null) {
        res.writeHead(413);
        res.end();
        return;
      }
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      let rpcId = "invalid-request";
      let payload;
      if (message && typeof message === "object") {
        const record = message;
        if (typeof record.rpcId === "string") rpcId = record.rpcId;
        payload = record.payload;
      }
      let result;
      try {
        result = await handle(endpoint, payload, controller.signal);
      } catch (error) {
        const code = typeof error?.code === "string" ? String(error.code) : "internal-error";
        try {
          ctx.logger?.warn(`[prompt-optimizer] unexpected route failure: ${code}`);
        } catch {
        }
        result = failure("internal-error", "\u63D0\u793A\u8BCD\u4F18\u5316\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
      }
      if (controller.signal.aborted || isResponseClosed(res) || res.writableEnded === true) return;
      jsonResponse(res, 200, { type: "server-response", rpcId, result });
    } finally {
      cleanup();
    }
  };
}

// src/host/index.ts
var name = PLUGIN_NAME;
var inject = ["connection", "webServer", "agents", "llm"];
async function apply(ctx) {
  const webServer = ctx.webServer;
  if (webServer && typeof webServer.register === "function") {
    const legacyAuth = typeof ctx.connection.requestRejection === "function";
    const routeHandler = createRouteHandler(ctx, { requireOwnerPeer: !legacyAuth });
    const register = () => webServer.register(
      legacyAuth ? { kind: "prefix", path: RPC_PREFIX, handler: routeHandler } : { kind: "prefix", path: RPC_PREFIX, auth: "required", handler: routeHandler }
    );
    if (typeof ctx.effect === "function") {
      ctx.effect(register, "prompt-optimizer.route");
    } else {
      register();
    }
    return;
  }
  const rpc = ctx.connection.rpc;
  const handle = rpc?.handle;
  if (typeof handle === "function") {
    const register = () => handle.call(rpc, RPC_PREFIX, createLegacyHandler(ctx));
    if (typeof ctx.effect === "function") {
      ctx.effect(register, "prompt-optimizer.rpc");
    } else {
      register();
    }
  }
}
export {
  apply,
  inject,
  name
};
