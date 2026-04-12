import { Injectable, ConflictException, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { ApplySellerDto, RejectSellerDto } from './dto/seller-application.dto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditService } from '../../core/audit/audit.service';

@Injectable()
export class SellerApplicationService {
    private readonly logger = new Logger(SellerApplicationService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly eventEmitter: EventEmitter2,
        private readonly auditService: AuditService,
    ) {}

    async apply(userId: string, dto: ApplySellerDto) {
        const existing = await this.prisma.sellerApplication.findUnique({
            where: { userId },
        });

        // Nếu có đơn đang chờ hoặc đã duyệt thì không cho tạo thêm
        if (existing && existing.status !== 'REJECTED') {
            throw new ConflictException('Bạn đã có đơn đăng ký đang chờ duyệt hoặc đã được duyệt.');
        }

        // Nếu đơn trước đó bị từ chối, tái sử dụng (cập nhật lại)
        if (existing && existing.status === 'REJECTED') {
            return this.prisma.sellerApplication.update({
                where: { userId },
                data: {
                    ...dto,
                    status: 'PENDING',
                    rejectReason: null,
                },
            });
        }

        return this.prisma.sellerApplication.create({
            data: {
                userId,
                ...dto,
            },
        });
    }

    async approve(applicationId: string, adminId: string) {
        // Lấy app NGOÀI transaction để phân biệt NOT_FOUND vs CONFLICT rõ ràng
        const app = await this.prisma.sellerApplication.findUnique({
            where: { id: applicationId },
        });
        if (!app) throw new NotFoundException('Không tìm thấy đơn đăng ký');

        // ATOMIC: updateMany với WHERE status = 'PENDING' — SQL UPDATE row-level lock
        // Nếu 2 admin approve đồng thời: chỉ 1 request thắng (count=1), request còn lại count=0
        const result = await this.prisma.$transaction(async (tx) => {
            const { count } = await tx.sellerApplication.updateMany({
                where: { id: applicationId, status: 'PENDING' },
                data: {
                    status: 'APPROVED',
                    reviewedBy: adminId,
                    reviewedAt: new Date(),
                },
            });

            if (count === 0) {
                // Đơn không còn ở trạng thái PENDING — đã được xử lý bởi admin khác
                throw new ConflictException('Đơn này đã được xử lý rồi');
            }

            // 2. Tạo Shop
            const newShop = await tx.shop.create({
                data: {
                    name: app.shopName,
                    description: app.description,
                    ownerId: app.userId,
                },
            });

            // 3. Nâng role từ USER → SELLER
            await tx.user.update({
                where: { id: app.userId },
                data: { role: 'SELLER' },
            });

            return { newShop };
        });

        this.logger.log(`Approved seller application ${applicationId} for user ${app.userId}`);
        this.auditService.log({
            userId: adminId,
            action: 'seller_application.approved',
            entityType: 'SellerApplication',
            entityId: applicationId,
            oldValue: { status: app.status },
            newValue: { status: 'APPROVED', newShopId: result.newShop.id },
        });

        // KHE CẮM EVENT EMITTER: Bắn tín hiệu qua nội bộ để gọi RabbitMQ/SocketIO
        this.eventEmitter.emit('seller_application.approved', {
            userId: app.userId,
            shopId: result.newShop.id,
            shopName: result.newShop.name,
        });

        return { applicationId, status: 'APPROVED', shopId: result.newShop.id };
    }

    async reject(applicationId: string, adminId: string, dto: RejectSellerDto) {
        // H-09: fetch TRƯỚC update để capture oldValue đúng (sau update app.status đã là 'REJECTED')
        const existing = await this.prisma.sellerApplication.findUnique({
            where: { id: applicationId },
        });
        if (!existing) throw new NotFoundException('Không tìm thấy đơn đăng ký');

        const app = await this.prisma.sellerApplication.update({
            where: { id: applicationId },
            data: {
                status: 'REJECTED',
                rejectReason: dto.reason,
                reviewedBy: adminId,
                reviewedAt: new Date(),
            },
        });

        this.logger.log(`Rejected seller application ${applicationId} for user ${app.userId}`);
        this.auditService.log({
            userId: adminId,
            action: 'seller_application.rejected',
            entityType: 'SellerApplication',
            entityId: applicationId,
            oldValue: { status: existing.status },
            newValue: { status: 'REJECTED', rejectReason: dto.reason },
        });

        // Cũng có thể gắn event reject để gửi email báo buồn:
        this.eventEmitter.emit('seller_application.rejected', {
            userId: app.userId,
            reason: dto.reason,
        });

        return app;
    }

    async getMyApplication(userId: string) {
        return this.prisma.sellerApplication.findUnique({
            where: { userId },
        });
    }

    async getPendingApplications() {
        return this.prisma.sellerApplication.findMany({
            where: { status: 'PENDING' },
            orderBy: { createdAt: 'desc' },
        });
    }
}
