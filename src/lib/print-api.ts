import { supabase } from '@/lib/supabase';

export type PrintLocation = {
  id: string;
  name: string;
  printer_name: string | null;
  device_id: string | null;
  last_seen_at: string | null;
  online: boolean;
};

export type PrintContext = {
  isAdmin: boolean;
  locationId: string | null;
  locations: PrintLocation[];
};

export type PrintLabelData = {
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

export function fetchPrintContext() {
  return rpc<PrintContext>('bm_print_context');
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
