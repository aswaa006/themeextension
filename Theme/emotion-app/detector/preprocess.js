// Preprocessing utilities for emotion detection

function preprocessFrame(frameTensor) {
  // Resize to 48x48
  const resized = tf.image.resizeBilinear(frameTensor, [48, 48]);
  
  // Convert to grayscale
  const gray = resized.mean(2).toFloat().expandDims(-1);
  
  // Normalize to [0, 1]
  const normalized = gray.div(255.0);
  
  // Add batch dimension
  return normalized.expandDims(0);
}

// Export for use in app.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { preprocessFrame };
}