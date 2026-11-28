import { useMemo, type JSX } from 'react';
import { encode as encodeQr } from 'uqr';

export interface SharpQrCodeProps {
  value: string;
  label: string;
  sizePx?: number;
  className?: string;
  bgColor?: string;
  fgColor?: string;
}

/**
 * Crisp 0px vector QR renderer (`uqr`, ECC M, 2-module border).
 * Hidden automatically in 0-nit OLED Screen Curtain via `data-curtain-hide="true"`.
 */
export function SharpQrCode({
  value,
  label,
  sizePx = 152,
  className = '',
  bgColor = '#FBFCFA',
  fgColor = '#20231F',
}: SharpQrCodeProps): JSX.Element {
  const qr = useMemo(() => encodeQr(value, { ecc: 'M', border: 2 }), [value]);

  const darkCells = useMemo(() => {
    const cells: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < qr.data.length; y += 1) {
      const row = qr.data[y];
      if (!row) {
        continue;
      }
      for (let x = 0; x < row.length; x += 1) {
        if (row[x]) {
          cells.push({ x, y });
        }
      }
    }
    return cells;
  }, [qr]);

  const mergedClassName = className ? `block ${className}` : 'block';

  return (
    <svg
      role="img"
      aria-label={label}
      data-curtain-hide="true"
      width={sizePx}
      height={sizePx}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className={mergedClassName}
    >
      <rect x={0} y={0} width={qr.size} height={qr.size} fill={bgColor} />
      {darkCells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill={fgColor}
        />
      ))}
    </svg>
  );
}
