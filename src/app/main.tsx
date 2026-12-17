import { render } from 'preact';
import './styles.css';
import { App } from './App';
import { StoreContext } from './context';
import { AppStore } from './store';
import { services } from './services';
import { applyTheme } from './theme';
import { Storage } from '../storage/db';
import { SyncManager } from '../sync/manager';
import { watchNotifications } from '../features/inbox/browserNotify';
import { getLang } from '../i18n';

async function boot() {
  applyTheme();
  document.documentElement.lang = getLang();
  let storage: Storage | null = null;
  try {
    storage = await Storage.open();
  } catch (err) {
    console.error('IndexedDB unavailable, running in memory', err);
  }
  const store = new AppStore(storage);
  services.sync = new SyncManager(store, storage);
  render(
    <StoreContext.Provider value={store}>
      <App />
    </StoreContext.Provider>,
    document.getElementById('app')!,
  );
  await store.init();
  watchNotifications(store);
  void services.sync.load();
  // Зберегти незбережене перед закриттям вкладки
  window.addEventListener('pagehide', () => void store.flush());

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({ immediate: true });
  }
}

void boot();
