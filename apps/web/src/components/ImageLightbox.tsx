import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useRef, useState, type TouchEvent as ReactTouchEvent } from 'react';
import { ButtonGroup } from '@/components/arc/button-group/button-group';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import styles from './ImageLightbox.module.css';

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
  const [interacting, setInteracting] = useState(false);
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

  const clampScale = (next: number) => Math.min(4, Math.max(1, next));

  const resetZoom = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleZoomIn = () =>
    setScale((s) => clampScale(Number((s + 0.5).toFixed(2))));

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
      setInteracting(true);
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
      setInteracting(true);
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
    if (
      g.mode === 'pinch' &&
      e.touches.length === 2 &&
      e.touches[0] &&
      e.touches[1]
    ) {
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
    setInteracting(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        title={title}
        description="支持双指缩放与拖动查看老师发布的原图细节"
        className={styles.dialog}
      >
        <div className={styles.body}>
          <div className={styles.toolbar}>
            <span className={styles.hint}>点击倍率可一键还原 100%</span>
            <ButtonGroup
              size="sm"
              label="原图缩放控制"
              items={[
                {
                  id: 'zoom-out',
                  label: '缩小图片',
                  icon: <ZoomOut size={16} strokeWidth={1.75} />,
                  iconOnly: true,
                  disabled: scale <= 1,
                  onSelect: handleZoomOut,
                },
                {
                  id: 'reset',
                  label: '还原缩放比例',
                  content: (
                    <span className={styles.zoomLevel}>
                      {Math.round(scale * 100)}%
                    </span>
                  ),
                  icon: <RotateCcw size={14} strokeWidth={1.75} />,
                  onSelect: resetZoom,
                },
                {
                  id: 'zoom-in',
                  label: '放大图片',
                  icon: <ZoomIn size={16} strokeWidth={1.75} />,
                  iconOnly: true,
                  disabled: scale >= 4,
                  onSelect: handleZoomIn,
                },
              ]}
            />
          </div>

          <div
            className={styles.stage}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <img
              src={imageUrl}
              alt={title}
              draggable={false}
              className={[
                styles.image,
                !interacting ? styles.imageSmooth : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              }}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
