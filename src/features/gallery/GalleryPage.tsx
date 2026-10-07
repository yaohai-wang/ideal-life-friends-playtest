import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '../../hooks/useDialogFocus';

interface Example {
  id: string; title: string; direction: string; style: string; story: string; analysis: string;
  pixel: string; future: string;
}

const examples: Example[] = [
  { id: 'health', title: '让身体慢慢舒展的家', direction: '健康', style: '自然', story: '有地方伸展，也有地方歇一歇。', analysis: '这个空间把活动区域留在窗边，绿植和休息区围绕它展开。它表达的理想生活，是每天都有时间照顾身体，也允许自己安静休息。', pixel: '/examples/health-pixel.png', future: '/examples/health-future.jpg' },
  { id: 'learning', title: '每天都能安静阅读的家', direction: '学习', style: '温暖', story: '一盏灯，一本书，一个安静的角落。', analysis: '书桌与书架是房间的中心，窗边仍留着放松的角落。这个选择让持续学习成为日常的一部分，同时保留呼吸和休息的空间。', pixel: '/examples/learning-pixel.png', future: '/examples/learning-future.jpg' },
  { id: 'connection', title: '总有人愿意坐下来的家', direction: '社交', style: '温暖', story: '和朋友吃饭聊天，也能自在独处。', analysis: '宽大的餐桌和相向的座位，把相处放在空间中心。这个家想象的是一种愿意邀请朋友进来、也能自在独处的生活。', pixel: '/examples/connection-pixel.png', future: '/examples/connection-future.jpg' },
];

function ExampleImage({ src, alt, pixel = false }: { src: string; alt: string; pixel?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return failed ? <div className="gallery-image-fallback" role="img" aria-label={alt}>图片暂时无法显示</div> : <img src={src} alt={alt} loading="lazy" className={pixel ? 'gallery-pixel' : undefined} onError={() => setFailed(true)} />;
}

export function GalleryPage() {
  const [direction, setDirection] = useState('全部');
  const [style, setStyle] = useState('全部');
  const [selected, setSelected] = useState<Example>();
  const lastTrigger = useRef<HTMLElement | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  const visible = examples.filter((item) => (direction === '全部' || item.direction === direction) && (style === '全部' || item.style === style));
  function close() { setSelected(undefined); requestAnimationFrame(() => lastTrigger.current?.focus()); }
  useDialogFocus(Boolean(selected), detailRef, close);
  return <main className="page gallery-page"><div className="gallery-intro"><strong>示例作品</strong><span>三个示例小家，逛逛找点灵感。</span></div><div className="gallery-filters"><label>生活方向<select value={direction} onChange={(event) => setDirection(event.target.value)}><option>全部</option><option>健康</option><option>学习</option><option>社交</option></select></label><label>空间风格<select value={style} onChange={(event) => setStyle(event.target.value)}><option>全部</option><option>自然</option><option>温暖</option></select></label><span>{visible.length} 个示例</span></div><div className="gallery-grid">{visible.map((item) => <article className="gallery-card" key={item.id}><button onClick={(event) => { lastTrigger.current = event.currentTarget; setSelected(item); }} aria-label={`查看${item.title}`}><div className="gallery-card__images"><ExampleImage src={item.pixel} alt={`${item.title}的像素空间示例`} pixel /><ExampleImage src={item.future} alt={`${item.title}的 未来的家示例`} /></div><div className="gallery-card__text"><div><span>示例作品</span><span>{item.direction} · {item.style}</span></div><h2>{item.title}</h2><p>{item.story}</p><strong>进去看看 ↗</strong></div></button></article>)}</div>{!visible.length && <div className="gallery-empty"><h2>换个风格看看？</h2><p></p><button className="button" onClick={() => { setDirection('全部'); setStyle('全部'); }}>清除筛选</button></div>}
    {selected && <div className="gallery-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="gallery-detail" role="dialog" aria-modal="true" aria-label={selected.title} ref={detailRef} tabIndex={-1}><header><div><p className="eyebrow">示例作品 · {selected.direction} · {selected.style}</p><h2>{selected.title}</h2></div><button aria-label="返回示例列表" onClick={close}><ControlIcon name="close" /></button></header><p>{selected.story}</p><div className="gallery-detail__images"><figure><ExampleImage src={selected.pixel} alt="像素空间示例大图" pixel /><figcaption>像素空间</figcaption></figure><figure><ExampleImage src={selected.future} alt="未来的家示例大图" /><figcaption>未来的家</figcaption></figure></div><div className="gallery-analysis"><h3>这个家的故事</h3><p>{selected.analysis}</p></div></section></div>}
  </main>;
}
