// popup.js — robust popup that wakes service worker and uses storage-based countdown UI

const EXTENSION_ID = chrome.runtime.id;

// DOM elements (will be set on DOMContentLoaded)
let autoToggle, manualSection, activeEmotionEl, modeStatusEl, nextUpdateEl, statusDot, openDetectorBtn;

// local timer for UI countdown (runs in popup only, not in background)
let uiCountdownInterval = null;

document.addEventListener("DOMContentLoaded", () => {
  autoToggle = document.getElementById("autoToggle");
  manualSection = document.getElementById("manualControls");
  activeEmotionEl = document.getElementById("activeEmotion");
  modeStatusEl = document.getElementById("modeStatus");
  nextUpdateEl = document.getElementById("nextUpdate");
  statusDot = document.getElementById("statusDot");
  openDetectorBtn = document.getElementById("openDetector");

  attachEventListeners();
  loadStatusAndStartUI();
});

// Wake service worker helper — returns Promise resolved when SW responds
function wakeServiceWorker() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "WAKE" }, resp => {
      // If SW is not active, Chrome will still wake it for a moment to receive the message.
      // If lastError occurs, we still resolve after short delay to allow worker to start.
      if (chrome.runtime.lastError) {
        console.debug("[Popup] wakeServiceWorker lastError:", chrome.runtime.lastError.message);
        // wait 200ms then resolve (gives SW chance to start)
        setTimeout(() => resolve(true), 200);
      } else {
        resolve(true);
      }
    });
  });
}

// Attach UI event listeners
function attachEventListeners() {
  // Auto toggle
  if (autoToggle) {
    autoToggle.addEventListener("change", async () => {
      const auto = !!autoToggle.checked;
      await wakeServiceWorker();
      chrome.runtime.sendMessage({ type: "TOGGLE_AUTO_MODE", auto }, resp => {
        if (chrome.runtime.lastError) console.debug("[Popup] toggle.error:", chrome.runtime.lastError.message);
      });
      // update local UI/state
      updateModeUI(auto);
      chrome.storage.local.set({ autoMode: auto });
    });
  }

  // Manual buttons
  document.querySelectorAll(".theme-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const emotion = btn.dataset.emotion;
      // wake SW first
      await wakeServiceWorker();
      // send manual apply
      chrome.runtime.sendMessage({ type: "MANUAL_APPLY", emotion, duration: 20000 }, resp => {
        if (chrome.runtime.lastError) {
          console.debug("[Popup] MANUAL_APPLY error:", chrome.runtime.lastError.message);
          return;
        }
        // update UI immediately
        activeEmotionEl.textContent = `${emotion} (manual)`;
        // start UI countdown from lockEndTime returned or from storage
        if (resp && resp.unlockAt) {
          startUICountdown(resp.unlockAt);
        } else {
          // fallback: read lockEndTime from storage
          chrome.storage.local.get("lockEndTime", data => {
            if (data.lockEndTime) startUICountdown(data.lockEndTime);
          });
        }
      });
    });
  });

  // Reset theme
  const resetBtn = document.getElementById("resetTheme");
  if (resetBtn) {
    resetBtn.addEventListener("click", async () => {
      await wakeServiceWorker();
      chrome.runtime.sendMessage({ type: "RESET_THEME" }, resp => {
        if (chrome.runtime.lastError) console.debug("[Popup] RESET_THEME error:", chrome.runtime.lastError.message);
        activeEmotionEl.textContent = "neutral";
        stopUICountdown();
        nextUpdateEl.textContent = "--";
      });
    });
  }

  // Open detector
  if (openDetectorBtn) {
    openDetectorBtn.addEventListener("click", () => {
      chrome.tabs.create({ url: "http://localhost:8000/emotion-app/" });
    });
  }
}

// Load status and start UI countdown
function loadStatusAndStartUI() {
  chrome.storage.local.get(["autoMode", "lastEmotion", "lockEndTime"], data => {
    const auto = (data.autoMode === undefined) ? true : !!data.autoMode;
    autoToggle.checked = auto;
    updateModeUI(auto);
    activeEmotionEl.textContent = data.lastEmotion || "neutral";

    if (data.lockEndTime && data.lockEndTime > Date.now()) {
      startUICountdown(data.lockEndTime);
    } else {
      nextUpdateEl.textContent = "--";
    }
  });

  // Also poll storage updates occasionally while popup is open
  // (background updates storage when locks are scheduled/cleared)
  if (uiCountdownInterval) clearInterval(uiCountdownInterval);
  uiCountdownInterval = setInterval(() => {
    chrome.storage.local.get("lockEndTime", data => {
      if (data.lockEndTime && data.lockEndTime > Date.now()) {
        startUICountdown(data.lockEndTime);
      }
    });
  }, 1000);
}

function updateModeUI(auto) {
  if (!modeStatusEl || !manualSection || !statusDot) return;
  if (auto) {
    modeStatusEl.textContent = "Auto";
    statusDot.classList.remove("off");
    statusDot.classList.add("on");
    manualSection.classList.add("hidden");
  } else {
    modeStatusEl.textContent = "Manual";
    statusDot.classList.add("off");
    statusDot.classList.remove("on");
    manualSection.classList.remove("hidden");
  }
}

// UI countdown (popup-only) — uses lockEndTime (epoch ms)
function startUICountdown(lockEndEpochMs) {
  if (!nextUpdateEl) return;
  stopUICountdown(); // clear previous
  function tick() {
    const secsLeft = Math.max(0, Math.round((lockEndEpochMs - Date.now()) / 1000));
    if (secsLeft <= 0) {
      nextUpdateEl.textContent = "--";
      stopUICountdown();
      // refresh status from storage once more
      chrome.storage.local.get(["lastEmotion", "lockEndTime"], d => {
        activeEmotionEl.textContent = d.lastEmotion || "neutral";
      });
      return;
    }
    nextUpdateEl.textContent = `${secsLeft} sec`;
  }
  tick();
  uiCountdownInterval = setInterval(tick, 1000);
}

function stopUICountdown() {
  if (uiCountdownInterval) {
    clearInterval(uiCountdownInterval);
    uiCountdownInterval = null;
  }
}
