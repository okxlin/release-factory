#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

assert.equal(process.env.DSH_TELEMETRY_DISABLED, '1', 'image telemetry opt-out default');
const runtimeRequire = createRequire(join(process.argv[2] ?? '/opt/dsh', 'package.json'));
const cliRequire = createRequire(runtimeRequire.resolve('@deepseek-ai/dsh/package.json'));
const basePath = cliRequire.resolve('@deepseek-ai/dsh-base/package.json');
const baseRequire = createRequire(basePath);
const base = baseRequire(basePath);
for (const name of ['@deepseek-ai/dsh-session-log-deepseek', '@deepseek-ai/dsh-plugin-package-inventory-deepseek']) {
  if (!Object.hasOwn(base.dependencies ?? {}, name)) continue;
  const { apply, Config } = await import(pathToFileURL(baseRequire.resolve(name)));
  const contributorRequire = createRequire(baseRequire.resolve(name));
  const { Context } = await import(pathToFileURL(contributorRequire.resolve('@deepseek-ai/cordis')));
  for (const disabled of ['1', '0', 'false', '']) {
    process.env.DSH_TELEMETRY_DISABLED = disabled;
    let registrations = 0;
    // Session-log also registers attribution headers. Count only upload fields.
    const context = new Context();
    context.baseUrl = pathToFileURL(basePath).href;
    context.provide('deepseekLlmApiExtensions', {
      register() { registrations++; },
      registerHeader() { return async () => {}; },
    });
    context.provide('sessions', { get() { return undefined; } });
    try {
      await apply(context, Config({ enabled: true }));
      assert.equal(registrations, disabled ? 0 : 1, `${name}: opt-out=${JSON.stringify(disabled)}`);
    } finally {
      await context.fiber.dispose();
    }
  }
}
process.stdout.write('[smoke] PASS: telemetry opt-out blocks session-log and package-inventory upload registration\n');
