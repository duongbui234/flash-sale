import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { IsBoolean, IsOptional, validateSync } from 'class-validator';
import { ToBoolean } from './to-boolean.decorator';
import { SearchQueryDto } from '@modules/search/dto/search-query.dto';
import { ListProductsDto } from '@modules/product/dto/list-products.dto';

class FlagDto {
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    flag?: boolean;
}

const parse = (flag: unknown) => plainToInstance(FlagDto, { flag });

describe('ToBoolean', () => {
    it.each([
        ['true', true],
        ['1', true],
        ['TRUE', true],
        ['false', false],
        ['0', false],
        [true, true],
        [false, false],
    ])('%p → %p', (input, expected) => {
        const dto = parse(input);
        expect(dto.flag).toBe(expected);
        expect(validateSync(dto)).toHaveLength(0);
    });

    it('giá trị lạ không bị ép thành true mà bị validate từ chối', () => {
        const dto = parse('yes');
        expect(dto.flag).toBe('yes');
        expect(validateSync(dto)).toHaveLength(1);
    });

    it('DTO thật: ?isFlashSale=false giờ là false', () => {
        expect(plainToInstance(SearchQueryDto, { q: 'tai nghe', isFlashSale: 'false' }).isFlashSale).toBe(false);
        expect(plainToInstance(ListProductsDto, { isFlashSale: 'false' }).isFlashSale).toBe(false);
    });
});
