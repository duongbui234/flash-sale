import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';

@Global() // Global — mọi module đều dùng được mà không cần import
@Module({
    providers: [AuditService],
    exports: [AuditService],
})
export class AuditModule {}
