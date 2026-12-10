import InventorySourceBadge, { isAgentInventory, agentInventoryAccent } from '../components/InventorySourceBadge';
import GoogleMapsIcon from '../components/GoogleMapsIcon';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Linking, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { MonthlyEntry, conversionParams } from '../services/monthlyInventory';
import { CustomDropdown } from '../components/forms/CustomDropdown';
import { SearchableMultiSelect } from '../components/forms/SearchableMultiSelect';
import { useSharedDropdowns } from '../services/sharedDropdowns';
import { Lead, LOCATIONS, formatFloorPricing } from '../constants/leadOptions';
import { colors, radii } from '../constants/theme';
import { InventoryDirection } from '../components/InventoryDirection';
import { ConstructionStage } from '../components/ConstructionStage';
import PhoneNumbers from '../components/PhoneNumbers';
import { confirmMapLocation } from '../utils/confirmMapLocation';
import { getInventoryAmenities } from '../utils/inventory';

type Result = { source: 'inventory' | 'monthly'; record: Lead & MonthlyEntry };
const empty = { inventory_source: '', inventory_status: '', capture_filter: '', lead_type: 'sale', name: '', address: '', min_area: '', max_area: '', floor: '', min_price: '', max_price: '' };
const sourceOptions = [
  { value: '', label: 'All' },
  { value: 'current_month', label: 'Current Month Book Inventory' },
  { value: 'inventory', label: 'Inventory' },
];
const captureOptions = [
  { value: '', label: 'All', display: 'All' },
  { value: 'location_missing', label: 'Location is not captured', display: 'Missing location' },
  { value: 'direction_missing', label: 'Direction is not captured', display: 'Missing direction' },
  { value: 'location_captured', label: 'Location Captured', display: 'Location Captured' },
  { value: 'direction_captured', label: 'Direction Capture', display: 'Direction Capture' },
];
const amenityOptions = { park_facing: 'Park Facing', park_at_rear: 'Park at Rear', wide_road: 'Wide Road', peaceful_location: 'Peaceful Location', main_road: 'Main Road', corner: 'Corner', t_point: 'T-Point' };

