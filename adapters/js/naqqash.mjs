#!/usr/bin/env node
/* naqqash adapter. Shapes to presentation forms; it does no reordering. */
import { createRequire } from 'node:module';
import { serve, pkgVersion } from './stdin-adapter.mjs';
import { shapeArabicText } from 'naqqash';

const require = createRequire(import.meta.url);
const version = `naqqash ${pkgVersion('naqqash')}`;

serve({ shape: (text) => shapeArabicText(text), render: null, version });
