import { Controller } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StockService } from './stock.service';

@ApiTags('Stock')
@Controller('stock')
@ApiBearerAuth()
export class StockController {
    constructor(private readonly stockService: StockService) {}
}
