export const EMAIL_TRANSPORT = Symbol('EMAIL_TRANSPORT');

export interface SendMailInput {
    to: string;
    from: string;
    subject: string;
    html: string;
    text?: string;
    headers?: Record<string, string>;
}

export interface EmailTransport {
    send(mail: SendMailInput): Promise<{ providerId: string }>;
}
