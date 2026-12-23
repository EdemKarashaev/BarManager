import { supabase } from '@/lib/supabase';

export type PrintLocation = {
  id: string;
  name: string;
  printer_name: string | null;
  device_id: string | null;
  last_seen_at: string | null;
  online: boolean;
  senior_names?: string[];
  width_mm: number;
  height_mm: number;
};

export type PrintContext = {
  isAdmin: boolean;
  canChooseRestaurant?: boolean;
  locationId: string | null;
  locations: PrintLocation[];
};

export type PrintLabelData = {
  targetLocationId?: string;
  widthMm?: 58;
  heightMm?: 35 | 60;
  name: string;
  composition: string;
  yieldText: string;
  alcoholStrength?: string;
  temperature: string;
  conditions: string;
  shelfLife: string;
  manufacturedAt: string;
  expiresAt: string;
  restaurant: string;
  employee: string;
};

export type PrintStatus =
  | 'queued'
  | 'processing'
  | 'submitted'
  | 'failed'
  | 'expired'
  | 'uncertain'
  | 'cancelled';

export type PrintJob = {
  job_id: string;
  status: PrintStatus;
  error_message?: string | null;
};

export type PrintPairing = {
  code: string;
  location_id: string;
  expires_at: string;
};

async function rpc<T>(
  name: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await supabase.rpc(
    name,
    params,
  );

  if (error) throw new Error(error.message);

  if (data === null || data === undefined) {
    throw new Error('Сервер не вернул результат.');
  }

  return data as T;
}

export async function fetchPrintContext() {
  const context = await rpc<PrintContext>('bm_print_context');

  if (!context.locations.length) return context;

  const { data, error } = await supabase
    .from('print_label_sizes')
    .select('location_id,width_mm,height_mm')
    .in('location_id', context.locations.map(l => l.id));

  if (error) throw new Error(error.message);

  return {
    ...context,
    locations: context.locations.map(location => {
      const size = data?.find(
        row => row.location_id === location.id
      );

      return {
        ...location,
        width_mm: size?.width_mm ?? 58,
        height_mm: size?.height_mm ?? 60,
      };
    }),
  };
}

export function enqueuePrint(
  requestId: string,
  locationId: string,
  label: PrintLabelData,
  copies: number,
) {
  return rpc<PrintJob>('bm_print_enqueue', {
    p_request_id: requestId,
    p_location_id: locationId,
    p_label_data: label,
    p_copies: copies,
  });
}

export function fetchPrintJob(jobId: string) {
  return rpc<PrintJob>('bm_print_job_status', {
    p_job_id: jobId,
  });
}

export function canRetryPrint(status: PrintStatus | undefined) {
  return status === 'failed' || status === 'expired' || status === 'uncertain';
}

export async function verifyPrintRetry(jobId: string) {
  const job = await fetchPrintJob(jobId);
  if (!canRetryPrint(job.status)) {
    throw new Error('Повторная печать доступна после остановки задания из-за ошибки.');
  }
}

export function createPrintPairing(locationId: string) {
  return rpc<PrintPairing>('bm_print_create_pairing', {
    p_location_id: locationId,
  });
}

export function revokePrintDevice(deviceId: string) {
  return rpc<{ ok: boolean }>(
    'bm_print_revoke_device',
    { p_device_id: deviceId },
  );
}

export function printStatusText(status: PrintStatus) {
  switch (status) {
    case 'queued':
      return 'Ожидает печати';
    case 'processing':
      return 'Передаётся принтеру';
    case 'submitted':
      return 'Передано в очередь Windows';
    case 'failed':
      return 'Ошибка печати';
    case 'expired':
      return 'Время ожидания истекло';
    case 'uncertain':
      return 'Результат печати не подтверждён';
    case 'cancelled':
      return 'Печать отменена';
    default:
      return 'Неизвестный статус';
  }
}

export type PrintUpdate = {
  device_id: string;
  device_name: string;
  app_version: string | null;
  launcher_version: string | null;
  launcher_seen_at: string | null;
  automatic_enabled: boolean | null;
  phase: string | null;
  checked_at: string | null;
  target_version: string | null;
  detail: string | null;
  request_kind: 'check' | 'install' | null;
  request_status: 'pending' | 'running' | 'done' | 'expired' | null;
  requested_at: string | null;
};

export function fetchPrintUpdates() {
  return rpc<PrintUpdate[]>('bm_print_update_admin_list');
}

export function requestPrintUpdate(deviceId: string, kind: 'check' | 'install') {
  return rpc<{ ok: boolean; request_id: string }>('bm_print_update_request', {
    p_device_id: deviceId, p_kind: kind,
  });
}
