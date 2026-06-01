import { format, Logform } from 'winston';
import { maskPiiDeep } from './pii.masker';

/**
 * Winston format function — recursively mask PII fields in log info object.
 *
 * Chain BEFORE other formats (json, console pretty). `info.message` (string)
 * untouched — only metadata fields scrubbed.
 */
export const piiFormat: () => Logform.Format = format((info) => {
    const cleaned = maskPiiDeep(info);
    return cleaned;
});
