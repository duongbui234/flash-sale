/**
 * Phase 11 Smoke 01 — Index Bootstrap
 *
 * Verify alias `products` tồn tại + physical index có mapping `vi_analyzer`
 * cho field `name` (proof Vietnamese analyzer pipeline đúng).
 *
 * Run: pnpm smoke:phase11:01
 */
import { Client } from '@elastic/elasticsearch';

const ES_NODE = process.env.ELASTICSEARCH_NODE ?? 'http://localhost:9200';
const ALIAS = 'products';

async function main() {
    const es = new Client({ node: ES_NODE });

    const aliasExists = await es.indices.existsAlias({ name: ALIAS });
    if (!aliasExists) {
        console.error(`FAIL: alias "${ALIAS}" missing on ${ES_NODE}`);
        process.exit(1);
    }

    const mapping = await es.indices.getMapping({ index: ALIAS });
    const indices = Object.keys(mapping);
    if (indices.length === 0) {
        console.error('FAIL: no physical index behind alias');
        process.exit(1);
    }

    const props = (mapping[indices[0]] as any)?.mappings?.properties;
    const nameAnalyzer = props?.name?.analyzer;
    if (nameAnalyzer !== 'vi_analyzer') {
        console.error(`FAIL: name.analyzer = ${nameAnalyzer ?? '<missing>'}, expected vi_analyzer`);
        process.exit(1);
    }

    console.log(`PASS — alias "${ALIAS}" -> ${indices[0]}, name.analyzer=vi_analyzer`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL', e?.message ?? e);
    process.exit(1);
});
