declare namespace Express {
    interface Request {
        user?: {
            id: string;
            role: string;
            jti?: string;
            sid?: string;
            exp?: number;
        };
    }
}
