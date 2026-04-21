import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CategoryService } from './category.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { MoveCategoryDto } from './dto/move-category.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { Public } from 'src/common/decorators/public.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';

@ApiTags('Category')
@Controller('categories')
export class CategoryController {
    constructor(private readonly categoryService: CategoryService) {}

    @Get('tree')
    @Public()
    @ApiOperation({ summary: 'Lấy cây category (public)' })
    @ResponseMessage('Lấy cây category thành công')
    getTree() {
        return this.categoryService.getTree();
    }

    @Get(':id/descendants')
    @Public()
    @ApiOperation({ summary: 'Lấy các category con của 1 node' })
    @ResponseMessage('Lấy descendants thành công')
    getDescendants(@Param('id') id: string) {
        return this.categoryService.getDescendants(id);
    }

    @Get(':id/breadcrumb')
    @Public()
    @ApiOperation({ summary: 'Lấy đường dẫn từ root tới node' })
    @ResponseMessage('Lấy breadcrumb thành công')
    getBreadcrumb(@Param('id') id: string) {
        return this.categoryService.getBreadcrumb(id);
    }

    @Post()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.CATEGORY.CREATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Tạo category mới (ADMIN)' })
    @ResponseMessage('Tạo category thành công')
    create(@Body() dto: CreateCategoryDto) {
        return this.categoryService.create(dto);
    }

    @Patch(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.CATEGORY.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Cập nhật category (ADMIN)' })
    @ResponseMessage('Cập nhật category thành công')
    update(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
        return this.categoryService.update(id, dto);
    }

    @Patch(':id/move')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.CATEGORY.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Chuyển category sang parent khác (ADMIN)' })
    @ResponseMessage('Chuyển category thành công')
    move(@Param('id') id: string, @Body() dto: MoveCategoryDto) {
        return this.categoryService.move(id, dto);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.CATEGORY.DELETE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Xoá category (ADMIN, yêu cầu rỗng)' })
    @ResponseMessage('Xoá category thành công')
    remove(@Param('id') id: string) {
        return this.categoryService.delete(id);
    }
}
