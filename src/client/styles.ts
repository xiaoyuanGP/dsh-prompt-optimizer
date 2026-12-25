/** Inline styles for the composer button and portaled panels. Keep byte-identical. */
export const STYLE_ID = 'dsh-prompt-optimizer-style'

export const CSS_TEXT = `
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
`

export function ensureStyles(doc: Document | undefined): void {
  if (!doc) return
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = doc.createElement('style')
    style.id = STYLE_ID
    style.setAttribute('data-dsh-prompt-optimizer', '')
    doc.head.appendChild(style)
  }
  if (style.textContent !== CSS_TEXT) style.textContent = CSS_TEXT
}
