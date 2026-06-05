// Manual mock for slug — maps `slug` import to a CJS-compatible stub.
// slug v11 ships ESM-only, which ts-jest (CommonJS mode) cannot transform.
// This stub converts input to lowercase-hyphenated form (sufficient for unit tests).

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function slug(input: string, opts?: unknown): string {
    return input
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
}

export default slug;
