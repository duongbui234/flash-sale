import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface WordList {
    heavy: string[];
    mild: string[];
}

interface ScanResult {
    hits: { word: string; severity: 'heavy' | 'mild' }[];
    score: number;
    shouldFlag: boolean;
}

const HEAVY_THRESHOLD = 1;
const MILD_THRESHOLD = 3;

/**
 * ProfanityService — wordlist-based scanner for review comments.
 *
 * Loads VN + EN wordlists at boot (split heavy vs mild). On `scan(text)` it
 * normalises NFC + lowercase, then tests each term as a Unicode-aware regex
 * with non-letter/non-digit boundaries (so "stupid" matches inside "you're stupid"
 * but not inside "stupidity"-ish substrings if surrounded by letters).
 *
 * Decision rule:
 *   - >= 1 heavy hit       → flag
 *   - >= 3 mild hits       → flag
 *   - score = heavy*3 + mild (kept for audit/JSON payload)
 *
 * JSON assets live in `../profanity/*.json` relative to this compiled file.
 * `nest-cli.json` must copy these to dist; in dev/tsx they resolve from `src/`.
 */
@Injectable()
export class ProfanityService implements OnModuleInit {
    private readonly log = new Logger(ProfanityService.name);
    private heavy: RegExp[] = [];
    private mild: RegExp[] = [];
    private heavyWords: string[] = [];
    private mildWords: string[] = [];

    onModuleInit() {
        const dir = join(__dirname, '..', 'profanity');
        const vi = JSON.parse(readFileSync(join(dir, 'wordlist.vi.json'), 'utf8')) as WordList;
        const en = JSON.parse(readFileSync(join(dir, 'wordlist.en.json'), 'utf8')) as WordList;
        this.heavyWords = [...vi.heavy, ...en.heavy];
        this.mildWords = [...vi.mild, ...en.mild];
        this.heavy = this.heavyWords.map((w) => this.toRegex(w));
        this.mild = this.mildWords.map((w) => this.toRegex(w));
        this.log.log(`Loaded ${this.heavy.length} heavy / ${this.mild.length} mild profanity terms`);
    }

    scan(text: string | null | undefined): ScanResult {
        if (!text) return { hits: [], score: 0, shouldFlag: false };
        const normalised = text.normalize('NFC').toLowerCase();
        const hits: ScanResult['hits'] = [];
        for (let i = 0; i < this.heavy.length; i++) {
            if (this.heavy[i].test(normalised)) {
                hits.push({ word: this.heavyWords[i], severity: 'heavy' });
            }
        }
        for (let i = 0; i < this.mild.length; i++) {
            if (this.mild[i].test(normalised)) {
                hits.push({ word: this.mildWords[i], severity: 'mild' });
            }
        }
        const heavyCount = hits.filter((h) => h.severity === 'heavy').length;
        const mildCount = hits.filter((h) => h.severity === 'mild').length;
        const score = heavyCount * 3 + mildCount;
        const shouldFlag = heavyCount >= HEAVY_THRESHOLD || mildCount >= MILD_THRESHOLD;
        return { hits, score, shouldFlag };
    }

    private toRegex(word: string): RegExp {
        const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`, 'iu');
    }
}
