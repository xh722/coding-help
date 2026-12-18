(() => {
  'use strict';
  const bridge = window.localRebuild;
  const selection = document.getElementById('selection');
  const hint = document.getElementById('hint');
  let start = null;
  let current = null;
  let submitted = false;

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function point(event) {
    return { x: clamp(Math.round(event.clientX), 0, Math.round(window.innerWidth)), y: clamp(Math.round(event.clientY), 0, Math.round(window.innerHeight)) };
  }

  function getRegion() {
    if (!start || !current) return null;
    const x = Math.min(start.x, current.x);
    const y = Math.min(start.y, current.y);
    const width = Math.abs(current.x - start.x);
    const height = Math.abs(current.y - start.y);
    return { x, y, width, height };
  }

  function render() {
    const region = getRegion();
    if (!region || region.width < 1 || region.height < 1) {
      selection.style.display = 'none';
      return;
    }
    selection.style.display = 'block';
    selection.style.left = `${region.x}px`;
    selection.style.top = `${region.y}px`;
    selection.style.width = `${region.width}px`;
    selection.style.height = `${region.height}px`;
  }

  async function cancel() {
    if (submitted) return;
    submitted = true;
    try { await bridge.invoke('capture.region-cancel'); } catch { window.close(); }
  }

  async function submit() {
    const region = getRegion();
    if (submitted || !region || region.width < 2 || region.height < 2) return;
    submitted = true;
    hint.textContent = 'Recognizing selected region…';
    try { await bridge.invoke('capture.region-selected', region); } catch { window.close(); }
  }

  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || submitted) return;
    start = point(event);
    current = start;
    document.body.setPointerCapture?.(event.pointerId);
    render();
  });
  document.addEventListener('pointermove', (event) => {
    if (!start || submitted) return;
    current = point(event);
    render();
  });
  document.addEventListener('pointerup', (event) => {
    if (!start || submitted || event.button !== 0) return;
    current = point(event);
    render();
    submit();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
  });
  window.addEventListener('blur', () => { if (!submitted) cancel(); });
  window.focus();
})();
