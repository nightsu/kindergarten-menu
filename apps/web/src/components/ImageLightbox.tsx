import { useEffect, useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';

interface ImageLightboxProps {
  imageUrl: string;
  title: string;
  onClose: () => void;
}

function getTouchDistance(
  t1: { clientX: number; clientY: number },
  t2: { clientX: number; clientY: number },
): number {
  return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
}

export function ImageLightbox({
  imageUrl,
  title,
  onClose,
}: ImageLightboxProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const gestureRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startDist: number;
    startScale: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    mode: 'none',
    startDist: 0,
    startScale: 1,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const clampScale = (next: number) => Math.min(4, Math.max(1, next));

  const resetZoom = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleZoomIn = () => setScale((s) => clampScale(Number((s + 0.5).toFixed(2))));
  const handleZoomOut = () => {
    setScale((s) => {
      const next = clampScale(Number((s - 0.5).toFixed(2)));
      if (next === 1) {
        setOffset({ x: 0, y: 0 });
      }
      return next;
    });
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && e.touches[0] && e.touches[1]) {
      gestureRef.current = {
        mode: 'pinch',
        startDist: getTouchDistance(e.touches[0], e.touches[1]),
        startScale: scale,
        startX: 0,
        startY: 0,
        originX: offset.x,
        originY: offset.y,
      };
    } else if (e.touches.length === 1 && e.touches[0] && scale > 1) {
      gestureRef.current = {
        mode: 'pan',
        startDist: 0,
        startScale: scale,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        originX: offset.x,
        originY: offset.y,
      };
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.mode === 'pinch' && e.touches.length === 2 && e.touches[0] && e.touches[1]) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (g.startDist > 0) {
        const nextScale = clampScale(g.startScale * (dist / g.startDist));
        setScale(nextScale);
        if (nextScale === 1) {
          setOffset({ x: 0, y: 0 });
        }
      }
    } else if (g.mode === 'pan' && e.touches.length === 1 && e.touches[0]) {
      const dx = e.touches[0].clientX - g.startX;
      const dy = e.touches[0].clientY - g.startY;
      setOffset({ x: g.originX + dx, y: g.originY + dy });
    }
  };

  const handleTouchEnd = () => {
    gestureRef.current.mode = 'none';
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="原图食谱查看器"
      className="fixed inset-0 z-50 flex flex-col bg-ink/90 text-white"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/15 px-4 py-3">
        <span className="truncate text-[14px] font-medium">{title}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleZoomOut}
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[14px] font-semibold hover:bg-white/25"
            aria-label="缩小"
          >
            −
          </button>
          <button
            type="button"
            onClick={resetZoom}
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[13px] font-medium hover:bg-white/25"
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[14px] font-semibold hover:bg-white/25"
            aria-label="放大"
          >
            +
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-1 rounded-lg bg-accent px-3 py-1.5 text-[14px] font-semibold text-white"
          >
            关闭
          </button>
        </div>
      </div>

      <div
        className="flex flex-1 items-center justify-center overflow-hidden p-3"
        style={{ touchAction: 'none' }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <img
          src={imageUrl}
          alt={title}
          draggable={false}
          className="max-h-full max-w-full select-none rounded-lg shadow-lg"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
            transition:
              gestureRef.current.mode === 'none'
                ? 'transform 150ms ease-out'
                : 'none',
          }}
        />
      </div>

      <p className="pb-3 text-center text-[12px] text-white/75">
        支持双指缩放与拖动查看原图细节
      </p>
    </div>
  );
}
