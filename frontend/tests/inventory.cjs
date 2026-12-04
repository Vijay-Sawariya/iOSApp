const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
function load(file) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, { exports, require: name => load(path.resolve(path.dirname(file), `${name}.ts`)) });
  return exports;
}
const { canShowInventory, formatInventoryCopy, getInventoryAmenities } = load(path.join(__dirname, '../utils/inventory.ts'));
const lead = { id: 1587, location: 'Defence Colony', address: 'D-201', area_size: '325', floor: 'Kothi', bhk: '5+ BHK', car_parking_number: 4, unit: 'Lac', floor_pricing: [{ floor_label: 'Kothi', floor_amount: 10 }] };
test('special amenities merge legacy flags and saved selections without duplicates', () => {
  const property = { ...lead, park_facing: '1', wide_road: true, corner: '0', main_road: false,
    required_amenities: 'park_facing, Wide Road, park_at_rear, Roof Garden' };
  assert.deepEqual(Array.from(getInventoryAmenities(property)), ['Park Facing', 'Wide Road', 'Park at Rear', 'Roof Garden']);
  for (const internal of [false, true]) {
    assert.ok(formatInventoryCopy(property, 1, internal).includes('Special Specification: Park Facing | Wide Road | Park at Rear | Roof Garden'));
  }
  assert.ok(!formatInventoryCopy(lead).includes('Special Specification:'));
});
test('copy matches the requested format exactly', () => {
  assert.equal(formatInventoryCopy(lead), 'Property RefId: 01-1587) 325 Sq. Yds. At Defence Colony\nLocation: Defence Colony\nSize: 325 Sq. Yds.\nConfiguration: Kothi | — 5+ Bedrooms\nParking: 4 Cars\nKothi: ₹10 Lac Negotiable');
  assert.ok(formatInventoryCopy(lead, 2).startsWith('Property RefId: 02-1587)'));
  assert.ok(!formatInventoryCopy(lead).includes('D-201'));
});
test('closed inventory is shown only for an explicit status', () => {
  for (const status of ['Sold', 'Not available', 'Not-Available', 'Unavailable', 'Un-available', 'Ready, Sold']) {
    const closed = { ...lead, lead_status: status };
    for (const search of ['', 'Defence Colony', 'Ram', '9717113347', 'Available']) assert.equal(canShowInventory(closed, search), false);
    assert.equal(canShowInventory(closed, 'D-201'), false);
    assert.equal(canShowInventory(closed, '', [], 'D-201'), false);
    assert.equal(canShowInventory(closed, 'D-202'), false);
  }
  assert.equal(canShowInventory({ ...lead, lead_status: 'Sold' }, 'sold'), true);
  assert.equal(canShowInventory({ ...lead, lead_status: 'Not Available' }, 'not available'), true);
  assert.equal(canShowInventory({ ...lead, lead_status: 'Sold' }, '', ['Sold']), true);
  assert.equal(canShowInventory({ ...lead, lead_status: 'Available' }, ''), true);
});
test('copy handles multiple prices and missing optional fields', () => {
  const text = formatInventoryCopy({ ...lead, floor: 'GF,FF', bhk: '1 BHK', car_parking_number: 1, floor_pricing: [{ floor_label: 'GF', floor_amount: 2.50 }, { floor_label: 'FF', floor_amount: 3 }], unit: 'CR' });
  assert.ok(text.includes('Ground Floor | First Floor | — 1 Bedroom'));
  assert.ok(text.includes('Parking: 1 Car\nGround Floor: ₹2.5 Cr Negotiable\nFirst Floor: ₹3 Cr Negotiable'));
  assert.ok(formatInventoryCopy({ id: 2 }).includes('Ask: On Request Negotiable'));
});

