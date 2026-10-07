import { useId } from 'react';
import { HERO_SHEET } from './scene-layout';

export function HeroSprite({ x, y, width, height, frame = 0, onError }: {
  x: number; y: number; width: number; height: number; frame?: number; onError?: () => void;
}) {
  const id = useId().replace(/:/g, '');
  const column = frame % 2;
  const row = Math.floor(frame / 2);
  return <svg x={x - width / 2} y={y - height} width={width} height={height} viewBox={HERO_SHEET.crops[frame]} overflow="hidden" data-sprite="gardener" data-sprite-frame={frame} aria-hidden="true">
    <defs><clipPath id={id + '-cell'}><rect width={HERO_SHEET.cellWidth} height={HERO_SHEET.cellHeight} /></clipPath></defs>
    <g clipPath={'url(#' + id + '-cell)'} transform={frame === 2 ? 'translate(720 0) scale(-1 1)' : undefined}>
      <image href={HERO_SHEET.src} x={-column * HERO_SHEET.cellWidth} y={-row * HERO_SHEET.cellHeight} width={HERO_SHEET.width} height={HERO_SHEET.height} onError={onError} />
    </g>
  </svg>;
}
