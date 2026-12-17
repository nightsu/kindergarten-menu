interface PixelRobotMarkProps {
  size?: number;
}

export function PixelRobotMark({ size = 32 }: PixelRobotMarkProps) {
  return (
    <img
      src="/icons/favicon.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: 'block',
        imageRendering: 'pixelated',
      }}
    />
  );
}
