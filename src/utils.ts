export function escHtml(str: string): string {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

export const formatMoney = (val: number) => 
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val);

export function getRelativeTime(date: string | Date): string {
  const d = new Date(date);
  const now = new Date();
  const diff = Math.floor((now.getTime() - d.getTime()) / 1000);
  
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 2592000) return `${Math.floor(diff / 86400)}d ago`;
  
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function debounce<T extends (...args: any[]) => any>(fn: T, delay: number) {
  let timeout: any;
  return function(this: any, ...args: Parameters<T>) {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn.apply(this, args), delay);
  } as T;
}

export function generateQRSVG(text: string, size = 200): SVGSVGElement {
  // Minimal QR-like representation using a simple grid pattern.
  // Built as DOM nodes so the QR text never reaches innerHTML.
  const modules = 21;
  const cellSize = size / modules;
  const encodeText = (s: string): string[][] => {
    const grid: string[][] = Array.from({ length: modules }, () => Array(modules).fill('white'));
    // Finder patterns
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const isBorder = i === 0 || i === 6 || j === 0 || j === 6;
      const isInner = (i >= 2 && i <= 4 && j >= 2 && j <= 4);
      grid[i][j] = (isBorder || isInner) ? 'black' : 'white';
      grid[i][modules - 1 - j] = (isBorder || isInner) ? 'black' : 'white';
      grid[modules - 1 - i][j] = (isBorder || isInner) ? 'black' : 'white';
    }
    // Data area fill with some pattern
    for (let i = 8; i < modules - 8; i++) for (let j = 8; j < modules - 8; j++) {
      grid[i][j] = ((i + j + s.charCodeAt((i * j) % s.length)) % 3 === 0) ? 'black' : 'white';
    }
    return grid;
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('xmlns', SVG_NS);
  svg.style.color = 'var(--foreground)';
  svg.style.width = '200px';
  svg.style.height = '200px';
  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', 'transparent');
  svg.appendChild(bg);
  const grid = encodeText(text);
  grid.forEach((row, y) => row.forEach((cell, x) => {
    if (cell !== 'black') return;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(x * cellSize));
    rect.setAttribute('y', String(y * cellSize));
    rect.setAttribute('width', String(cellSize));
    rect.setAttribute('height', String(cellSize));
    rect.setAttribute('fill', 'currentColor');
    svg.appendChild(rect);
  }));
  return svg;
}
