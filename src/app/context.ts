import { createContext } from 'preact';
import { useContext, useEffect, useReducer, useRef } from 'preact/hooks';
import type { AppState, AppStore } from './store';

export const StoreContext = createContext<AppStore>(null as unknown as AppStore);

export function useStore(): AppStore {
  return useContext(StoreContext);
}

/** Підписка на частину стану з перерендером лише при зміні результату селектора. */
export function useApp<T>(selector: (s: AppState) => T, eq: (a: T, b: T) => boolean = Object.is): T {
  const store = useStore();
  const [, force] = useReducer((x: number) => x + 1, 0);
  const selRef = useRef(selector);
  selRef.current = selector;
  const valRef = useRef<T>(selector(store.state));
  valRef.current = selector(store.state);
  useEffect(() => {
    const check = () => {
      const next = selRef.current(store.state);
      if (!eq(valRef.current, next)) {
        valRef.current = next;
        force(0);
      }
    };
    const off = store.subscribe(check);
    // Стан міг змінитися між рендером і підпискою (ефекти запускаються після відмальовування).
    check();
    return off;
  }, [store]);
  return valRef.current;
}

export const shallowArrayEq = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
