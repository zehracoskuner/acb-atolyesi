import { browserResultDelivery } from '../../shared/liveWritingExportBrowser';

export function useResultPngDelivery() {
  return { delivery: browserResultDelivery, runner: null, gallery: undefined, native: false };
}
