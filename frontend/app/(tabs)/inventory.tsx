import InventorySourceBadge, { isAgentInventory, agentInventoryAccent } from '../../components/InventorySourceBadge';
import SavedMapAddress from '../../components/SavedMapAddress';
import { ConstructionStage } from '../../components/ConstructionStage';
import { InventoryDirection } from '../../components/InventoryDirection';
import * as Location from 'expo-location';
import { confirmMapLocation } from '../../utils/confirmMapLocation';
import { useSharedDropdowns } from '../../services/sharedDropdowns';
import { filterScrollProps, useFilterPanel } from '../../hooks/useFilterPanel';
import InventoryUpdateModal from '../../components/InventoryUpdateModal';
import { createDeferredListUpdates, hasRemovedLeads } from '../../utils/deferredListUpdates';
import TeamInboxBell from '../../components/TeamInboxBell';
import PhoneNumbers from '../../components/PhoneNumbers';
import { canViewLeadContacts } from '../../utils/contactAccess';
import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  TextInput,
  Alert,
  Modal,
  Linking,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import { offlineApi } from '../../services/offlineApi';
import { router, useFocusEffect, usePathname } from 'expo-router';
import { MonthlyBookBadge, useMonthlyBookPresence } from '../../components/MonthlyBookBadge';
import { useAuth } from '../../contexts/AuthContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import InventoryFileUpload from '../../components/InventoryFileUpload';
import MatchingLeadsModal from '../../components/MatchingLeadsModal';
import {
  Lead,
  getTypeColor,
  formatInventoryPricing,
  getInventoryPrices,
  normalizeSearchText,
  LOCATIONS,
  FLOORS,
  INVENTORY_STATUSES,
  FACINGS,
  canViewSensitiveData,
  maskPhone,
  getAgingStyles,
} from '../../constants/leadOptions';
import { api } from '../../services/api';
import { inventoryPropertyCategory, matchesInventoryPropertyFilter, hasUnpricedInventory, inventoryPriceUpdatedOn } from '../../utils/inventoryProperty';
import AssignLeadButton from '../../components/AssignLeadButton';
import { canShowInventory, isUnavailableInventory, formatInventoryCopy, getInventoryAmenities, sortInventory } from '../../utils/inventory';
import { colors, radii, shadows } from '../../constants/theme';

// Filter arrays
const LOCATION_OPTIONS = LOCATIONS;
const FLOOR_OPTIONS = FLOORS;
const STATUS_OPTIONS = [...INVENTORY_STATUSES];
const FACING_OPTIONS = FACINGS;
const TYPE_OPTIONS = [
  { label: 'All property types', value: '' },
  { label: 'Residential Sale', value: 'residential_sale' },
  { label: 'Residential Rent', value: 'residential_rent' },
  { label: 'Commercial Sale', value: 'commercial_sale' },
  { label: 'Commercial Rent', value: 'commercial_rent' },
];

const GODADDY_BASE_URL = 'https://sagarhomelms.com';
const GODADDY_API_KEY = 'SagarHome_Upload_2024_Secret';

type InventoryImageFile = {
  filename?: string;
  url: string;
  size?: number;
};

const formatLeadDate = (value?: string | null) => {
  if (!value) return 'Not available';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  const shortDate = date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
  return shortDate;
};

