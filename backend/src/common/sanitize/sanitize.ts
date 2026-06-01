import sanitizeHtml, { IOptions } from 'sanitize-html';

/**
 * Strip ALL HTML — use for short fields (name, title, slug).
 * Even text-looking fields can carry XSS payloads when rendered as-is.
 */
export function sanitizePlainText(input: string | null | undefined): string {
    if (input == null) return '';
    return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} }).trim();
}

/**
 * Rich text — allow basic formatting tags. Use for body/description fields.
 * Strips scripts, event handlers, javascript: URLs. Forces noopener/noreferrer on links.
 */
const RICH_TEXT_OPTIONS: IOptions = {
    allowedTags: ['b', 'i', 'em', 'strong', 'a', 'p', 'br', 'ul', 'ol', 'li', 'h2', 'h3', 'blockquote', 'code'],
    allowedAttributes: {
        a: ['href', 'title', 'rel', 'target'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href'],
    transformTags: {
        // Reverse tabnabbing prevention on external links
        a: (tagName, attribs) => ({
            tagName: 'a',
            attribs: {
                ...attribs,
                rel: 'noopener noreferrer',
                target: '_blank',
            },
        }),
    },
    disallowedTagsMode: 'discard',
};

export function sanitizeRichText(input: string | null | undefined): string {
    if (input == null) return '';
    return sanitizeHtml(input, RICH_TEXT_OPTIONS).trim();
}
