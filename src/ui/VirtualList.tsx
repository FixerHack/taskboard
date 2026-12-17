// Легка віртуалізація списку з фіксованою висотою рядка.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export function VirtualList<T>({
  items,
  rowHeight,
  render,
  overscan = 8,
  class: cls = '',
  label,
}: {
  items: T[];
  rowHeight: number;
  render: (item: T, index: number) => ComponentChildren;
  overscan?: number;
  class?: string;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const start = Math.max(0, Math.floor(scroll / rowHeight) - overscan);
  const end = Math.min(items.length, Math.ceil((scroll + height) / rowHeight) + overscan);
  return (
    <div
      class={`vlist ${cls}`}
      ref={ref}
      onScroll={(e) => setScroll((e.target as HTMLElement).scrollTop)}
      role="rowgroup"
      aria-label={label}
    >
      <div style={{ height: `${items.length * rowHeight}px`, position: 'relative' }}>
        <div style={{ position: 'absolute', top: `${start * rowHeight}px`, left: '0', right: '0' }}>
          {items.slice(start, end).map((item, i) => render(item, start + i))}
        </div>
      </div>
    </div>
  );
}
