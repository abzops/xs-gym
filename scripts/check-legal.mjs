// Release gate: fails while any [placeholder] is left in the legal wording
// (supabase/functions/_shared/legal.ts). Run: npm run check:legal
import { LEGAL, legalBlockers } from '../supabase/functions/_shared/legal.ts';
const left = legalBlockers();
if (left.length) {
  console.error(`Legal text is not ready to publish (version ${LEGAL.version}). Fix these ${left.length} items in supabase/functions/_shared/legal.ts:`);
  for (const p of left) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Legal text ${LEGAL.version}: no placeholders left.`);
