import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import Handlebars from 'handlebars';

const TEMPLATES_DIR = path.resolve(__dirname, '..', 'templates');

interface CompiledTemplate {
    inAppTitle: HandlebarsTemplateDelegate;
    inAppBody: HandlebarsTemplateDelegate;
    emailSubject: HandlebarsTemplateDelegate;
    emailHtml: HandlebarsTemplateDelegate;
}

@Injectable()
export class NotificationTemplateService implements OnModuleInit {
    private readonly logger = new Logger(NotificationTemplateService.name);
    private readonly cache = new Map<string, CompiledTemplate>();
    private layoutEmail!: HandlebarsTemplateDelegate;

    constructor(private readonly config: ConfigService) {}

    async onModuleInit() {
        this.registerHelpers();
        await this.warmup();
    }

    private registerHelpers() {
        Handlebars.registerHelper('formatVnd', (val: unknown) => {
            const n = Number(val);
            if (!Number.isFinite(n)) return String(val);
            return `${n.toLocaleString('vi-VN')} ₫`;
        });
        Handlebars.registerHelper('formatDate', (val: unknown) => {
            const d = val instanceof Date ? val : new Date(val as string);
            return d.toLocaleString('vi-VN');
        });
    }

    async warmup(): Promise<void> {
        this.registerHelpers();
        this.layoutEmail = Handlebars.compile(
            await fs.readFile(path.join(TEMPLATES_DIR, '_layouts', 'email-base.hbs'), 'utf8'),
        );
        const dirs = (await fs.readdir(TEMPLATES_DIR, { withFileTypes: true }))
            .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
            .map((d) => d.name);

        for (const dir of dirs) {
            const folder = path.join(TEMPLATES_DIR, dir);
            const compiled: CompiledTemplate = {
                inAppTitle: Handlebars.compile(await read(folder, 'in-app.title.hbs')),
                inAppBody: Handlebars.compile(await read(folder, 'in-app.body.hbs')),
                emailSubject: Handlebars.compile(await readOptional(folder, 'email.subject.hbs')),
                emailHtml: Handlebars.compile(await readOptional(folder, 'email.html.hbs')),
            };
            this.cache.set(dir, compiled);
        }
        this.logger.log(`Loaded ${this.cache.size} notification templates`);
    }

    renderInApp(templateName: string, data: Record<string, unknown>): { title: string; body: string } {
        const t = this.get(templateName);
        return {
            title: t.inAppTitle(data).trim(),
            body: t.inAppBody(data).trim(),
        };
    }

    renderEmail(templateName: string, data: Record<string, unknown>): { subject: string; html: string } {
        const t = this.get(templateName);
        const frontendUrl = this.config.get<string>('FRONTEND_URL');
        const ctx: Record<string, unknown> = { ...data, frontendUrl };
        const subject = t.emailSubject(ctx).trim();
        const inner = t.emailHtml(ctx);
        const html = this.layoutEmail({ subject, content: inner, frontendUrl });
        return { subject, html };
    }

    private get(name: string): CompiledTemplate {
        const t = this.cache.get(name);
        if (!t) throw new Error(`template not found: ${name}`);
        return t;
    }
}

async function read(dir: string, file: string): Promise<string> {
    return fs.readFile(path.join(dir, file), 'utf8');
}

async function readOptional(dir: string, file: string): Promise<string> {
    try {
        return await fs.readFile(path.join(dir, file), 'utf8');
    } catch {
        return '';
    }
}
