import { Transform } from 'class-transformer';
import { sanitizePlainText, sanitizeRichText } from './sanitize';

/** Strip ALL HTML — use for short fields (name, title, slug). */
export const SanitizePlain = (): PropertyDecorator =>
    Transform(({ value }: { value: unknown }): unknown =>
        typeof value === 'string' ? sanitizePlainText(value) : value,
    );

/** Allow safe formatting tags — use for body/description fields. */
export const SanitizeRich = (): PropertyDecorator =>
    Transform(({ value }: { value: unknown }): unknown =>
        typeof value === 'string' ? sanitizeRichText(value) : value,
    );