export default function InventoryLeadsScreen() {
  useSharedDropdowns();
  const pathname = usePathname();
  const isColdCalling = pathname.startsWith('/cold-calling');
  const [updatingInventoryId, setUpdatingInventoryId] = useState<number | null>(null);
  const [capturingLocationId, setCapturingLocationId] = useState<number | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [filteredLeads, setFilteredLeads] = useState<Lead[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingLeads, setLoadingLeads] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imageAction, setImageAction] = useState<{ leadId: number; type: 'download' | 'share' } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const { expanded: showFilters, toggle: toggleFilters, listRef } = useFilterPanel();
  const [requestingAccessId, setRequestingAccessId] = useState<number | null>(null);
  const { user } = useAuth();
  const monthlyBookPresence = useMonthlyBookPresence(leads, !isColdCalling);
  const normalizedRole = user?.role?.trim().toLowerCase();
  const isCaller = ['caller', 'tele caller', 'telecaller'].includes(normalizedRole || '');
  const canAddInventory = isColdCalling || !isCaller;
  const [shareMenuLead, setShareMenuLead] = useState<Lead | null>(null);
  const [inventoryFileCounts, setInventoryFileCounts] = useState<Record<number, { images: number; pdfs: number }>>({});
  
  // Filter states
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [selectedFloors, setSelectedFloors] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedFacings, setSelectedFacings] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [createdByFilter, setCreatedByFilter] = useState<string | null>(null);
  const [areaMin, setAreaMin] = useState('');
  const [areaMax, setAreaMax] = useState('');
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [addressFilter, setAddressFilter] = useState('');
  const [phoneFilter, setPhoneFilter] = useState('');
  const [leadIdFilter, setLeadIdFilter] = useState('');
  const [budgetSearch, setBudgetSearch] = useState(''); // Single budget field for +/- 10% search
  const [selectedStatTile, setSelectedStatTile] = useState<string>('total'); // 'total', 'sell', 'landlord', 'agent'
  const [matchingLead, setMatchingLead] = useState<Lead | null>(null);
  
  // Client/Buyer matching states
  const [clients, setClients] = useState<any[]>([]);
  const [selectedClient, setSelectedClient] = useState<any>(null);
  const [clientSearch, setClientSearch] = useState('');
  const [showClientDropdown, setShowClientDropdown] = useState(false);
  const [preferredInventoryIds, setPreferredInventoryIds] = useState<number[]>([]);

  const captureInventoryLocation = async (lead: Lead) => {
    if (capturingLocationId !== null) return;
    setCapturingLocationId(lead.id);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Location permission required', 'Allow location access in Settings to capture the inventory location.');
        return;
      }
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const url = `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
      if (!(await confirmMapLocation(url, lead.name))) return;
      const result = await api.updateLead(String(lead.id), { Property_locationUrl: url });
      const update = (item: Lead) => item.id === lead.id ? { ...item, Property_locationUrl: url } : item;
      setLeads(current => current.map(update));
      setFilteredLeads(current => current.map(update));
      Alert.alert(result?.is_pending_sync ? 'Saved Offline' : 'Location saved', result?.is_pending_sync
        ? 'Location saved on this device and will sync when internet is available.'
        : 'The Google Maps location has been saved for this inventory.');
    } catch (error: any) {
      Alert.alert('Unable to save location', error?.message || 'Check location services and try again.');
    } finally {
      setCapturingLocationId(null);
    }
  };

  const requestDetailAccess = async (lead: Lead) => {
    if (requestingAccessId || lead.detail_access_status === 'pending') return;
    setRequestingAccessId(lead.id);
    try {
      const result = await api.requestLeadDetailAccess(lead.id);
      const update = (item: Lead) => item.id === lead.id ? { ...item, detail_access_status: result?.status || 'pending' } as Lead : item;
      setLeads((current) => current.map(update));
      setFilteredLeads((current) => current.map(update));
      Alert.alert('Request Sent', result?.message || 'The lead creator has been notified.');
    } catch (error: any) {
      Alert.alert('Request Failed', error?.message || 'Could not request access.');
    } finally {
      setRequestingAccessId(null);
    }
  };

  const creatorOptions = useMemo(() => {
    const creators = new Map<string, string>();
    leads.forEach((lead) => {
      if (lead.created_by == null) return;
      const id = String(lead.created_by);
      creators.set(id, lead.created_by_name?.trim() || `User #${id}`);
    });
    return Array.from(creators, ([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [leads]);
  
  // Modal states
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [showFloorPicker, setShowFloorPicker] = useState(false);
  const [showStatusPicker, setShowStatusPicker] = useState(false);
  const [showFacingPicker, setShowFacingPicker] = useState(false);
  const [locationSearch, setLocationSearch] = useState('');
  const [floorSearch, setFloorSearch] = useState('');
  const [statusSearch, setStatusSearch] = useState('');
  const [facingSearch, setFacingSearch] = useState('');
  const [showFloorDropdown, setShowFloorDropdown] = useState(false);
  const [showStatusDropdown, setShowStatusDropdown] = useState(false);
  const [showFacingDropdown, setShowFacingDropdown] = useState(false);
  // Memoized filtered lists for modals
  const filteredLocations = useMemo(() => 
    LOCATION_OPTIONS.filter(loc => 
      loc.toLowerCase().includes(locationSearch.toLowerCase())
    ), [locationSearch]
  );
  
  const filteredFloors = useMemo(() => 
    FLOOR_OPTIONS.filter(floor => 
      floor.toLowerCase().includes(floorSearch.toLowerCase())
    ), [floorSearch]
  );

  const filteredStatuses = useMemo(() => 
    STATUS_OPTIONS.filter(status => 
      status.toLowerCase().includes(statusSearch.toLowerCase())
    ), [statusSearch]
  );

  const filteredFacings = useMemo(() => 
    FACING_OPTIONS.filter(facing => 
      facing.toLowerCase().includes(facingSearch.toLowerCase())
    ), [facingSearch]
  );

  // Filtered clients list for dropdown
  const filteredClients = useMemo(() => 
    clients.filter(client => 
      (client.name || '').toLowerCase().includes(clientSearch.toLowerCase()) ||
      (client.phone || '').includes(clientSearch) ||
      (client.location || '').toLowerCase().includes(clientSearch.toLowerCase())
    ), [clients, clientSearch]
  );

  // Stats calculations - combine seller and builder into "sell"
  const stats = useMemo(() => {
    const activeLeads = leads.filter((lead) => !isUnavailableInventory(lead));

    return {
      total: activeLeads.length,
      sell: activeLeads.filter(l => l.lead_type === 'seller' || l.lead_type === 'builder').length,
      landlords: activeLeads.filter(l => l.lead_type === 'landlord').length,
      agents: activeLeads.filter(l => l.lead_type === 'agent').length,
    };
  }, [leads]);

  // Load clients (buyers/tenants) for the dropdown
  const loadClients = async (forceNetwork = false) => {
    try {
      const data = await offlineApi.getClientLeads({ forceNetwork });
      setClients(data);
    } catch (error) {
      console.error('Failed to load clients:', error);
    }
  };

  const applyCurrentFiltersRef = React.useRef<(data: Lead[]) => void>(() => {});
  const displayInventoryRef = React.useRef<(data: Lead[]) => void>(() => {});
  displayInventoryRef.current = (data: Lead[]) => {
    setLoadError(null);
    const visibleData = isColdCalling
      ? data.filter((lead) =>
          String(lead.source_type || lead.lead_source || '')
            .trim()
            .toLowerCase() === 'cold_calling')
      : data;
    const ordered = sortInventory(visibleData);
    setLeads(ordered);
    applyCurrentFiltersRef.current(ordered);
  };

  // Keep the current cards stable while reading farther down the list. Apply
  // the latest background snapshot at the top or on an explicit refresh.
  const inventoryUpdates = useMemo(() => createDeferredListUpdates<Lead[]>(
    data => displayInventoryRef.current(data), hasRemovedLeads
  ), []);

  const loadLeads = async (forceNetwork = false) => {
    if (!forceNetwork && leads.length === 0) setLoadingLeads(true);
    try {
      const data = await offlineApi.getInventoryLeads({
        forceNetwork,
        onBackgroundRefresh: (fresh) => inventoryUpdates.receive(fresh, forceNetwork),
      });
      inventoryUpdates.receive(data, forceNetwork);
    } catch (error) {
      console.error('Failed to load inventory leads:', error);
      setLoadError(error instanceof Error ? error.message : 'Failed to load inventory');
    } finally {
      setLoadingLeads(false);
    }
  };

  // Use a ref to track if we should reload on focus
  const loadLeadsRef = React.useRef(loadLeads);
  loadLeadsRef.current = loadLeads;

  useFocusEffect(
    useCallback(() => {
      const unsubscribe = offlineApi.subscribeToInventoryUpdates((fresh) => {
        inventoryUpdates.receive(fresh);
      });
      void loadLeadsRef.current();
      loadClients(); // Load clients when screen focuses
      return unsubscribe;
    }, [])
  );

  const applyFilters = (
    data: Lead[], 
    search: string,
    locations: string[] = selectedLocations,
    floors: string[] = selectedFloors,
    statuses: string[] = selectedStatuses,
    facings: string[] = selectedFacings,
    type: string = typeFilter,
    aMin: string = areaMin,
    aMax: string = areaMax,
    bMin: string = budgetMin,
    bMax: string = budgetMax,
    addrFilter: string = addressFilter,
    statTile: string = selectedStatTile,
    phone: string = phoneFilter,
    budgetSrch: string = budgetSearch,
    client: any = selectedClient,
    preferredIds: number[] = preferredInventoryIds,
    leadId: string = leadIdFilter,
  ) => {
    let filtered = [...data];
    const requestedLeadId = leadId.trim();
    if (requestedLeadId) {
      const validList = /^[0-9]+(?:\s*,\s*[0-9]+)*$/.test(requestedLeadId);
      const requestedIds = validList ? requestedLeadId.split(',').map(Number) : [];
      const validIds = requestedIds.length > 0 && requestedIds.every(id => Number.isSafeInteger(id) && id > 0);
      const leadIds = new Set(validIds ? requestedIds : []);
      filtered = filtered.filter(lead => leadIds.has(Number(lead.id)));
    }

    filtered = filtered.filter(lead => canShowInventory(lead, search, statuses, addrFilter));

    // Client/Buyer matching filter - If a client is selected, filter inventory to only show preferred/matched properties
    if (client && preferredIds.length > 0) {
      // Filter to only show inventory that's in the preferred list for this client
      filtered = filtered.filter((inventory) => preferredIds.includes(inventory.id));
    } else if (client && preferredIds.length === 0) {
      // Client selected but no preferred inventory - show empty list
      filtered = [];
    }
    
    // Stat tile filter (from clicking the count tiles) - 'sell' matches both seller and builder
    if (statTile && statTile !== 'total') {
      if (statTile === 'sell') {
        filtered = filtered.filter((lead) => lead.lead_type === 'seller' || lead.lead_type === 'builder');
      } else {
        filtered = filtered.filter((lead) => lead.lead_type === statTile);
      }
    }
    
    // Search filter
    if (search) {
      const normalizedSearch = normalizeSearchText(search);
      filtered = filtered.filter(
        (lead) =>
          normalizeSearchText(lead.name || '').includes(normalizedSearch) ||
          normalizeSearchText(lead.phone || '').includes(normalizedSearch) ||
          normalizeSearchText(lead.location || '').includes(normalizedSearch) ||
          normalizeSearchText(lead.address || '').includes(normalizedSearch) ||
          normalizeSearchText(lead.lead_status || '').includes(normalizedSearch)
      );
    }

    // Phone filter (dedicated filter field)
    if (phone) {
      const normalizedPhone = phone.replace(/[^0-9]/g, '');
      filtered = filtered.filter((lead) => {
        const leadPhone = (lead.phone || '').replace(/[^0-9]/g, '');
        return leadPhone.includes(normalizedPhone);
      });
    }

    // Address filter (dedicated filter field)
    if (addrFilter) {
      const normalizedAddr = normalizeSearchText(addrFilter);
      filtered = filtered.filter((lead) =>
        normalizeSearchText(lead.address || '').includes(normalizedAddr)
      );
    }

    if (type) filtered = filtered.filter(lead => matchesInventoryPropertyFilter(lead, type));

    // Location filter
    if (locations.length > 0) {
      filtered = filtered.filter((lead) => {
        if (!lead.location) return false;
        const leadLocations = lead.location.split(',').map(l => l.trim().toLowerCase());
        return locations.some(selectedLoc => 
          leadLocations.some(leadLoc => 
            leadLoc.includes(selectedLoc.toLowerCase()) || 
            selectedLoc.toLowerCase().includes(leadLoc)
          )
        );
      });
    }

    // Floor filter
    if (floors.length > 0) {
      filtered = filtered.filter((lead) => {
        if (!lead.floor) return false;
        const leadFloors = lead.floor.split(',').map(f => f.trim().toLowerCase());
        return floors.some(selectedFloor => 
          leadFloors.some(leadFloor => 
            leadFloor.includes(selectedFloor.toLowerCase()) || 
            selectedFloor.toLowerCase().includes(leadFloor)
          )
        );
      });
    }

    // Status filter
    if (statuses.length > 0) {
      filtered = filtered.filter((lead) => {
        if (!lead.lead_status) return false;
        return statuses.some(s => lead.lead_status?.toLowerCase().includes(s.toLowerCase()));
      });
    }

    // Facing filter
    if (facings.length > 0) {
      filtered = filtered.filter((lead) => {
        if (!lead.building_facing) return false;
        return facings.some(f => lead.building_facing?.toLowerCase().includes(f.toLowerCase()));
      });
    }

    // Area filter
    if (aMin) {
      filtered = filtered.filter((lead) => {
        const area = parseFloat(lead.area_size || '0');
        return area >= parseFloat(aMin);
      });
    }
    if (aMax) {
      filtered = filtered.filter((lead) => {
        const area = parseFloat(lead.area_size || '0');
        return area <= parseFloat(aMax);
      });
    }

    // Budget filter based on floor_pricing
    // If budgetSearch is provided, search with +/- 10% range
    // If budgetMin/budgetMax are provided, use exact range
    if (budgetSrch || bMin || bMax) {
      let budgetMinVal: number;
      let budgetMaxVal: number;
      
      if (budgetSrch) {
        // Single budget value with +/- 10% range
        const searchBudget = parseFloat(budgetSrch);
        if (!isNaN(searchBudget)) {
          budgetMinVal = searchBudget * 0.9; // -10%
          budgetMaxVal = searchBudget * 1.1; // +10%
        } else {
          budgetMinVal = 0;
          budgetMaxVal = Infinity;
        }
      } else {
        // Explicit min/max range
        budgetMinVal = bMin ? parseFloat(bMin) : 0;
        budgetMaxVal = bMax ? parseFloat(bMax) : Infinity;
      }
      
      filtered = filtered.filter((lead) => {
        const pricesToCheck = getInventoryPrices(lead, floors);
        if (bMin.trim() !== '' && bMax.trim() !== '' && Number(bMin) === 0 && Number(bMax) === 0) {
          return hasUnpricedInventory(lead);
        }

        if (pricesToCheck.length === 0) {
          // No matching floor prices found
          return false;
        }
        
        // Check if any price falls within the budget range
        // Logic: Lead matches if ANY of its floor prices fall within the budget range
        const minPrice = Math.min(...pricesToCheck);
        const maxPrice = Math.max(...pricesToCheck);
        
        // A lead matches if its price range overlaps with the search budget range
        // This means: lead's max price >= search min AND lead's min price <= search max
        return maxPrice >= budgetMinVal && minPrice <= budgetMaxVal;
      });
    }

    if (createdByFilter) {
      filtered = filtered.filter((lead) => String(lead.created_by) === createdByFilter);
    }

    // Category tiles keep newest-first ordering; only search/detail filters use address ordering.
    const searching = Boolean(search.trim() || locations.length || floors.length ||
      statuses.length || facings.length || type || aMin || aMax || bMin || bMax ||
      addrFilter.trim() || phone.trim() || requestedLeadId || budgetSrch || client ||
      createdByFilter);
    setFilteredLeads(sortInventory(filtered, searching));
    setSelectedIds(previous => new Set([...previous].filter(id => filtered.some(lead => lead.id === id))));
  };

  React.useEffect(() => {
    applyCurrentFiltersRef.current(leads);
  }, [createdByFilter, leadIdFilter]);

  applyCurrentFiltersRef.current = (data: Lead[]) => {
    applyFilters(
      data,
      searchQuery,
      selectedLocations,
      selectedFloors,
      selectedStatuses,
      selectedFacings,
      typeFilter,
      areaMin,
      areaMax,
      budgetMin,
      budgetMax,
      addressFilter,
      selectedStatTile,
      phoneFilter,
      budgetSearch,
      selectedClient,
      preferredInventoryIds
    );
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadLeads(true),
        loadClients(true),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSearch = (text: string) => {
    setSearchQuery(text);
    applyFilters(leads, text, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
  };

  const toggleLocation = (loc: string) => {
    const newLocations = selectedLocations.includes(loc) 
      ? selectedLocations.filter(l => l !== loc) 
      : [...selectedLocations, loc];
    setSelectedLocations(newLocations);
  };

  const toggleFloor = (floor: string) => {
    const newFloors = selectedFloors.includes(floor) 
      ? selectedFloors.filter(f => f !== floor) 
      : [...selectedFloors, floor];
    setSelectedFloors(newFloors);
  };

  const toggleStatus = (status: string) => {
    const newStatuses = selectedStatuses.includes(status) 
      ? selectedStatuses.filter(s => s !== status) 
      : [...selectedStatuses, status];
    setSelectedStatuses(newStatuses);
  };

  const toggleFacing = (facing: string) => {
    const newFacings = selectedFacings.includes(facing) 
      ? selectedFacings.filter(f => f !== facing) 
      : [...selectedFacings, facing];
    setSelectedFacings(newFacings);
  };

  const handleStatTileClick = (tile: string) => {
    setSelectedStatTile(tile);
    applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, tile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
  };

  const handleApplyFilters = () => {
    applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
  };

  const hasActiveFilters = () => {
    return selectedLocations.length > 0 || selectedFloors.length > 0 || 
           selectedStatuses.length > 0 || selectedFacings.length > 0 ||
           typeFilter !== '' || areaMin !== '' || areaMax !== '' ||
           budgetMin !== '' || budgetMax !== '' || addressFilter !== '' ||
           phoneFilter !== '' || leadIdFilter !== '' || budgetSearch !== '' ||
           selectedStatTile !== 'total' || selectedClient !== null || createdByFilter !== null;
  };

  const clearAllFilters = () => {
    setSelectedLocations([]);
    setSelectedFloors([]);
    setSelectedStatuses([]);
    setSelectedFacings([]);
    setTypeFilter('');
    setCreatedByFilter(null);
    setAreaMin('');
    setAreaMax('');
    setBudgetMin('');
    setBudgetMax('');
    setAddressFilter('');
    setPhoneFilter('');
    setLeadIdFilter('');
    setBudgetSearch('');
    setSearchQuery('');
    setSelectedStatTile('total');
    setSelectedClient(null);
    setClientSearch('');
    setPreferredInventoryIds([]);
    applyFilters(leads, '', [], [], [], [], '', '', '', '', '', '', 'total', '', '', null, [], '');
  };

  const openMapUrl = (url: string) => {
    Linking.openURL(url).catch(err => console.error('Failed to open map:', err));
  };

  const handleDelete = (id: number, name: string) => {
    Alert.alert('Delete Lead', `Are you sure you want to delete "${name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const result = await offlineApi.deleteLead(String(id));
            loadLeadsRef.current();
            Alert.alert(
              result?.is_pending_sync ? 'Queued Offline' : 'Success',
              result?.is_pending_sync ? 'Delete saved on this device and will sync when internet is available.' : 'Lead deleted successfully'
            );
          } catch (error: any) {
            console.error('Delete error:', error);
            Alert.alert('Error', error.message || 'Failed to delete lead');
          }
        },
      },
    ]);
  };

  const handleAddReminder = (item: Lead) => {
    router.push({
      pathname: '/reminders/add',
      params: { lead_id: item.id, lead_name: item.name }
    } as any);
  };

  const updateInventoryFileCounts = useCallback((leadId: number, count: { images: number; pdfs: number }) => {
    setInventoryFileCounts((prev) => {
      const existing = prev[leadId];
      if (existing?.images === count.images && existing?.pdfs === count.pdfs) return prev;
      return { ...prev, [leadId]: count };
    });
  }, []);

  const sanitizeFileName = (name: string) =>
    name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').trim() || `image_${Date.now()}.jpg`;

  const getInventoryImages = async (leadId: number): Promise<InventoryImageFile[]> => {
    const response = await fetch(
      `${GODADDY_BASE_URL}/mobile_get_files.php?lead_id=${leadId}&api_key=${GODADDY_API_KEY}`
    );
    const data = await response.json();
    if (!response.ok || !data?.success) {
      throw new Error(data?.message || 'Failed to load inventory images');
    }
    return Array.isArray(data?.data?.images) ? data.data.images.filter((img: any) => !!img?.url) : [];
  };

  const downloadInventoryImages = async (lead: Lead): Promise<string[]> => {
    const images = await getInventoryImages(lead.id);
    if (images.length === 0) {
      Alert.alert('No Images', 'No images are uploaded for this inventory.');
      return [];
    }

    if (Platform.OS === 'web') {
      const webWindow = globalThis as any;
      images.forEach((image, index) => {
        const anchor = webWindow.document?.createElement('a');
        if (!anchor) return;
        anchor.href = image.url;
        anchor.download = sanitizeFileName(image.filename || `${lead.name || 'inventory'}_${index + 1}.jpg`);
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        webWindow.document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      });
      return images.map((image) => image.url);
    }

    const leadDir = `${FileSystem.documentDirectory}inventory_${lead.id}/`;
    await FileSystem.makeDirectoryAsync(leadDir, { intermediates: true });

    const downloadedUris: string[] = [];
    for (let index = 0; index < images.length; index += 1) {
      const image = images[index];
      const fileName = sanitizeFileName(image.filename || `${lead.name || 'inventory'}_${index + 1}.jpg`);
      const destination = `${leadDir}${fileName}`;
      const downloaded = await FileSystem.downloadAsync(image.url, destination);
      downloadedUris.push(downloaded.uri);
    }

    return downloadedUris;
  };

  const saveImagesToDevicePhotos = async (uris: string[]) => {
    if (Platform.OS === 'web') return;

    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) {
      throw new Error('Photo library permission is required to save images.');
    }

    for (const uri of uris) {
      await MediaLibrary.saveToLibraryAsync(uri);
    }
  };

  const handleDownloadImages = async (lead: Lead) => {
    setImageAction({ leadId: lead.id, type: 'download' });
    try {
      const uris = await downloadInventoryImages(lead);
      if (uris.length === 0) return;
      await saveImagesToDevicePhotos(uris);
      Alert.alert(
        'Images Saved',
        Platform.OS === 'web'
          ? `${uris.length} image${uris.length === 1 ? '' : 's'} downloaded.`
          : `${uris.length} image${uris.length === 1 ? '' : 's'} saved to Photos.`
      );
    } catch (error: any) {
      console.error('Download images error:', error);
      Alert.alert('Save Failed', error?.message || 'Could not save inventory images.');
    } finally {
      setImageAction(null);
    }
  };

  const shareDownloadedImages = async (uris: string[]) => {
    if (Platform.OS === 'web') {
      await Linking.openURL('https://web.whatsapp.com/');
      Alert.alert('Images Ready', 'The images have downloaded. Attach them in WhatsApp Web from your downloads.');
      return;
    }

    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Sharing Unavailable', 'Sharing is not available on this device.');
      return;
    }

    for (let index = 0; index < uris.length; index += 1) {
      await Sharing.shareAsync(uris[index], {
        mimeType: 'image/jpeg',
        UTI: 'public.image',
        dialogTitle: `Share image ${index + 1} of ${uris.length}`,
      });
    }
  };

  const handleShareImages = async (lead: Lead) => {
    setImageAction({ leadId: lead.id, type: 'share' });
    try {
      const uris = await downloadInventoryImages(lead);
      if (uris.length === 0) return;
      await shareDownloadedImages(uris);
    } catch (error: any) {
      console.error('Share images error:', error);
      Alert.alert('Share Failed', error?.message || 'Could not share inventory images.');
    } finally {
      setImageAction(null);
    }
  };

  const composePropertyInfoMessage = (lead: Lead) => {
    return formatInventoryCopy(lead);
  };

  const handleSharePropertyInfo = async (lead: Lead) => {
    try {
      const message = composePropertyInfoMessage(lead);
      await api.sendWhatsApp({
        phone: lead.phone || '',
        message,
        lead_id: String(lead.id),
        status: 'opened',
        source: 'ios_inventory_property_share',
      }).catch((error) => console.warn('WhatsApp log failed:', error));
      const encodedMessage = encodeURIComponent(message);
      const whatsappUrl = Platform.OS === 'web'
        ? `https://web.whatsapp.com/send?text=${encodedMessage}`
        : `https://wa.me/?text=${encodedMessage}`;
      await Linking.openURL(whatsappUrl);
      loadLeadsRef.current();
    } catch (error: any) {
      console.error('Share property info error:', error);
      Alert.alert('Share Failed', error?.message || 'Could not share property info.');
    }
  };

  const handleCopyPropertyInfo = async (lead: Lead) => {
    try {
      await Clipboard.setStringAsync(formatInventoryCopy({ ...lead, address: canViewLeadContacts(lead, user?.id) ? lead.address : null, can_view_sensitive: canViewLeadContacts(lead, user?.id) }, 1, true));
      Alert.alert('Copied', 'Inventory details copied.');
    } catch (error: any) {
      console.error('Copy property info error:', error);
      Alert.alert('Copy Failed', error?.message || 'Could not copy inventory details.');
    }
  };

  const openLoggedWhatsApp = async (lead: Lead) => {
    const cleanPhone = (lead.phone || '').split(/[,;/]/)[0].replace(/[^0-9]/g, '');
    if (!cleanPhone) {
      Alert.alert('Phone unavailable', 'Add a phone number to open WhatsApp.');
      return;
    }
    const phoneWithCountry = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const message = `Hi ${lead.name || ''}, `;
    try {
      try {
        await Linking.openURL(`whatsapp://send?phone=${phoneWithCountry}`);
      } catch {
        await Linking.openURL(`https://wa.me/${phoneWithCountry}`);
      }
    } catch {
      Alert.alert('Unable to open WhatsApp', 'Please check that WhatsApp is installed and try again.');
      return;
    }
    // Opening the chat must not wait for the activity log or a network timeout.
    void api.sendWhatsApp({
      phone: lead.phone || cleanPhone,
      message,
      lead_id: String(lead.id),
      status: 'opened',
      source: 'ios_inventory_card',
    }).then(() => loadLeadsRef.current()).catch((error) => console.warn('WhatsApp log failed:', error));
  };

  const handleShareLocation = async (lead: Lead) => {
    const locationUrl = lead.Property_locationUrl?.trim();
    if (!locationUrl) return;
    try {
      const text = encodeURIComponent(locationUrl);
      if (Platform.OS === 'web') {
        await Linking.openURL(`https://web.whatsapp.com/send?text=${text}`);
      } else {
        try {
          await Linking.openURL(`whatsapp://send?text=${text}`);
        } catch {
          await Linking.openURL(`https://wa.me/?text=${text}`);
        }
      }
    } catch {
      Alert.alert('Unable to share location', 'Please check that WhatsApp is installed and try again.');
    }
  };

  const handleShareMenu = (lead: Lead) => {
    setShareMenuLead(lead);
  };

  const getLeadTypeDisplay = (type: string | null) => {
    switch (type) {
      case 'seller': return 'Sell';
      case 'landlord': return 'Rent';
      case 'builder': return 'Builder';
      case 'agent': return 'Agent Inventory';
      default: return type || 'N/A';
    }
  };

  const renderLeadCard = ({ item }: { item: Lead }) => {
    const typeColor = getTypeColor(item.lead_type);
    const isHot = item.lead_temperature === 'Hot';
    const floorPricing = formatInventoryPricing(item);
    const hasMapUrl = item.Property_locationUrl && item.Property_locationUrl.trim() !== '';

    // Check if user can view sensitive data for this lead
    const canViewData = canViewLeadContacts(item, user?.id);
    const canManageLead = canViewSensitiveData(user?.role, user?.id, item.created_by, item.current_assignee_id || item.assigned_to);
    
    // Determine what to display for phone and address (location is always visible)
    const displayPhone = canViewData ? item.phone : maskPhone(item.phone);
    const maskedAddress = canViewData ? item.address : (item.address ? '**********' : null);
    const displayAddressLocation = [maskedAddress, item.location].filter(Boolean).join(', ');

    const amenitiesList = getInventoryAmenities(item);

    // Get aging info
    const agingStyles = getAgingStyles(item.aging_color);
    const isDownloadingImages = imageAction?.leadId === item.id && imageAction.type === 'download';
    const isSharingImages = imageAction?.leadId === item.id && imageAction.type === 'share';
    const imageActionInProgress = imageAction?.leadId === item.id;
    const imageCount = inventoryFileCounts[item.id]?.images || 0;
    const hasImages = imageCount > 0;
    const lastWhatsappLabel = item.last_message_sent_on
      ? `WhatsApp ${new Date(item.last_message_sent_on).toLocaleDateString()}`
      : 'WhatsApp not sent';

    return (
      <View style={[styles.leadCard, isAgentInventory(item.lead_type) && agentInventoryAccent]}>
        {/* Aging & Temperature Banner */}
        <View style={styles.agingBanner}>
          <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: selectedIds.has(item.id) }} accessibilityLabel={`Select inventory ${item.id}`} style={styles.selectionCheckbox} onPress={() => setSelectedIds(previous => {
            const next = new Set(previous);
            if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
            return next;
          })}>
            <Ionicons name={selectedIds.has(item.id) ? 'checkbox' : 'square-outline'} size={21} color="#235B76" />
          </TouchableOpacity>
          {/* Aging Indicator */}
          <View style={[styles.agingBadge, { backgroundColor: agingStyles.bg }]}>
            <Ionicons 
              name="time-outline" 
              size={14} 
              color={agingStyles.text} 
            />
            <Text numberOfLines={1} style={[styles.agingText, { color: agingStyles.text }]}>
              {item.aging_label || 'Never contacted'}
            </Text>
          </View>
          
          {/* Temperature Indicator */}
          <View style={[styles.tempBadge, { backgroundColor: (typeColor.text || '#9CA3AF') + '15' }]}>
            <View style={[styles.tempDot, { backgroundColor: isHot ? '#EF4444' : item.lead_temperature === 'Warm' ? '#F59E0B' : '#3B82F6' }]} />
            <Text style={[styles.tempText, { color: isHot ? '#EF4444' : item.lead_temperature === 'Warm' ? '#F59E0B' : '#3B82F6' }]}>
              {item.lead_temperature || 'N/A'}
            </Text>
          </View>
        </View>
        
        <TouchableOpacity
          style={styles.leadContent}
          disabled={!canManageLead && normalizedRole !== 'manager'}
          onPress={() => router.push(`/leads/${item.id}`)}
          activeOpacity={0.7}
        >
          <InventorySourceBadge leadType={item.lead_type} />
          <MonthlyBookBadge book={monthlyBookPresence?.[item.id]} />
          {/* Name and Type Badge Row */}
          <View style={styles.cardHeader}>
            <View style={styles.nameSection}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Ionicons accessibilityLabel={inventoryPropertyCategory(item.property_type) || 'Property type not specified'} name={inventoryPropertyCategory(item.property_type) === 'commercial' ? 'business' : inventoryPropertyCategory(item.property_type) === 'residential' ? 'home' : 'help-circle-outline'} size={20} color={inventoryPropertyCategory(item.property_type) === 'commercial' ? '#864b0b' : '#174b82'} /><Text style={[styles.leadName, { flexShrink: 1 }]}>{item.name}</Text></View>
              {item.created_by_name && (
                <Text style={styles.createdByText}>Gen. By {item.created_by_name}</Text>
              )}
            </View>
            <View style={styles.typeBadgeContainer}>
              {!isAgentInventory(item.lead_type) && <View style={[styles.typeBadge, { backgroundColor: typeColor.bg }] }>
                <Text style={[styles.typeBadgeText, { color: typeColor.text }]}>
                  {getLeadTypeDisplay(item.lead_type)}
                </Text>
              </View>}
              {isHot && <View style={styles.hotDot} />}
            </View>
          </View>

          <View style={styles.dateMetaRow}>
            <View style={styles.dateMetaItem}>
              <Ionicons name="add-circle-outline" size={13} color={colors.inkSubtle} />
              <Text style={styles.dateMetaText}>
                Created {formatLeadDate(item.created_at)}
              </Text>
            </View>
            <View style={[styles.dateMetaItem, { flex: 1.3 }]}>
              <Ionicons name="refresh-outline" size={13} color={colors.inkSubtle} />
              <Text style={styles.dateMetaText}>
                Price Updated {inventoryPriceUpdatedOn(item) ? formatLeadDate(inventoryPriceUpdatedOn(item)) : 'Not recorded'}
              </Text>
            </View>
          </View>

          <View style={styles.contactDetails}>
            <View style={{ width: '100%' }}>          {/* Address & Location Row */}
          {(item.address || item.location || canViewData) && (
            canViewData && hasMapUrl ? <SavedMapAddress address={displayAddressLocation || 'Address not provided'} url={item.Property_locationUrl!} /> : (
            <View style={styles.addressRow}>
              <Ionicons name="location" size={16} color="#6B7280" />
              {canViewData ? (
                <TouchableOpacity
                  style={styles.locationLink}
                  accessibilityRole="button"
                  accessibilityLabel={hasMapUrl ? `Open ${item.name} location in Google Maps` : `Capture current location for ${item.name}`}
                  disabled={!hasMapUrl && capturingLocationId !== null}
                  onPress={(event) => {
                    event.stopPropagation();
                    if (hasMapUrl) openMapUrl(item.Property_locationUrl!);
                    else void captureInventoryLocation(item);
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[styles.infoText, styles.linkText, hasMapUrl && { color: '#EA4335', textDecorationLine: 'none', fontWeight: '600' }]}
                    numberOfLines={2}
                  >
                    {displayAddressLocation || 'Address not provided'}
                  </Text>
                  {capturingLocationId === item.id && <ActivityIndicator size="small" color={colors.primary} />}
                </TouchableOpacity>
              ) : (
                <Text
                  style={styles.infoText}
                  numberOfLines={2}
                >
                  {displayAddressLocation}
                </Text>
              )}

            </View>
)
          )}
          </View>
            <View style={{ width: '100%' }}>          {/* Phone Row - Only show Call/WhatsApp if user can view data */}
          {item.phone && (
            <View style={styles.phoneRow}>
              <View style={styles.phoneLink}>
                <Ionicons name="call" size={16} color={canViewData ? '#3B82F6' : '#9CA3AF'} />
                {canViewData
                  ? <PhoneNumbers phone={item.phone} textStyle={[styles.phoneText, styles.linkText]} />
                  : <Text style={styles.phoneText}>{displayPhone}</Text>}
              </View>
              {canViewData && (
                <TouchableOpacity
                  style={styles.whatsappButton}
                  accessibilityRole="button"
                  accessibilityLabel={`Open WhatsApp chat with ${item.name}`}
                  activeOpacity={0.65}
                  onPress={(event) => { event.stopPropagation(); void openLoggedWhatsApp(item); }}
                >
                  <Ionicons name="logo-whatsapp" size={28} color="#25D366" />
                </TouchableOpacity>
              )}
            </View>
          )}
            </View>
          </View>

          {/* Tags Row - Removed property_type, added floor and facing */}
          <View style={styles.tagsRow}>
            <View style={[styles.tag, item.whatsapp_sent_flag ? styles.whatsappSentTag : styles.whatsappPendingTag]}>
              <Ionicons name="logo-whatsapp" size={12} color={item.whatsapp_sent_flag ? '#047857' : '#92400E'} />
              <Text style={[styles.tagText, item.whatsapp_sent_flag ? styles.whatsappSentText : styles.whatsappPendingText]}>
                {lastWhatsappLabel}
              </Text>
            </View>
            {item.floor && (
              <View style={[styles.tag, styles.floorTag]}>
                <Ionicons name="layers-outline" size={12} color="#6366F1" />
                <Text style={[styles.tagText, { color: '#6366F1', marginLeft: 3 }]}>{item.floor}</Text>
              </View>
            )}
            {canViewData ? <ConstructionStage value={item.construction_stage || ''} onSave={async construction_stage => {
              const result = await api.updateLead(String(item.id), { construction_stage });
              const key = (value: string | null | undefined) => (value || '').toUpperCase().replace(/[\s.,-]+/g, '');
              const update = (lead: Lead) => lead.id === item.id || (key(item.address) && key(item.location) && key(lead.address) === key(item.address) && key(lead.location) === key(item.location)) ? { ...lead, construction_stage } : lead;
              setLeads(current => current.map(update));
              setFilteredLeads(current => current.map(update));
              if (result?.is_pending_sync) Alert.alert('Saved Offline', 'Construction stage will sync to matching inventory and monthly books when internet is available.');
            }} /> : !!item.construction_stage && <View style={styles.tag}><Text style={styles.tagText}>{item.construction_stage}</Text></View>}
            {canViewData ? <InventoryDirection value={item.building_facing || ''} onSave={async building_facing => {
              const result = await api.updateLead(String(item.id), { building_facing });
              const update = (lead: Lead) => lead.id === item.id ? { ...lead, building_facing } : lead;
              setLeads(current => current.map(update));
              setFilteredLeads(current => current.map(update));
              if (result?.is_pending_sync) Alert.alert('Saved Offline', 'Direction saved on this device and will sync when internet is available.');
            }} /> : !!item.building_facing && (
              <View style={[styles.tag, styles.facingTag]}>
                <Ionicons name="compass-outline" size={12} color="#0891B2" />
                <Text style={[styles.tagText, { color: '#0891B2', marginLeft: 3 }]}>{item.building_facing}</Text>
              </View>
            )}
            {item.bhk && (
              <View style={styles.tag}>
                <Text style={styles.tagText}>{item.bhk}</Text>
              </View>
            )}
            {item.area_size && (
              <View style={styles.tag}>
                <Text style={styles.tagText}>{item.area_size} sq.yds</Text>
              </View>
            )}
            {item.car_parking_number != null && (
              <View style={styles.tag}>
                <Ionicons name="car-outline" size={12} color={colors.inkMuted} />
                <Text style={styles.tagText}>{item.car_parking_number} Car{Number(item.car_parking_number) === 1 ? '' : 's'}</Text>
              </View>
            )}
            {item.lead_status && (
              <View style={[styles.tag, styles.statusTag]}>
                <Text style={[styles.tagText, styles.statusTagText]}>{item.lead_status}</Text>
              </View>
            )}
          </View>

          {/* Amenities Row */}
          {amenitiesList.length > 0 && (
            <View style={styles.amenitiesRow}>
              <Ionicons name="checkmark-circle" size={14} color="#10B981" />
              <Text style={styles.amenitiesText}>
                {amenitiesList.join(' • ')}
              </Text>
            </View>
          )}

          {/* Floor Pricing Row */}
          {floorPricing && (
            <View style={styles.budgetRow}>
              <Ionicons name="cash-outline" size={16} color="#10B981" />
              <Text style={styles.budgetText}>{floorPricing}</Text>
            </View>
          )}
        </TouchableOpacity>

        {!!(item.current_assignee_id || item.assigned_to) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingBottom: 10 }}>
            <Ionicons name="person-circle-outline" size={14} color="#148399" />
            <Text style={{ color: '#148399', fontSize: 12, flexShrink: 1 }}>Assigned to {item.assigned_to_username || item.assigned_to_name || `User ${item.current_assignee_id || item.assigned_to}`}</Text>
          </View>
        )}

        {/* Action Buttons Row - Edit/Delete only visible if user has permission */}
        {canViewData ? <View style={styles.actionsRow}>
          {(canManageLead || item.detail_access_status === 'approved' || (normalizedRole === 'sr agent' && item.lead_type === 'builder')) && <>
            <TouchableOpacity style={styles.actionButton} onPress={() => setUpdatingInventoryId(item.id)}
              accessibilityRole="button" accessibilityLabel="Update status">
              <Ionicons name="options-outline" size={15} color="#2563EB" />
              <Text style={[styles.actionText, { color: '#2563EB' }]}>Update status</Text>
            </TouchableOpacity>
            <View style={styles.actionDivider} />
          </>}

          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => setMatchingLead(item)}
          >
            <Ionicons name="people-outline" size={15} color="#2563EB" />
            <Text style={[styles.actionText, { color: '#2563EB' }]}>Clients</Text>
          </TouchableOpacity>
          <View style={styles.actionDivider} />
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => handleAddReminder(item)}
          >
            <Ionicons name="alarm-outline" size={15} color="#F59E0B" />
            <Text style={[styles.actionText, { color: '#F59E0B' }]}>Remind</Text>
          </TouchableOpacity>
          {hasImages && (
            <>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                style={[styles.actionButton, isDownloadingImages && styles.actionButtonDisabled]}
                onPress={() => handleDownloadImages(item)}
                disabled={imageActionInProgress}
              >
                {isDownloadingImages ? (
                  <ActivityIndicator size="small" color="#2563EB" />
                ) : (
                  <Ionicons name="images-outline" size={15} color="#2563EB" />
                )}
                <Text style={[styles.actionText, { color: '#2563EB' }]}>Images</Text>
              </TouchableOpacity>
            </>
          )}
          <View style={styles.actionDivider} />
          <TouchableOpacity
            style={[styles.actionButton, isSharingImages && styles.actionButtonDisabled]}
            onPress={() => handleShareMenu(item)}
            disabled={imageActionInProgress}
          >
            {isSharingImages ? (
              <ActivityIndicator size="small" color="#25D366" />
            ) : (
              <Ionicons name="share-social-outline" size={15} color="#25D366" />
            )}
            <Text style={[styles.actionText, { color: '#15803D' }]}>Share</Text>
          </TouchableOpacity>
          {normalizedRole === 'admin' && <>
            <View style={styles.actionDivider} />
            <AssignLeadButton leadId={item.id} assigneeId={item.current_assignee_id || item.assigned_to} inventory onAssigned={() => void loadLeadsRef.current(true)} />
          </>}
          {canManageLead && (
            <>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                style={styles.actionButton}
                onPress={() => router.push(`/leads/edit/${item.id}` as any)}
              >
                <Ionicons name="create-outline" size={15} color="#3B82F6" />
                <Text style={[styles.actionText, { color: '#3B82F6' }]}>Edit</Text>
              </TouchableOpacity>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                style={styles.actionButton}
                onPress={() => handleDelete(item.id, item.name)}
              >
                <Ionicons name="trash-outline" size={15} color="#EF4444" />
                <Text style={[styles.actionText, { color: '#EF4444' }]}>Delete</Text>
              </TouchableOpacity>
            </>
          )}
        </View> : (
          <View style={styles.restrictedActions}>
            <TouchableOpacity
              style={[styles.requestAccessButton, { flex: 4 }]}
              disabled={requestingAccessId === item.id || item.detail_access_status === 'pending'}
              onPress={() => requestDetailAccess(item)}
            >
              {requestingAccessId === item.id ? <ActivityIndicator size="small" color="#2563EB" /> : (
                <Ionicons name={item.detail_access_status === 'pending' ? 'hourglass-outline' : 'shield-checkmark-outline'} size={17} color="#2563EB" />
              )}
              <Text style={styles.requestAccessText}>{item.detail_access_status === 'pending' ? 'Pending' : 'Request Access'}</Text>
            </TouchableOpacity>
            <AssignLeadButton leadId={item.id} assigneeId={item.current_assignee_id || item.assigned_to} inventory onAssigned={() => void loadLeadsRef.current(true)} />
          </View>
        )}

        {/* File Upload Row */}
        {canViewData ? <View style={styles.fileUploadRow}>
          <InventoryFileUpload
            leadId={item.id}
            compact
            onFilesChange={(count) => updateInventoryFileCounts(item.id, count)}
          />
        </View> : null}
      </View>
    );
  };

  // Render multi-select picker modal
  const renderPickerModal = (
    visible: boolean,
    onClose: () => void,
    title: string,
    data: string[],
    selectedItems: string[],
    onToggle: (item: string) => void,
    searchValue: string,
    onSearchChange: (text: string) => void
  ) => (
    <Modal visible={visible} animationType="slide" transparent>
      <KeyboardAvoidingView 
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.pickerModal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{title}</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color="#1F2937" />
            </TouchableOpacity>
          </View>
          <View style={styles.modalSearchContainer}>
            <Ionicons name="search" size={20} color="#9CA3AF" />
            <TextInput
              style={styles.modalSearchInput}
              placeholder={`Search ${title.toLowerCase()}...`}
              placeholderTextColor="#9CA3AF"
              value={searchValue}
              onChangeText={onSearchChange}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchValue.length > 0 && (
              <TouchableOpacity onPress={() => onSearchChange('')}>
                <Ionicons name="close-circle" size={20} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>
          {/* Show count of filtered results */}
          {searchValue.length > 0 && (
            <Text style={styles.searchResultCount}>
              {data.length} {data.length === 1 ? 'result' : 'results'} found
            </Text>
          )}
          <FlatList
            data={data}
            keyExtractor={(item) => item}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.modalItem, selectedItems.includes(item) && styles.modalItemSelected]}
                onPress={() => onToggle(item)}
              >
                <Text style={styles.modalItemText}>{item}</Text>
                {selectedItems.includes(item) && (
                  <Ionicons name="checkmark-circle" size={22} color="#3B82F6" />
                )}
              </TouchableOpacity>
            )}
            style={styles.modalList}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
            windowSize={10}
            ListEmptyComponent={
              <View style={styles.emptySearchResult}>
                <Text style={styles.emptySearchText}>No results found</Text>
              </View>
            }
          />
          <TouchableOpacity
            style={styles.modalDoneBtn}
            onPress={() => {
              onClose();
              handleApplyFilters();
            }}
          >
            <Text style={styles.modalDoneBtnText}>Done ({selectedItems.length} selected)</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );

  return (
    <View style={styles.container}>
      {/* Blue Header */}
      <SafeAreaView edges={['top']} style={styles.headerSafeArea}>
        <View style={styles.blueHeader}>
          <Text style={styles.headerTitle}>{isColdCalling ? 'Cold Calling' : 'Inventories'}</Text>
          <View style={styles.headerActions}>
            <TeamInboxBell />
            {/* Map View Button */}
            <TouchableOpacity 
              style={styles.headerIconBtn}
              onPress={() => router.push('/map' as any)}
            >
              <Ionicons name="map-outline" size={22} color="#FFFFFF" />
            </TouchableOpacity>
            {/* Filter Button */}
            <TouchableOpacity 
              style={styles.headerIconBtn}
              onPress={toggleFilters}
              accessibilityRole="button"
              accessibilityLabel="Search criteria"
              accessibilityState={{ expanded: showFilters }}
            >
              <Ionicons 
                name="options-outline" 
                size={22} 
                color={hasActiveFilters() ? '#FFD700' : '#FFFFFF'} 
              />
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>

      {/* Content Area */}
      <View style={styles.contentArea}>
        {/* Keep native visible-position anchoring off: collapsing the filter
            header can otherwise leave a negative scroll offset and a blank gap.
            Background replacements are already deferred by inventoryUpdates. */}
        <FlatList
          ref={listRef}
          {...filterScrollProps}
          onScroll={event => inventoryUpdates.onScroll(event.nativeEvent.contentOffset.y)}
          onScrollBeginDrag={inventoryUpdates.beginInteraction}
          onScrollEndDrag={event => inventoryUpdates.endInteraction(event.nativeEvent.contentOffset.y)}
          onMomentumScrollBegin={inventoryUpdates.beginInteraction}
          onMomentumScrollEnd={event => inventoryUpdates.endInteraction(event.nativeEvent.contentOffset.y)}
          scrollEventThrottle={16}
          extraData={selectedIds}
          data={filteredLeads}
          renderItem={renderLeadCard}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#3B82F6']} />
          }
          ListHeaderComponent={
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 }}>
                <TouchableOpacity onPress={() => setSelectedIds(new Set())} accessibilityLabel="Clear inventory selection" style={{ padding: 8 }}>
                  <Text>{filteredLeads.filter(lead => selectedIds.has(lead.id)).length} selected · Clear</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" disabled={!filteredLeads.some(lead => selectedIds.has(lead.id))} style={{ padding: 12, backgroundColor: '#E0E7FF', borderRadius: 10 }} onPress={async () => {
                  const selected = filteredLeads.filter(lead => selectedIds.has(lead.id));
                  try {
                    await Clipboard.setStringAsync(selected.map((lead, index) => formatInventoryCopy({ ...lead, address: canViewLeadContacts(lead, user?.id) ? lead.address : null, can_view_sensitive: canViewLeadContacts(lead, user?.id) }, index + 1, true)).join('\n\n'));
                    Alert.alert('Copied', `${selected.length} inventories copied.`);
                  } catch {
                    Alert.alert('Copy Failed', 'Could not copy inventory details. Please try again.');
                  }
                }}>
                  <Text style={{ color: '#3730A3', fontWeight: '600' }}>Copy Details</Text>
                </TouchableOpacity>
              </View>
              {/* Stats Bar - Clickable Tiles */}
              <View style={styles.statsBar}>
                <TouchableOpacity 
                  style={[styles.statItem, selectedStatTile === 'total' && styles.statItemActive]}
                  onPress={() => handleStatTileClick('total')}
                >
                  <Text style={[styles.statNumber, selectedStatTile === 'total' && styles.statNumberActive]}>{stats.total}</Text>
                  <Text style={[styles.statLabel, selectedStatTile === 'total' && styles.statLabelActive]}>Total</Text>
                </TouchableOpacity>
                <TouchableOpacity 
                  style={[styles.statItem, selectedStatTile === 'sell' && styles.statItemActive]}
                  onPress={() => handleStatTileClick('sell')}
                >
                  <Text style={[styles.statNumber, selectedStatTile === 'sell' && styles.statNumberActive]}>{stats.sell}</Text>
                  <Text style={[styles.statLabel, selectedStatTile === 'sell' && styles.statLabelActive]}>Sell</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.statItem, selectedStatTile === 'landlord' && styles.statItemActive]}
                  onPress={() => handleStatTileClick('landlord')}
                >
                  <Text style={[styles.statNumber, selectedStatTile === 'landlord' && styles.statNumberActive]}>{stats.landlords}</Text>
                  <Text style={[styles.statLabel, selectedStatTile === 'landlord' && styles.statLabelActive]}>Rent</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.statItem, selectedStatTile === 'agent' && styles.statItemActive]}
                  onPress={() => handleStatTileClick('agent')}
                >
                  <Text style={[styles.statNumber, selectedStatTile === 'agent' && styles.statNumberActive]}>{stats.agents}</Text>
                  <Text style={[styles.statLabel, selectedStatTile === 'agent' && styles.statLabelActive]}>Agent Inventory</Text>
                </TouchableOpacity>
              </View>

              {/* Search Bar */}
              <View style={styles.searchContainer}>
                <Ionicons name="search" size={20} color="#9CA3AF" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search inventories..."
                  placeholderTextColor="#9CA3AF"
                  value={searchQuery}
                  onChangeText={handleSearch}
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => handleSearch('')}>
                    <Ionicons name="close-circle" size={20} color="#9CA3AF" />
                  </TouchableOpacity>
                )}
              </View>

              {/* Result Count */}
              {(searchQuery || hasActiveFilters()) && (
                <View style={styles.resultCountContainer}>
                  <Text style={styles.resultCountText}>
                    Showing {filteredLeads.length} of {leads.length} results
                  </Text>
                  {hasActiveFilters() && (
                    <TouchableOpacity onPress={clearAllFilters} style={styles.resultClearFiltersBtn}>
                      <Text style={styles.resultClearFiltersText}>Clear Filters</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* Filter Panel */}
              {showFilters && (
                <View style={styles.filterContainer}>
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>Lead IDs:</Text>
                    <TextInput
                      style={styles.compactInput}
                      accessibilityLabel="Filter inventory by comma-separated lead IDs"
                      placeholder="e.g. 1,2,4"
                      placeholderTextColor="#9CA3AF"
                      keyboardType="default"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={leadIdFilter}
                      onChangeText={setLeadIdFilter}
                    />
                  </View>
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>Created by:</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                      <TouchableOpacity
                        style={[styles.filterChip, createdByFilter === null && styles.filterChipActive]}
                        onPress={() => setCreatedByFilter(null)}
                      >
                        <Text style={[styles.filterChipText, createdByFilter === null && styles.filterChipTextActive]}>All</Text>
                      </TouchableOpacity>
                      {creatorOptions.map((creator) => (
                        <TouchableOpacity
                          key={creator.id}
                          style={[styles.filterChip, createdByFilter === creator.id && styles.filterChipActive]}
                          onPress={() => setCreatedByFilter(createdByFilter === creator.id ? null : creator.id)}
                        >
                          <Text style={[styles.filterChipText, createdByFilter === creator.id && styles.filterChipTextActive]}>{creator.name}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>

                  {/* Match with Buyer/Tenant Dropdown */}
                  <View style={[styles.filterSection, { zIndex: 600 }]}>
                    <Text style={styles.filterLabel}>{'Match with Buyer/Tenant:'}</Text>
                    <View style={styles.clientDropdownContainer}>
                      <View style={styles.compactInputContainer}>
                        <Ionicons name="person-outline" size={16} color="#6B7280" />
                        <TextInput
                          style={styles.compactInput}
                          placeholder="Search buyer/tenant..."
                          placeholderTextColor="#9CA3AF"
                          value={selectedClient ? selectedClient.name : clientSearch}
                          onChangeText={(text) => {
                            setClientSearch(text);
                            setShowClientDropdown(true);
                            if (selectedClient) {
                              setSelectedClient(null);
                              handleApplyFilters();
                            }
                          }}
                          onFocus={() => setShowClientDropdown(true)}
                        />
                        {(selectedClient || clientSearch) && (
                          <TouchableOpacity onPress={() => {
                            setSelectedClient(null);
                            setClientSearch('');
                            setShowClientDropdown(false);
                            setPreferredInventoryIds([]);
                            applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, null, []);
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                      </View>
                      {/* Client dropdown results */}
                      {showClientDropdown && clientSearch.length > 0 && filteredClients.length > 0 && !selectedClient && (
                        <View style={styles.clientDropdown}>
                          <ScrollView style={styles.clientDropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                            {filteredClients.slice(0, 8).map((client) => (
                              <TouchableOpacity
                                key={client.id}
                                style={styles.clientDropdownItem}
                                onPress={async () => {
                                  setSelectedClient(client);
                                  setClientSearch('');
                                  setShowClientDropdown(false);
                                  // Fetch preferred inventory IDs for this client
                                  try {
                                    const ids = await api.getPreferredInventoryIds(client.id);
                                    setPreferredInventoryIds(ids);
                                    applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, client, ids);
                                  } catch (error) {
                                    console.error('Failed to fetch preferred inventory:', error);
                                    setPreferredInventoryIds([]);
                                    applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, client, []);
                                  }
                                }}
                              >
                                <View style={styles.clientDropdownItemContent}>
                                  <Text style={styles.clientDropdownName}>{client.name}</Text>
                                  <Text style={styles.clientDropdownDetails}>
                                    {[
                                      client.lead_type === 'buyer' ? 'Buyer' : 'Tenant',
                                      client.location,
                                      client.budget_max ? `₹${client.budget_max} Cr` : null
                                    ].filter(Boolean).join(' • ')}
                                  </Text>
                                </View>
                                <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                        </View>
                      )}
                      {/* Selected client tag */}
                      {selectedClient && (
                        <View style={styles.selectedClientTag}>
                          <Ionicons name="person" size={14} color="#3B82F6" />
                          <Text style={styles.selectedClientText}>
                            {selectedClient.name} ({selectedClient.lead_type === 'buyer' ? 'Buyer' : 'Tenant'})
                            {preferredInventoryIds.length > 0 ? ` - ${preferredInventoryIds.length} properties` : ' - No saved properties'}
                          </Text>
                          <TouchableOpacity onPress={() => {
                            setSelectedClient(null);
                            setPreferredInventoryIds([]);
                            applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, null, []);
                          }}>
                            <Ionicons name="close-circle" size={16} color="#3B82F6" />
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Phone and Budget in same row */}
                  <View style={styles.filterRow}>
                    <View style={styles.filterHalf}>
                      <Text style={styles.filterLabel}>{'Phone:'}</Text>
                      <View style={styles.compactInputContainer}>
                        <Ionicons name="call-outline" size={16} color="#6B7280" />
                        <TextInput
                          style={styles.compactInput}
                          placeholder="Search phone..."
                          placeholderTextColor="#9CA3AF"
                          keyboardType="phone-pad"
                          value={phoneFilter}
                          onChangeText={setPhoneFilter}
                          onBlur={handleApplyFilters}
                        />
                        {phoneFilter.length > 0 && (
                          <TouchableOpacity onPress={() => {
                            setPhoneFilter('');
    setLeadIdFilter('');
                            handleApplyFilters();
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                    <View style={styles.filterHalf}>
                      <Text style={styles.filterLabel}>{'Budget (±10%):'}</Text>
                      <View style={styles.compactInputContainer}>
                        <Ionicons name="cash-outline" size={16} color="#6B7280" />
                        <TextInput
                          style={styles.compactInput}
                          placeholder="e.g. 5000000"
                          placeholderTextColor="#9CA3AF"
                          keyboardType="numeric"
                          value={budgetSearch}
                          onChangeText={setBudgetSearch}
                          onBlur={handleApplyFilters}
                        />
                        {budgetSearch.length > 0 && (
                          <TouchableOpacity onPress={() => {
                            setBudgetSearch('');
                            handleApplyFilters();
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>

                  {/* Address Filter */}
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>{'Address:'}</Text>
                    <View style={styles.addressInputContainer}>
                      <Ionicons name="location-outline" size={18} color="#6B7280" style={{ marginRight: 8 }} />
                      <TextInput
                        style={styles.addressInput}
                        placeholder="Search by address..."
                        placeholderTextColor="#9CA3AF"
                        value={addressFilter}
                        onChangeText={(text) => {
                          setAddressFilter(text);
                        }}
                        onBlur={handleApplyFilters}
                      />
                      {addressFilter.length > 0 && (
                        <TouchableOpacity onPress={() => {
                          setAddressFilter('');
                          handleApplyFilters();
                        }}>
                          <Ionicons name="close-circle" size={18} color="#9CA3AF" />
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  {/* Location Selector with Inline Search */}
                  <View style={[styles.filterSection, { zIndex: 500 }]}>
                    <Text style={styles.filterLabel}>{'Location:'}</Text>
                    <View style={styles.locationSearchContainer}>
                      <Ionicons name="location-outline" size={18} color="#6B7280" />
                      <TextInput
                        style={styles.locationSearchInput}
                        placeholder="Type to search locations..."
                        placeholderTextColor="#9CA3AF"
                        value={locationSearch}
                        onChangeText={setLocationSearch}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      {locationSearch.length > 0 && (
                        <TouchableOpacity onPress={() => setLocationSearch('')}>
                          <Ionicons name="close-circle" size={18} color="#9CA3AF" />
                        </TouchableOpacity>
                      )}
                    </View>
                    
                    {/* Inline filtered locations dropdown */}
                    {locationSearch.length > 0 && filteredLocations.length > 0 && (
                      <View style={styles.locationDropdown}>
                        <ScrollView style={styles.locationDropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                          {filteredLocations.slice(0, 8).map((loc) => (
                            <TouchableOpacity
                              key={loc}
                              style={[
                                styles.locationDropdownItem,
                                selectedLocations.includes(loc) && styles.locationDropdownItemSelected
                              ]}
                              onPress={() => {
                                // Calculate new locations first, then apply filters with the new state directly
                                const newLocations = selectedLocations.includes(loc)
                                  ? selectedLocations.filter(l => l !== loc)
                                  : [...selectedLocations, loc];
                                setSelectedLocations(newLocations);
                                setLocationSearch('');
                                // Apply filters directly with the updated locations
                                applyFilters(leads, searchQuery, newLocations, selectedFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                              }}
                            >
                              <Text style={styles.locationDropdownText}>{loc}</Text>
                              {selectedLocations.includes(loc) && (
                                <Ionicons name="checkmark-circle" size={18} color="#3B82F6" />
                              )}
                            </TouchableOpacity>
                          ))}
                          {filteredLocations.length > 8 && (
                            <TouchableOpacity 
                              style={styles.locationDropdownMore}
                              onPress={() => setShowLocationPicker(true)}
                            >
                              <Text style={styles.locationDropdownMoreText}>
                                {`+${filteredLocations.length - 8} more - tap to see all`}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </ScrollView>
                      </View>
                    )}
                    
                    {/* Selected locations tags */}
                    {selectedLocations.length > 0 && (
                      <View style={styles.selectedTags}>
                        {selectedLocations.map(loc => (
                          <TouchableOpacity
                            key={loc}
                            style={styles.selectedTag}
                            onPress={() => {
                              toggleLocation(loc);
                              handleApplyFilters();
                            }}
                          >
                            <Text style={styles.selectedTagText}>{loc}</Text>
                            <Ionicons name="close" size={14} color="#6B7280" />
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </View>

                  {/* Floor Selector with Inline Dropdown */}
                  <View style={[styles.filterSection, { zIndex: 400 }]}>
                    <Text style={styles.filterLabel}>Floor:</Text>
                    <View style={styles.multiSelectContainer}>
                      <TouchableOpacity 
                        style={styles.compactInputContainer}
                        onPress={() => {
                          setShowFloorDropdown(!showFloorDropdown);
                          setShowStatusDropdown(false);
                          setShowFacingDropdown(false);
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="layers-outline" size={16} color="#6B7280" />
                        <Text style={[styles.compactInputText, selectedFloors.length === 0 && styles.placeholderText]} numberOfLines={1}>
                          {selectedFloors.length > 0 ? selectedFloors.join(', ') : 'Select floors...'}
                        </Text>
                        {selectedFloors.length > 0 && (
                          <TouchableOpacity onPress={(e) => {
                            e.stopPropagation();
                            setSelectedFloors([]);
                            applyFilters(leads, searchQuery, selectedLocations, [], selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                        <Ionicons name={showFloorDropdown ? "chevron-up" : "chevron-down"} size={18} color="#6B7280" />
                      </TouchableOpacity>
                      {/* Floor dropdown */}
                      {showFloorDropdown && (
                        <View style={styles.multiSelectDropdown}>
                          <ScrollView style={styles.multiSelectDropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                            {(floorSearch.length > 0 ? filteredFloors : FLOOR_OPTIONS).map((floor) => (
                              <TouchableOpacity
                                key={floor}
                                style={[
                                  styles.multiSelectDropdownItem,
                                  selectedFloors.includes(floor) && styles.multiSelectDropdownItemSelected
                                ]}
                                onPress={() => {
                                  const newFloors = selectedFloors.includes(floor)
                                    ? selectedFloors.filter(f => f !== floor)
                                    : [...selectedFloors, floor];
                                  setSelectedFloors(newFloors);
                                  setFloorSearch('');
                                  setShowFloorDropdown(false);
                                  applyFilters(leads, searchQuery, selectedLocations, newFloors, selectedStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                                }}
                              >
                                <Text style={styles.multiSelectDropdownText}>{floor}</Text>
                                {selectedFloors.includes(floor) && (
                                  <Ionicons name="checkmark-circle" size={18} color="#3B82F6" />
                                )}
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Type Filter */}
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>Property Type:</Text>
                    <View style={styles.filterOptions}>
                      {TYPE_OPTIONS.map((t) => (
                        <TouchableOpacity
                          key={t.value}
                          style={[
                            styles.filterChip,
                            typeFilter === t.value && styles.filterChipActive,
                          ]}
                          onPress={() => {
                            const nextType = typeFilter === t.value ? '' : t.value;
                            setTypeFilter(nextType);
                            setSelectedStatTile('total');
                            applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, selectedFacings, nextType, areaMin, areaMax, budgetMin, budgetMax, addressFilter, 'total');
                          }}
                        >
                          <Text style={[
                            styles.filterChipText,
                            typeFilter === t.value && styles.filterChipTextActive
                          ]}>{t.label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {/* Status Selector with Inline Dropdown */}
                  <View style={[styles.filterSection, { zIndex: 300 }]}>
                    <Text style={styles.filterLabel}>Status:</Text>
                    <View style={styles.multiSelectContainer}>
                      <TouchableOpacity 
                        style={styles.compactInputContainer}
                        onPress={() => {
                          setShowStatusDropdown(!showStatusDropdown);
                          setShowFloorDropdown(false);
                          setShowFacingDropdown(false);
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="flag-outline" size={16} color="#6B7280" />
                        <Text style={[styles.compactInputText, selectedStatuses.length === 0 && styles.placeholderText]} numberOfLines={1}>
                          {selectedStatuses.length > 0 ? selectedStatuses.join(', ') : 'Select status...'}
                        </Text>
                        {selectedStatuses.length > 0 && (
                          <TouchableOpacity onPress={(e) => {
                            e.stopPropagation();
                            setSelectedStatuses([]);
                            applyFilters(leads, searchQuery, selectedLocations, selectedFloors, [], selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                        <Ionicons name={showStatusDropdown ? "chevron-up" : "chevron-down"} size={18} color="#6B7280" />
                      </TouchableOpacity>
                      {/* Status dropdown */}
                      {showStatusDropdown && (
                        <View style={styles.multiSelectDropdown}>
                          <ScrollView style={styles.multiSelectDropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                            {(statusSearch.length > 0 ? filteredStatuses : STATUS_OPTIONS).map((status) => (
                              <TouchableOpacity
                                key={status}
                                style={[
                                  styles.multiSelectDropdownItem,
                                  selectedStatuses.includes(status) && styles.multiSelectDropdownItemSelected
                                ]}
                                onPress={() => {
                                  const newStatuses = selectedStatuses.includes(status)
                                    ? selectedStatuses.filter(s => s !== status)
                                    : [...selectedStatuses, status];
                                  setSelectedStatuses(newStatuses);
                                  setStatusSearch('');
                                  setShowStatusDropdown(false);
                                  applyFilters(leads, searchQuery, selectedLocations, selectedFloors, newStatuses, selectedFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                                }}
                              >
                                <Text style={styles.multiSelectDropdownText}>{status}</Text>
                                {selectedStatuses.includes(status) && (
                                  <Ionicons name="checkmark-circle" size={18} color="#3B82F6" />
                                )}
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Facing Selector with Inline Dropdown */}
                  <View style={[styles.filterSection, { zIndex: 200 }]}>
                    <Text style={styles.filterLabel}>Facing:</Text>
                    <View style={styles.multiSelectContainer}>
                      <TouchableOpacity 
                        style={styles.compactInputContainer}
                        onPress={() => {
                          setShowFacingDropdown(!showFacingDropdown);
                          setShowFloorDropdown(false);
                          setShowStatusDropdown(false);
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="compass-outline" size={16} color="#6B7280" />
                        <Text style={[styles.compactInputText, selectedFacings.length === 0 && styles.placeholderText]} numberOfLines={1}>
                          {selectedFacings.length > 0 ? selectedFacings.join(', ') : 'Select facing...'}
                        </Text>
                        {selectedFacings.length > 0 && (
                          <TouchableOpacity onPress={(e) => {
                            e.stopPropagation();
                            setSelectedFacings([]);
                            applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, [], typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                          }}>
                            <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        )}
                        <Ionicons name={showFacingDropdown ? "chevron-up" : "chevron-down"} size={18} color="#6B7280" />
                      </TouchableOpacity>
                      {/* Facing dropdown */}
                      {showFacingDropdown && (
                        <View style={styles.multiSelectDropdown}>
                          <ScrollView style={styles.multiSelectDropdownScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                            {(facingSearch.length > 0 ? filteredFacings : FACING_OPTIONS).map((facing) => (
                              <TouchableOpacity
                                key={facing}
                                style={[
                                  styles.multiSelectDropdownItem,
                                  selectedFacings.includes(facing) && styles.multiSelectDropdownItemSelected
                                ]}
                                onPress={() => {
                                  const newFacings = selectedFacings.includes(facing)
                                    ? selectedFacings.filter(f => f !== facing)
                                    : [...selectedFacings, facing];
                                  setSelectedFacings(newFacings);
                                  setFacingSearch('');
                                  setShowFacingDropdown(false);
                                  applyFilters(leads, searchQuery, selectedLocations, selectedFloors, selectedStatuses, newFacings, typeFilter, areaMin, areaMax, budgetMin, budgetMax, addressFilter, selectedStatTile, phoneFilter, budgetSearch, selectedClient, preferredInventoryIds);
                                }}
                              >
                                <Text style={styles.multiSelectDropdownText}>{facing}</Text>
                                {selectedFacings.includes(facing) && (
                                  <Ionicons name="checkmark-circle" size={18} color="#3B82F6" />
                                )}
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Area Range */}
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>Area (Sq Yds):</Text>
                    <View style={styles.rangeRow}>
                      <TextInput
                        style={styles.rangeInput}
                        placeholder="Min"
                        placeholderTextColor="#9CA3AF"
                        value={areaMin}
                        onChangeText={(text) => {
                          setAreaMin(text);
                        }}
                        onBlur={handleApplyFilters}
                        keyboardType="numeric"
                      />
                      <Text style={styles.rangeSeparator}>-</Text>
                      <TextInput
                        style={styles.rangeInput}
                        placeholder="Max"
                        placeholderTextColor="#9CA3AF"
                        value={areaMax}
                        onChangeText={(text) => {
                          setAreaMax(text);
                        }}
                        onBlur={handleApplyFilters}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>

                  {/* Budget Range */}
                  <View style={styles.filterSection}>
                    <Text style={styles.filterLabel}>Budget (CR):</Text>
                    <View style={styles.rangeRow}>
                      <TextInput
                        style={styles.rangeInput}
                        placeholder="Min"
                        placeholderTextColor="#9CA3AF"
                        value={budgetMin}
                        onChangeText={(text) => {
                          setBudgetMin(text);
                        }}
                        onBlur={handleApplyFilters}
                        keyboardType="numeric"
                      />
                      <Text style={styles.rangeSeparator}>-</Text>
                      <TextInput
                        style={styles.rangeInput}
                        placeholder="Max"
                        placeholderTextColor="#9CA3AF"
                        value={budgetMax}
                        onChangeText={(text) => {
                          setBudgetMax(text);
                        }}
                        onBlur={handleApplyFilters}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>
                  
                  {hasActiveFilters() && (
                    <TouchableOpacity style={styles.clearFiltersBtn} onPress={clearAllFilters}>
                      <Ionicons name="refresh" size={16} color="#EF4444" />
                      <Text style={styles.clearFiltersText}>Clear All Filters</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </>
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              {loadingLeads ? (
                <>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={styles.emptyText}>Loading cached inventory…</Text>
                </>
              ) : (
                <>
                  <Ionicons name={loadError ? 'cloud-offline-outline' : 'home-outline'} size={64} color="#D1D5DB" />
                  <Text style={styles.emptyText}>{loadError ? 'Inventory could not be loaded' : 'No inventory found'}</Text>
                  <Text style={styles.emptySubtext}>
                    {loadError || (hasActiveFilters() ? 'Try adjusting your filters' : 'No inventory records were returned by the API')}
                  </Text>
                  {loadError ? (
                    <TouchableOpacity style={styles.emptyRetryButton} onPress={() => void loadLeadsRef.current(true)}>
                      <Text style={styles.emptyRetryText}>Retry live data</Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </View>
          }
          showsVerticalScrollIndicator={false}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={10}
        />
      </View>

      {/* Location Picker Modal */}
      {renderPickerModal(
        showLocationPicker,
        () => { setShowLocationPicker(false); setLocationSearch(''); },
        'Select Locations',
        filteredLocations,
        selectedLocations,
        toggleLocation,
        locationSearch,
        setLocationSearch
      )}

      {/* Floor Picker Modal */}
      {renderPickerModal(
        showFloorPicker,
        () => { setShowFloorPicker(false); setFloorSearch(''); },
        'Select Floors',
        filteredFloors,
        selectedFloors,
        toggleFloor,
        floorSearch,
        setFloorSearch
      )}

      {/* Status Picker Modal */}
      {renderPickerModal(
        showStatusPicker,
        () => { setShowStatusPicker(false); setStatusSearch(''); },
        'Select Statuses',
        filteredStatuses,
        selectedStatuses,
        toggleStatus,
        statusSearch,
        setStatusSearch
      )}

      {/* Facing Picker Modal */}
      {renderPickerModal(
        showFacingPicker,
        () => { setShowFacingPicker(false); setFacingSearch(''); },
        'Select Facings',
        filteredFacings,
        selectedFacings,
        toggleFacing,
        facingSearch,
        setFacingSearch
      )}

      <Modal visible={!!shareMenuLead} animationType="fade" transparent onRequestClose={() => setShareMenuLead(null)}>
        <TouchableOpacity
          style={styles.shareMenuOverlay}
          activeOpacity={1}
          onPress={() => setShareMenuLead(null)}
        >
          <View style={styles.shareMenuCard}>
            <View style={styles.shareMenuHeader}>
              <Text style={styles.shareMenuTitle}>Share</Text>
              <TouchableOpacity onPress={() => setShareMenuLead(null)}>
                <Ionicons name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={styles.shareMenuItem}
              onPress={() => {
                const leadToShare = shareMenuLead;
                setShareMenuLead(null);
                if (leadToShare) handleSharePropertyInfo(leadToShare);
              }}
            >
              <Ionicons name="document-text-outline" size={20} color="#2563EB" />
              <Text style={styles.shareMenuItemText}>Share Property Details</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.shareMenuItem}
              onPress={() => {
                const leadToCopy = shareMenuLead;
                setShareMenuLead(null);
                if (leadToCopy) void handleCopyPropertyInfo(leadToCopy);
              }}
            >
              <Ionicons name="copy-outline" size={20} color="#6D28D9" />
              <Text style={styles.shareMenuItemText}>Copy Details</Text>
            </TouchableOpacity>
            {!!shareMenuLead?.Property_locationUrl?.trim() && canViewLeadContacts(shareMenuLead, user?.id) && (
              <TouchableOpacity
                style={styles.shareMenuItem}
                accessibilityRole="button"
                accessibilityLabel="Share location via WhatsApp"
                onPress={() => {
                  const leadToShare = shareMenuLead;
                  setShareMenuLead(null);
                  if (leadToShare) void handleShareLocation(leadToShare);
                }}
              >
                <Ionicons name="location-outline" size={20} color="#15803D" />
                <Text style={styles.shareMenuItemText}>Share location</Text>
              </TouchableOpacity>
            )}
            {shareMenuLead && (inventoryFileCounts[shareMenuLead.id]?.images || 0) > 0 && (
              <TouchableOpacity
                style={styles.shareMenuItem}
                onPress={() => {
                  const leadToShare = shareMenuLead;
                  setShareMenuLead(null);
                  if (leadToShare) handleShareImages(leadToShare);
                }}
              >
                <Ionicons name="images-outline" size={20} color="#15803D" />
                <Text style={styles.shareMenuItemText}>Images</Text>
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* FAB - Add Button */}
      {canAddInventory && (
        <TouchableOpacity
          style={styles.fab}
          onPress={() => router.push((isColdCalling
            ? '/leads/add?type=cold-calling&source=Cold_Calling'
            : '/leads/add?type=inventory') as any)}
        >
          <Ionicons name="add" size={28} color="#FFFFFF" />
        </TouchableOpacity>
      )}

      {updatingInventoryId !== null && <InventoryUpdateModal key={updatingInventoryId} leadId={updatingInventoryId} onClose={() => setUpdatingInventoryId(null)} onSaved={() => void loadLeadsRef.current(true)} />}

      <MatchingLeadsModal
        visible={!!matchingLead}
        lead={matchingLead}
        mode="clients"
        onClose={() => setMatchingLead(null)}
        onSaved={loadLeads}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.primary,
  },
  headerSafeArea: {
    backgroundColor: colors.primary,
  },
  blueHeader: {
    backgroundColor: colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.white,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  contentArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  statsBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: radii.md,
    marginHorizontal: 4,
  },
  statItemActive: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  statNumber: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  statNumberActive: {
    color: colors.primary,
  },
  statLabel: {
    fontSize: 11,
    color: colors.inkMuted,
    marginTop: 2,
  },
  statLabelActive: {
    color: colors.primary,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceRaised,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 16,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    height: 48,
  },
  searchInput: {
    flex: 1,
    height: 48,
    marginLeft: 12,
    fontSize: 16,
    color: colors.ink,
  },
  filterScrollContainer: {
    maxHeight: 400,
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  filterScrollContent: {
    padding: 16,
  },
  filterContainer: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  filterHalf: {
    flex: 1,
  },
  compactInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 6,
  },
  compactInput: {
    flex: 1,
    fontSize: 14,
    color: '#1F2937',
    padding: 0,
  },
  compactInputText: {
    flex: 1,
    fontSize: 14,
    color: '#1F2937',
  },
  filterSection: {
    marginBottom: 12,
  },
  filterLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  filterOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
  },
  filterChipActive: {
    backgroundColor: '#3B82F6',
  },
  filterChipText: {
    fontSize: 14,
    color: '#374151',
    fontWeight: '500',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  selectorButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    padding: 12,
    minHeight: 48,
  },
  selectorText: {
    fontSize: 15,
    color: '#1F2937',
  },
  placeholderText: {
    color: '#9CA3AF',
  },
  locationSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  locationSearchInput: {
    flex: 1,
    fontSize: 15,
    color: '#1F2937',
    padding: 0,
  },
  locationPickerBtn: {
    padding: 4,
  },
  locationDropdown: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    marginTop: 4,
    maxHeight: 220,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  locationDropdownScroll: {
    maxHeight: 220,
  },
  locationDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  locationDropdownItemSelected: {
    backgroundColor: '#EFF6FF',
  },
  locationDropdownText: {
    fontSize: 15,
    color: '#1F2937',
  },
  locationDropdownMore: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#F9FAFB',
  },
  locationDropdownMoreText: {
    fontSize: 13,
    color: '#3B82F6',
    textAlign: 'center',
  },
  selectedTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 8,
    gap: 8,
  },
  selectedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  selectedTagText: {
    fontSize: 13,
    color: '#3B82F6',
    marginRight: 4,
  },
  rangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rangeInput: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    padding: 12,
    fontSize: 15,
    color: '#1F2937',
    minWidth: 0,
  },
  rangeSeparator: {
    fontSize: 16,
    color: '#6B7280',
  },
  clearFiltersBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    marginTop: 8,
  },
  clearFiltersText: {
    fontSize: 14,
    color: '#EF4444',
    fontWeight: '500',
    marginLeft: 6,
  },
  listContent: {
    padding: 16,
    paddingBottom: 100,
  },
  leadCard: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.lg,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
    overflow: 'hidden',
  },
  agingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  agingBadge: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    gap: 4,
  },
  agingText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  tempBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    gap: 4,
    marginLeft: 'auto',
  },
  tempDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tempText: {
    fontSize: 12,
    fontWeight: '600',
  },
  leadContent: {
    padding: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  nameSection: {
    flex: 1,
    marginRight: 12,
  },
  leadName: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 2,
  },
  createdByText: {
    fontSize: 12,
    color: colors.inkSubtle,
  },
  dateMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 10,
    marginBottom: 10,
  },
  dateMetaItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dateMetaText: {
    flex: 1,
    fontSize: 11,
    color: colors.inkMuted,
  },
  typeBadgeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  typeBadge: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  typeBadgeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  hotDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EF4444',
    marginLeft: 6,
  },
  contactDetails: { width: '100%', gap: 2 },
  addressRow: { flexDirection: 'row', alignItems: 'center', minHeight: 36, gap: 2 },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  phoneLink: { flexDirection: 'row', alignItems: 'center', minHeight: 48, flexShrink: 1, gap: 8 },
  phoneText: { fontSize: 14, lineHeight: 20, color: colors.inkMuted, flexShrink: 1 },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  infoText: {
    fontSize: 14,
    color: colors.inkMuted,
    marginLeft: 8,
    flex: 1,
  },
  linkText: {
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  locationLink: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  whatsappButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    flexShrink: 0,
  },
  mapIconButton: {
    marginLeft: 10,
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 8,
    marginBottom: 8,
    gap: 8,
  },
  tag: {
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tagText: {
    fontSize: 12,
    color: colors.ink,
    fontWeight: '500',
  },
  whatsappSentTag: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  whatsappPendingTag: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  whatsappSentText: {
    color: '#047857',
  },
  whatsappPendingText: {
    color: '#92400E',
  },
  statusTag: {
    backgroundColor: colors.accentSoft,
    borderColor: '#BFE6CF',
  },
  statusTagText: {
    color: colors.accent,
  },
  amenitiesText: {
    flexShrink: 1,
    fontSize: 12,
    color: '#059669',
    marginLeft: 6,
    fontWeight: '500',
  },
  budgetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  budgetText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#10B981',
    marginLeft: 8,
  },
  floorTag: {
    backgroundColor: '#EEF2FF',
    flexDirection: 'row',
    alignItems: 'center',
  },
  facingTag: {
    backgroundColor: '#ECFEFF',
    flexDirection: 'row',
    alignItems: 'center',
  },
  amenitiesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  selectionCheckbox: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center', marginLeft: -6, marginRight: 4 },
  restrictedActions: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  actionsRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  requestAccessButton: {
    minHeight: 42,
    marginHorizontal: 14,
    marginVertical: 10,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  requestAccessText: { color: '#2563EB', fontSize: 13, fontWeight: '700' },
  actionButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 2,
  },
  actionButtonDisabled: {
    opacity: 0.65,
  },
  actionDivider: {
    width: 1,
    backgroundColor: '#F3F4F6',
  },
  actionText: {
    fontSize: 9,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#6B7280',
    marginTop: 16,
  },
  emptySubtext: {
    fontSize: 14,
    color: '#9CA3AF',
    marginTop: 8,
    textAlign: 'center',
  },
  emptyRetryButton: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: colors.primary,
  },
  emptyRetryText: { color: colors.white, fontSize: 13, fontWeight: '700' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  pickerModal: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
  },
  modalSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    marginHorizontal: 16,
    marginVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    height: 44,
  },
  modalSearchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: '#1F2937',
  },
  searchResultCount: {
    fontSize: 13,
    color: '#6B7280',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  emptySearchResult: {
    padding: 32,
    alignItems: 'center',
  },
  emptySearchText: {
    fontSize: 15,
    color: '#9CA3AF',
  },
  modalList: {
    flex: 1,
    maxHeight: 350,
  },
  modalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  modalItemSelected: {
    backgroundColor: '#EFF6FF',
  },
  modalItemText: {
    fontSize: 16,
    color: '#1F2937',
  },
  modalDoneBtn: {
    backgroundColor: '#3B82F6',
    margin: 16,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalDoneBtnText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  shareMenuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  shareMenuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
    ...shadows.card,
  },
  shareMenuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  shareMenuTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  shareMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  shareMenuItemText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
    marginLeft: 12,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 90,
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    ...shadows.floating,
  },
  resultCountContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#EFF6FF',
    marginHorizontal: 16,
    marginTop: 8,
    borderRadius: 8,
  },
  resultCountText: {
    fontSize: 14,
    color: '#1E40AF',
    fontWeight: '500',
  },
  resultClearFiltersBtn: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: '#3B82F6',
    borderRadius: 4,
  },
  resultClearFiltersText: {
    fontSize: 12,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  addressInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#fff',
  },
  addressInput: {
    flex: 1,
    fontSize: 14,
    color: '#1F2937',
    paddingVertical: 0,
  },
  fileUploadRow: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingTop: 8,
  },
  // Client dropdown styles
  clientDropdownContainer: {
    position: 'relative',
  },
  clientDropdown: {
    position: 'absolute',
    top: 44,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    zIndex: 1000,
  },
  clientDropdownScroll: {
    maxHeight: 200,
  },
  clientDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  clientDropdownItemContent: {
    flex: 1,
  },
  clientDropdownName: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1F2937',
  },
  clientDropdownDetails: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  selectedClientTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    marginTop: 8,
    alignSelf: 'flex-start',
    gap: 6,
  },
  selectedClientText: {
    fontSize: 13,
    color: '#3B82F6',
    fontWeight: '500',
  },
  // Multi-select dropdown styles
  multiSelectContainer: {
    position: 'relative',
    zIndex: 100,
  },
  multiSelectDropdown: {
    position: 'absolute',
    top: 44,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 5,
    zIndex: 1000,
  },
  multiSelectDropdownScroll: {
    maxHeight: 180,
  },
  multiSelectDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  multiSelectDropdownItemSelected: {
    backgroundColor: '#EFF6FF',
  },
  multiSelectDropdownText: {
    fontSize: 14,
    color: '#1F2937',
  },
});
