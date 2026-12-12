'use strict';

if (typeof document === 'undefined' && typeof importScripts === 'function') {
  importScripts('settings.js');
}

(() => {
  const commandName = 'open-space-cleanup';

  async function open(tab, options, executeScript) {
    if (!Number.isInteger(tab?.id) || tab.id < 0 ||
        globalThis.LCLTSettings?.spaceScopeForUrl(tab.url) !== 'all') {
      throw new Error('Open Space → All → Your items to open the cleanup panel.');
    }

    const target = { tabId: tab.id };
    await executeScript({ target, files: ['space_policy.js', 'space_api.js', 'space_sweep.js'] });
    await executeScript({
      target,
      func: (cleanupOptions) => {
        if (!globalThis.LocalChatGPTSpaceSweep?.start) throw new Error('The Space cleanup module could not be loaded.');
        return globalThis.LocalChatGPTSpaceSweep.start(cleanupOptions);
      },
      args: [options]
    });
  }

  globalThis.LCLTSpaceShortcut = Object.freeze({ open });

  if (typeof document === 'undefined' && globalThis.browser?.commands?.onCommand) {
    const api = globalThis.browser;
    api.commands.onCommand.addListener((command, tab) => {
      if (command !== commandName) return;
      // The command grants access to the tab that received it. Never fall
      // back to a later active tab, or reuse preferences from an older run.
      return open(tab, {}, details => api.scripting.executeScript(details)).catch(() => undefined);
    });
  }
})();
