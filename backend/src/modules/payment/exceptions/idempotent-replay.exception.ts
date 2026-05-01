// Internal exception — KHÔNG inherit HttpException
// Caller catch để return rspCode 00 (already processed)
export class IdempotentReplayException extends Error {
    constructor(detail: string) {
        super(`Idempotent replay: ${detail}`);
    }
}
