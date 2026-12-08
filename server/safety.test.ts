import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySafetyPostProcessing,
  calculateVerifiedPoints,
  detectImageMimeFromBytes,
  getConfidenceTier,
  haversineKm,
  isWithinDuplicateWindow,
  resolveSafeAIModel,
} from './safety';

test('detectImageMimeFromBytes identifies real JPEG, PNG, WebP, HEIC and rejects spoofed files', () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(detectImageMimeFromBytes(jpg), 'image/jpeg');

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(detectImageMimeFromBytes(png), 'image/png');

  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
  assert.equal(detectImageMimeFromBytes(webp), 'image/webp');

  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(4)]);
  assert.equal(detectImageMimeFromBytes(heic), 'image/heic');

  const spoofedTxt = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
  assert.equal(detectImageMimeFromBytes(spoofedTxt), null);
});

test('applySafetyPostProcessing forces household_bin_allowed=false and safe disposal for batteries, medical, e-waste, and hazardous items', () => {
  const unsafeModelBattery = applySafetyPostProcessing({
    name: 'Swollen AA Lithium Battery',
    category: 'battery',
    material_detail: 'Lithium-ion cell',
    confidence: 0.72,
    evidence: ['Cylindrical metal casing', 'Li-ion text'],
    alternatives: ['Alkaline cell'],
    description: 'Used battery cell',
    condition_flags: ['swollen casing'],
    recyclable: 'conditional',
    reusable: true,
    compostable: true, // intentionally wrong from model
    environmental_impact: 'Heavy metal risk',
    disposal_steps: ['Throw in normal trash'], // intentionally wrong from model
    preparation_steps: [],
    bin_colour_or_stream: 'General Bin',
    needs_special_handling: false,
    take_to_facility_type: 'Any bin',
    never_mix_with: [],
    safety_precautions: [],
    recycling_opportunities: [],
    reuse_ideas: ['Use in craft project'], // intentionally dangerous
    household_bin_allowed: true, // intentionally wrong from model
  });

  assert.equal(unsafeModelBattery.household_bin_allowed, false);
  assert.equal(unsafeModelBattery.needs_special_handling, true);
  assert.equal(unsafeModelBattery.harms_environment, true);
  assert.equal(unsafeModelBattery.compostable, false);
  assert.equal(unsafeModelBattery.confidence_tier, 'medium');
  assert.equal(unsafeModelBattery.reuse_ideas.length, 0);
  assert.ok(unsafeModelBattery.how_to_protect.length > 10);
  assert.ok(unsafeModelBattery.interesting_fact.length > 10);
  assert.match(unsafeModelBattery.bin_colour_or_stream, /Never Household Bin/i);
  assert.ok(unsafeModelBattery.disposal_steps[0].includes('Do NOT place in general household waste'));
});

test('applySafetyPostProcessing catches dangerous condition_flags even when category is plastic or unknown', () => {
  const chemicalBottle = applySafetyPostProcessing({
    name: 'Plastic Pesticide Bottle',
    category: 'plastic',
    material_detail: 'HDPE container',
    confidence: 0.85,
    evidence: ['Skull hazard icon'],
    alternatives: [],
    description: 'Empty pesticide container',
    condition_flags: ['chemical pesticide residue'],
    recyclable: 'no',
    reusable: false,
    compostable: false,
    environmental_impact: 'Toxic runoff',
    disposal_steps: ['Rinse and recycle'],
    preparation_steps: [],
    bin_colour_or_stream: 'Plastic Recycling',
    needs_special_handling: false,
    take_to_facility_type: 'Plastic collection',
    never_mix_with: [],
    safety_precautions: [],
    recycling_opportunities: [],
    reuse_ideas: ['Cut into planter'],
    household_bin_allowed: true,
  });

  assert.equal(chemicalBottle.household_bin_allowed, false);
  assert.equal(chemicalBottle.needs_special_handling, true);
  assert.equal(chemicalBottle.reuse_ideas.length, 0);
  assert.match(chemicalBottle.bin_colour_or_stream, /Hazardous/i);

  const glassFoodJar = applySafetyPostProcessing({
    name: 'Clear glass food jars',
    category: 'glass',
    material_detail: 'Soda-lime glass jars with sharp rim if chipped',
    confidence: 0.9,
    evidence: ['Clear glass jar', 'Paper label'],
    alternatives: [],
    description: 'Empty food jars, some may have cooking oil residue',
    condition_flags: ['sharp if broken', 'food oil residue'],
    recyclable: 'yes',
    reusable: true,
    compostable: false,
    environmental_impact: 'Infinite glass recycling potential',
    disposal_steps: ['Rinse jar and place in glass stream'],
    preparation_steps: ['Rinse clean'],
    bin_colour_or_stream: 'Glass Recycling Stream',
    needs_special_handling: false,
    take_to_facility_type: 'Glass drop-off',
    never_mix_with: [],
    safety_precautions: ['Handle carefully if chipped'],
    recycling_opportunities: [],
    reuse_ideas: ['Dry food storage jar'],
    household_bin_allowed: true,
  });

  assert.equal(glassFoodJar.household_bin_allowed, true);
  assert.equal(glassFoodJar.bin_colour_or_stream, 'Glass Recycling Stream');
});

test('getConfidenceTier enforces 0.80 and 0.50 boundaries', () => {
  assert.equal(getConfidenceTier(0.8), 'high');
  assert.equal(getConfidenceTier(0.95), 'high');
  assert.equal(getConfidenceTier(0.79), 'medium');
  assert.equal(getConfidenceTier(0.5), 'medium');
  assert.equal(getConfidenceTier(0.49), 'low');
  assert.equal(getConfidenceTier(0.1), 'low');
});

test('calculateVerifiedPoints enforces daily caps and duplicate prevention window', () => {
  assert.equal(calculateVerifiedPoints('scan_confirmed', 0), 5);
  assert.equal(calculateVerifiedPoints('scan_confirmed', 48), 2);
  assert.equal(calculateVerifiedPoints('scan_confirmed', 50), 0);
  assert.equal(calculateVerifiedPoints('disposal_logged', 75), 0);
  assert.equal(calculateVerifiedPoints('report_verified', 100), 30);

  const now = Date.now();
  assert.equal(isWithinDuplicateWindow(new Date(now - 5 * 60 * 1000).toISOString(), now, 10), true);
  assert.equal(isWithinDuplicateWindow(new Date(now - 15 * 60 * 1000).toISOString(), now, 10), false);
});

test('haversineKm computes Nairobi to Thika distance accurately', () => {
  const km = haversineKm(-1.2921, 36.8219, -1.0332, 37.0693);
  assert.ok(km > 35 && km < 45);
});

test('resolveSafeAIModel guards against invalid or deprecated AI_MODEL values', () => {
  assert.equal(resolveSafeAIModel(undefined), 'gemini-4-hydrogen');
  assert.equal(resolveSafeAIModel(''), 'gemini-4-hydrogen');
  assert.equal(resolveSafeAIModel('Open'), 'gemini-4-hydrogen');
  assert.equal(resolveSafeAIModel('models/gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(resolveSafeAIModel('gemini-1.5-flash'), 'gemini-4-hydrogen');
  assert.equal(resolveSafeAIModel('gemini-4-neon'), 'gemini-4-neon');
});
