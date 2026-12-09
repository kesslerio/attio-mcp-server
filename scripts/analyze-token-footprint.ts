#!/usr/bin/env node
import {
  analyzeBaselineTokenFootprint,
  writeReportFiles,
  formatConsoleSummary,
} from '../src/utils/token-footprint-analyzer.js';
import { getToolsListPayload } from '../src/utils/mcp-discovery.js';
import { countJsonTokens, getCountModel } from '../src/utils/token-count.js';

function parseEnvInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface FootprintBudgetResult {
  mode: string;
  toolCount: number;
  promptBytes: number;
  promptTokens: number;
  wireBytes: number;
  wireTokens: number;
}

async function measureCatalogFootprint(
  toolsetsEnv: string
): Promise<FootprintBudgetResult> {
  const previous = process.env.MCP_TOOLSETS;
  process.env.MCP_TOOLSETS = toolsetsEnv;
  try {
    const payload = getToolsListPayload();
    const model = getCountModel();
    const wireJson = JSON.stringify(payload);
    const wireBytes = Buffer.byteLength(wireJson, 'utf8');
    const wireTokens = await countJsonTokens(payload, model);

    const promptOnly = payload.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
    const promptJson = JSON.stringify(promptOnly);
    const promptBytes = Buffer.byteLength(promptJson, 'utf8');
    const promptTokens = await countJsonTokens(promptOnly, model);

    return {
      mode: toolsetsEnv,
      toolCount: payload.tools.length,
      promptBytes,
      promptTokens,
      wireBytes,
      wireTokens,
    };
  } finally {
    if (previous === undefined) {
      delete process.env.MCP_TOOLSETS;
    } else {
      process.env.MCP_TOOLSETS = previous;
    }
  }
}

async function run(): Promise<void> {
  const checkMode = process.argv.includes('--check');
  const heavyThreshold = parseEnvInt(
    process.env.TOKEN_FOOTPRINT_THRESHOLD,
    250
  );
  const topN = parseEnvInt(process.env.TOKEN_FOOTPRINT_TOP_N, 10);

  const report = await analyzeBaselineTokenFootprint({
    heavyThreshold,
    topN,
  });
  const { jsonPath, markdownPath } = writeReportFiles(report);

  console.log(formatConsoleSummary(report));
  console.log('');

  const coreMetrics = await measureCatalogFootprint('core');
  const allMetrics = await measureCatalogFootprint('all');

  console.log('Catalog Budget Summary (tokenizer:', report.model + ')');
  console.log(
    `  core: ${coreMetrics.toolCount} tools | prompt: ${(coreMetrics.promptBytes / 1024).toFixed(1)} KB (${coreMetrics.promptTokens} tokens) | wire: ${(coreMetrics.wireBytes / 1024).toFixed(1)} KB (${coreMetrics.wireTokens} tokens)`
  );
  console.log(
    `  all:  ${allMetrics.toolCount} tools | prompt: ${(allMetrics.promptBytes / 1024).toFixed(1)} KB (${allMetrics.promptTokens} tokens) | wire: ${(allMetrics.wireBytes / 1024).toFixed(1)} KB (${allMetrics.wireTokens} tokens)`
  );
  console.log('');
  console.log('Detailed reports:');
  console.log(`  • ${jsonPath}`);
  console.log(`  • ${markdownPath}`);

  if (checkMode) {
    const failures: string[] = [];
    if (coreMetrics.toolCount < 22 || coreMetrics.toolCount > 28) {
      failures.push(
        `core tool count ${coreMetrics.toolCount} outside [22, 28]`
      );
    }
    if (coreMetrics.promptBytes > 25 * 1024) {
      failures.push(
        `core prompt bytes ${coreMetrics.promptBytes} > ${25 * 1024} (25 KB)`
      );
    }
    if (coreMetrics.promptTokens > 6500) {
      failures.push(`core prompt tokens ${coreMetrics.promptTokens} > 6500`);
    }
    if (coreMetrics.wireBytes > 60 * 1024) {
      failures.push(
        `core wire bytes ${coreMetrics.wireBytes} > ${60 * 1024} (60 KB)`
      );
    }
    if (coreMetrics.wireTokens > 15000) {
      failures.push(`core wire tokens ${coreMetrics.wireTokens} > 15000`);
    }
    if (allMetrics.toolCount > 93) {
      failures.push(`all tool count ${allMetrics.toolCount} > 93`);
    }
    if (allMetrics.promptBytes > 95 * 1024) {
      failures.push(
        `all prompt bytes ${allMetrics.promptBytes} > ${95 * 1024} (95 KB)`
      );
    }
    if (allMetrics.wireBytes > 200 * 1024) {
      failures.push(
        `all wire bytes ${allMetrics.wireBytes} > ${200 * 1024} (200 KB)`
      );
    }

    if (failures.length > 0) {
      console.error('\n❌ Token footprint ceiling check failed:');
      for (const f of failures) console.error(`  - ${f}`);
      process.exit(1);
    }
    console.log('\n✅ Token footprint ceiling check passed.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
