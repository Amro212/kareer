import './demo.css';
import '../../../../src/targets/extension/materials/index.js';

// Keep the paper in view when the embedded editor opens or reflows on rotation.
// Scroll only this tab, leaving the landing page and the paper's own scroll alone.
const canvas = document.getElementById('editor-section');
const stage = canvas.closest('.document-stage');
new ResizeObserver(() => {
  if (!canvas.clientHeight || stage.offsetHeight < innerHeight) return;
  // Include the toolbar when it fits. On short screens it stays a scroll above the paper.
  const target = stage.offsetHeight > innerHeight ? canvas : stage;
  window.scrollBy(0, target.getBoundingClientRect().top);
}).observe(canvas);
