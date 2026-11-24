import { format, Logform } from 'winston';
import { maskPiiDeep } from './pii.masker';

/**
 * Winston format function — recursively mask PII fields in log info object.
 *
 * Chain BEFORE other formats (json, console pretty). Fields named in the PII
 * catalog are masked by key; email addresses inside any string (including
 * `info.message` and Error messages) are masked too. Symbol keys such as
 * Symbol.for('level') survive, and the format never throws.
 */
export const piiFormat: () => Logform.Format = format((info) => {
    const cleaned = maskPiiDeep(info);
    return cleaned;
});
