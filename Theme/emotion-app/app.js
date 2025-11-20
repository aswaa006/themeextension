// ================================
// CONFIG
// ================================
const EXT_ID = chrome.runtime.id;   // your extension ID

const PRED_INTERVAL_MS = 250;   // ~4 FPS
const BATCH_WINDOW_MS = 10000;  // 10 sec buffer collection

let model;
let videoEl;
let emotionBuffer = [];
let lastBatchTime = Date.now();

const EMOTIONS = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"];

// ================================
// STARTUP
// ================================
document.addEventListener("DOMContentLoaded", async () => {
  try {
    videoEl = document.getElementById("webcam");
    if (!videoEl) {
      console.error("Webcam element not found");
      return;
    }

    await setupWebcam(videoEl);
    model = await loadModel();

    console.log("Model loaded, webcam ready, starting prediction loop...");
    startPredictionLoop(videoEl, model);
  } catch (error) {
    console.error("Failed to initialize emotion detection:", error);
  }
});

// ================================
// WEBCAM SETUP
// ================================
async function setupWebcam(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: true });
  video.srcObject = stream;
  return new Promise(resolve => video.onloadedmetadata = () => resolve());
}

// ================================
// LOAD TF.js MODEL
// ================================
async function loadModel() {
  try {
    // Try to load model from detector directory
    const model = await tf.loadLayersModel("./detector/model.json");
    console.log("Model loaded successfully");
    return model;
  } catch (error) {
    console.error("Failed to load model:", error);
    throw error;
  }
}

// ================================
// MAIN PREDICTION LOOP
// ================================
async function startPredictionLoop(videoEl, model) {
  setInterval(async () => {
    try {
      const { emotion, confidence } = await predictEmotionFromFrame(videoEl, model);

      // ----------- SEND SINGLE PREDICTION TO EXTENSION ------------
      chrome.runtime.sendMessage(EXT_ID, {
        type: "EMOTION_PREDICTION",
        emotion,
        confidence
      }, response => {
        if (chrome.runtime.lastError) {
          console.debug("Prediction message error:", chrome.runtime.lastError.message);
        }
      });

      // ----------- BUFFER FOR 10-SEC DOMINANT EMOTION ------------
      emotionBuffer.push(emotion);

      const now = Date.now();
      if (now - lastBatchTime >= BATCH_WINDOW_MS) {
        chrome.runtime.sendMessage(EXT_ID, {
          type: "EMOTION_BATCH",
          buffer: emotionBuffer
        }, response => {
          if (chrome.runtime.lastError) {
            console.debug("Batch message error:", chrome.runtime.lastError.message);
          }
        });

        emotionBuffer = [];
        lastBatchTime = now;
      }
    } catch (error) {
      console.error("Error in prediction loop:", error);
    }
  }, PRED_INTERVAL_MS);
}

// ================================
// PREDICTION FUNCTION
// ================================
async function predictEmotionFromFrame(videoEl, model) {
  // Extract frame as tensor
  const frameTensor = tf.browser.fromPixels(videoEl);

  // Preprocess
  const resized = tf.image.resizeBilinear(frameTensor, [48, 48]);
  const gray = resized.mean(2).toFloat().expandDims(-1);  // [48,48,1]
  const input = gray.expandDims(0).div(255.0);            // [1,48,48,1]

  frameTensor.dispose();
  resized.dispose();
  gray.dispose();

  // Predict
  const predictions = model.predict(input);
  const data = await predictions.data();
  const maxIndex = data.indexOf(Math.max(...data));

  predictions.dispose();
  input.dispose();

  return {
    emotion: EMOTIONS[maxIndex],
    confidence: data[maxIndex]
  };
}
