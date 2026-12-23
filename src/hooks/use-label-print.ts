import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  canRetryPrint,
  enqueuePrint,
  fetchPrintJob,
  verifyPrintRetry,
  type PrintJob,
  type PrintLabelData,
} from '@/lib/print-api';

type PrintRequest = {
  id: string;
  locationId: string;
  label: PrintLabelData;
  copies: number;
};

type SavedPrint = {
  version: 1;
  userId: string;
  request: PrintRequest;
  job: PrintJob | null;
};

const activeOperations = new Set<string>();

function storageKey(userId: string) {
  return `barmanager:print:pending:v1:${userId}`;
}

function terminal(job: PrintJob | null) {
  return !!job && [
    'submitted',
    'failed',
    'expired',
    'uncertain',
    'cancelled',
  ].includes(job.status);
}

export function useLabelPrint(userId: string | null) {
  const saved = useRef<SavedPrint | null>(null);
  const generation = useRef(0);
  const currentUser = useRef(userId);

  useLayoutEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  const [owner, setOwner] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [storageFailed, setStorageFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<PrintJob | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const [previousUser, setPreviousUser] = useState<string | null | undefined>(undefined);
  if (previousUser !== userId) {
    setPreviousUser(userId);
    setOwner(null);
    setRestoring(!!userId);
    setStorageFailed(false);
    setBusy(false);
    setJob(null);
    setError('');
    setPending(false);
  }

  useEffect(() => {
    const revision = ++generation.current;
    let alive = true;

    saved.current = null;

    if (!userId) return;

    async function restore() {
      const id = userId!;

      try {
        while (activeOperations.has(id)) {
          await new Promise(resolve =>
            setTimeout(resolve, 100)
          );

          if (!alive) return;
        }

        const raw = await AsyncStorage.getItem(
          storageKey(id)
        );

        if (!alive || generation.current !== revision) {
          return;
        }

        if (raw) {
          const value = JSON.parse(raw) as SavedPrint;

          if (
            value.version !== 1 ||
            value.userId !== id ||
            !value.request?.id ||
            !value.request?.locationId ||
            !value.request?.label ||
            !Number.isInteger(value.request?.copies) ||
            value.request.copies < 1 ||
            value.request.copies > 99
          ) {
            throw new Error(
              'Не удалось прочитать сохранённое задание.'
            );
          }

          if (value.job?.status === 'submitted') {
            await AsyncStorage.removeItem(storageKey(id));

            if (!alive || generation.current !== revision) {
              return;
            }

            saved.current = null;
            setJob(value.job);
            setPending(false);
          } else {
            saved.current = value;
            setJob(value.job);
            setPending(true);
          }
        }
      } catch {
        if (alive) {
          setStorageFailed(true);
          setError(
            'Не удалось восстановить задание. ' +
            'Перезапустите приложение перед печатью.'
          );
        }
      } finally {
        if (alive) {
          setOwner(id);
          setRestoring(false);
        }
      }
    }

    void restore();

    return () => {
      alive = false;
      if (generation.current === revision) generation.current = revision + 1;
    };
  }, [userId]);

  const ready =
    !!userId &&
    owner === userId &&
    !restoring &&
    !storageFailed;

  const submit = useCallback(async (
    locationId: string,
    label: PrintLabelData,
    copies: number,
  ) => {
    if (
      !userId ||
      !ready ||
      currentUser.current !== userId ||
      saved.current ||
      activeOperations.has(userId)
    ) return;

    const revision = generation.current;

    const valid = () =>
      currentUser.current === userId &&
      generation.current === revision;

    activeOperations.add(userId);
    setBusy(true);
    setError('');

    try {
      const record: SavedPrint = {
        version: 1,
        userId,
        request: {
          id: Crypto.randomUUID(),
          locationId,
          label: { ...label },
          copies,
        },
        job: null,
      };

      await AsyncStorage.setItem(
        storageKey(userId),
        JSON.stringify(record),
      );

      if (!valid()) return;

      saved.current = record;
      setPending(true);

      const result = await enqueuePrint(
        record.request.id,
        record.request.locationId,
        record.request.label,
        record.request.copies,
      );

      record.job = result;

      await AsyncStorage.setItem(
        storageKey(userId),
        JSON.stringify(record),
      );

      if (result.status === 'submitted') {
        await AsyncStorage.removeItem(storageKey(userId));

        if (valid()) {
          saved.current = null;
          setJob(result);
          setPending(false);
        }
      } else if (valid()) {
        setJob(result);
      }
    } catch (e) {
      if (valid()) {
        setError(
          e instanceof Error
            ? e.message
            : 'Не удалось подтвердить отправку.'
        );
      }
    } finally {
      activeOperations.delete(userId);

      if (valid()) setBusy(false);
    }
  }, [userId, ready]);

  const refresh = useCallback(async (retryJobId?: string) => {
    if (
      !userId ||
      !ready ||
      currentUser.current !== userId ||
      !saved.current ||
      activeOperations.has(userId)
    ) return;

    const revision = generation.current;
    let record = saved.current;

    if (retryJobId && (record.job?.job_id !== retryJobId || !canRetryPrint(record.job.status))) return;

    const valid = () =>
      currentUser.current === userId &&
      generation.current === revision;

    activeOperations.add(userId);
    setBusy(true);
    setError('');

    try {
      if (retryJobId) {
        await verifyPrintRetry(retryJobId);
        if (!valid()) return;

        // Use the previous job ID as the new request ID so repeated attempts enqueue just once.
        record = { ...record, request: { ...record.request, id: retryJobId }, job: null };
        await AsyncStorage.setItem(storageKey(userId), JSON.stringify(record));
        if (!valid()) return;

        saved.current = record;
        setJob(null);
      }

      const result = record.job
        ? await fetchPrintJob(record.job.job_id)
        : await enqueuePrint(
            record.request.id,
            record.request.locationId,
            record.request.label,
            record.request.copies,
          );

      const updatedRecord = { ...record, job: result };
      if (valid()) saved.current = updatedRecord;
      await AsyncStorage.setItem(
        storageKey(userId),
        JSON.stringify(updatedRecord),
      );

      if (result.status === 'submitted') {
        await AsyncStorage.removeItem(storageKey(userId));

        if (valid()) {
          saved.current = null;
          setJob(result);
          setPending(false);
        }
      } else if (valid()) {
        setJob(result);
      }
    } catch (e) {
      if (valid()) {
        setError(
          e instanceof Error
            ? e.message
            : 'Не удалось проверить задание.'
        );
      }
    } finally {
      activeOperations.delete(userId);

      if (valid()) setBusy(false);
    }
  }, [userId, ready]);

  const reset = useCallback(async () => {
    if (
      !userId ||
      !ready ||
      currentUser.current !== userId ||
      activeOperations.has(userId) ||
      !terminal(saved.current?.job ?? null)
    ) return false;

    const revision = generation.current;

    activeOperations.add(userId);
    setBusy(true);

    try {
      await AsyncStorage.removeItem(storageKey(userId));

      if (
        currentUser.current === userId &&
        generation.current === revision
      ) {
        saved.current = null;
        setJob(null);
        setError('');
        setPending(false);
      }

      return true;
    } catch {
      if (
        currentUser.current === userId &&
        generation.current === revision
      ) {
        setError(
          'Не удалось завершить сохранённое задание.'
        );
      }

      return false;
    } finally {
      activeOperations.delete(userId);

      if (
        currentUser.current === userId &&
        generation.current === revision
      ) {
        setBusy(false);
      }
    }
  }, [userId, ready]);

  return {
    ready,
    restoring: restoring || owner !== userId,
    busy: busy || !ready,
    job: owner === userId ? job : null,
    error: owner === userId ? error : '',
    pending: owner === userId && pending,
    submit,
    refresh,
    reset,
  };
}
