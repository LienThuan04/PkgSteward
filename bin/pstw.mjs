#!/usr/bin/env node
import { CLI_ALIAS, main } from './pkgsteward.mjs';

if (!process.env.PKGSTEWARD_CLI_NAME) {
  process.env.PKGSTEWARD_CLI_NAME = CLI_ALIAS;
}

const code = await main(process.argv.slice(2));
process.exit(code);
