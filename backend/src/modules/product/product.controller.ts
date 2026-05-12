import {
    Body,
    Controller,
    Delete,
    Get,
    NotFoundException,
    Param,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ProductService } from './product.service';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ListProductsDto } from './dto/list-products.dto';
import { UpdateSkuDto } from './dto/update-sku.dto';
import type { Request } from 'express';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { OwnershipGuard } from '@modules/authz/guards/ownership.guard';
import { CheckOwnership } from '@modules/authz/decorators/check-ownership.decorator';

@ApiTags('Product')
@Controller('products')
export class ProductController {
    constructor(
        private readonly productService: ProductService,
        private readonly productViewRepo: ProductViewRepository,
    ) {}

    @Post()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('product:create')
    @ApiOperation({ summary: 'Tạo sản phẩm mới' })
    @ResponseMessage('Tạo sản phẩm mới thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 201, description: 'Tạo sản phẩm mới thành công' })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    async create(@Body() dto: CreateProductDto, @Req() req: Request) {
        return this.productService.create(dto, req.user!);
    }

    @Get()
    @ApiOperation({ summary: 'Lấy danh sách sản phẩm (cursor pagination)' })
    @ResponseMessage('Lấy danh sách sản phẩm thành công')
    @ApiResponse({ status: 200, description: 'Lấy danh sách sản phẩm thành công' })
    async findAll(@Query() query: ListProductsDto) {
        // Phase 5.6 Slice 4: listing đọc trực tiếp ProductView snapshot.
        const result = await this.productViewRepo.findAllCursor({
            cursor: query.cursor,
            limit: query.limit,
            categoryId: query.categoryId,
            shopId: query.shopId,
            isFlashSale: query.isFlashSale,
            minPrice: query.minPrice,
            maxPrice: query.maxPrice,
            sort: query.sort,
        });
        return { ...result, hasMore: result.nextCursor !== null };
    }

    @Get('skus/search')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Search SKU autocomplete cho admin (theo tên product hoặc SKU code)' })
    @ApiBearerAuth()
    @ResponseMessage('Tìm SKU thành công')
    async searchSkus(@Query('q') q?: string, @Query('limit') limit?: string) {
        const parsedLimit = limit ? parseInt(limit, 10) : 20;
        return this.productService.searchSkus(q, parsedLimit);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Lấy thông tin sản phẩm' })
    @ResponseMessage('Lấy thông tin sản phẩm thành công')
    @ApiResponse({ status: 200, description: 'Lấy thông tin sản phẩm thành công' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy sản phẩm' })
    async findOne(@Param('id') id: string) {
        // Phase 5.6 Slice 4: root fields đến từ ProductView snapshot,
        // attributes/skus query trực tiếp Product (write-side) vì FE cần đầy đủ variants.
        const [view, variants] = await Promise.all([
            this.productViewRepo.findById(id),
            this.productService.findAttributesAndSkus(id),
        ]);
        if (!view || view.deleted === 1 || view.status !== 1) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        return {
            ...view,
            attributes: variants?.attributes ?? [],
            skus: variants?.skus ?? [],
        };
    }

    @Patch(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:update')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Cập nhật thông tin sản phẩm' })
    @ResponseMessage('Cập nhật thông tin sản phẩm thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Cập nhật thông tin sản phẩm thành công' })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy sản phẩm' })
    async update(@Param('id') id: string, @Body() dto: UpdateProductDto) {
        return this.productService.update(id, dto);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:delete')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Xóa sản phẩm' })
    @ResponseMessage('Xóa sản phẩm thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Xóa sản phẩm thành công' })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy sản phẩm' })
    async softDelete(@Param('id') id: string) {
        return this.productService.softDelete(id);
    }

    @Patch(':id/restore')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:update')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Khôi phục sản phẩm' })
    @ResponseMessage('Khôi phục sản phẩm thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Khôi phục sản phẩm thành công' })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy sản phẩm' })
    async restore(@Param('id') id: string) {
        return this.productService.restore(id);
    }

    @Patch(':id/skus/:skuId')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:update')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Cập nhật SKU' })
    async updateSku(@Param('id') productId: string, @Param('skuId') skuId: string, @Body() dto: UpdateSkuDto) {
        return this.productService.updateSku(productId, skuId, dto);
    }

    @Post(':id/attributes')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:manage-sub')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Thêm thuộc tính cho sản phẩm' })
    @ResponseMessage('Thêm thuộc tính thành công')
    async addAttribute(@Param('id') id: string, @Body() dto: CreateAttributeDto) {
        return this.productService.addAttribute(id, dto);
    }

    @Post(':id/skus')
    @UseGuards(JwtAuthGuard, PoliciesGuard, OwnershipGuard)
    @RequirePermissions('product:manage-sub')
    @CheckOwnership('product')
    @ApiOperation({ summary: 'Thêm SKU mới cho sản phẩm' })
    @ResponseMessage('Thêm SKU thành công')
    async addSku(@Param('id') id: string, @Body() dto: CreateSkuDto) {
        return this.productService.addSku(id, dto);
    }
}
