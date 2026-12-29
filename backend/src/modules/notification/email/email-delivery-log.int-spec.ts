/**
 * Hai cột `html`, `next_attempt_at` của platform.email_delivery_logs là hàng đợi email của
 * backend Go (spec SP6 §5, §7.3). Go chỉ lấy dòng có next_attempt_at khác NULL, nên dòng do Nest
 * tạo phải để trống cả hai: có giá trị là Go gửi trùng email mà BullMQ đang gửi.
 */
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/core/database/prisma.service';
import { EmailDeliveryLogService } from 'src/modules/notification/email/email-delivery-log.service';

describe('EmailDeliveryLog — hai cột của hàng đợi Go (integration)', () => {
    let prisma: PrismaService;
    let service: EmailDeliveryLogService;

    beforeAll(async () => {
        prisma = new PrismaService(new ConfigService());
        await prisma.onModuleInit();
        service = new EmailDeliveryLogService(prisma);
    });

    afterAll(async () => {
        await prisma.onModuleDestroy();
    });

    it('dòng do Nest tạo để trống hai cột của Go, kể cả sau khi gửi xong hay hỏng', async () => {
        const sent = await service.createQueued({ toEmail: 'a@example.test', subject: 's' });
        const failed = await service.createQueued({ toEmail: 'b@example.test', subject: 's' });
        await service.markSent(sent, 'provider-1');
        await service.markFailed(failed, 'boom', false);

        const rows = await prisma.emailDeliveryLog.findMany({ where: { id: { in: [sent, failed] } } });
        expect(rows.map((r) => r.status).sort()).toEqual(['FAILED', 'SENT']);
        for (const row of rows) {
            expect(row).toMatchObject({ html: null, nextAttemptAt: null, attempts: 1 });
        }
    });

    it('hai cột nullable, không default, đúng kiểu', async () => {
        const cols = await prisma.$queryRaw`
            SELECT column_name, data_type, datetime_precision, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_schema = 'platform' AND table_name = 'email_delivery_logs'
              AND column_name IN ('html', 'next_attempt_at')
            ORDER BY column_name`;
        expect(cols).toEqual([
            {
                column_name: 'html',
                data_type: 'text',
                datetime_precision: null,
                is_nullable: 'YES',
                column_default: null,
            },
            {
                column_name: 'next_attempt_at',
                data_type: 'timestamp without time zone',
                datetime_precision: 3,
                is_nullable: 'YES',
                column_default: null,
            },
        ]);
    });
});
