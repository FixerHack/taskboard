import { t } from '../i18n';
import { Modal } from './Modal';

const KEYS: [string, string][] = [
  ['⌘/Ctrl + K', 'shortcuts.palette'],
  ['C', 'shortcuts.new'],
  ['/', 'shortcuts.search'],
  ['J / K', 'shortcuts.nav'],
  ['E / Enter', 'shortcuts.open'],
  ['A', 'shortcuts.assign'],
  ['⌘/Ctrl + Z', 'shortcuts.undo'],
  ['⇧ + ⌘/Ctrl + Z', 'shortcuts.redo'],
  ['Esc', 'shortcuts.close'],
  ['?', 'shortcuts.help'],
];

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} label={t('shortcuts.title')}>
      <div class="modal__head">
        <h2>{t('shortcuts.title')}</h2>
        <button class="icon-btn" onClick={onClose} aria-label={t('common.close')}>
          ✕
        </button>
      </div>
      <dl class="shortcuts">
        {KEYS.map(([k, d]) => (
          <div key={k}>
            <dt>
              <kbd>{k}</kbd>
            </dt>
            <dd>{t(d)}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
