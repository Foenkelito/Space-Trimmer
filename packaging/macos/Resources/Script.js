'use strict';

// Called by the existing Safari extension state callback in ViewController.
function show(enabled, useSettingsInsteadOfPreferences) {
  const settings = useSettingsInsteadOfPreferences ? 'Safari Settings' : 'Safari Preferences';
  document.querySelectorAll('[data-settings-label]').forEach(element => { element.textContent = settings; });
  document.querySelector('.state-unknown').textContent = `Enable Space Trimmer in ${settings} → Extensions.`;
  document.querySelector('.state-on').textContent = 'Space Trimmer is enabled in Safari.';
  document.querySelector('.state-off').textContent = `Space Trimmer is disabled. Enable it in ${settings} → Extensions.`;
  document.querySelector('button.open-preferences').textContent = `Open ${settings}…`;
  document.body.classList.toggle('state-on', enabled === true);
  document.body.classList.toggle('state-off', enabled === false);
}

function openPreferences() {
  // Keep the native Swift message contract unchanged.
  webkit.messageHandlers.controller.postMessage('open-preferences');
}

async function copySpaceLink() {
  const address = 'https://chatgpt.com/space?tab=all';
  const status = document.getElementById('copy-status');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(address);
    } else {
      const previousFocus = document.activeElement;
      const input = document.createElement('textarea');
      input.value = address;input.readOnly = true;
      input.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(input);input.select();
      let copied = false;
      try { copied = document.execCommand('copy'); }
      finally { input.remove();previousFocus?.focus(); }
      if (!copied) throw new Error('Clipboard unavailable');
    }
    status.textContent = 'ChatGPT Space link copied.';
  } catch (_) {
    status.textContent = 'Select and copy the address above, then paste it into Safari.';
    document.getElementById('space-address').focus();
  }
}

document.querySelector('button.open-preferences').addEventListener('click', openPreferences);
document.querySelector('button.copy-space-link').addEventListener('click', copySpaceLink);
