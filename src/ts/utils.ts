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

export function generateQRSVG(text: string, size = 200): string {
  // Minimal QR-like representation using a simple grid pattern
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
  const grid = encodeText(text);
  const rects = grid.map((row, y) => row.map((cell, x) =>
    cell === 'black' ? `<rect x="${x * cellSize}" y="${y * cellSize}" width="${cellSize}" height="${cellSize}" fill="currentColor"/>` : ''
  ).join('')).join('');
  return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" style="color:var(--foreground);width:200px;height:200px;"><rect width="${size}" height="${size}" fill="transparent"/>${rects}</svg>`;
}
