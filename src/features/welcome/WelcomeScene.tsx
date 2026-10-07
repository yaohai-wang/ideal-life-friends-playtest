import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { EntryFrame } from './entry-scene';
import { HeroSprite } from './HeroSprite';
import { aperturePath, DOOR_CENTER, DOORWAY, doorwayOnScreen, HERO_SIZE, INTERIOR_SRC, portalAperture, WORLD, worldViewBox } from './scene-layout';

export function WelcomeScene({ frame, playing }: { frame: EntryFrame; playing: boolean }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 1440, height: 900 });
  const [imageFailed, setImageFailed] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);
  const [interiorFailed, setInteriorFailed] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setViewport({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const view = worldViewBox(viewport);
  const doorway = doorwayOnScreen(viewport, frame.cameraZoom);
  const portal = portalAperture(viewport, frame.portal, frame.cameraZoom);
  const doorPath = aperturePath({ ...DOORWAY, radius: DOORWAY.width / 2 });
  const aperture = aperturePath(portal);
  const indoorHeight = Math.min(viewport.height * .205, viewport.width * .28);
  const indoorX = viewport.width / 2;
  const indoorY = viewport.height * (.535 + frame.interior.walk * .14);
  const label = !playing ? '小屋融入花圃、果树和菜田，戴草帽提果篮的人物站在室外石径上。'
    : frame.phase === 'walking' || frame.phase === 'opening' ? '人物走向小屋，门自动打开。'
    : frame.phase === 'threshold' ? '人物穿过门框，门内区域扩大为全屏，室外逐渐被遮住。'
    : '人物进入室内玄关，继续走两步，房间界面随后出现。';

  return <><div ref={ref} className="welcome__scene-layers" role="img" aria-label={label}>
    <svg className="welcome__scene" viewBox={[view.x, view.y, view.width, view.height].join(' ')} preserveAspectRatio="none" aria-hidden="true" style={{ opacity: frame.exteriorOpacity }} data-world="garden" data-camera-zoom={frame.cameraZoom}>
      <defs>
        <image id={id + '-world'} href={WORLD.src} width={WORLD.width} height={WORLD.height} onError={() => setImageFailed(true)} />
        <clipPath id={id + '-door'}><path d={doorPath} /></clipPath>
        <mask id={id + '-world-mask'} maskUnits="userSpaceOnUse" x="0" y="0" width={WORLD.width} height={WORLD.height}>
          <rect width={WORLD.width} height={WORLD.height} fill="white" />
          <path d={doorPath} fill="black" />
        </mask>
        <linearGradient id={id + '-sky-seam'} x2="0" y2="1">
          <stop stopColor="var(--entry-sky)" /><stop offset="1" stopColor="var(--entry-sky)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x={view.x} y={view.y} width={view.width} height={view.height} fill="var(--entry-sky)" />
      <g transform={'translate(' + DOOR_CENTER + ' ' + (DOORWAY.top + DOORWAY.height / 2) + ') scale(' + frame.cameraZoom + ') translate(' + -DOOR_CENTER + ' ' + -(DOORWAY.top + DOORWAY.height / 2) + ')'}>
        <use href={'#' + id + '-world'} mask={'url(#' + id + '-world-mask)'} />
        <path d={doorPath} fill="var(--entry-outline)" data-door="automatic" data-open={frame.doorOpen === 1 ? 'true' : 'false'} />
        <path d={doorPath} fill="var(--entry-honey)" opacity={frame.doorOpen * .25} />
        <g transform={'translate(' + DOORWAY.left + ' 0) scale(' + (1 - frame.doorOpen * .9) + ' 1) translate(' + -DOORWAY.left + ' 0)'}>
          <use href={'#' + id + '-world'} clipPath={'url(#' + id + '-door)'} />
        </g>
        <g data-player="you" data-entering={frame.portalVisible} opacity={frame.hero.opacity}>
          <ellipse cx={frame.hero.x} cy={frame.hero.y + 1} rx={HERO_SIZE.width * frame.hero.scale * .28} ry={5 * frame.hero.scale} fill="var(--entry-outline)" opacity=".23" />
          {!heroFailed && <HeroSprite x={frame.hero.x} y={frame.hero.y + frame.hero.bob} width={HERO_SIZE.width * frame.hero.scale} height={HERO_SIZE.height * frame.hero.scale} frame={frame.hero.sprite} onError={() => setHeroFailed(true)} />}
        </g>
      </g>
      {viewport.width <= 760 && <rect y="0" width={WORLD.width} height="48" fill={'url(#' + id + '-sky-seam)'} />}
    </svg>

    <svg className="welcome__portal" viewBox={'0 0 ' + viewport.width + ' ' + viewport.height} preserveAspectRatio="none" aria-hidden="true" style={{ opacity: frame.portalVisible ? 1 : 0 }} data-portal={frame.portalVisible ? 'active' : 'hidden'} data-mask-fullscreen={frame.portal === 1}>
      <defs><clipPath id={id + '-portal'}><path d={aperture} /></clipPath></defs>
      <g clipPath={'url(#' + id + '-portal)'}>
        <rect width={viewport.width} height={viewport.height} fill="var(--entry-parchment)" />
        <g transform={'translate(' + (doorway.left + doorway.width / 2 - viewport.width / 2) * (1 - frame.portal) + ' ' + (doorway.top + doorway.height / 2 - viewport.height * .52) * (1 - frame.portal) + ')'}>
          <g transform={'translate(' + viewport.width / 2 + ' ' + viewport.height * .6 + ') scale(' + frame.interior.cameraZoom + ') translate(' + -viewport.width / 2 + ' ' + -viewport.height * .6 + ')'}>
            {!interiorFailed && <image href={INTERIOR_SRC} width={viewport.width} height={viewport.height} preserveAspectRatio="xMidYMid slice" onError={() => setInteriorFailed(true)} />}
          </g>
          <g data-interior-player="you" data-steps={frame.interior.steps} opacity={frame.interior.opacity}>
            <ellipse cx={indoorX} cy={indoorY} rx={indoorHeight * .15} ry="5" fill="var(--entry-outline)" opacity=".18" />
            {!heroFailed && <HeroSprite x={indoorX} y={indoorY + frame.interior.bob} width={indoorHeight * HERO_SIZE.width / HERO_SIZE.height} height={indoorHeight} frame={frame.interior.sprite} />}
          </g>
        </g>
      </g>
    </svg>
  </div>
  {(imageFailed || heroFailed || interiorFailed) && <p className="welcome__asset-error" role="status">场景画面暂时无法显示，仍可进屋坐坐。</p>}
  </>;
}
