import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuditModule } from 'src/core/audit/audit.module';

@Module({
    imports: [ConfigModule, AuditModule],
    controllers: [AuthController],
    providers: [AuthService],
})
export class AuthModule {}
