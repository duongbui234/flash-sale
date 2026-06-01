import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuditModule } from 'src/core/audit/audit.module';
import { AuthzModule } from '@modules/authz/authz.module';
import { UserAnonymizationService } from './services/user-anonymization.service';

@Module({
    imports: [ConfigModule, AuditModule, AuthzModule],
    controllers: [AuthController],
    providers: [AuthService, UserAnonymizationService],
    exports: [UserAnonymizationService],
})
export class AuthModule {}
