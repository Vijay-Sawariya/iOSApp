import { useSharedDropdowns } from '../../services/sharedDropdowns';
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Switch,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '../../services/api';
import * as Location from 'expo-location';
import { useOffline } from '../../contexts/OfflineContext';
import { useAuth } from '../../contexts/AuthContext';

// Import shared components
import { CustomDropdown } from '../../components/forms/CustomDropdown';
import { SearchableDropdown } from '../../components/forms/SearchableDropdown';
import { SearchableMultiSelect } from '../../components/forms/SearchableMultiSelect';
import { MultiSelectFloor } from '../../components/forms/MultiSelectFloor';
import { BuilderDropdown } from '../../components/forms/BuilderDropdown';
import { FormInput } from '../../components/forms/FormInput';
import { RadioButtonGroup } from '../../components/forms/RadioButtonGroup';

// Import constants
import {
  LEAD_TYPES,
  CLIENT_LEAD_TYPES,
  INVENTORY_LEAD_TYPES,
  getLeadTypeLabel,
  LEAD_TEMPERATURES,
  CLIENT_STATUSES,
  INVENTORY_STATUSES,
  PROPERTY_TYPES,
  BHK_OPTIONS,
  UNITS,
  FLOORS,
  FACINGS,
  LIFT_OPTIONS,
  LOCATIONS,
  AMENITIES,
  HOW_OLD_OPTIONS,
  LEAD_SOURCES,
  FloorPrice,
  isInventoryType,
  isClientType,
} from '../../constants/leadOptions';

interface Builder {
  id: number;
  builder_name: string;
  phone?: string;
  company_name?: string;
  record_category?: string;
}

const POSSESSION_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const toPossessionDate = (month: string, year: string): string | null => {
  const monthIndex = POSSESSION_MONTHS.indexOf(month);
  return monthIndex >= 0 && /^\d{4}$/.test(year)
    ? `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`
    : null;
};

