#!/usr/bin/env node
/* arabic-persian-reshaper adapter. Shapes; no reordering. */
import { createRequire } from 'node:module';
import { serve, pkgVersion } from './stdin-adapter.mjs';

const require = createRequire(import.meta.url);
const pkg = require('arabic-persian-reshaper');
const version = `arabic-persian-reshaper ${pkgVersion('arabic-persian-reshaper')}`;

serve({ shape: (text) => pkg.ArabicShaper.convertArabic(text), render: null, version });