test('internal copy includes address while client copy removes address and developer', () => {
  const internal = formatInventoryCopy({ ...lead, builder_name: 'Developer Name' }, 1, true);
  assert.equal(internal.split('\n')[0], 'Property RefId: 01-1587) D-201  325 Sq. Yds. At Defence Colony');
  assert.ok(internal.includes('Address: D-201\nLocation: Defence Colony'));
  assert.ok(internal.includes('Developer: Developer Name'));
  const client = formatInventoryCopy({ ...lead, builder_name: 'Developer Name', notes: 'Secret D-201' });
  assert.ok(!client.includes('Developer Name'));
  assert.ok(!client.includes('D-201'));
  assert.equal(formatInventoryCopy({ ...lead, builder_name: 'Developer Name', can_view_sensitive: false }, 1, true), formatInventoryCopy(lead));
});

test('web and iOS share the exact internal/client inventory contract', () => {
  const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/inventory-copy.json'), 'utf8'));
  assert.equal(formatInventoryCopy(sample.lead, 1, false), sample.client);
  assert.equal(formatInventoryCopy(sample.lead, 1, true), sample.internal);
  assert.equal(formatInventoryCopy({ ...sample.lead, is_private_masked: true }, 1, true), sample.client);
});

const { formatInventoryPricing, getInventoryPrices } = load(path.join(__dirname, '../constants/leadOptions.ts'));
const { sortInventory } = load(path.join(__dirname, '../utils/inventory.ts'));

test('inventory shows its overall asking price when no floor prices exist', () => {
  const property = { id: 42, floor: 'TF+Terr', unit: 'CR', budget_max: '16.50', floor_pricing: [] };
  assert.equal(formatInventoryPricing(property), '₹16.50 Cr');
  assert.deepEqual(Array.from(getInventoryPrices(property)), [16.5]);
  assert.deepEqual(Array.from(getInventoryPrices(property, ['TF+Terr'])), [16.5]);
  assert.ok(formatInventoryCopy(property).includes('Ask: ₹16.5 Cr Negotiable'));
});

test('valid floor prices take precedence; missing or invalid prices do not become zero asks', () => {
  const property = { ...lead, budget_max: 16.5 };
  assert.equal(formatInventoryPricing(property), 'Kothi: ₹10 Lac');
  assert.deepEqual(Array.from(getInventoryPrices(property, ['GF'])), []);
  for (const value of [null, undefined, '', 'invalid', 0, -1]) {
    const missing = { unit: 'CR', budget_max: value, floor_pricing: [{ floor_label: 'GF', floor_amount: value }] };
    assert.equal(formatInventoryPricing(missing), null);
    assert.deepEqual(Array.from(getInventoryPrices(missing)), []);
    assert.equal(formatInventoryPricing({ ...missing, budget_min: 2 }), '₹2.00 Cr');
  }
});

test('inventory search sorts by natural address within a location', () => {
  const rows = ['B-3', 'A-10', 'A-2', 'B-2', 'A-1', 'A-3', 'A-9/10', 'A-9/2']
    .map((address, id) => ({ id, address, created_at: `2026-10-${10 + id}` }));
  const expected = ['A-1', 'A-2', 'A-3', 'A-9/2', 'A-9/10', 'A-10', 'B-2', 'B-3'];
  assert.deepEqual(Array.from(sortInventory(rows, true), row => row.address), expected);
  assert.deepEqual(Array.from(sortInventory([...rows].reverse(), true), row => row.address), expected);
  assert.equal(rows[0].address, 'B-3');
});
test('blank addresses are last and identical addresses have stable ID order', () => {
  const rows = [{ id: 4, address: null }, { id: 3, address: 'a-2' }, { id: 2, address: 'A-2' }, { id: 1, address: '' }];
  assert.deepEqual(Array.from(sortInventory(rows, true), row => row.id), [2, 3, 1, 4]);
});