// Both sources deliberately use this one card and the same capture controls.
function InventoryResultCard({ item, reload }: { item: Result; reload: () => void }) {
  const { record, source } = item;
  const monthly = source === 'monthly';
  const name = monthly ? record.owner_name : record.name;
  const mapUrl = record.Property_locationUrl?.trim();
  const hasMapUrl = Boolean(mapUrl);
  const leadId = monthly ? record.converted_lead_id || record.matching_lead_id : record.id;
  const identity = leadId ? `Lead #${leadId}` : `Entry #${record.id}`;
  const [busy, setBusy] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [editingAmenities, setEditingAmenities] = useState(false);
  const [amenities, setAmenities] = useState<string[]>([]);
  const save = async (details: Record<string, string>) => {
    if (monthly) await api.updateMonthlyInventoryDetails(record.id, details);
    else await api.updateLead(String(record.id), details);
    reload();
  };
  const capture = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if ((await Location.requestForegroundPermissionsAsync()).status !== 'granted') {
        Alert.alert('Location permission required', 'Allow location access in Settings to capture the inventory location.'); return;
      }
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const url = `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
      if (await confirmMapLocation(url, name)) await save({ Property_locationUrl: url });
    } catch (e: any) { Alert.alert('Unable to save location', e.message); }
    finally { setBusy(false); }
  };
  const prices = !monthly && formatFloorPricing(record.floor_pricing, record.unit);
  const budget = record.budget_max || record.budget_min;
  const labels = getInventoryAmenities(record);
  const openLead = () => router.push(`/leads/${monthly ? (record.converted_lead_id || record.matching_lead_id) : record.id}` as any);
  const status = monthly ? record.inventory_status : record.lead_status;
  const hasPrice = Boolean(prices || (!monthly && budget));
  const specs = [
    { label: 'Area', value: record.area_size ? `${record.area_size} ${record.area_unit || 'YD'}` : '' },
    { label: 'Floor', value: record.floor },
    { label: 'Configuration', value: monthly ? record.configuration : record.bhk },
  ].filter(spec => spec.value);
  return <View style={[styles.card, styles.resultCard, monthly && styles.monthlyCard, !monthly && isAgentInventory(record.lead_type) && agentInventoryAccent]}>
    {!monthly && <InventorySourceBadge leadType={record.lead_type} />}
    <View style={styles.resultHeader}><View style={styles.row}><Text style={[styles.sourceBadge, monthly ? styles.monthlyBadge : styles.inventoryBadge]}>{monthly ? 'Monthly Book' : 'Lead Inventory'}</Text><Text style={styles.recordIdentity}>{identity}</Text></View>
      <Text style={styles.sourceContext}>{monthly ? String(record.book_month).slice(0, 7) : record.source_type === 'cold_calling' ? 'Cold Calling' : record.lead_type}</Text></View>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={hasMapUrl ? 'Open property location in maps' : 'Capture property location'} style={styles.addressRow} disabled={busy} onPress={() => {
      if (mapUrl) void Linking.openURL(mapUrl).catch(() => Alert.alert('Unable to open map'));
      else void capture();
    }}><View style={styles.propertyAddress}><Text style={[styles.propertyTitle, hasMapUrl && styles.savedLocation]}>{record.address || record.location || 'Address not specified'}</Text>{!!record.address && !!record.location && <Text style={styles.locality}>{record.location}</Text>}</View><View style={[styles.mapButton, hasMapUrl && styles.mapButtonSaved]}>{busy ? <ActivityIndicator size="small" color={colors.primary} /> : hasMapUrl ? <GoogleMapsIcon /> : <Ionicons name="location-outline" size={20} color={colors.primary} />}<Text style={styles.mapButtonLabel}>{hasMapUrl ? 'Map' : 'Locate'}</Text></View></TouchableOpacity>
    <View style={styles.priceRow}><View style={styles.priceBlock}><Text style={styles.eyebrow}>ASKING PRICE</Text><Text style={[styles.askingPrice, !hasPrice && styles.unpriced]}>{prices || (!monthly && budget ? `${budget} ${record.unit || 'CR'}` : 'Price not specified')}</Text></View>{!!status && <View style={styles.statusPill}><Text style={styles.statusText}>{status}</Text></View>}</View>
    {!!specs.length && <View style={styles.specGrid}>{specs.map(spec => <View key={spec.label} style={styles.specItem}><Text style={styles.specLabel}>{spec.label}</Text><Text style={styles.specValue}>{spec.value}</Text></View>)}</View>}
    <View style={styles.contactPanel}><View style={styles.contactIcon}><Ionicons name="person-outline" size={17} color={colors.primary} /></View><View style={styles.contactDetails}><Text style={styles.contactName}>{name || 'Contact not specified'}</Text>{!!record.phone && <PhoneNumbers phone={record.phone} textStyle={styles.contactPhone} />}{!monthly && <Text style={styles.creator}>Created by <Text style={styles.creatorName}>{record.created_by_name?.trim() || 'Unknown'}</Text></Text>}</View>{!!record.phone && <Ionicons name="call-outline" size={16} color={colors.primary} />}</View>
    <View style={styles.propertyDetails}><Text style={styles.eyebrow}>PROPERTY DETAILS</Text><View style={styles.captureRow}><View style={styles.captureControl}><InventoryDirection value={record.building_facing || ''} onSave={building_facing => save({ building_facing })} /></View><View style={styles.captureControl}><ConstructionStage value={record.construction_stage || ''} onSave={construction_stage => save({ construction_stage })} /></View></View>{!!labels.length && <Text style={styles.amenitiesSummary}>{labels.join(' • ')}</Text>}</View>
    {monthly && <View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Original Book Note" accessibilityState={{ expanded: noteExpanded }} onPress={() => setNoteExpanded(previous => !previous)} style={styles.noteButton}>
        <Text style={styles.muted}>{noteExpanded ? '▾' : '▸'} Original Book Note</Text>
      </TouchableOpacity>
      {noteExpanded && <Text style={styles.note}>{record.note}</Text>}
    </View>}
    <View style={styles.cardActions}>
      <TouchableOpacity accessibilityRole="button" style={styles.amenitiesAction} onPress={() => {
        setAmenities((record.required_amenities || '').split(',').filter(Boolean));
        setAmenities(previous => [...new Set([...previous, ...Object.keys(amenityOptions).filter(key => ['1', 'true', 'yes'].includes(String(record[key as keyof Lead]).toLowerCase()))])]);
        setEditingAmenities(true);
      }}><Ionicons name="options-outline" size={17} color={colors.primary} /><Text style={styles.secondaryActionText}>Amenities</Text></TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.viewAction} onPress={(!monthly || !!(record.converted_lead_id || record.matching_lead_id)) ? openLead : () => router.push({ pathname: '/leads/add', params: conversionParams(record) } as any)}><Text style={styles.primaryActionText}>{(!monthly || !!(record.converted_lead_id || record.matching_lead_id)) ? 'View Inventory' : 'Convert to Inventory'}</Text><Ionicons name="arrow-forward" size={17} color={colors.white} /></TouchableOpacity>
    </View>
    <Modal visible={editingAmenities} transparent animationType="fade" onRequestClose={() => !busy && setEditingAmenities(false)}><View style={styles.overlay}><View style={styles.card}>
      <Text style={styles.cardTitle}>Amenities</Text>
      {Object.entries(amenityOptions).map(([key, label]) => <TouchableOpacity disabled={busy} key={key} accessibilityRole="checkbox" accessibilityState={{ checked: amenities.includes(key) }} onPress={() => setAmenities(previous => previous.includes(key) ? previous.filter(value => value !== key) : [...previous, key])} style={styles.action}><Text>{amenities.includes(key) ? '☑' : '☐'} {label}</Text></TouchableOpacity>)}
      <View style={styles.row}><TouchableOpacity disabled={busy} style={styles.action} onPress={() => setEditingAmenities(false)}><Text>Cancel</Text></TouchableOpacity><TouchableOpacity disabled={busy} style={styles.action} onPress={async () => {
        setBusy(true);
        try {
          const details: Record<string, any> = { required_amenities: amenities.join(',') };
          if (!monthly) Object.keys(amenityOptions).filter(key => key !== 't_point').forEach(key => { details[key] = amenities.includes(key) ? 1 : 0; });
          await save(details); setEditingAmenities(false);
        } catch (e: any) { Alert.alert('Unable to save amenities', e.message); }
        finally { setBusy(false); }
      }}><Text style={styles.link}>{busy ? 'Saving…' : 'Save'}</Text></TouchableOpacity></View>
    </View></View></Modal>
  </View>;
}

export default function InventorySearchScreen() {
  useSharedDropdowns();
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const { user } = useAuth();
  const allowed = !!user?.id && user.username === 'vsawariya';
  const [criteria, setCriteria] = useState(empty);
  const [criteriaExpanded, setCriteriaExpanded] = useState(true);
  const [applied, setApplied] = useState<Record<string, string | string[]> | null>(null);
  const [items, setItems] = useState<Result[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const version = useRef(0);
  const load = useCallback(async (filters: Record<string, string | string[]>, nextPage = 1) => {
    if (!allowed) return;
    const request = ++version.current;
    setLoading(true); setError('');
    try {
      const result = await api.searchInventory({ ...filters, page: nextPage });
      if (request !== version.current) return;
      setItems(previous => nextPage === 1 ? result.items : [...previous, ...result.items]);
      setTotal(result.total); setPage(result.page); setHasMore(result.has_more);
    } catch (e: any) { if (request === version.current) setError(e.message); }
    finally { if (request === version.current) setLoading(false); }
  }, [allowed]);
  useFocusEffect(useCallback(() => {
    if (applied) void load(applied);
    return () => { version.current++; };
  }, [applied, load]));
  const search = () => {
    const filters = Object.fromEntries(Object.entries(criteria).map(([key, value]) => [key, value.trim()]));
    if (!selectedLocations.length && !Object.values(filters).some(Boolean)) { Alert.alert('Search criteria required', 'Enter at least one search criterion.'); return; }
    for (const [low, high] of [['min_area', 'max_area'], ['min_price', 'max_price']]) {
      if ([filters[low], filters[high]].some(value => value && (!Number.isFinite(Number(value)) || Number(value) < 0)) || (filters[low] && filters[high] && Number(filters[low]) > Number(filters[high]))) {
        Alert.alert('Invalid range', 'Enter non-negative values with minimum no greater than maximum.'); return;
      }
    }
    setItems([]); setHasMore(false); setApplied({ ...filters, locations: [...selectedLocations] });
  };
  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}><TouchableOpacity accessibilityLabel="Back" onPress={() => router.back()}><Ionicons name="arrow-back" size={24} color={colors.ink} /></TouchableOpacity><Text style={styles.title}>Find Inventory</Text></View>
    {!allowed ? <Text style={styles.card}>This screen is available only to vsawariya.</Text> : <FlatList data={items} keyExtractor={item => `${item.source}-${item.record.id}`} contentContainerStyle={styles.list}
      ListHeaderComponent={<View style={styles.card}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={criteriaExpanded ? 'Hide search criteria' : 'Show search criteria'} accessibilityState={{ expanded: criteriaExpanded }} style={styles.criteriaHeader} onPress={() => setCriteriaExpanded(previous => !previous)}>
          <Text style={styles.cardTitle}>Search criteria</Text><View style={styles.row}><Text style={styles.link}>{criteriaExpanded ? 'Hide' : 'Show'}</Text><Ionicons name={criteriaExpanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} /></View>
        </TouchableOpacity>
        {criteriaExpanded && <View style={styles.criteriaBody}><View style={styles.grid}>
        {Object.entries({ name: 'Name', address: 'Address', min_area: 'Minimum area (sq yd)', max_area: 'Maximum area (sq yd)', floor: 'Floor', min_price: 'Minimum price (₹)', max_price: 'Maximum price (₹)' }).map(([key, label]) => <View key={key} style={styles.field}><Text style={styles.muted}>{label}</Text><TextInput accessibilityLabel={label} placeholder={label} style={styles.input} value={criteria[key as keyof typeof empty]} keyboardType={key.startsWith('min_') || key.startsWith('max_') ? 'decimal-pad' : 'default'} onChangeText={value => setCriteria(previous => ({ ...previous, [key]: value }))} onSubmitEditing={search} returnKeyType="search" /></View>)}
      </View><View style={styles.grid}><View style={styles.dropdownField}><CustomDropdown label="Lead type" value={criteria.lead_type === 'sale' ? 'Sale' : criteria.lead_type === 'rent' ? 'Rent' : 'All'}
        options={['All', 'Sale', 'Rent']} onSelect={value => setCriteria(previous => ({ ...previous, lead_type: value === 'All' ? '' : value.toLowerCase() }))} /></View>
      <View style={styles.dropdownField}><CustomDropdown label="Inventory status" value={criteria.inventory_status === 'sold' ? 'Sold' : criteria.inventory_status === 'already rented' ? 'Already rented' : 'Available inventory'}
        options={['Available inventory', 'Sold', 'Already rented']}
        onSelect={value => setCriteria(previous => ({ ...previous, inventory_status: value === 'Available inventory' ? '' : value.toLowerCase() }))} /></View>
      <View style={styles.dropdownField}><CustomDropdown label="Inventory source" value={sourceOptions.find(option => option.value === criteria.inventory_source)?.label || 'All'}
        displayValue={criteria.inventory_source === 'current_month' ? 'Current Month Book' : sourceOptions.find(option => option.value === criteria.inventory_source)?.label || 'All'}
        options={sourceOptions.map(option => option.label)}
        onSelect={label => setCriteria(previous => ({ ...previous, inventory_source: sourceOptions.find(option => option.label === label)?.value || '' }))} /></View>
      <View style={styles.dropdownField}><CustomDropdown label="Capture status" value={captureOptions.find(option => option.value === criteria.capture_filter)?.label || 'All'}
        displayValue={captureOptions.find(option => option.value === criteria.capture_filter)?.display || 'All'}
        options={captureOptions.map(option => option.label)}
        onSelect={label => setCriteria(previous => ({ ...previous, capture_filter: captureOptions.find(option => option.label === label)?.value || '' }))} /></View></View>
      <SearchableMultiSelect label="Location" options={LOCATIONS} selectedValues={selectedLocations}
        placeholder="All locations" searchPlaceholder="Type to search locations..."
        onToggle={location => setSelectedLocations(previous => previous.includes(location) ? previous.filter(value => value !== location) : [...previous, location])} />
      <Text style={styles.muted}>Area ranges are in square yards. Prices are in rupees; unpriced inventory is included.</Text><View style={styles.row}><TouchableOpacity style={styles.action} onPress={() => { version.current++; setCriteria(empty); setSelectedLocations([]); setApplied(null); setItems([]); setTotal(0); setHasMore(false); setError(''); setLoading(false); }}><Text style={styles.link}>Reset</Text></TouchableOpacity><TouchableOpacity accessibilityRole="button" style={[styles.action, styles.primary]} onPress={search}><Text style={{ color: colors.white }}>Search Inventory</Text></TouchableOpacity></View></View>}
      {applied && !error && !loading && <Text style={styles.muted}>{total} inventories found</Text>}
      {loading && items.length > 0 && <ActivityIndicator color={colors.primary} />}
      {!!error && <TouchableOpacity onPress={() => applied && void load(applied)}><Text style={{ color: colors.danger }}>{error} · Tap to retry</Text></TouchableOpacity>}
      </View>}
      renderItem={({ item }) => <InventoryResultCard item={item} reload={() => applied && void load(applied)} />}
      ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} /> : applied && !error ? <Text style={styles.muted}>No inventory matches these criteria.</Text> : null}
      ListFooterComponent={hasMore ? <TouchableOpacity disabled={loading} style={styles.action} onPress={() => applied && void load(applied, page + 1)}>{loading ? <ActivityIndicator /> : <Text style={styles.link}>Load more</Text>}</TouchableOpacity> : null} />}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, header: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16, backgroundColor: colors.surface }, title: { fontSize: 20, fontWeight: '700', color: colors.ink },
  list: { padding: 16 }, card: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, padding: 16, marginBottom: 12, gap: 12 }, cardTitle: { fontSize: 17, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  criteriaHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }, criteriaBody: { gap: 8 }, dropdownField: { flexBasis: '46%', flexGrow: 1, minWidth: 0 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 }, field: { width: '46%', flexGrow: 1, gap: 6 }, input: { padding: 12, minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radii.sm, color: colors.ink },
  resultCard: { padding: 16, gap: 16, borderRadius: radii.xl, borderTopWidth: 3, borderTopColor: colors.primary }, monthlyCard: { borderTopColor: colors.purple },
  resultHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, recordIdentity: { fontSize: 11, color: colors.inkMuted, fontWeight: '500' }, sourceContext: { fontSize: 11, color: colors.inkMuted, textTransform: 'capitalize', flexShrink: 1 },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54 }, propertyAddress: { flex: 1, gap: 4 }, propertyTitle: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.ink }, locality: { fontSize: 14, lineHeight: 20, color: colors.inkMuted },
  mapButton: { minWidth: 52, minHeight: 54, padding: 8, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: radii.md, backgroundColor: colors.primarySoft }, mapButtonSaved: { backgroundColor: colors.accentSoft }, mapButtonLabel: { fontSize: 10, fontWeight: '600', color: colors.primary },
  priceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, priceBlock: { flexBasis: 150, flexGrow: 1, gap: 4 }, eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.1, color: colors.inkMuted }, askingPrice: { fontSize: 22, lineHeight: 29, fontWeight: '700', color: colors.accent }, unpriced: { fontSize: 16, lineHeight: 23, fontWeight: '500', color: colors.inkMuted }, statusPill: { maxWidth: '100%', paddingHorizontal: 9, paddingVertical: 6, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted }, statusText: { fontSize: 11, fontWeight: '600', color: colors.inkMuted },
  specGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, specItem: { flexBasis: 75, flexGrow: 1, paddingHorizontal: 10, paddingVertical: 10, gap: 5, backgroundColor: colors.surfaceMuted, borderRadius: radii.sm }, specLabel: { fontSize: 10, color: colors.inkMuted }, specValue: { fontSize: 13, fontWeight: '700', color: colors.ink },
  contactPanel: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md }, contactIcon: { height: 32, width: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft }, contactDetails: { flex: 1, gap: 5 }, contactName: { fontSize: 13, fontWeight: '600', color: colors.ink }, contactPhone: { fontSize: 14, lineHeight: 21, fontWeight: '600', color: colors.primary }, creator: { fontSize: 11, lineHeight: 16, color: colors.inkMuted }, creatorName: { fontWeight: '600' },
  propertyDetails: { gap: 8 }, captureRow: { flexDirection: 'row', alignItems: 'center', gap: 8 }, captureControl: { flexShrink: 1, minWidth: 0, paddingVertical: 4 }, amenitiesSummary: { fontSize: 12, lineHeight: 19, color: colors.inkMuted },
  cardActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: colors.border }, amenitiesAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, flexBasis: 110, flexGrow: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md }, viewAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, paddingHorizontal: 14, paddingVertical: 10, flexBasis: 150, flexGrow: 2, backgroundColor: colors.primary, borderRadius: radii.md }, secondaryActionText: { fontSize: 13, fontWeight: '600', color: colors.primary, flexShrink: 1 }, primaryActionText: { fontSize: 13, fontWeight: '700', color: colors.white, flexShrink: 1 },
  noteButton: { minHeight: 44, justifyContent: 'center' }, note: { fontSize: 13, lineHeight: 20, color: colors.inkMuted },
  savedLocation: { color: '#EA4335' }, sourceBadge: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radii.pill, fontSize: 12, fontWeight: '700' }, inventoryBadge: { backgroundColor: '#DBEAFE', color: '#1E40AF' }, monthlyBadge: { backgroundColor: '#EDE9FE', color: '#6D28D9' },
  muted: { color: colors.inkMuted, fontSize: 12 }, link: { color: colors.primary, fontWeight: '600', flexShrink: 1 }, tag: { padding: 6, backgroundColor: colors.surfaceMuted, borderRadius: radii.pill, color: colors.inkMuted, fontSize: 12 }, price: { color: '#047857', fontWeight: '600' }, action: { padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radii.sm }, primary: { backgroundColor: colors.primary }, overlay: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#0007' },
});
