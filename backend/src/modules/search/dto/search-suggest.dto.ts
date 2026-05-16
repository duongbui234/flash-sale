import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

const SAFE_QUERY_REGEX = /^[\p{L}\p{N}\s\-_.,]+$/u;

export class SearchSuggestDto {
    @IsString()
    @MinLength(2)
    @MaxLength(50)
    @Matches(SAFE_QUERY_REGEX)
    q!: string;
}
