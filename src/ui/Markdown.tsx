// Markdown рендериться лише через DOMPurify (RETURN_DOM_FRAGMENT — без innerHTML);
// бібліотеки вантажаться ліниво при першому відкритті картки.
import { useEffect, useRef, useState } from 'preact/hooks';

type Renderer = (md: string) => DocumentFragment | null;
let rendererPromise: Promise<Renderer> | null = null;

function loadRenderer(): Promise<Renderer> {
  rendererPromise ??= Promise.all([import('marked'), import('dompurify')]).then(
    ([{ marked }, { default: DOMPurify }]) => {
      DOMPurify.addHook('afterSanitizeAttributes', (node) => {
        if (node.tagName === 'A') {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }
      });
      return (md: string) =>
        DOMPurify.sanitize(marked.parse(md, { async: false, gfm: true, breaks: true }) as string, {
          USE_PROFILES: { html: true },
          // Жодних форм/кнопок (фішинг через опис задачі) та інлайн-стилів (підміна UI).
          FORBID_TAGS: ['form', 'input', 'button', 'select', 'textarea', 'style', 'dialog'],
          FORBID_ATTR: ['style'],
          RETURN_DOM_FRAGMENT: true,
        });
    },
  );
  return rendererPromise!;
}

export function Markdown({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadRenderer().then((render) => {
      if (!alive || !ref.current) return;
      ref.current.replaceChildren(render(text) ?? '');
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [text]);
  return (
    <div>
      {!ready && <p class="muted pre">{text}</p>}
      <div class="markdown" ref={ref} />
    </div>
  );
}
