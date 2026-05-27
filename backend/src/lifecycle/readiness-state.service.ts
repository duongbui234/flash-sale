import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class ReadinessState {
    private readonly logger = new Logger(ReadinessState.name);
    private _ready = true;

    isReady(): boolean {
        return this._ready;
    }

    markReady(): void {
        if (!this._ready) {
            this.logger.log({ event: 'readiness_change', ready: true });
        }
        this._ready = true;
    }

    markNotReady(): void {
        if (this._ready) {
            this.logger.warn({ event: 'readiness_change', ready: false });
        }
        this._ready = false;
    }
}
