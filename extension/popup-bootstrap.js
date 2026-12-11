'use strict';

(() => {
  const statusNode = document.getElementById('boot-status');
  const diagnosticNode = document.getElementById('runtime-diagnostic');

  function messageText(value) {
    if (value instanceof Error) return value.message;
    if (value && typeof value === 'object' && typeof value.message === 'string') return value.message;
    return String(value ?? 'Unknown interface error');
  }

  function setMessage(message, kind = 'normal') {
    for (const node of [statusNode, diagnosticNode]) {
      if (!node) continue;
      node.textContent = message;
      node.classList.toggle('success', kind === 'success');
      node.classList.toggle('error', kind === 'error');
    }
  }

  globalThis.LCLTPopupBoot = Object.freeze({
    ready(message = 'Interface ready.') {
      document.documentElement.dataset.lcltPopupReady = 'true';
      document.documentElement.dataset.popupState = 'ready';
      setMessage(message, 'success');
    },
    error(value) {
      document.documentElement.dataset.lcltPopupReady = 'false';
      document.documentElement.dataset.popupState = 'error';
      setMessage(`Interface error: ${messageText(value)}`, 'error');
    }
  });

  globalThis.addEventListener('error', (event) => {
    globalThis.LCLTPopupBoot.error(event.error ?? event.message);
  });

  globalThis.addEventListener('unhandledrejection', (event) => {
    globalThis.LCLTPopupBoot.error(event.reason);
  });
})();
