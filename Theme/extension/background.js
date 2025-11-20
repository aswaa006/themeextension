// background.js (Manifest V3 service worker safe)
// Reliable theme engine using chrome.alarms and persistent storage

// ====== Config ======
const LOCK_DURATION_MS = 20000;    // 20 seconds lock
const BATCH_WINDOW_MS = 10000;     // 10 seconds collection window
const MAX_TAB_RETRY = 5;           // retries for tab messaging
const RETRY_BASE_MS = 300;         // initial retry delay

// ====== State (service-worker safe) ======
let themes = {};
let batchBuffer = [];
let isLocked = false;
let autoMode = true;
let lastEmotion = "neutral";
let lockEndTime = 0; // epoch ms when lock ends, saved to storage

// timers replaced by alarms. local variables for clarity:
let autoPending = false; // not used for alarm but useful debug

console.log("[Background] service worker start");

// ====== Load themes ======
fetch(chrome.runtime.getURL("themes/emotionThemes.json"))
  .then(r => {
    if (!r.ok) throw new Error("Failed to fetch themes: " + r.status);
    return r.json();
  })
  .then(data => {
    themes = data || {};
    console.log("[Background] Themes loaded:", Object.keys(themes));
  })
  .catch(err => {
    console.error("[Background] Error loading themes:", err);
  });

// ====== Storage sync at startup ======
chrome.storage.local.get(["autoMode", "lastEmotion", "lockEndTime"], (vals) => {
  if (vals.autoMode !== undefined) autoMode = !!vals.autoMode;
  if (vals.lastEmotion) lastEmotion = vals.lastEmotion;
  if (vals.lockEndTime) {
    lockEndTime = vals.lockEndTime;
    if (Date.now() < lockEndTime) {
      isLocked = true;
      // ensure alarm exists to unlock at the right time
      chrome.alarms.create("unlock", { when: lockEndTime });
    } else {
      // expired, clear
      lockEndTime = 0;
      isLocked = false;
      chrome.storage.local.set({ lockEndTime: 0 });
    }
  }
  console.log("[Background] State restored:", { autoMode, lastEmotion, lockEndTime, isLocked });
});

// ====== Helpers ======
function getDominantEmotion(buffer) {
  if (!buffer || buffer.length === 0) return "neutral";
  const counts = {};
  buffer.forEach(e => counts[e] = (counts[e] || 0) + 1);
  return Object.keys(counts).sort((a,b) => counts[b] - counts[a])[0];
}

function saveStatusToStorage() {
  chrome.storage.local.set({
    autoMode,
    lastEmotion,
    lockEndTime: lockEndTime || 0
  }, () => {
    if (chrome.runtime.lastError) {
      console.error("[Background] storage.set error:", chrome.runtime.lastError);
    }
  });
}

// robust sendMessage to a tab with retry (exponential backoff)
function sendMessageToTabWithRetry(tabId, message, attempts = 0) {
  chrome.tabs.sendMessage(tabId, message, (response) => {
    if (chrome.runtime.lastError) {
      // content script not injected or tab not ready; retry a few times
      if (attempts < MAX_TAB_RETRY) {
        const delay = RETRY_BASE_MS * Math.pow(2, attempts);
        setTimeout(() => sendMessageToTabWithRetry(tabId, message, attempts + 1), delay);
      } else {
        // give up for this tab
        // console.debug(`[Background] give up sending to tab ${tabId}:`, chrome.runtime.lastError.message);
      }
    } else {
      // success (response may be undefined if content doesn't reply)
      // console.log(`[Background] message delivered to tab ${tabId}`, response);
    }
  });
}

function applyThemeToAllTabs(emotion) {
  lastEmotion = emotion;
  saveStatusToStorage();

  if (!themes || !themes[emotion]) {
    // fallback: if themes not loaded, don't crash
    console.warn("[Background] No theme available for", emotion);
    return;
  }

  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      // skip special pages where content scripts can't run
      if (!tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("chrome-extension://") || tab.url.startsWith("file://")) return;
      const msg = { type: "APPLY_THEME", emotion, theme: themes[emotion] };
      sendMessageToTabWithRetry(tab.id, msg, 0);
    });
  });
}

