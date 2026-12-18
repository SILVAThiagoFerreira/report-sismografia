// Visualizador da prévia do relatório: janela sobre a página com zoom e arraste.
(() => {
  "use strict";

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 6;
  const STEP = 1.25;

  const link = document.getElementById("preview-link");
  const dialog = document.getElementById("viewer");
  const stage = document.getElementById("viewer-stage");
  const img = document.getElementById("viewer-img");
  const level = document.getElementById("viewer-level");
  if (!link || !dialog || typeof dialog.showModal !== "function") return;

  let zoom = 1; // 1 = página inteira visível
  let fitWidth = 0;

  const measureFit = () => {
    const pad = 24;
    const ratio = img.naturalWidth / img.naturalHeight || 1;
    fitWidth = Math.min(stage.clientWidth - pad, (stage.clientHeight - pad) * ratio);
  };

  // Mantém sob o cursor (ou no centro) o mesmo ponto da imagem ao mudar o zoom.
  const setZoom = (next, clientX, clientY) => {
    const stageRect = stage.getBoundingClientRect();
    const x = clientX ?? stageRect.left + stageRect.width / 2;
    const y = clientY ?? stageRect.top + stageRect.height / 2;
    const before = img.getBoundingClientRect();
    const rx = before.width ? (x - before.left) / before.width : 0.5;
    const ry = before.height ? (y - before.top) / before.height : 0.5;
    zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    img.style.width = `${fitWidth * zoom}px`;
    level.textContent = `${Math.round(zoom * 100)}%`;
    const after = img.getBoundingClientRect();
    stage.scrollLeft += after.left + rx * after.width - x;
    stage.scrollTop += after.top + ry * after.height - y;
  };

  const fit = () => {
    measureFit();
    setZoom(1);
  };

  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || !link.getAttribute("href")) return;
    event.preventDefault();
    dialog.showModal();
    img.onload = fit;
    img.src = link.href;
    if (img.complete && img.naturalWidth) fit();
  });

  document.getElementById("viewer-in").addEventListener("click", () => setZoom(zoom * STEP));
  document.getElementById("viewer-out").addEventListener("click", () => setZoom(zoom / STEP));
  level.addEventListener("click", fit);
  document.getElementById("viewer-close").addEventListener("click", () => dialog.close());
  document.getElementById("viewer-window").addEventListener("click", () => {
    window.open(img.src, "_blank", "popup,width=900,height=1000");
  });

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "+" || event.key === "=") setZoom(zoom * STEP);
    else if (event.key === "-") setZoom(zoom / STEP);
    else if (event.key === "0") fit();
  });

  stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    setZoom(zoom * (event.deltaY < 0 ? STEP : 1 / STEP), event.clientX, event.clientY);
  }, { passive: false });

  stage.addEventListener("dblclick", (event) => {
    setZoom(zoom > 1 ? 1 : 2.5, event.clientX, event.clientY);
  });

  // Arraste com um dedo/mouse; pinça com dois dedos.
  const pointers = new Map();
  let pinchDistance = 0;
  const distance = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const release = (event) => pointers.delete(event.pointerId);

  stage.addEventListener("pointerdown", (event) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    stage.setPointerCapture(event.pointerId);
    if (pointers.size === 2) pinchDistance = distance();
  });
  stage.addEventListener("pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      stage.scrollLeft -= event.clientX - last.x;
      stage.scrollTop -= event.clientY - last.y;
    } else if (pointers.size === 2 && pinchDistance > 0) {
      const next = distance();
      const [a, b] = [...pointers.values()];
      setZoom(zoom * (next / pinchDistance), (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinchDistance = next;
    }
  });
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  window.addEventListener("resize", () => { if (dialog.open) fit(); });
})();
