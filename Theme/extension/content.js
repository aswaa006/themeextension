// content.js — SAFE THEME INJECTOR (No race conditions)

console.log("%c[Emotion Theme Engine] Content Script Loaded", "color:#4CAF50");

// We define these OUTSIDE to avoid ReferenceError
let themeStyleEl = null;
let transitionStyleEl = null;

// Wait until <head> exists
function waitForHead(callback) {
  if (document.head) {
    callback();
  } else {
    requestAnimationFrame(() => waitForHead(callback));
  }
}

waitForHead(() => {
  console.log("[Content] <head> detected, injecting style elements...");

  // Create theme style element (CSS variables)
  themeStyleEl = document.createElement("style");
  themeStyleEl.id = "emotion-theme-style";
  document.head.appendChild(themeStyleEl);

  // Smooth transitions (background, color etc.)
  transitionStyleEl = document.createElement("style");
  transitionStyleEl.textContent = `
    *, body, html {
      transition: 
        background-color 0.5s ease,
        color 0.5s ease,
        border-color 0.5s ease,
        fill 0.5s ease,
        stroke 0.5s ease;
    }
  `;
  document.head.appendChild(transitionStyleEl);

  console.log("[Content] Style elements successfully injected");
});

// Apply theme safely
function applyTheme(theme) {
  if (!theme) return;

  if (!themeStyleEl) {
    console.warn("[Content] themeStyleEl not ready yet. Retrying...");
    // Retry after slight delay until DOM finishes injecting
    setTimeout(() => applyTheme(theme), 50);
    return;
  }

  let cssVars = ":root {";
  Object.keys(theme).forEach(key => {
    cssVars += `--${key}: ${theme[key]};`;
  });
  cssVars += "}";

  themeStyleEl.textContent = cssVars;

  console.log("%c[Content] Theme applied successfully:", 
              "color:#03A9F4", theme);
}

// Listener for messages from background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "APPLY_THEME") {
    applyTheme(msg.theme);
  }
});
