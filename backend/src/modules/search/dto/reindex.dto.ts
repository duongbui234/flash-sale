import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

export class ReindexBodyDto {
    @IsOptional()
    @IsString()
    @Matches(/^[0-9_]+$/, { message: 'targetVersion must contain only digits and underscores' })
    targetVersion?: string;

    @IsOptional()
    @IsBoolean()
    fullBackfill?: boolean;
}