// Create unlock alarm at specified ms from epoch
function scheduleUnlockAt(epochMs) {
  chrome.alarms.create("unlock", { when: epochMs });
  lockEndTime = epochMs;
  isLocked = true;
  saveStatusToStorage();
}

// Cancel unlock alarm and clear lock state
function clearLockState() {
  chrome.alarms.clear("unlock", () => {});
  lockEndTime = 0;
  isLocked = false;
  saveStatusToStorage();
  // reset buffers too
  batchBuffer = [];
}

// ====== Process batch (dominant detection) ======
function processEmotionBatch() {
  if (isLocked || !autoMode) return;
  const dominant = getDominantEmotion(batchBuffer);
  batchBuffer = [];
  if (!dominant) return;
  applyThemeToAllTabs(dominant);

  // lock for LOCK_DURATION_MS using alarm
  const unlockAt = Date.now() + LOCK_DURATION_MS;
  scheduleUnlockAt(unlockAt);
}

// ====== Message handler ======
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  try {
    // respond quickly so external callers receive ack
    if (!msg || !msg.type) {
      sendResponse({ status: "ignored" });
      return true;
    }

    // WAKE or DEBUG ping — used by popup/webpage to ensure service worker awake
    if (msg.type === "DEBUG_PING" || msg.type === "WAKE") {
      console.log("[Background] DEBUG/WAKE received:", msg.type);
      sendResponse({ status: "pong" });
      return true;
    }

    if (msg.type === "EMOTION_PREDICTION") {
      if (!isLocked && autoMode) batchBuffer.push(msg.emotion);
      sendResponse({ status: "received" });
      return true;
    }

    if (msg.type === "EMOTION_BATCH") {
      if (autoMode) processEmotionBatch();
      sendResponse({ status: "received" });
      return true;
    }

    if (msg.type === "TOGGLE_AUTO_MODE") {
      autoMode = !!msg.auto;
      if (!autoMode) {
        // clear any scheduled unlock so manual control works
        clearLockState();
      }
      saveStatusToStorage();
      sendResponse({ status: "ok" });
      return true;
    }

    if (msg.type === "MANUAL_APPLY") {
      const emotion = msg.emotion || "neutral";
      applyThemeToAllTabs(emotion);

      // schedule unlock after provided duration or default
      const durationMs = (msg.duration && Number(msg.duration)) ? Number(msg.duration) : LOCK_DURATION_MS;
      const unlockAt = Date.now() + durationMs;
      scheduleUnlockAt(unlockAt);

      sendResponse({ status: "applied", unlockAt });
      return true;
    }

    if (msg.type === "RESET_THEME") {
      applyThemeToAllTabs("neutral");
      clearLockState();
      sendResponse({ status: "reset" });
      return true;
    }

    // default fallback
    sendResponse({ status: "unknown" });
    return true;
  } catch (err) {
    console.error("[Background] onMessage error:", err);
    try { sendResponse({ status: "error", message: String(err) }); } catch (e) {}
    return true;
  }
});

// ====== Alarm handler ======
chrome.alarms.onAlarm.addListener((alarm) => {
  try {
    if (alarm && alarm.name === "unlock") {
      console.log("[Background] unlock alarm fired, clearing lock");
      clearLockState();
    }
  } catch (err) {
    console.error("[Background] onAlarm error:", err);
  }
});

// ====== Handle extension uninstall / cleanup (optional) ======
chrome.runtime.onInstalled.addListener(() => {
  // ensure storage has defaults
  chrome.storage.local.get(["autoMode"], (vals) => {
    if (vals.autoMode === undefined) chrome.storage.local.set({ autoMode: true });
  });
});
