// src/core/authz/casbin-prisma.adapter.ts
import type { Adapter, Model } from 'casbin';
import { Helper } from 'casbin';
import { PrismaService } from '@core/database/prisma.service';

// Casbin Rule type (match Prisma model)
interface CasbinRuleInput {
    ptype: string;
    v0?: string | null;
    v1?: string | null;
    v2?: string | null;
    v3?: string | null;
    v4?: string | null;
    v5?: string | null;
}

export class CasbinPrismaAdapter implements Adapter {
    // Luôn nhận PrismaService — đơn giản, rõ ràng
    constructor(private readonly prisma: PrismaService) {}

    async loadPolicy(model: Model): Promise<void> {
        const lines = await this.prisma.casbinRule.findMany();
        for (const line of lines) {
            this.loadPolicyLine(line, model);
        }
    }

    async savePolicy(model: Model): Promise<boolean> {
        // Xóa hết rồi insert lại
        await this.prisma.casbinRule.deleteMany();

        const lines: CasbinRuleInput[] = [];

        const collectPolicies = (ptype: string): void => {
            const astMap = model.model.get(ptype);
            if (!astMap) return;
            for (const [ptype, ast] of astMap) {
                for (const rule of ast.policy) {
                    lines.push(this.savePolicyLine(ptype, rule));
                }
            }
        };

        collectPolicies('p');
        collectPolicies('g');

        await this.prisma.casbinRule.createMany({ data: lines });
        return true;
    }

    async addPolicy(sec: string, ptype: string, rule: string[]): Promise<void> {
        const line = this.savePolicyLine(ptype, rule);
        await this.prisma.casbinRule.create({ data: line });
    }

    async addPolicies(sec: string, ptype: string, rules: string[][]): Promise<void> {
        const data = rules.map((rule) => this.savePolicyLine(ptype, rule));
        await this.prisma.casbinRule.createMany({ data });
    }

    async removePolicy(sec: string, ptype: string, rule: string[]): Promise<void> {
        const line = this.savePolicyLine(ptype, rule);
        await this.prisma.casbinRule.deleteMany({ where: line });
    }

    async removePolicies(sec: string, ptype: string, rules: string[][]): Promise<void> {
        const ops = rules.map((rule) => {
            const line = this.savePolicyLine(ptype, rule);
            return this.prisma.casbinRule.deleteMany({ where: line });
        });
        await Promise.all(ops);
    }

    async removeFilteredPolicy(
        sec: string,
        ptype: string,
        fieldIndex: number,
        ...fieldValues: string[]
    ): Promise<void> {
        const where: CasbinRuleInput = { ptype };
        const idx = fieldIndex + fieldValues.length;

        if (fieldIndex <= 0 && 0 < idx) where.v0 = fieldValues[0 - fieldIndex];
        if (fieldIndex <= 1 && 1 < idx) where.v1 = fieldValues[1 - fieldIndex];
        if (fieldIndex <= 2 && 2 < idx) where.v2 = fieldValues[2 - fieldIndex];
        if (fieldIndex <= 3 && 3 < idx) where.v3 = fieldValues[3 - fieldIndex];
        if (fieldIndex <= 4 && 4 < idx) where.v4 = fieldValues[4 - fieldIndex];
        if (fieldIndex <= 5 && 5 < idx) where.v5 = fieldValues[5 - fieldIndex];

        await this.prisma.casbinRule.deleteMany({ where });
    }

    // Không cần close() — PrismaService quản lý lifecycle

    // ---- Private helpers ----

    private loadPolicyLine(line: CasbinRuleInput, model: Model): void {
        const result =
            line.ptype + ', ' + [line.v0, line.v1, line.v2, line.v3, line.v4, line.v5].filter((v) => v).join(', ');
        Helper.loadPolicyLine(result, model);
    }

    private savePolicyLine(ptype: string, rule: string[]): CasbinRuleInput {
        const line: CasbinRuleInput = { ptype };
        if (rule.length > 0) line.v0 = rule[0];
        if (rule.length > 1) line.v1 = rule[1];
        if (rule.length > 2) line.v2 = rule[2];
        if (rule.length > 3) line.v3 = rule[3];
        if (rule.length > 4) line.v4 = rule[4];
        if (rule.length > 5) line.v5 = rule[5];
        return line;
    }
}
