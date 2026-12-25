"use strict";
(() => {
  // src/shared/protocol.ts
  var PLUGIN_NAME = "prompt-optimizer";
  var CLIENT_MODULE_ID = "dsh-prompt-optimizer";
  var SLOT_NAME = "conversation.input.right";
  var RPC_PREFIX = "/prompt-optimizer";
  var MAX_DRAFT_CHARS = 8e3;
  var MAX_OUTPUT_CHARS = 128 * 1024;
  var MAX_BODY_BYTES = 64 * 1024;
  var DONE_TOAST_MS = 2800;

  // src/client/icons.ts
  function createIcons(React) {
    const h = React.createElement;
    function SparkleIcon() {
      return h(
        "svg",
        {
          className: "dsh-po-icon",
          viewBox: "0 0 16 16",
          width: 14,
          height: 14,
          fill: "none",
          "aria-hidden": "true",
          focusable: "false"
        },
        h("path", {
          d: "M6.5 1.6l1.15 3.25L10.9 6 7.65 7.15 6.5 10.4 5.35 7.15 2.1 6l3.25-1.15L6.5 1.6z",
          fill: "currentColor"
        }),
        h("path", {
          d: "M12 9.4l.65 1.85 1.85.65-1.85.65L12 14.4l-.65-1.85-1.85-.65 1.85-.65L12 9.4z",
          fill: "currentColor",
          opacity: "0.75"
        })
      );
    }
    function CheckIcon() {
      return h(
        "svg",
        {
          className: "dsh-po-icon",
          viewBox: "0 0 16 16",
          width: 14,
          height: 14,
          fill: "none",
          "aria-hidden": "true",
          focusable: "false"
        },
        h("path", {
          d: "M3 8.4l3.1 3.1L13 4.6",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        })
      );
    }
    function CloseIcon() {
      return h(
        "svg",
        {
          viewBox: "0 0 16 16",
          width: 12,
          height: 12,
          fill: "none",
          "aria-hidden": "true",
          focusable: "false"
        },
        h("path", {
          d: "M3.5 3.5l9 9M12.5 3.5l-9 9",
          stroke: "currentColor",
          strokeWidth: 1.6,
          strokeLinecap: "round"
        })
      );
    }
    return { SparkleIcon, CheckIcon, CloseIcon };
  }

  // src/client/component.ts
  var PANEL_ID = "dsh-prompt-optimizer-panel";
  var IDLE = { kind: "idle" };
  function readNoInput() {
    return void 0;
  }
  function createPromptOptimizer(React, deps) {
    const h = React.createElement;
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
    const { SparkleIcon, CheckIcon, CloseIcon } = createIcons(React);
    const { callRpc, portalIntoBody } = deps;
    return function PromptOptimizer(props) {
      const { sessionId, useInput, inputActions } = props;
      const readInput = typeof useInput === "function" ? useInput : readNoInput;
      const input = readInput((state2) => state2);
      const inputRef = useRef(input);
      inputRef.current = input;
      const actionsRef = useRef(inputActions);
      actionsRef.current = inputActions;
      const aliveRef = useRef(true);
      const requestRef = useRef(0);
      const abortRef = useRef(null);
      const wrapperRef = useRef(null);
      const buttonRef = useRef(null);
      const panelRef = useRef(null);
      const [state, setState] = useState(IDLE);
      const [panelPos, setPanelPos] = useState(null);
      useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
          requestRef.current += 1;
          if (abortRef.current) {
            abortRef.current.abort();
            abortRef.current = null;
          }
        };
      }, []);
      useEffect(() => {
        requestRef.current += 1;
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
        }
        setState(IDLE);
        setPanelPos(null);
      }, [sessionId]);
      const focusButton = useCallback(() => {
        const button = buttonRef.current;
        if (!button || typeof button.focus !== "function") return;
        try {
          button.focus({ preventScroll: true });
        } catch {
          button.focus();
        }
      }, []);
      const dismiss = useCallback(
        (refocus) => {
          setState(
            (prev) => prev.kind === "review" || prev.kind === "error" || prev.kind === "done" ? IDLE : prev
          );
          if (refocus) focusButton();
        },
        [focusButton]
      );
      const handleOptimize = useCallback(() => {
        const current = inputRef.current;
        const actions = actionsRef.current;
        if (!sessionId || !current || !actions) return;
        if (current.phase !== "plain") return;
        const raw = typeof current.draft === "string" ? current.draft : "";
        const draft2 = raw.trim();
        if (!draft2 || draft2.length > MAX_DRAFT_CHARS) return;
        const seq = requestRef.current + 1;
        requestRef.current = seq;
        if (abortRef.current) abortRef.current.abort();
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        abortRef.current = controller;
        setPanelPos(null);
        setState({ kind: "running" });
        focusButton();
        Promise.resolve().then(
          () => callRpc("optimize", { sessionId, draft: draft2 }, controller ? controller.signal : void 0)
        ).then((result) => {
          if (!aliveRef.current || requestRef.current !== seq) return;
          if (abortRef.current === controller) abortRef.current = null;
          const res = result;
          if (!res || res.ok !== true) {
            const message = res && res.error && typeof res.error.message === "string" ? res.error.message : "\u4F18\u5316\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5";
            setState({ kind: "error", message });
            return;
          }
          const prompt = res.value && typeof res.value.prompt === "string" ? res.value.prompt.trim() : "";
          if (!prompt) {
            setState({ kind: "error", message: "\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE\u53EF\u7528\u7684\u4F18\u5316\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5" });
            return;
          }
          const latest = inputRef.current;
          const latestActions = actionsRef.current;
          if (!latest || !latestActions) {
            setState({ kind: "error", message: "\u5F53\u524D\u4F1A\u8BDD\u5DF2\u5173\u95ED" });
            return;
          }
          const unchanged = latest.draft === raw && latest.draftRev === current.draftRev;
          const hasReferences = Array.isArray(latest.occurrences) && latest.occurrences.length > 0;
          if (unchanged && latest.phase === "plain" && !hasReferences) {
            try {
              latestActions.setDraft(prompt);
            } catch {
              setState({ kind: "error", message: "\u66FF\u6362\u8F93\u5165\u6846\u5185\u5BB9\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5" });
              return;
            }
            setState({ kind: "done", seq });
            return;
          }
          setState({
            kind: "review",
            prompt,
            originDraft: raw,
            originRev: current.draftRev,
            seq
          });
        }).catch(() => {
          if (!aliveRef.current || requestRef.current !== seq) return;
          if (abortRef.current === controller) abortRef.current = null;
          setState({ kind: "error", message: "\u4F18\u5316\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u8FDE\u63A5\u540E\u91CD\u8BD5" });
        });
      }, [sessionId, focusButton]);
      const applyReview = useCallback(() => {
        if (state.kind !== "review") return;
        const latest = inputRef.current;
        const actions = actionsRef.current;
        if (!latest || !actions) {
          setState({ kind: "error", message: "\u5F53\u524D\u4F1A\u8BDD\u5DF2\u5173\u95ED" });
          return;
        }
        if (latest.phase !== "plain") {
          return;
        }
        try {
          actions.setDraft(state.prompt);
        } catch {
          setState({ kind: "error", message: "\u66FF\u6362\u8F93\u5165\u6846\u5185\u5BB9\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5" });
          return;
        }
        setState({ kind: "done", seq: state.seq });
        focusButton();
      }, [state, focusButton]);
      const draft = input && typeof input.draft === "string" ? input.draft : "";
      const trimmed = draft.trim();
      const tooLong = trimmed.length > MAX_DRAFT_CHARS;
      const busy = state.kind === "running";
      const phaseReady = !!input && input.phase === "plain";
      const disabled = busy || !trimmed || tooLong || !phaseReady;
      let buttonTitle = "\u7528\u5F53\u524D\u4F1A\u8BDD\u5DF2\u9009\u7684\u4E3B\u667A\u80FD\u4F53\u6A21\u578B\u4F18\u5316\u63D0\u793A\u8BCD";
      if (busy) buttonTitle = "\u6B63\u5728\u4F18\u5316\u63D0\u793A\u8BCD\u2026";
      else if (!trimmed) buttonTitle = "\u5148\u8F93\u5165\u63D0\u793A\u8BCD\uFF0C\u518D\u70B9\u51FB\u4F18\u5316";
      else if (!phaseReady) buttonTitle = "\u8F93\u5165\u6846\u6B63\u5728\u63D0\u4EA4\u6D88\u606F\uFF0C\u6682\u4E0D\u53EF\u4F18\u5316";
      else if (tooLong) buttonTitle = `\u63D0\u793A\u8BCD\u8FC7\u957F\uFF0C\u8BF7\u63A7\u5236\u5728 ${MAX_DRAFT_CHARS} \u5B57\u7B26\u4EE5\u5185`;
      const panelOpen = state.kind === "review" || state.kind === "error" || state.kind === "done";
      useLayoutEffect(() => {
        if (!panelOpen) {
          setPanelPos(null);
          return void 0;
        }
        const update = () => {
          const anchor = wrapperRef.current;
          const panel2 = panelRef.current;
          if (!anchor || !panel2) return;
          const rect = anchor.getBoundingClientRect();
          const width = panel2.offsetWidth;
          const height = panel2.offsetHeight;
          const margin = 8;
          const gap = 8;
          const viewportW = window.innerWidth;
          const viewportH = window.innerHeight;
          let left = rect.right - width;
          left = Math.max(margin, Math.min(left, Math.max(margin, viewportW - width - margin)));
          let top = rect.bottom + gap;
          if (top + height > viewportH - margin) {
            const above = rect.top - height - gap;
            top = above >= margin ? above : Math.max(margin, viewportH - height - margin);
          }
          const next = { left: Math.round(left), top: Math.round(top) };
          setPanelPos(
            (prev) => prev && prev.left === next.left && prev.top === next.top ? prev : next
          );
        };
        update();
        window.addEventListener("resize", update);
        window.addEventListener("scroll", update, true);
        return () => {
          window.removeEventListener("resize", update);
          window.removeEventListener("scroll", update, true);
        };
      }, [panelOpen, state, input?.draft, input?.phase, input?.occurrences?.length]);
      useEffect(() => {
        if (!panelOpen) return void 0;
        const onPointerDown = (event) => {
          const target = event.target;
          if (!(target instanceof Node)) return;
          if (wrapperRef.current && wrapperRef.current.contains(target)) return;
          if (panelRef.current && panelRef.current.contains(target)) return;
          setState(
            (prev) => prev.kind === "review" || prev.kind === "error" || prev.kind === "done" ? IDLE : prev
          );
        };
        const onKeyDown = (event) => {
          if (event.key !== "Escape") return;
          setState((prev) => {
            if (prev.kind === "review" || prev.kind === "error" || prev.kind === "done") return IDLE;
            return prev;
          });
          focusButton();
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown);
        return () => {
          document.removeEventListener("pointerdown", onPointerDown, true);
          document.removeEventListener("keydown", onKeyDown);
        };
      }, [panelOpen, focusButton]);
      useEffect(() => {
        if (state.kind !== "done") return void 0;
        const seq = state.seq;
        const timer = setTimeout(() => {
          setState((prev) => prev.kind === "done" && prev.seq === seq ? IDLE : prev);
        }, DONE_TOAST_MS);
        return () => clearTimeout(timer);
      }, [state]);
      if (!sessionId || !input || !inputActions) return null;
      const panelStyle = {
        left: panelPos ? `${panelPos.left}px` : "0px",
        top: panelPos ? `${panelPos.top}px` : "0px",
        visibility: panelPos ? "visible" : "hidden"
      };
      const closeButton = h(
        "button",
        {
          type: "button",
          className: "dsh-po-close",
          "aria-label": "\u5173\u95ED",
          title: "\u5173\u95ED",
          onClick: () => dismiss(true)
        },
        h(CloseIcon, null)
      );
      let panel = null;
      if (state.kind === "done") {
        panel = h(
          "div",
          {
            ref: panelRef,
            id: PANEL_ID,
            className: "dsh-po-panel dsh-po-toast",
            role: "status",
            "aria-live": "polite",
            style: panelStyle
          },
          h(CheckIcon, null),
          h("span", { className: "dsh-po-toast-text" }, "\u5DF2\u66FF\u6362\u4E3A\u4F18\u5316\u540E\u7684\u63D0\u793A\u8BCD")
        );
      } else if (state.kind === "error") {
        const retryDisabled = disabled;
        let retryTitle;
        if (busy) retryTitle = "\u6B63\u5728\u4F18\u5316\u63D0\u793A\u8BCD";
        else if (!trimmed) retryTitle = "\u8BF7\u5148\u8F93\u5165\u63D0\u793A\u8BCD";
        else if (!phaseReady) retryTitle = "\u8F93\u5165\u6846\u6B63\u5728\u63D0\u4EA4\u6D88\u606F\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5";
        else if (tooLong) retryTitle = `\u63D0\u793A\u8BCD\u8FC7\u957F\uFF0C\u8BF7\u63A7\u5236\u5728 ${MAX_DRAFT_CHARS} \u5B57\u7B26\u4EE5\u5185`;
        panel = h(
          "div",
          {
            ref: panelRef,
            id: PANEL_ID,
            className: "dsh-po-panel",
            role: "alert",
            style: panelStyle
          },
          h(
            "div",
            { className: "dsh-po-head" },
            h("span", { className: "dsh-po-title" }, "\u4F18\u5316\u672A\u5B8C\u6210"),
            closeButton
          ),
          h("p", { className: "dsh-po-hint" }, state.message),
          h(
            "div",
            { className: "dsh-po-actions" },
            h(
              "button",
              {
                type: "button",
                className: "dsh-po-action dsh-po-action--ghost",
                onClick: () => dismiss(true)
              },
              "\u5173\u95ED"
            ),
            h(
              "button",
              {
                type: "button",
                className: "dsh-po-action dsh-po-action--primary",
                onClick: handleOptimize,
                disabled: retryDisabled,
                title: retryTitle
              },
              "\u91CD\u8BD5"
            )
          )
        );
      } else if (state.kind === "review") {
        const changed = draft !== state.originDraft || input.draftRev !== state.originRev;
        const hasReferences = Array.isArray(input.occurrences) && input.occurrences.length > 0;
        const notices = [];
        if (changed) notices.push("\u8F93\u5165\u6846\u5185\u5BB9\u5728\u4F18\u5316\u671F\u95F4\u6709\u53D8\u5316\uFF0C\u66FF\u6362\u4F1A\u8986\u76D6\u5F53\u524D\u8F93\u5165\u3002");
        if (input.phase !== "plain") notices.push("\u8F93\u5165\u6846\u6B63\u5728\u63D0\u4EA4\u6D88\u606F\uFF0C\u8BF7\u7B49\u5F85\u53D1\u9001\u5B8C\u6210\u540E\u518D\u66FF\u6362\u3002");
        if (hasReferences) notices.push("\u66FF\u6362\u540E\u4F1A\u79FB\u9664\u8F93\u5165\u6846\u4E2D\u7684\u5F15\u7528\u6216\u6307\u4EE4\u7247\u6BB5\u3002");
        const notice = notices.length > 0 ? notices.join(" ") : "\u786E\u8BA4\u540E\u5C06\u7528\u4F18\u5316\u7ED3\u679C\u66FF\u6362\u8F93\u5165\u6846\u5185\u5BB9\u3002";
        const replaceDisabled = input.phase !== "plain";
        const replaceTitle = replaceDisabled ? "\u8F93\u5165\u6846\u6B63\u5728\u63D0\u4EA4\u6D88\u606F\uFF0C\u8BF7\u7A0D\u540E\u518D\u66FF\u6362" : "\u66FF\u6362\u8F93\u5165\u6846\u4E2D\u7684\u63D0\u793A\u8BCD";
        panel = h(
          "div",
          {
            ref: panelRef,
            id: PANEL_ID,
            className: "dsh-po-panel",
            role: "dialog",
            "aria-label": "\u4F18\u5316\u540E\u7684\u63D0\u793A\u8BCD",
            style: panelStyle
          },
          h(
            "div",
            { className: "dsh-po-head" },
            h("span", { className: "dsh-po-title" }, "\u4F18\u5316\u540E\u7684\u63D0\u793A\u8BCD"),
            closeButton
          ),
          h("p", { className: "dsh-po-hint" }, notice),
          h(
            "div",
            {
              className: "dsh-po-preview",
              tabIndex: 0,
              role: "region",
              "aria-label": "\u4F18\u5316\u7ED3\u679C\u9884\u89C8",
              dir: "auto"
            },
            state.prompt
          ),
          h(
            "div",
            { className: "dsh-po-actions" },
            h(
              "button",
              {
                type: "button",
                className: "dsh-po-action dsh-po-action--ghost",
                onClick: () => dismiss(true)
              },
              "\u53D6\u6D88"
            ),
            h(
              "button",
              {
                type: "button",
                className: "dsh-po-action dsh-po-action--primary",
                onClick: applyReview,
                disabled: replaceDisabled,
                title: replaceTitle
              },
              "\u66FF\u6362\u8F93\u5165\u6846"
            )
          )
        );
      }
      return h(
        "span",
        { className: "dsh-po", ref: wrapperRef },
        h(
          "button",
          {
            ref: buttonRef,
            type: "button",
            className: "dsh-po-btn",
            onClick: handleOptimize,
            disabled,
            title: buttonTitle,
            "aria-label": busy ? "\u6B63\u5728\u4F18\u5316\u63D0\u793A\u8BCD" : "\u4F18\u5316\u63D0\u793A\u8BCD",
            "aria-busy": busy ? "true" : void 0,
            "aria-haspopup": "dialog",
            "aria-expanded": panelOpen ? "true" : "false",
            "aria-controls": panelOpen ? PANEL_ID : void 0,
            "data-state": state.kind
          },
          busy ? h("span", { className: "dsh-po-spin", "aria-hidden": "true" }) : h(SparkleIcon, null),
          h("span", { className: "dsh-po-btn-text" }, "\u4F18\u5316")
        ),
        panel ? portalIntoBody(panel) : null
      );
    };
  }

  // src/client/rpc.ts
  function createHttpRpc() {
    return async (endpoint, payload, signal) => {
      const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const body = {
        type: "client-request",
        rpcId,
        method: endpoint,
        payload
      };
      const response = await fetch(`${RPC_PREFIX}/${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
        signal
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = await response.json();
      const envelope = parsed;
      if (envelope?.type !== "server-response" || envelope.rpcId !== rpcId) {
        throw new Error("\u5BBF\u4E3B\u54CD\u5E94\u4E0E\u8BF7\u6C42\u4E0D\u5339\u914D");
      }
      return envelope.result;
    };
  }

  // src/client/styles.ts
  var STYLE_ID = "dsh-prompt-optimizer-style";
  var CSS_TEXT = `
.dsh-po {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: none;
}
.dsh-po-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-specific-selector, rgba(127, 127, 127, 0.14));
  color: var(--dsw-alias-label-primary, CanvasText);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.dsh-po-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-solid, rgba(127, 127, 127, 0.24));
}
.dsh-po-btn:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-solid, rgba(127, 127, 127, 0.28));
}
.dsh-po-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.dsh-po-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}
.dsh-po-btn-text {
  display: inline-block;
}
.dsh-po-icon {
  display: block;
  flex: none;
}
.dsh-po-spin {
  display: block;
  flex: none;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  border-top-color: transparent;
  animation: dsh-po-rotate 0.8s linear infinite;
}
@keyframes dsh-po-rotate {
  to { transform: rotate(360deg); }
}
.dsh-po-panel {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  width: min(340px, calc(100vw - 16px));
  max-height: calc(100dvh - 16px);
  overflow-y: auto;
  padding: 12px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-specific-menu, Canvas);
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.18));
  color: var(--dsw-alias-label-primary, CanvasText);
  font-size: 12px;
  line-height: 18px;
  text-align: left;
  cursor: default;
}
.dsh-po-toast {
  display: flex;
  align-items: center;
  gap: 6px;
  width: auto;
  max-width: min(320px, calc(100vw - 16px));
  padding: 8px 12px;
}
.dsh-po-toast-text {
  color: var(--dsw-alias-label-secondary, CanvasText);
  white-space: nowrap;
}
.dsh-po-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.dsh-po-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, CanvasText);
  cursor: pointer;
}
.dsh-po-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-close:focus-visible,
.dsh-po-action:focus-visible,
.dsh-po-preview:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}
.dsh-po-hint {
  margin: 0 0 8px;
  color: var(--dsw-alias-label-secondary, CanvasText);
  overflow-wrap: anywhere;
}
.dsh-po-preview {
  max-height: 176px;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0 0 10px;
  padding: 8px 10px;
  box-sizing: border-box;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.10));
  color: var(--dsw-alias-label-primary, CanvasText);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-po-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.dsh-po-action {
  height: 28px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 0;
  border-radius: 999px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.dsh-po-action--primary {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: var(--dsw-alias-label-on-color, #ffffff);
}
.dsh-po-action--primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, #3c59e6);
}
.dsh-po-action--ghost {
  background: transparent;
  color: var(--dsw-alias-label-secondary, CanvasText);
}
.dsh-po-action--ghost:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-action:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-po-spin {
    animation-duration: 2.4s;
  }
  .dsh-po-btn,
  .dsh-po-action {
    transition: none;
  }
}
`;
  function ensureStyles(doc) {
    if (!doc) return;
    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement("style");
      style.id = STYLE_ID;
      style.setAttribute("data-dsh-prompt-optimizer", "");
      doc.head.appendChild(style);
    }
    if (style.textContent !== CSS_TEXT) style.textContent = CSS_TEXT;
  }

  // src/client/plugin.ts
  function createPlugin(requireModule) {
    const React = requireModule("react");
    let createPortal = null;
    let portalResolved = false;
    let callRpc = createHttpRpc();
    const portalIntoBody = (node) => {
      if (typeof document === "undefined" || !document.body) return node;
      if (!portalResolved) {
        portalResolved = true;
        try {
          const ReactDOM = requireModule("react-dom");
          createPortal = ReactDOM && typeof ReactDOM.createPortal === "function" ? ReactDOM.createPortal : null;
        } catch {
          createPortal = null;
        }
      }
      return createPortal ? createPortal(node, document.body) : node;
    };
    const PromptOptimizer = createPromptOptimizer(React, {
      callRpc: (endpoint, payload, signal) => callRpc(endpoint, payload, signal),
      portalIntoBody
    });
    return {
      inject: ["slots"],
      apply(ctx) {
        ensureStyles(typeof document === "undefined" ? void 0 : document);
        const connection = ctx.get("connection");
        if (connection && connection.rpc && typeof connection.rpc.call === "function") {
          const rpc = connection.rpc;
          callRpc = (endpoint, payload, signal) => Promise.resolve(rpc.call(RPC_PREFIX, endpoint, payload, signal));
        }
        ctx.slots.inject(
          SLOT_NAME,
          () => ctx.slots.register(
            {
              name: SLOT_NAME,
              id: PLUGIN_NAME,
              order: 100,
              label: "\u63D0\u793A\u8BCD\u4F18\u5316"
            },
            PromptOptimizer
          )
        );
      }
    };
  }

  // src/client/index.ts
  window.__ModuleLoader__.load({
    id: CLIENT_MODULE_ID,
    factory(requireModule) {
      return createPlugin(requireModule);
    }
  });
})();
