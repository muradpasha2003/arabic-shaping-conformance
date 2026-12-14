#!/usr/bin/env node
/* Javascript-Arabic-Reshaper (published as arabic-reshaper on npm) adapter.
 * Shapes; no reordering. GPL-3.0: it is run as its own program, not linked in. */
import { createRequire } from 'node:module';
import { serve, pkgVersion } from './stdin-adapter.mjs';

const require = createRequire(import.meta.url);
const pkg = require('arabic-reshaper');
const version = `Javascript-Arabic-Reshaper ${pkgVersion('arabic-reshaper')}`;

serve({ shape: (text) => pkg.convertArabic(text), render: null, version });
