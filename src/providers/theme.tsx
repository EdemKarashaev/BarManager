import { AppState } from 'react-native';
import { start, end, resolveTheme, type Appearance } from '../lib/winter-theme';
export type { Appearance } from '../lib/winter-theme';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'bm:appearance:theme';

export const palettes = {
  winter: {
    background: '#071F1B',
    surface: '#11372F',
    input: '#19483D',
    text: '#FFF9ED',
    muted: '#B9D2C9',
    border: '#487368',
    accent: '#F6D38A',
    primary: '#B62442',
    onPrimary: '#FFFFFF',
    error: '#FFACB3',
    success: '#85E1B1',
  },
  dark: {
    background: '#080809',
    surface: '#171719',
    input: '#202023',
    text: '#FFFFFF',
    muted: '#AAAAAA',
    border: '#36363B',
    accent: '#C7A56B',
    primary: '#D71920',
    onPrimary: '#FFFFFF',
    error: '#EE9EA4',
    success: '#65B88A',
  },
  light: {
    background: '#FFFFFF',
    surface: '#F5F5F5',
    input: '#FFFFFF',
    text: '#000000',
    muted: '#666666',
    border: '#DDDDDD',
    accent: '#CC0014',
    primary: '#CC0014',
    onPrimary: '#FFFFFF',
    error: '#CC0014',
    success: '#187747',
  },
};

const OPT_OUT = 'bm:appearance:winter-2026:off';

type ThemeContextValue = {
  // Keep the two contrast modes for components that only distinguish light and dark.
  mode: ThemeMode;
  appearance: Appearance;
  winterAvailable: boolean;
  colors: typeof palettes.dark;
  setMode: (mode: Appearance) => void;
  storageError: boolean;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark', appearance: 'dark', winterAvailable: false,
  colors: palettes.dark, setMode: () => {}, storageError: false,
});

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const [classic, setClassic] = useState<ThemeMode>('dark');
  const [off, setOff] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [storageError, setStorageError] = useState(false);
  const changed = useRef(false);
  const writes = useRef(Promise.resolve());
  const winterAvailable = now >= start && now < end;
  const appearance = resolveTheme(now, classic, off);

  useEffect(() => {
    let active = true;
    AsyncStorage.multiGet([STORAGE_KEY, OPT_OUT]).then(entries => {
      if (!active || changed.current) return;
      const data = Object.fromEntries(entries);
      setClassic(data[STORAGE_KEY] === 'light' ? 'light' : 'dark');
      setOff(data[OPT_OUT] === '1');
    }).catch(() => { if (active) setStorageError(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (time < end) {
        timer = setTimeout(refresh, Math.min(86400000, (time < start ? start : end) - time));
      }
    }
    refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []);

  function setMode(next: Appearance) {
    const time = Date.now();
    const active = time >= start && time < end;
    setNow(time);
    if (!active && next === 'winter') return;
    changed.current = true;
    const entries: [string, string][] = [];
    if (next !== 'winter') {
      setClassic(next);
      entries.push([STORAGE_KEY, next]);
    }
    if (active) {
      setOff(next !== 'winter');
      entries.push([OPT_OUT, next === 'winter' ? '0' : '1']);
    }
    writes.current = writes.current
      .then(() => AsyncStorage.multiSet(entries))
      .then(() => setStorageError(false))
      .catch(() => setStorageError(true));
  }

  return (
    <ThemeContext.Provider value={{
      mode: appearance === 'light' ? 'light' : 'dark',
      appearance, winterAvailable, colors: palettes[appearance], setMode, storageError,
    }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
