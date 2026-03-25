import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateProductDto } from './create-product.dto';

// Chỉ cho update name, description — KHÔNG update attributes/skus ở đây
export class UpdateProductDto extends PartialType(OmitType(CreateProductDto, ['shopId', 'attributes', 'skus'])) {}