const { loadInventoryEditPricing, buildInventoryEditPricing } = load(path.join(__dirname, '../utils/inventoryEditPricing.ts'));
const plain = value => JSON.parse(JSON.stringify(value));
test('legacy TF+Terr price prefills edit and migrates through the current floor payload', () => {
  const legacy = { floor: 'TF+Terr', floor_pricing: [], budget_max: '16.50', unit: 'CR' };
  const form = loadInventoryEditPricing(legacy);
  assert.deepEqual(plain(form), { floorPrices: [{ floor: 'TF+Terr', price: '16.5' }], propertyPrice: '' });
  const saved = buildInventoryEditPricing(form.floorPrices, form.propertyPrice);
  assert.deepEqual(plain(saved), { floor_pricing: [{ floor: 'TF+Terr', price: '16.5' }], budget_min: 16.5, budget_max: 16.5 });
  form.floorPrices[0].price = '17';
  const edited = buildInventoryEditPricing(form.floorPrices, form.propertyPrice);
  const reopened = loadInventoryEditPricing({ ...legacy, ...edited });
  assert.equal(reopened.floorPrices[0].price, '17');
});

test('floor rows stay authoritative; multi-floor or unassigned overall prices are not duplicated', () => {
  const existing = loadInventoryEditPricing({ ...lead, budget_max: 99 });
  assert.equal(existing.floorPrices[0].price, '10');
  for (const floor of ['GF,FF', '', null]) {
    const form = loadInventoryEditPricing({ floor, floor_pricing: [], budget_min: 16.5 });
    assert.equal(form.floorPrices.length, 0);
    assert.equal(form.propertyPrice, '16.5');
    assert.equal(buildInventoryEditPricing(form.floorPrices, form.propertyPrice).budget_max, 16.5);
  }
});

test('saving recomputes budgets and rejects incomplete prices instead of silently dropping them', () => {
  const saved = buildInventoryEditPricing([{ floor: 'GF', price: '3' }, { floor: 'FF', price: '2' }], '99');
  assert.equal(saved.budget_min, 2);
  assert.equal(saved.budget_max, 3);
  assert.equal(buildInventoryEditPricing([], '').budget_max, null);
  for (const price of ['', 'invalid', '-1', 'Infinity']) {
    assert.throws(() => buildInventoryEditPricing([{ floor: 'GF', price }], ''), /positive price/);
  }
  assert.throws(() => buildInventoryEditPricing([{ floor: '', price: '2' }], ''), /Select a floor/);
});

test('default inventory order is newest created first, independent of edits and address', () => {
  const rows = [
    { id: 1, address: 'A-1', created_at: '2026-01-01', updated_on: '2026-12-01' },
    { id: 2, address: 'Z-1', created_at: '2026-10-29 12:00:00' },
    { id: 3, created_at: '2026-10-29T12:00:00' },
    { id: 4, created_at: null },
    { id: 5, created_at: 'invalid' },
  ];
  assert.deepEqual(Array.from(sortInventory(rows), row => row.id), [3, 2, 1, 5, 4]);
  assert.equal(rows[0].id, 1);
});
test('initial inventory order compares creation time within the same date', () => {
  const rows = [
    { id: 90, created_at: '2026-11-20 09:15:00' },
    { id: 12, created_at: '2026-11-20T17:45:00' },
    { id: 80, created_at: '2026-11-20 12:30:00' },
  ];
  assert.deepEqual(Array.from(sortInventory(rows), row => row.id), [12, 80, 90]);
});

test('search groups by location before sorting addresses and puts blank locations last', () => {
  const rows = [
    { id: 1, location: 'Vasant Vihar', address: 'A-1' },
    { id: 2, location: 'Anand Niketan', address: 'Z-10' },
    { id: 3, location: ' anand niketan ', address: 'Z-2' },
    { id: 4, location: null, address: 'A-1' },
    { id: 5, location: 'Anand Niketan', address: null },
  ];
  assert.deepEqual(Array.from(sortInventory(rows, true), row => row.id), [3, 2, 5, 1, 4]);
});
