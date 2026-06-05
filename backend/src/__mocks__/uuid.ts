// Manual mock for uuid — maps `uuid` import to a predictable CJS-compatible stub.
// uuid v14 ships ESM-only, which ts-jest (CommonJS mode) cannot transform.
// This stub is sufficient for all unit tests that only need uuid generation to return
// a non-empty string (tests do NOT assert specific UUID values).

let counter = 0;

export function v7(): string {
    counter += 1;
    return `00000000-0000-7000-8000-${String(counter).padStart(12, '0')}`;
}

export const NIL = '00000000-0000-0000-0000-000000000000';
export const MAX = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
export function v1(): string {
    return v7();
}
export function v4(): string {
    return v7();
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function validate(uuid: string): boolean {
    return true;
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function version(uuid: string): number {
    return 7;
}
