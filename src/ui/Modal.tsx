import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

export function Modal({
  onClose,
  children,
  label,
  wide,
}: {
  onClose: () => void;
  children: ComponentChildren;
  label: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Завжди актуальний onClose, навіть якщо батько передав нову функцію.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // useLayoutEffect: обробник клавіш є вже в момент, коли модалка зʼявилась на екрані,
  // тож Escape одразу після відкриття не губиться.
  useLayoutEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    el?.querySelector<HTMLElement>('[autofocus], input, textarea, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // Модалка зникне з DOM лише після оновлення маршруту — позначаємо її одразу,
        // щоб глобальні гарячі клавіші (⌘Z тощо) не чекали на це.
        el?.parentElement?.classList.add('is-closing');
        closeRef.current();
      }
      if (e.key === 'Tab' && el) {
        // Фокус-пастка
        const f = [
          ...el.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
          ),
        ];
        if (f.length === 0) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, []);
  return (
    <div
      class="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.currentTarget.classList.add('is-closing');
        closeRef.current();
      }}
    >
      <div
        class={`modal ${wide ? 'modal--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        ref={ref}
      >
        {children}
      </div>
    </div>
  );
}
