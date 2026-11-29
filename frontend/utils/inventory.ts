import { Lead, normalizeSearchText, getInventoryAskingPrice } from '../constants/leadOptions';

const closedStatuses = new Set(['sold', 'notavailable', 'unavailable']);
export const isUnavailableInventory = (lead: Lead) =>
  (lead.lead_status || '').split(/[,|/]/).some(status => closedStatuses.has(normalizeSearchText(status)));

// A name, phone, or locality search must not bring closed properties back.
export const canShowInventory = (lead: Lead, search: string, statuses: string[] = [], addressFilter = '') => {
  if (!isUnavailableInventory(lead)) return true;
  const query = normalizeSearchText(search);
  const ownStatuses = (lead.lead_status || '').split(/[,|/]/).map(normalizeSearchText);
  const statusSearch = closedStatuses.has(query) && ownStatuses.includes(query);
  const explicitStatus = statuses.some(status => closedStatuses.has(normalizeSearchText(status)) && ownStatuses.includes(normalizeSearchText(status)));
  return statusSearch || explicitStatus;
};

const floorNames: Record<string, string> = {
  BMT: 'Basement', GF: 'Ground Floor', UGF: 'Upper Ground Floor', FF: 'First Floor',
  SF: 'Second Floor', TF: 'Third Floor', 'TF+TERR': 'Third Floor + Terrace', 'BMT+GF': 'Basement + Ground Floor',
};
const floorLabel = (floor: string) => floorNames[floor.replace(/\s/g, '').toUpperCase()] || floor.trim() || 'Floor';
const amount = (value: string | number) => Number.isFinite(Number(value)) ? String(Number(Number(value).toFixed(2))) : String(value);

const amenityLabels = {
  park_facing: 'Park Facing', park_at_rear: 'Park at Rear', wide_road: 'Wide Road',
  peaceful_location: 'Peaceful Location', main_road: 'Main Road', corner: 'Corner',
  park: 'Park', gated_community: 'Gated Community', sample_flat: 'Sample Flat',
  t_point: 'T-Point', parking: 'Parking', lift: 'Lift', stilt: 'Stilt',
} as const;

export const getInventoryAmenities = (lead: Lead): string[] => {
  const enabled = (value: unknown) => value === true || value === 1 ||
    (typeof value === 'string' && ['1', 'true', 'yes'].includes(value.trim().toLowerCase()));
  const labels = new Map<string, string>();
  const add = (label: string) => labels.set(normalizeSearchText(label), label);
  for (const [key, label] of Object.entries(amenityLabels)) {
    if (enabled(lead[key as keyof Lead])) add(label);
  }
  for (const value of (lead.required_amenities || '').split(/[,;|\n]+/)) {
    const name = value.trim();
    if (!name) continue;
    const known = Object.entries(amenityLabels).find(([key, label]) =>
      normalizeSearchText(key) === normalizeSearchText(name) || normalizeSearchText(label) === normalizeSearchText(name));
    add(known ? known[1] : name.replace(/_/g, ' '));
  }
  return Array.from(labels.values());
};

export const formatInventoryCopy = (lead: Lead, index = 1, internal = false): string => {
  const areaLabel = ({ YD: 'Sq. Yds.', SQFT: 'Sq. Ft.', SQM: 'Sq. M.', ACRE: 'Acres' } as Record<string, string>)[lead.area_unit || 'YD'] || lead.area_unit;
  const size = `${lead.area_size ? amount(lead.area_size) : 'NA'} ${areaLabel}`;
  const location = lead.location?.trim() || 'NA';
  const floor = (lead.floor || lead.property_type || '').split(/[,|]/).filter(Boolean).map(floorLabel).join(' | ');
  const bedrooms = (lead.bhk || '').split(/[,|]/).map(value => {
    const match = value.trim().match(/^(\d+)(\+?)\s*(?:BHK)?$/i);
    return match ? `${match[1]}${match[2]} ${match[1] === '1' && !match[2] ? 'Bedroom' : 'Bedrooms'}` : value.trim();
  }).filter(Boolean).join(' | ');
  const unitValue = (lead.unit || '').trim().toUpperCase();
  const unit = ['CR', 'CRORE', 'CRORES'].includes(unitValue) ? 'Cr' : ['L', 'LAC', 'LAKH', 'LAKHS'].includes(unitValue) ? 'Lac' : ['K', 'TH', 'THOUSAND'].includes(unitValue) ? 'Th' : unitValue;
  const price = (value: string | number) => `₹${amount(value)}${unit ? ` ${unit}` : ''} Negotiable`;
  const prices = (lead.floor_pricing || []).filter(p => Number.isFinite(Number(p.floor_amount)) && Number(p.floor_amount) > 0).map(p => `${floorLabel(p.floor_label)}: ${price(p.floor_amount)}`);
  if (!prices.length) {
    const budget = getInventoryAskingPrice(lead);
    prices.push(`Ask: ${budget != null ? price(budget) : 'On Request Negotiable'}`);
  }
  return [
    `Property Ref Id: ${String(index).padStart(2, '0')}-${lead.id} - ${internal ? `${[lead.address?.trim(), lead.location?.trim()].filter(Boolean).join(', ') || 'NA'} | ` : ''}${size} At ${location}`,
    `Location: ${location}`,
    `Size: ${size}`,
    (floor || bedrooms) ? `Configuration: ${floor || 'NA'}${bedrooms ? ` | — ${bedrooms}` : ''}` : null,
    lead.car_parking_number != null ? `Parking: ${lead.car_parking_number} ${Number(lead.car_parking_number) === 1 ? 'Car' : 'Cars'}` : null,
    getInventoryAmenities(lead).length ? `Special Amenities: ${getInventoryAmenities(lead).join(', ')}` : null,
    ...prices,
  ].filter(Boolean).join('\n');
};

import { sortByAddress } from './addressSort';
import { sortLeadsByCreatedAt } from './leadSort';

const locations = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const sortInventory = <T extends { id: number; created_at?: string | null; location?: string | null; address?: string | null }>(items: T[], searching = false): T[] => {
  if (!searching) return sortLeadsByCreatedAt(items);
  // Stable sorting preserves natural address order within each location.
  return sortByAddress(items).sort((a, b) => {
    const left = (a.location || '').trim();
    const right = (b.location || '').trim();
    return Number(!left) - Number(!right) || locations.compare(left, right);
  });
};
