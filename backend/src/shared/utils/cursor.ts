export interface CursorPayload {
    id: string;
    createdAt: Date;
}

interface SerializedCursor {
    id: string;
    createdAt: string;
}

export function encodeCursor(payload: CursorPayload): string {
    const serialized: SerializedCursor = {
        id: payload.id,
        createdAt: payload.createdAt.toISOString(),
    };
    return Buffer.from(JSON.stringify(serialized), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload | null {
    try {
        const json = Buffer.from(cursor, 'base64url').toString('utf8');
        const parsed = JSON.parse(json) as SerializedCursor;
        if (typeof parsed?.id !== 'string' || typeof parsed?.createdAt !== 'string') {
            return null;
        }
        const createdAt = new Date(parsed.createdAt);
        if (Number.isNaN(createdAt.getTime())) {
            return null;
        }
        return { id: parsed.id, createdAt };
    } catch {
        return null;
    }
}
