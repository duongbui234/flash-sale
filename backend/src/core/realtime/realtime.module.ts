import { Global, Module } from '@nestjs/common';
import { RealtimeSessionRegistry } from './realtime-session.registry';
import { SocketAuthService } from './socket-auth.service';

@Global() // gateway (flash-sale, notification) và AuthService đều cần
@Module({
    providers: [SocketAuthService, RealtimeSessionRegistry],
    exports: [SocketAuthService, RealtimeSessionRegistry],
})
export class RealtimeModule {}
