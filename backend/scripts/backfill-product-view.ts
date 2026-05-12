import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { ProductViewService } from '../src/modules/product-view/product-view.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
    const svc = app.get(ProductViewService);
    const batchSize = Number(process.env.BATCH_SIZE ?? '200');
    console.log(`→ rebuilding ProductView (batchSize=${batchSize})`);
    const start = Date.now();
    const result = await svc.rebuildAll(batchSize);
    console.log(`✅ done in ${Math.round((Date.now() - start) / 1000)}s — rebuilt=${result.rebuilt} failed=${result.failed}`);
    await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
