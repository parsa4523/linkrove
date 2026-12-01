// Crisp SVG QR code renderer backed by `uqr` (pure JS, no dangerouslySetInnerHTML).
import { useMemo } from "react";
import { encode } from "uqr";

interface QrCodeProps {
  readonly label?: string;
  readonly size?: number;
  readonly value: string;
}

export const QrCode = ({
  label = "Pairing QR code",
  size = 112,
  value,
}: QrCodeProps) => {
  const qr = useMemo(() => encode(value, { border: 2, ecc: "M" }), [value]);

  const pathData = useMemo(() => {
    const parts: string[] = [];
    for (let y = 0; y < qr.size; y += 1) {
      const row = qr.data[y];
      if (row === undefined) {
        continue;
      }
      for (let x = 0; x < qr.size; x += 1) {
        if (row[x]) {
          parts.push(`M${String(x)},${String(y)}h1v1h-1z`);
        }
      }
    }
    return parts.join("");
  }, [qr]);

  return (
    <svg
      aria-label={label}
      height={size}
      role="img"
      shapeRendering="crispEdges"
      viewBox={`0 0 ${String(qr.size)} ${String(qr.size)}`}
      width={size}
    >
      <rect fill="#ffffff" height={qr.size} width={qr.size} x={0} y={0} />
      <path d={pathData} fill="#111111" />
    </svg>
  );
};
