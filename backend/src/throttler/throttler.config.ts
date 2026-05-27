import { registerAs } from '@nestjs/config';

export type RouteLimit = { rate: number; capacity: number };

export type RouteConfig = {
    anon?: RouteLimit;
    auth?: RouteLimit;
};

export type ThrottlerConfig = {
    failOpen: boolean;
    routes: Record<string, RouteConfig>;
};

const num = (key: string, def: number): number => Number(process.env[key] ?? def);
const bool = (key: string, def: boolean): boolean => {
    const v = process.env[key];
    if (v === undefined) return def;
    return v === 'true' || v === '1';
};

export const throttlerConfig = registerAs(
    'throttler',
    (): ThrottlerConfig => ({
        failOpen: bool('THROTTLER_FAIL_OPEN', true),
        routes: {
            search: {
                anon: { rate: num('THROTTLER_SEARCH_ANON_RATE', 1.0), capacity: num('THROTTLER_SEARCH_ANON_CAP', 60) },
                auth: { rate: num('THROTTLER_SEARCH_AUTH_RATE', 2.0), capacity: num('THROTTLER_SEARCH_AUTH_CAP', 120) },
            },
            suggest: {
                anon: { rate: num('THROTTLER_SUGGEST_RATE', 5.0), capacity: num('THROTTLER_SUGGEST_CAP', 300) },
                auth: { rate: num('THROTTLER_SUGGEST_RATE', 5.0), capacity: num('THROTTLER_SUGGEST_CAP', 300) },
            },
            popular: {
                anon: { rate: num('THROTTLER_POPULAR_RATE', 0.5), capacity: num('THROTTLER_POPULAR_CAP', 30) },
                auth: { rate: num('THROTTLER_POPULAR_RATE', 0.5), capacity: num('THROTTLER_POPULAR_CAP', 30) },
            },
            login: {
                anon: { rate: num('THROTTLER_LOGIN_RATE', 0.083), capacity: num('THROTTLER_LOGIN_CAP', 5) },
            },
            checkout: {
                anon: { rate: num('THROTTLER_CHECKOUT_RATE', 0.166), capacity: num('THROTTLER_CHECKOUT_CAP', 10) },
                auth: { rate: num('THROTTLER_CHECKOUT_RATE', 0.166), capacity: num('THROTTLER_CHECKOUT_CAP', 10) },
            },
        },
    }),
);
