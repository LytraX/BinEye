/** Requests on a sheet, each with its name as its path, and a slot for what is wired into it */
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { xy, type Fields } from '@/bitsmixer/features/document/newer-parts-test-utils';

export const SITE = 'https://api.example.com/';

/** `slot`: what is wired in goes into a header */
export const request = (
  id: string,
  { isAfter = false, slot = isAfter }: { isAfter?: boolean; slot?: boolean } = {}
): Fields => ({
  ...{ id, type: 'request.http', kindVersion: 1, ...xy, name: id },
  request: {
    ...newRequest(),
    address: SITE + id,
    headers: slot ? [{ name: 'X-Token', value: '{{token}}' }] : [],
    options: { ...newRequest().options, ...(isAfter && { after: true }) },
  },
});

export const wire = (from: string, to: string) => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: templatePortId('token') },
});
