const CANVAS_WIDTH = 4096;
const CANVAS_HEIGHT = 2160;
const CANVAS_BG = '#1a1a21';
const WS_URL = `ws://${location.hostname}:8000/ws/pixels/`;
const FLUSH_INTERVAL = 80;
const MAX_BATCH = 100000;

class PixelCanvas {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = CANVAS_WIDTH;
    this.height = CANVAS_HEIGHT;

    this.pixels = new Map();
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;
    this.minZoom = 0.05;
    this.maxZoom = 40;

    this.tool = 'draw';
    this.color = '#ff4500';
    this.brushSize = 1;

    this.isDrawing = false;
    this.lastCanvasPos = null;
    this.isPanning = false;
    this.panStart = null;
    this.panStartX = 0;
    this.panStartY = 0;

    this.pendingPixels = new Map();
    this.flushTimer = null;
    this.needsRender = true;

    this.ws = null;
    this.reconnectTimer = null;

    this.connect();
    this.bindEvents();
    this.setupToolbar();
    this.resize();
    this.startLoop();
  }

  connect() {
    if (this.ws && this.ws.readyState < 2) return;
    this.setStatus('connecting');
    this.ws = new WebSocket(WS_URL);
    this.ws.onopen = () => {
      this.setStatus('connected');
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
    };
    this.ws.onmessage = (e) => this.handleServerMessage(JSON.parse(e.data));
    this.ws.onclose = () => {
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
    this.ws.onerror = () => {
      this.ws.close();
    };
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.setStatus('connecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2000);
  }

  setStatus(status) {
    const el = document.getElementById('connection-status');
    el.textContent = status;
    el.className = status;
  }

  handleServerMessage(msg) {
    switch (msg.type) {
      case 'snapshot':
        this.loadSnapshot(msg.pixels);
        break;
      case 'paint':
        this.applyRemotePixels(msg.pixels);
        break;
      case 'ack':
        break;
      case 'error':
        console.warn('Server error:', msg.error);
        break;
    }
  }

  loadSnapshot(pixels) {
    this.pixels.clear();
    for (const [key, color] of Object.entries(pixels)) {
      if (color === CANVAS_BG) continue;
      this.pixels.set(key, color);
    }
    this.updatePixelCount();
    this.requestRender();
  }

  applyRemotePixels(pixels) {
    for (const p of pixels) {
      if (p.color === CANVAS_BG) {
        this.pixels.delete(`${p.x}:${p.y}`);
      } else {
        this.pixels.set(`${p.x}:${p.y}`, p.color);
      }
    }
    this.updatePixelCount();
    this.requestRender();
  }

  updatePixelCount() {
    document.getElementById('pixel-count').textContent =
      `${this.pixels.size.toLocaleString()} px`;
  }

  bindEvents() {
    this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.canvas.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
  }

  canvasPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: Math.floor((e.clientX - rect.left) / this.zoom + this.panX),
      y: Math.floor((e.clientY - rect.top) / this.zoom + this.panY),
    };
  }

  onMouseDown(e) {
    if (e.button === 1 || this.spaceDown) {
      this.startPan(e);
      return;
    }
    if (e.button !== 0) return;
    if (this.tool === 'pan') {
      this.startPan(e);
      return;
    }
    this.isDrawing = true;
    this.lastCanvasPos = this.canvasPos(e);
    this.drawAt(this.lastCanvasPos);
    document.getElementById('canvas-container').style.cursor = 'crosshair';
  }

  onMouseMove(e) {
    const pos = this.canvasPos(e);
    this.updateCoords(pos);

    if (this.isPanning) {
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      this.panX = this.panStartX - dx / this.zoom;
      this.panY = this.panStartY - dy / this.zoom;
      this.requestRender();
      return;
    }

    if (this.isDrawing) {
      this.drawStroke(this.lastCanvasPos, pos);
      this.lastCanvasPos = pos;
    }
  }

  onMouseUp(e) {
    if (this.isPanning) {
      this.isPanning = false;
      document.getElementById('canvas-container').style.cursor = '';
      return;
    }
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.lastCanvasPos = null;
    this.flushPending();
    this.updateCursor();
  }

  onWheel(e) {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const worldX = mx / this.zoom + this.panX;
    const worldY = my / this.zoom + this.panY;

    this.zoom *= e.deltaY < 0 ? 1.15 : 1 / 1.15;
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));

    this.panX = worldX - mx / this.zoom;
    this.panY = worldY - my / this.zoom;

    this.updateZoomDisplay();
    this.requestRender();
  }

  startPan(e) {
    this.isPanning = true;
    this.panStart = { x: e.clientX, y: e.clientY };
    this.panStartX = this.panX;
    this.panStartY = this.panY;
    document.getElementById('canvas-container').style.cursor = 'grabbing';
  }

  drawAt(pos) {
    if (!this.isInBounds(pos)) return;
    const half = Math.floor(this.brushSize / 2);
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = pos.x + dx;
        const y = pos.y + dy;
        if (!this.isInBounds({ x, y })) continue;
        const key = `${x}:${y}`;
        const paintColor = this.tool === 'erase' ? CANVAS_BG : this.color;
        if (paintColor === CANVAS_BG) {
          this.pixels.delete(key);
        } else {
          this.pixels.set(key, paintColor);
        }
        this.pendingPixels.set(key, paintColor);
      }
    }
    this.requestRender();
    this.scheduleFlush();
  }

  drawStroke(from, to) {
    const points = bresenhamLine(from.x, from.y, to.x, to.y);
    for (const p of points) {
      this.drawAt(p);
    }
  }

  isInBounds(pos) {
    return pos.x >= 0 && pos.x < this.width && pos.y >= 0 && pos.y < this.height;
  }

  scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushPending();
    }, FLUSH_INTERVAL);
  }

  flushPending() {
    if (this.pendingPixels.size === 0) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingPixels.clear();
      return;
    }

    const pixels = [];
    for (const [key, color] of this.pendingPixels) {
      pixels.push({
        x: parseInt(key.split(':')[0]),
        y: parseInt(key.split(':')[1]),
        color: color,
      });
    }

    this.pendingPixels.clear();

    let offset = 0;
    while (offset < pixels.length) {
      const batch = pixels.slice(offset, offset + MAX_BATCH);
      this.ws.send(JSON.stringify({ type: 'paint', pixels: batch }));
      offset += MAX_BATCH;
    }

    this.updatePixelCount();
  }

  requestRender() {
    this.needsRender = true;
  }

  render() {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;

    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, cw, ch);

    const z = this.zoom;
    const px = this.panX;
    const py = this.panY;

    const canvasSX = -px * z;
    const canvasSY = -py * z;
    const canvasW = this.width * z;
    const canvasH = this.height * z;
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(canvasSX, canvasSY, canvasW, canvasH);

    const startCX = Math.max(0, Math.floor(px));
    const startCY = Math.max(0, Math.floor(py));
    const endCX = Math.min(this.width, Math.ceil(px + cw / z));
    const endCY = Math.min(this.height, Math.ceil(py + ch / z));

    const rows = endCY - startCY;
    const cols = endCX - startCX;
    const cellCount = rows * cols;

    if (cellCount < 500000) {
      for (let cy = startCY; cy < endCY; cy++) {
        for (let cx = startCX; cx < endCX; cx++) {
          const color = this.pixels.get(`${cx}:${cy}`);
          if (!color) continue;
          const sx = (cx - px) * z;
          const sy = (cy - py) * z;
          ctx.fillStyle = color;
          ctx.fillRect(sx, sy, Math.ceil(z), Math.ceil(z));
        }
      }
    } else {
      const imageData = ctx.createImageData(cw, ch);
      const data = imageData.data;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 13;
        data[i + 1] = 13;
        data[i + 2] = 18;
        data[i + 3] = 255;
      }

      const sawX = Math.round(canvasSX);
      const sawY = Math.round(canvasSY);
      const eawX = Math.round(canvasSX + canvasW);
      const eawY = Math.round(canvasSY + canvasH);

      const imgStartX = Math.max(0, sawX);
      const imgStartY = Math.max(0, sawY);
      const imgEndX = Math.min(cw, eawX);
      const imgEndY = Math.min(ch, eawY);

      for (let sy = imgStartY; sy < imgEndY; sy++) {
        for (let sx = imgStartX; sx < imgEndX; sx++) {
          const idx = (sy * cw + sx) * 4;
          data[idx] = 26;
          data[idx + 1] = 26;
          data[idx + 2] = 33;
          data[idx + 3] = 255;
        }
      }

      for (let sy = imgStartY; sy < imgEndY; sy++) {
        const cy = Math.floor(sy / z);
        if (cy < startCY || cy >= endCY) continue;
        for (let sx = imgStartX; sx < imgEndX; sx++) {
          const cx = Math.floor(sx / z);
          if (cx < startCX || cx >= endCX) continue;
          const color = this.pixels.get(`${cx}:${cy}`);
          if (!color) continue;
          const r = parseInt(color.slice(1, 3), 16);
          const g = parseInt(color.slice(3, 5), 16);
          const b = parseInt(color.slice(5, 7), 16);
          const idx = (sy * cw + sx) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(imageData, 0, 0);
    }

    if (z >= 4) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let cy = startCY; cy <= endCY; cy++) {
        const y = (cy - py) * z;
        ctx.moveTo(canvasSX, y);
        ctx.lineTo(canvasSX + canvasW, y);
      }
      for (let cx = startCX; cx <= endCX; cx++) {
        const x = (cx - px) * z;
        ctx.moveTo(x, canvasSY);
        ctx.lineTo(x, canvasSY + canvasH);
      }
      ctx.stroke();
    }

    this.needsRender = false;
  }

  startLoop() {
    const loop = () => {
      if (this.needsRender) this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const container = document.getElementById('canvas-container');
    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.requestRender();
  }

  setupToolbar() {
    document.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setTool(btn.dataset.tool);
      });
    });

    document.getElementById('color-picker').addEventListener('input', (e) => {
      this.color = e.target.value;
    });

    const brushSize = document.getElementById('brush-size');
    brushSize.addEventListener('input', (e) => {
      this.brushSize = parseInt(e.target.value);
      document.getElementById('brush-size-value').textContent = this.brushSize;
    });

    document.getElementById('zoom-in').addEventListener('click', () => {
      this.zoomTo(this.zoom * 1.5);
    });

    document.getElementById('zoom-out').addEventListener('click', () => {
      this.zoomTo(this.zoom / 1.5);
    });

    document.getElementById('zoom-fit').addEventListener('click', () => {
      const container = document.getElementById('canvas-container');
      const zx = container.clientWidth / this.width;
      const zy = container.clientHeight / this.height;
      this.zoomTo(Math.min(zx, zy));
      this.panX = 0;
      this.panY = 0;
      this.requestRender();
    });
  }

  setTool(tool) {
    this.tool = tool;
    this.isDrawing = false;
    document.querySelectorAll('[data-tool]').forEach((b) => b.classList.remove('active'));
    document.querySelector(`[data-tool="${tool}"]`).classList.add('active');
    if (tool === 'erase') {
      document.getElementById('color-picker').disabled = true;
    } else {
      document.getElementById('color-picker').disabled = false;
    }
    this.updateCursor();
  }

  updateCursor() {
    const container = document.getElementById('canvas-container');
    if (this.tool === 'pan' || this.spaceDown) {
      container.style.cursor = 'grab';
    } else {
      container.style.cursor = 'crosshair';
    }
  }

  zoomTo(z) {
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, z));
    this.updateZoomDisplay();
    this.requestRender();
  }

  updateZoomDisplay() {
    document.getElementById('zoom-level').textContent =
      Math.round(this.zoom * 100) + '%';
  }

  updateCoords(pos) {
    document.getElementById('coords').textContent = `${pos.x}, ${pos.y}`;
  }

  onKeyDown(e) {
    if (e.target.tagName === 'INPUT') return;

    switch (e.key.toLowerCase()) {
      case 'd':
        this.setTool('draw');
        break;
      case 'e':
        this.setTool('erase');
        break;
      case 'h':
        this.setTool('pan');
        break;
      case ' ':
        e.preventDefault();
        if (!this.spaceDown) {
          this.spaceDown = true;
          this.updateCursor();
        }
        break;
    }
  }

  onKeyUp(e) {
    if (e.key === ' ') {
      this.spaceDown = false;
      this.updateCursor();
    }
  }
}

function bresenhamLine(x0, y0, x1, y1) {
  const points = [];
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    points.push({ x: x0, y: y0 });
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
  return points;
}

window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('canvas');
  new PixelCanvas(canvas);
});
