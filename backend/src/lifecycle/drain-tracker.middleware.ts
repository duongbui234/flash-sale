import { Injectable, NestMiddleware } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { DrainTracker } from './drain-tracker.service';

@Injectable()
export class DrainTrackerMiddleware implements NestMiddleware {
    constructor(private readonly tracker: DrainTracker) {}

    use(_req: Request, res: Response, next: NextFunction): void {
        this.tracker.enter('http');
        let released = false;
        const release = (): void => {
            if (released) return;
            released = true;
            this.tracker.exit('http');
        };
        res.on('finish', release);
        res.on('close', release);
        next();
    }
}