export default function AddLeadScreen() {
  useSharedDropdowns();
  const params = useLocalSearchParams<{
    type?: string;
    monthlyEntryId?: string;
    googleMapUrl?: string;
    facing?: string;
    initialLeadType?: string;
    areaUnit?: string;
    requiredAmenities?: string;
    legacyId?: string;
    legacySource?: string;
    name?: string;
    phone?: string;
    location?: string;
    address?: string;
    propertyType?: string;
    bhk?: string;
    floor?: string;
    areaSize?: string;
    budgetMin?: string;
    budgetMax?: string;
    unit?: string;
    notes?: string;
    source?: string;
  }>();
  const { isOnline } = useOffline();
  const { user } = useAuth();
  const isClientForm = params.type === 'client';
  const isColdCallingForm = params.type === 'cold-calling';
  
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [builders, setBuilders] = useState<Builder[]>([]);
  const [fetchingLocation, setFetchingLocation] = useState(false);
  
  // Basic Info
  const [name, setName] = useState(params.name || '');
  const [phone, setPhone] = useState(params.phone || '');
  
  // Lead Classification - default based on form type
  const [leadType, setLeadType] = useState(params.monthlyEntryId ? 'builder' : isClientForm ? 'buyer' : 'seller');
  const [leadTemperature, setLeadTemperature] = useState('Hot');
  const [leadStatus, setLeadStatus] = useState('New');
  const [inventoryStatuses, setInventoryStatuses] = useState<string[]>(['Available']);
  const [leadSource, setLeadSource] = useState(params.source || (isColdCallingForm ? 'Cold_Calling' : params.legacyId ? 'Legacy Enquiry' : ''));
  const [builderId, setBuilderId] = useState('');
  
  // Property Details
  const [location, setLocation] = useState(params.location || '');
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]); // For Clients multi-select
  const [address, setAddress] = useState(params.address || '');
  const [propertyType, setPropertyType] = useState(params.propertyType || '');
  const [bhk, setBhk] = useState(params.bhk || '');
  const [selectedFloors, setSelectedFloors] = useState<string[]>(
    (params.floor || '').split(',').map((floor) => floor.trim()).filter(Boolean)
  );
  const [areaSize, setAreaSize] = useState(params.areaSize || '');
  const [areaUnit, setAreaUnit] = useState(params.areaUnit || 'YD');
  const [facing, setFacing] = useState(params.facing || '');
  const [selectedFacings, setSelectedFacings] = useState<string[]>([]); // For Clients multi-select
  
  // Budget (for Clients)
  const [budgetMin, setBudgetMin] = useState(params.budgetMin || '');
  const [budgetMax, setBudgetMax] = useState(params.budgetMax || '');
  const [unit, setUnit] = useState((params.unit || 'CR').toUpperCase());
  
  // Floor-wise Pricing (for Inventory)
  const [floorPrices, setFloorPrices] = useState<FloorPrice[]>(() => {
    const amount = params.budgetMax || params.budgetMin || '';
    return (params.floor || '').split(',').map((floor) => floor.trim()).filter(Boolean)
      .map((floor) => ({ floor, price: amount }));
  });
  
  // Other
  const [parking, setParking] = useState('');
  const [lift, setLift] = useState('');
  const [notes, setNotes] = useState(params.notes || '');
  const [googleMapUrl, setGoogleMapUrl] = useState(params.googleMapUrl || '');
  
  // New Inventory fields
  const [possessionMonth, setPossessionMonth] = useState('');
  const [possessionYear, setPossessionYear] = useState('');
  const [howOld, setHowOld] = useState('');
  
  // Additional Amenities (boolean toggles)
  const [amenities, setAmenities] = useState<Record<string, boolean>>({
    ...Object.fromEntries((params.requiredAmenities || '').split(',').filter(Boolean).map(key => [key, true])),
    park_facing: (params.requiredAmenities || '').split(',').includes('park_facing'),
    park_at_rear: (params.requiredAmenities || '').split(',').includes('park_at_rear'),
    wide_road: (params.requiredAmenities || '').split(',').includes('wide_road'),
    peaceful_location: (params.requiredAmenities || '').split(',').includes('peaceful_location'),
    main_road: (params.requiredAmenities || '').split(',').includes('main_road'),
    corner: (params.requiredAmenities || '').split(',').includes('corner'),
  });

  const isInventory = isInventoryType(leadType);
  const isClient = isClientType(leadType);
  const isBuilderType = leadType === 'builder';

  useEffect(() => {
    loadBuilders();
  }, []);

  useEffect(() => {
    // Set default status based on lead type
    if (isInventory) {
      setInventoryStatuses((current) => current.length > 0 ? current : ['Available']);
    } else {
      setLeadStatus('New');
    }
  }, [leadType, isInventory]);

  const loadBuilders = async () => {
    try {
      const data = await api.getBuilders();
      setBuilders(data);
    } catch (error) {
      console.error('Failed to load builders:', error);
    }
  };

  // Handle builder selection - pre-fill name and phone
  const handleBuilderSelect = (selectedBuilderId: string, builder: Builder | null) => {
    setBuilderId(selectedBuilderId);
    if (builder) {
      setName(builder.builder_name || '');
      setPhone(builder.phone || '');
    }
  };

  const fetchCurrentLocation = async () => {
    setFetchingLocation(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Denied', 'Location permission is required.');
        return;
      }

      const currentLocation = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const { latitude, longitude } = currentLocation.coords;
      const mapUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;
      setGoogleMapUrl(mapUrl);
      Alert.alert('Success', 'Current location captured!');
    } catch (error) {
      Alert.alert('Error', 'Failed to get current location.');
    } finally {
      setFetchingLocation(false);
    }
  };

  const addFloorPrice = () => {
    setFloorPrices([...floorPrices, { floor: '', price: '' }]);
  };

  const updateFloorPrice = (index: number, field: 'floor' | 'price', value: string) => {
    const updated = [...floorPrices];
    updated[index][field] = value;
    setFloorPrices(updated);
  };

  const removeFloorPrice = (index: number) => {
    setFloorPrices(floorPrices.filter((_, i) => i !== index));
  };

  const handleFloorSelection = (floors: string[]) => {
    setSelectedFloors(floors);

    if (isInventory) {
      setFloorPrices((currentPrices) => floors.map((floor) => (
        currentPrices.find((item) => item.floor === floor) || { floor, price: '' }
      )));
    }
  };

  const toggleAmenity = (key: string) => {
    setAmenities(prev => ({
      ...prev,
      [key]: !prev[key as keyof typeof prev]
    }));
  };

  // Toggle functions for multi-select
  const toggleLocation = (loc: string) => {
    setSelectedLocations(prev => 
      prev.includes(loc) ? prev.filter(l => l !== loc) : [...prev, loc]
    );
  };

  const toggleFacing = (face: string) => {
    setSelectedFacings(prev => 
      prev.includes(face) ? prev.filter(f => f !== face) : [...prev, face]
    );
  };

  // Build comma-separated amenities string
  const getRequiredAmenities = (): string => Object.keys(amenities).filter(key => amenities[key]).join(',');

  const handleSave = async () => {
    if (params.monthlyEntryId && (user?.username !== 'vsawariya' || !isOnline)) {
      Alert.alert('Cannot convert', 'Monthly book conversion requires vsawariya to be signed in and online.');
      return;
    }
    if (isClient && user?.role?.trim().toLowerCase() !== 'admin' && !isColdCallingForm) {
      Alert.alert('Cold Calling Required', 'Please add buyers and tenants from the Cold Calling screen.');
      return;
    }
    if (!name.trim()) {
      Alert.alert('Error', 'Name is required');
      return;
    }
    if (!phone.trim()) {
      Alert.alert('Error', 'Phone is required');
      return;
    }
    if (leadType === 'agent' && builderId && !builders.some(owner => String(owner.id) === builderId && ['Agent', 'Builder cum Agent'].includes(owner.record_category || ''))) {
      Alert.alert('Error', 'Please select an Agent or Builder cum Agent for Agent Inventory');
      return;
    }

    setSaving(true);
    try {
      const leadData: any = {
        creation_context: isColdCallingForm ? 'cold_calling' : undefined,
        name: name.trim(),
        phone: phone.trim(),
        lead_type: leadType,
        lead_temperature: leadTemperature,
        lead_status: isInventory ? inventoryStatuses.join(',') : leadStatus,
        property_type: propertyType,
        bhk,
        floor: selectedFloors.join(', '),
        area_size: areaSize || null,
        unit,
        car_parking_number: parking ? parseInt(parking) : null,
        lift_available: lift,
        notes: notes.trim(),
        // Required amenities as comma-separated string
        required_amenities: getRequiredAmenities(),
        // Legacy individual amenity fields
        park_facing: amenities.park_facing ? 1 : 0,
        park_at_rear: amenities.park_at_rear ? 1 : 0,
        wide_road: amenities.wide_road ? 1 : 0,
        peaceful_location: amenities.peaceful_location ? 1 : 0,
        main_road: amenities.main_road ? 1 : 0,
        corner: amenities.corner ? 1 : 0,
        lead_source: leadSource || null,
        source_type: leadSource || null,
        Property_locationUrl: googleMapUrl.trim() || null,
      };

      if (isClient) {
        // Client-specific fields: multi-select location/facing, budget, lead source
        leadData.location = selectedLocations.join(', ');
        leadData.building_facing = selectedFacings.join(', ');
        leadData.budget_min = budgetMin ? parseFloat(budgetMin) : null;
        leadData.budget_max = budgetMax ? parseFloat(budgetMax) : null;
        leadData.lead_source = leadSource || null;
      } else {
        // Inventory-specific fields: single location/facing, floor pricing, address, map, builder
        leadData.location = location;
        leadData.address = address.trim();
        leadData.building_facing = facing;
        leadData.floor_pricing = floorPrices.filter(fp => fp.floor && fp.price);
        
        // Possession On - combine month and year
        leadData.possession_on = toPossessionDate(possessionMonth, possessionYear);
        leadData.property_age = howOld || null;
        
        if (builderId) {
          leadData.builder_id = parseInt(builderId);
        }
      }

      const created = params.monthlyEntryId
        ? await api.convertMonthlyInventory(Number(params.monthlyEntryId), { ...leadData, area_unit: areaUnit })
        : await api.createLead(leadData);
      let legacyStatusUpdated = false;
      if (!created?.is_pending_sync && params.legacyId && params.legacySource) {
        try {
          await api.updateLegacyInventoryStatus(
            params.legacySource,
            Number(params.legacyId),
            'Converted'
          );
          legacyStatusUpdated = true;
        } catch (error) {
          console.warn('Lead created but legacy conversion status could not be updated:', error);
        }
      }
      Alert.alert(
        created?.is_pending_sync ? 'Saved Offline' : 'Success',
        created?.is_pending_sync
          ? 'Lead saved on this device and will sync when internet is available.'
          : params.legacyId && !legacyStatusUpdated
            ? 'Lead created successfully. Legacy status will need to be updated when the server is available.'
            : params.monthlyEntryId ? (created.already_converted ? 'This entry was already converted. Its inventory lead is available from View Lead.' : 'Inventory lead created and book entry marked Converted.') : 'Lead created successfully',
        [{ text: 'OK', onPress: () => router.back() }]
      );
    } catch (err) {
      console.error('Create lead error:', err);
      Alert.alert('Error', params.monthlyEntryId && err instanceof Error ? err.message : 'Failed to create lead');
    } finally {
      setSaving(false);
    }
  };

  if (params.monthlyEntryId && user?.username !== 'vsawariya') {
    return <SafeAreaView style={styles.container}><Text>Monthly book conversion is available only to vsawariya.</Text></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <KeyboardAvoidingView 
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Ionicons name="arrow-back" size={24} color="#1F2937" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{params.monthlyEntryId ? 'Convert Book Inventory' : 'Add New Lead'}</Text>
          <TouchableOpacity 
            style={[styles.saveButton, saving && styles.disabledButton]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.saveButtonText}>{params.monthlyEntryId ? 'Convert' : 'Save'}</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {!isOnline && (
          <View style={styles.offlineDraftBanner}>
            <Ionicons name="cloud-offline-outline" size={18} color="#D97706" />
            <Text style={styles.offlineDraftText}>{params.monthlyEntryId ? 'Connect to the internet to convert this book entry.' : 'Offline mode: this lead will be queued for sync.'}</Text>
          </View>
        )}

        {/* Lead Type & Builder Selection - AT TOP */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Start Here</Text>
          <Text style={styles.sectionHint}>Capture the minimum first. Add property, pricing, and advanced details when available.</Text>
          
          <CustomDropdown
            label="Lead Type"
            value={leadType}
            options={params.monthlyEntryId ? [...INVENTORY_LEAD_TYPES] : isColdCallingForm ? [...LEAD_TYPES] : isClientForm ? [...CLIENT_LEAD_TYPES] : [...INVENTORY_LEAD_TYPES]}
            onSelect={setLeadType}
            displayValue={getLeadTypeLabel(leadType)}
            getOptionLabel={getLeadTypeLabel}
            required
          />

          {/* Builder Dropdown - Shows when builder type selected */}
          {(isBuilderType || leadType === 'agent') && (
            <BuilderDropdown
              label={leadType === 'agent' ? 'Select Agent (Optional)' : 'Select Builder'}
              selectedBuilderId={builderId}
              builders={leadType === 'agent' ? builders.filter(owner => ['Agent', 'Builder cum Agent'].includes(owner.record_category || '')) : builders}
              onSelect={handleBuilderSelect}
              placeholder={leadType === 'agent' ? 'Search Agent / Builder cum Agent...' : 'Search and select builder...'}
              required={leadType !== 'agent'}
            />
          )}
        </View>

        {/* Basic Info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Contact</Text>
          <FormInput
            label="Name"
            value={name}
            onChangeText={setName}
            placeholder="Enter name"
            required
          />
          <FormInput
            label="Phone"
            value={phone}
            onChangeText={setPhone}
            placeholder="Enter phone number"
            keyboardType="phone-pad"
          />
        </View>

        {/* Lead Classification */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Priority</Text>
          <CustomDropdown
            label="Temperature"
            value={leadTemperature}
            options={[...LEAD_TEMPERATURES]}
            onSelect={setLeadTemperature}
          />
          {isInventory ? (
            <SearchableMultiSelect
              label="Property Status"
              selectedValues={inventoryStatuses}
              options={[...INVENTORY_STATUSES]}
              onToggle={(status) => setInventoryStatuses((current) =>
                current.includes(status)
                  ? current.filter((value) => value !== status)
                  : [...current, status]
              )}
              placeholder="Select property status"
              searchPlaceholder="Search status..."
            />
          ) : (
            <CustomDropdown
              label="Status"
              value={leadStatus}
              options={[...CLIENT_STATUSES]}
              onSelect={setLeadStatus}
            />
          )}
          <CustomDropdown
            label="Lead Source"
            value={leadSource}
            options={[...LEAD_SOURCES]}
            onSelect={setLeadSource}
            placeholder="Select Lead Source"
          />
        </View>

        {/* Property Details */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Property Details</Text>
          
          {/* Location: Multi-select for Clients, Single for Inventory */}
          {isClient ? (
            <SearchableMultiSelect
              label="Locations"
              selectedValues={selectedLocations}
              options={[...LOCATIONS]}
              onToggle={toggleLocation}
              placeholder="Select Locations"
              searchPlaceholder="Type to search locations..."
            />
          ) : (
            <SearchableDropdown
              label="Location"
              value={location}
              options={[...LOCATIONS]}
              onSelect={setLocation}
              placeholder="Select Location"
              searchPlaceholder="Type to search locations..."
            />
          )}

          {/* Inventory address */}
          {isInventory && (
            <FormInput
              label="Address"
              value={address}
              onChangeText={setAddress}
              placeholder="Enter property address"
            />
          )}

          <Text style={styles.label}>Google Map URL</Text>
          <View style={styles.mapUrlRow}>
            <TextInput
              style={styles.mapUrlInput}
              value={googleMapUrl}
              onChangeText={setGoogleMapUrl}
              placeholder="https://maps.google.com/..."
              placeholderTextColor="#9CA3AF"
            />
            <TouchableOpacity
              style={styles.locationButton}
              onPress={fetchCurrentLocation}
              disabled={fetchingLocation}
            >
              {fetchingLocation ? (
                <ActivityIndicator size="small" color="#3B82F6" />
              ) : (
                <Ionicons name="location" size={22} color="#3B82F6" />
              )}
            </TouchableOpacity>
          </View>

          <CustomDropdown
            label="Property Type"
            value={propertyType}
            options={params.monthlyEntryId ? ['Builder Floor', 'Apartment', 'Commercial', 'Office Space', 'Shop', 'Plot', 'Villa', 'Farm House'] : [...PROPERTY_TYPES]}
            onSelect={setPropertyType}
            placeholder="Select Property Type"
          />

          <CustomDropdown
            label="BHK"
            value={bhk}
            options={[...BHK_OPTIONS]}
            onSelect={setBhk}
            placeholder="Select BHK"
          />

          {/* Multi-select Floor */}
          <MultiSelectFloor
            label="Floor"
            selectedFloors={selectedFloors}
            options={params.monthlyEntryId ? [...new Set([...FLOORS, ...selectedFloors])] : [...FLOORS]}
            onSelect={handleFloorSelection}
            placeholder="Select Floors"
          />

          <FormInput
            label={params.monthlyEntryId ? `Area Size (${areaUnit})` : "Area Size (sq.yds)"}
            value={areaSize}
            onChangeText={setAreaSize}
            placeholder="Enter area"
            keyboardType="decimal-pad"
          />

          {params.monthlyEntryId && <CustomDropdown label="Area Unit" value={areaUnit} options={['YD', 'SQFT', 'SQM', 'ACRE']} onSelect={setAreaUnit} />}

          {/* Facing: Multi-select for Clients, Single for Inventory */}
          {isClient ? (
            <SearchableMultiSelect
              label="Facing"
              selectedValues={selectedFacings}
              options={[...FACINGS]}
              onToggle={toggleFacing}
              placeholder="Select Facing"
              searchPlaceholder="Type to search..."
            />
          ) : (
            <CustomDropdown
              label="Facing"
              value={facing}
              options={[...FACINGS]}
              onSelect={setFacing}
              placeholder="Select Facing"
            />
          )}
        </View>

        {/* Budget/Pricing */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            {isClient ? 'Budget' : 'Floor-wise Pricing'}
          </Text>
          
          <CustomDropdown
            label="Unit"
            value={unit}
            options={[...UNITS]}
            onSelect={setUnit}
          />

          {isClient && (
            <View style={styles.budgetRow}>
              <View style={styles.budgetField}>
                <FormInput
                  label="Min Budget"
                  value={budgetMin}
                  onChangeText={setBudgetMin}
                  placeholder="Min"
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={styles.budgetField}>
                <FormInput
                  label="Max Budget"
                  value={budgetMax}
                  onChangeText={setBudgetMax}
                  placeholder="Max"
                  keyboardType="decimal-pad"
                />
              </View>
            </View>
          )}

          {isInventory && (
            <>
              {floorPrices.map((fp, index) => (
                <View key={index} style={styles.floorPriceRow}>
                  <View style={styles.floorPriceField}>
                    <CustomDropdown
                      label="Floor"
                      value={fp.floor}
                      options={[...FLOORS]}
                      onSelect={(v) => updateFloorPrice(index, 'floor', v)}
                      placeholder="Floor"
                    />
                  </View>
                  <View style={styles.floorPriceField}>
                    <FormInput
                      label="Price"
                      value={fp.price}
                      onChangeText={(v) => updateFloorPrice(index, 'price', v)}
                      placeholder="Price"
                      keyboardType="decimal-pad"
                    />
                  </View>
                  <TouchableOpacity
                    style={styles.removeFloorBtn}
                    onPress={() => removeFloorPrice(index)}
                  >
                    <Ionicons name="close-circle" size={24} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              ))}
              <TouchableOpacity style={styles.addFloorBtn} onPress={addFloorPrice}>
                <Ionicons name="add-circle" size={20} color="#3B82F6" />
                <Text style={styles.addFloorText}>Add Floor Price</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        <TouchableOpacity style={styles.advancedToggle} onPress={() => setShowAdvanced(!showAdvanced)}>
          <View style={styles.advancedToggleCopy}>
            <Text style={styles.advancedToggleTitle}>Advanced Details</Text>
            <Text style={styles.advancedToggleText}>Parking, lift, possession, builder, notes, and amenities</Text>
          </View>
          <Ionicons name={showAdvanced ? 'chevron-up' : 'chevron-down'} size={22} color="#374151" />
        </TouchableOpacity>

        {showAdvanced && (
        <>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Advanced Details</Text>
          
          <FormInput
            label="Parking Spaces"
            value={parking}
            onChangeText={setParking}
            placeholder="Number of parking spaces"
            keyboardType="number-pad"
          />

          <RadioButtonGroup
            label="Lift Available"
            options={[...LIFT_OPTIONS]}
            selectedValue={lift}
            onSelect={setLift}
          />

          {/* Possession On and How Old - Only for Inventory */}
          {isInventory && (
            <>
              <Text style={styles.label}>Possession On</Text>
              <View style={styles.possessionRow}>
                <View style={styles.possessionField}>
                  <CustomDropdown
                    label=""
                    value={possessionMonth}
                    options={POSSESSION_MONTHS}
                    onSelect={setPossessionMonth}
                    placeholder="Month"
                  />
                </View>
                <View style={styles.possessionField}>
                  <CustomDropdown
                    label=""
                    value={possessionYear}
                    options={Array.from({ length: 15 }, (_, i) => String(2020 + i))}
                    onSelect={setPossessionYear}
                    placeholder="Year"
                  />
                </View>
              </View>

              <CustomDropdown
                label="How Old (Years)"
                value={howOld}
                options={[...HOW_OLD_OPTIONS]}
                onSelect={setHowOld}
                placeholder="Select age of property"
              />
            </>
          )}

          {/* Builder for Inventory leads only (non-builder lead types) */}
          {isInventory && !isBuilderType && leadType !== 'agent' && builders.length > 0 && (
            <BuilderDropdown
              label="Builder (Optional)"
              selectedBuilderId={builderId}
              builders={builders}
              onSelect={(id) => setBuilderId(id)}
              placeholder="Search and select builder..."
            />
          )}

          <Text style={styles.label}>Notes</Text>
          <TextInput
            style={[styles.input, styles.notesInput]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Additional notes..."
            placeholderTextColor="#9CA3AF"
            multiline
            numberOfLines={4}
          />
        </View>

        {/* Amenities */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Additional Amenities</Text>
          
          {AMENITIES.map((amenity) => (
            <View key={amenity.key} style={styles.amenityRow}>
              <Text style={styles.amenityLabel}>{amenity.label}</Text>
              <Switch
                value={!!amenities[amenity.key]}
                onValueChange={() => toggleAmenity(amenity.key)}
                trackColor={{ false: '#D1D5DB', true: '#93C5FD' }}
                thumbColor={amenities[amenity.key as keyof typeof amenities] ? '#3B82F6' : '#F3F4F6'}
              />
            </View>
          ))}
        </View>
        </>
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
  },
  saveButton: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 8,
  },
  disabledButton: {
    opacity: 0.6,
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  content: {
    flex: 1,
    padding: 16,
  },
  offlineDraftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  offlineDraftText: {
    flex: 1,
    marginLeft: 8,
    fontSize: 13,
    fontWeight: '600',
    color: '#92400E',
  },
  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 8,
  },
  sectionHint: {
    fontSize: 12,
    color: '#6B7280',
    lineHeight: 18,
    marginBottom: 12,
  },
  advancedToggle: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  advancedToggleCopy: {
    flex: 1,
    marginRight: 12,
  },
  advancedToggleTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1F2937',
  },
  advancedToggleText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 3,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    color: '#374151',
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    padding: 12,
    fontSize: 15,
    color: '#1F2937',
    minHeight: 48,
  },
  notesInput: {
    minHeight: 100,
    textAlignVertical: 'top',
  },
  mapUrlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mapUrlInput: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    padding: 12,
    fontSize: 15,
    color: '#1F2937',
    minHeight: 48,
  },
  locationButton: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  budgetRow: {
    flexDirection: 'row',
    gap: 12,
  },
  budgetField: {
    flex: 1,
  },
  possessionRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 8,
  },
  possessionField: {
    flex: 1,
  },
  floorPriceRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    marginBottom: 8,
  },
  floorPriceField: {
    flex: 1,
  },
  removeFloorBtn: {
    padding: 8,
    marginBottom: 8,
  },
  addFloorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    borderWidth: 1,
    borderColor: '#3B82F6',
    borderRadius: 8,
    borderStyle: 'dashed',
    marginTop: 8,
  },
  addFloorText: {
    color: '#3B82F6',
    fontWeight: '500',
    marginLeft: 8,
  },
  amenityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  amenityLabel: {
    fontSize: 15,
    color: '#374151',
  },
  bottomSpacer: {
    height: 40,
  },
});
