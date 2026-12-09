import { formatInventoryCopy } from '../../utils/inventory';
import InventorySourceBadge, { isAgentInventory } from '../../components/InventorySourceBadge';
import SavedMapAddress from '../../components/SavedMapAddress';
import GoogleMapsIcon from '../../components/GoogleMapsIcon';
import { loadInventoryEditPricing } from '../../utils/inventoryEditPricing';
import { canViewLeadContacts } from '../../utils/contactAccess';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Linking,
  Alert,
  ActivityIndicator,
  TextInput,
  Modal,
  Image,
  Platform,
  KeyboardAvoidingView,
  InteractionManager,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { offlineApi } from '../../services/offlineApi';
import { api } from '../../services/api';
import { cacheService } from '../../services/cacheService';
import { syncService } from '../../services/syncService';
import { useOffline } from '../../contexts/OfflineContext';
import { useAuth } from '../../contexts/AuthContext';
import { canViewSensitiveData, maskPhone } from '../../constants/leadOptions';
import MatchingLeadsModal, { openWhatsApp, makeCall, composeMultipleInventoriesMessage } from '../../components/MatchingLeadsModal';
import LeadCollaborationPanel from '../../components/LeadCollaborationPanel';

// Import shared components and helpers
import {
  safeStr,
  safeNum,
  formatUnit,
  DetailRow,
  FloorPricingGrid,
  PlotSpecifications,
  CircleValues,
} from '../../components/details/LeadDetailSections';

// GoDaddy API Configuration
const GODADDY_BASE_URL = 'https://sagarhomelms.com';
const GODADDY_API_KEY = 'SagarHome_Upload_2024_Secret';

// Channel and Outcome options
const CHANNELS = ['Call', 'WhatsApp', 'SMS', 'Email', 'Visit'];
const OUTCOMES = ['Connected', 'No Answer', 'Call Back', 'Left VM', 'Rescheduled', 'Not Interested', 'Deal Won', 'Deal Lost', 'Other'];


const formatDateForInput = (date: Date) => date.toISOString().split('T')[0];
const parseInputDate = (dateValue: string) => {
  if (!dateValue) return new Date();
  const parsed = new Date(`${dateValue}T09:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const formatLeadDate = (value?: string | null) => {
  if (!value) return 'Not available';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

export default function LeadDetailScreen() {
  const { id } = useLocalSearchParams();
  const [lead, setLead] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { isOnline } = useOffline();
  const { user } = useAuth();
  
  // Followup/Conversation state
  const [followups, setFollowups] = useState<any[]>([]);
  const [activityItems, setActivityItems] = useState<any[]>([]);
  const [showLogModal, setShowLogModal] = useState(false);
  const [logChannel, setLogChannel] = useState('Call');
  const [logOutcome, setLogOutcome] = useState('Connected');
  const [logNotes, setLogNotes] = useState('');
  const [logDate, setLogDate] = useState(new Date().toISOString().split('T')[0]);
  const [nextReminderDate, setNextReminderDate] = useState('');
  const [savingLog, setSavingLog] = useState(false);
  const [showLogDatePicker, setShowLogDatePicker] = useState(false);
  const [showNextDatePicker, setShowNextDatePicker] = useState(false);
  
  // File upload state
  const [images, setImages] = useState<any[]>([]);
  const [floorplans, setFloorplans] = useState<any[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [showMatchingModal, setShowMatchingModal] = useState(false);
  
  // Selected matched properties state (for sharing)
  const [selectedMatchedIds, setSelectedMatchedIds] = useState<number[]>([]);
  const [sharingMatched, setSharingMatched] = useState(false);
  const [requestingAccess, setRequestingAccess] = useState(false);

  const leadRequest = useRef(0);

  // Refresh data when screen comes into focus (e.g., returning from edit)
  useFocusEffect(
    useCallback(() => {
      void loadLead();
      const secondaryLoad = InteractionManager.runAfterInteractions(() => {
        void Promise.allSettled([
          loadFollowups(),
          loadActivity(),
          loadFiles(),
        ]);
      });
      return () => { leadRequest.current += 1; secondaryLoad.cancel(); };
    }, [id])
  );

  const loadLead = async () => {
    const request = ++leadRequest.current;
    const leadId = String(Array.isArray(id) ? id[0] : id);
    let localLead: any = null;
    let liveLead: any = null;

    try {
      setError(null);

      // Start the live request immediately, but do not make first paint wait
      // for it when the lead is already available on this device.
      const networkResultPromise = isOnline
        ? api.getLead(leadId, { forceNetwork: true, onBackgroundRefresh: data => {
            if (request !== leadRequest.current) return;
            liveLead = data;
            setLead(data);
            setLoading(false);
          } })
            .then((data) => {
              if (request === leadRequest.current) {
                liveLead = data;
                setLead(data);
                setLoading(false);
              }
              return { data, error: null };
            })
            .catch((networkError) => ({ data: null, error: networkError }))
        : Promise.resolve({ data: null, error: null });

      localLead = await cacheService.getLead(leadId);
      if (request !== leadRequest.current) return;
      if (localLead && !liveLead) {
        setLead(localLead);
        setLoading(false);
      }
      if (!localLead && !liveLead) {
        // SQLite may be busy persisting a sync. Let any available list snapshot
        // paint the screen immediately instead of waiting behind that write.
        const showCachedLead = (data: any) => {
          if (request !== leadRequest.current || !data || localLead || liveLead) return;
          localLead = data;
          setLead(data);
          setLoading(false);
        };
        await Promise.allSettled([
          syncService.getLead(Number(leadId)).then(showCachedLead),
          cacheService.getClientLeads().then(items => showCachedLead(
            items?.find((item: any) => String(item.id) === leadId))),
          cacheService.getInventoryLeads().then(items => showCachedLead(
            items?.find((item: any) => String(item.id) === leadId))),
        ]);
      }

      const networkResult = await networkResultPromise;
      if (request !== leadRequest.current) return;
      if (networkResult.data) {
        setLead(networkResult.data);
        setError(null);
        return;
      }

      if (!localLead) {
        throw networkResult.error || new Error('No cached data available. Please connect to the internet.');
      }
    } catch (err: any) {
      if (request !== leadRequest.current) return;
      console.error('Failed to load lead:', err);
      const errorMessage = err?.message || 'Failed to load lead details';
      if (!localLead) setError(errorMessage);
      // Don't show alert for "no cached data" errors - the error UI will handle it
      if (!localLead && !errorMessage.includes('No cached data')) {
        Alert.alert('Error', errorMessage);
      }
    } finally {
      if (request === leadRequest.current) setLoading(false);
    }
  };

  const loadFollowups = async () => {
    try {
      const data = await offlineApi.getLeadFollowups(String(id));
      setFollowups(data || []);
    } catch (err) {
      console.error('Failed to load followups:', err);
    }
  };

  const loadActivity = async () => {
    try {
      const data = await api.getLeadActivity(String(id));
      setActivityItems(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load activity timeline:', err);
      setActivityItems([]);
    }
  };

  // File management functions
  const loadFiles = async () => {
    setLoadingFiles(true);
    try {
      const response = await fetch(
        `${GODADDY_BASE_URL}/mobile_get_files.php?lead_id=${id}&api_key=${GODADDY_API_KEY}`
      );
      const data = await response.json();
      if (data.success) {
        setImages(data.data.images || []);
        setFloorplans(data.data.floorplans || []);
      }
    } catch (err) {
      console.error('Failed to load files:', err);
    } finally {
      setLoadingFiles(false);
    }
  };

  const uploadFile = async (uri: string, filename: string, type: 'image' | 'floorplan') => {
    const formData = new FormData();
    formData.append('file', {
      uri: Platform.OS === 'ios' ? uri.replace('file://', '') : uri,
      type: type === 'floorplan' ? 'application/pdf' : 'image/jpeg',
      name: filename,
    } as any);
    formData.append('lead_id', String(id));
    formData.append('type', type);
    formData.append('api_key', GODADDY_API_KEY);

    const response = await fetch(`${GODADDY_BASE_URL}/mobile_upload.php`, {
      method: 'POST',
      body: formData,
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    
    const data = await response.json();
    if (!data.success) {
      throw new Error(data.message || 'Upload failed');
    }
    return data;
  };

  const handlePickImage = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Please allow access to your photo library');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setUploadingImage(true);
        try {
          const asset = result.assets[0];
          const filename = asset.fileName || `image_${Date.now()}.jpg`;
          await uploadFile(asset.uri, filename, 'image');
          Alert.alert('Success', 'Image uploaded successfully');
          loadFiles();
        } catch (err: any) {
          Alert.alert('Upload Failed', err.message || 'Failed to upload image');
        } finally {
          setUploadingImage(false);
        }
      }
    } catch (err) {
      console.error('Image picker error:', err);
      Alert.alert('Error', 'Failed to pick image');
    }
  };

  const handleTakePhoto = async () => {
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Please allow access to your camera');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setUploadingImage(true);
        try {
          const asset = result.assets[0];
          const filename = `photo_${Date.now()}.jpg`;
          await uploadFile(asset.uri, filename, 'image');
          Alert.alert('Success', 'Photo uploaded successfully');
          loadFiles();
        } catch (err: any) {
          Alert.alert('Upload Failed', err.message || 'Failed to upload photo');
        } finally {
          setUploadingImage(false);
        }
      }
    } catch (err) {
      console.error('Camera error:', err);
      Alert.alert('Error', 'Failed to take photo');
    }
  };

  const handlePickPdf = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets[0]) {
        setUploadingPdf(true);
        try {
          const asset = result.assets[0];
          await uploadFile(asset.uri, asset.name, 'floorplan');
          Alert.alert('Success', 'PDF uploaded successfully');
          loadFiles();
        } catch (err: any) {
          Alert.alert('Upload Failed', err.message || 'Failed to upload PDF');
        } finally {
          setUploadingPdf(false);
        }
      }
    } catch (err) {
      console.error('Document picker error:', err);
      Alert.alert('Error', 'Failed to pick document');
    }
  };

  const handleViewFile = (url: string) => {
    Linking.openURL(url);
  };

  const handleSaveLog = async () => {
    if (!logChannel || !logOutcome) {
      Alert.alert('Error', 'Please select channel and outcome');
      return;
    }
    
    if (!isOnline) {
      Alert.alert('Offline', 'Cannot save conversation while offline. Please connect to the internet.');
      return;
    }
    
    setSavingLog(true);
    try {
      await offlineApi.createFollowup(String(id), {
        channel: logChannel,
        outcome: logOutcome,
        notes: logNotes,
        followup_date: logDate,
        next_followup: nextReminderDate ? `${nextReminderDate}T09:00` : undefined,
      });
      Alert.alert('Success', 'Conversation logged successfully');
      setShowLogModal(false);
      setLogChannel('Call');
      setLogOutcome('Connected');
      setLogNotes('');
      setLogDate(new Date().toISOString().split('T')[0]);
      setNextReminderDate('');
      loadFollowups();
      loadActivity();
    } catch (err) {
      console.error('Failed to save log:', err);
      Alert.alert('Error', 'Failed to save conversation log');
    } finally {
      setSavingLog(false);
    }
  };

  const formatDateTime = (dateStr: string) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const openLogModal = (channel = 'Call', outcome = 'Connected', seedNote = '') => {
    setLogChannel(channel);
    setLogOutcome(outcome);
    setLogNotes(seedNote);
    setLogDate(formatDateForInput(new Date()));
    setShowLogModal(true);
  };

  const showContactFollowThrough = (channel: 'Call' | 'WhatsApp') => {
    Alert.alert(
      `${channel} started`,
      'Log this conversation or set the next follow-up?',
      [
        { text: 'Add Note', onPress: () => openLogModal(channel, 'Connected') },
        {
          text: 'Reminder',
          onPress: () => router.push(`/reminders/add?lead_id=${id}&lead_name=${encodeURIComponent(safeStr(lead?.name))}` as any),
        },
        { text: 'Later', style: 'cancel' },
      ]
    );
  };

  const handleCall = () => {
    if (lead?.phone) {
      Linking.openURL(`tel:${safeStr(lead.phone)}`);
      showContactFollowThrough('Call');
    }
  };

  const handleWhatsApp = async () => {
    if (lead?.phone) {
      const cleanPhone = safeStr(lead.phone).replace(/[^0-9]/g, '');
      const phoneWithCountry = cleanPhone.startsWith('91') ? cleanPhone : `91${cleanPhone}`;
      const message = `Hi ${safeStr(lead.name)}, `;
      await api.sendWhatsApp({
        phone: safeStr(lead.phone),
        message,
        lead_id: String(lead.id || id),
        status: 'opened',
        source: 'ios_lead_detail',
      }).catch((error) => console.warn('WhatsApp log failed:', error));
      Linking.openURL(`https://wa.me/${phoneWithCountry}?text=${encodeURIComponent(message)}`);
      showContactFollowThrough('WhatsApp');
      loadActivity();
    }
  };

  const handleEmail = () => {
    if (lead?.email) {
      Linking.openURL(`mailto:${safeStr(lead.email)}`);
    }
  };

  const handleOpenMap = async () => {
    const mapUrl = safeStr(lead?.Property_locationUrl);
    if (!mapUrl) return;
    try {
      await Linking.openURL(mapUrl);
    } catch (mapError) {
      console.error('Failed to open Google Maps:', mapError);
      Alert.alert('Map Unavailable', 'Unable to open this location in Google Maps.');
    }
  };

  const handleDelete = () => {
    Alert.alert(
      'Delete Lead',
      'Are you sure you want to delete this lead?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const result = await offlineApi.deleteLead(String(id));
              Alert.alert(
                result?.is_pending_sync ? 'Queued Offline' : 'Success',
                result?.is_pending_sync ? 'Delete saved on this device and will sync when internet is available.' : 'Lead deleted successfully'
              );
              router.back();
            } catch (err) {
              Alert.alert('Error', 'Failed to delete lead');
            }
          },
        },
      ]
    );
  };

  const handleEdit = () => {
    router.push(`/leads/edit/${id}` as any);
  };

  const handleCopyDetails = async () => {
    if (!lead) return;
    
    // Check if user can view sensitive data for this lead
    const userCanViewData = canViewLeadContacts(lead, user?.id);
    
    if (isInventoryLead()) {
      try {
        await Clipboard.setStringAsync(formatInventoryCopy({ ...lead, can_view_sensitive: userCanViewData }, 1, true));
        Alert.alert('Copied!', 'Inventory details copied to clipboard');
      } catch { Alert.alert('Error', 'Failed to copy details'); }
      return;
    }

    const unit = formatUnit(lead.unit).toUpperCase();
    let details = '';
    
    // Build copy text based on PHP format
    details += `${safeStr(lead.name)}\n`;
    if (lead.phone) {
      details += userCanViewData 
        ? `📞 ${safeStr(lead.phone)}\n`
        : `📞 **********\n`;
    }
    // Address & Location (inline)
    if (lead.address || lead.location) {
      details += '📍 ';
      if (userCanViewData) {
        if (lead.address) details += safeStr(lead.address);
        if (lead.address && lead.location) details += ', ';
        if (lead.location) details += safeStr(lead.location);
      } else {
        details += '**********';
      }
      details += '\n';
    }
    
    // Property details
    const propDetails = [];
    if (lead.property_type) propDetails.push(lead.property_type);
    if (lead.bhk) propDetails.push(lead.bhk);
    if (lead.floor) propDetails.push(lead.floor);
    if (lead.area_size) propDetails.push(`${lead.area_size} ${lead.area_unit || 'YD'}`);
    if (lead.property_status) propDetails.push(lead.property_status);
    if (propDetails.length > 0) {
      details += `🏠 ${propDetails.join(' | ')}\n`;
    }
    
    // Floor pricing
    if (lead.floor_pricing && lead.floor_pricing.length > 0) {
      details += '\n💰 Floor-wise Pricing:\n';
      lead.floor_pricing.forEach((fp: any) => {
        details += `   • ${fp.floor_label}: ₹${fp.floor_amount} ${unit}\n`;
      });
      details += '   (All prices are negotiable)\n';
    }
    
    // Budget for clients
    if (lead.budget_min || lead.budget_max) {
      const min = lead.budget_min || 0;
      const max = lead.budget_max || 0;
      if (min === max && min > 0) {
        details += `💵 Budget: ₹${min} ${unit}\n`;
      } else if (min > 0 && max > 0) {
        details += `💵 Budget: ₹${min} - ₹${max} ${unit}\n`;
      }
    }
    
    // Notes
    if (lead.notes) {
      details += `\n📝 Notes: ${safeStr(lead.notes)}\n`;
    }
    
    // Google Maps link - only show if user can view data
    if (lead.Property_locationUrl && userCanViewData) {
      details += `\n🗺️ Location: ${lead.Property_locationUrl}\n`;
    }
    
    try {
      await Clipboard.setStringAsync(details);
      Alert.alert('Copied!', 'Lead details copied to clipboard');
    } catch (err) {
      Alert.alert('Error', 'Failed to copy details');
    }
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#3B82F6" />
        <Text style={styles.loadingText}>{'Loading...'}</Text>
      </View>
    );
  }

  if (error || !lead) {
    const isOfflineError = error?.includes('No cached data') || error?.includes('offline');
    return (
      <View style={styles.errorContainer}>
        <Ionicons 
          name={isOfflineError ? "cloud-offline" : "alert-circle"} 
          size={48} 
          color={isOfflineError ? "#6B7280" : "#EF4444"} 
        />
        <Text style={styles.errorText}>
          {isOfflineError 
            ? 'No offline data available' 
            : (error || 'Lead not found')
          }
        </Text>
        <Text style={styles.errorSubText}>
          {isOfflineError 
            ? 'This lead hasn\'t been viewed before while online. Please connect to the internet to load it.'
            : 'There was an error loading this lead.'
          }
        </Text>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Text style={styles.backButtonText}>{'Go Back'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Older and newer server versions use slightly different names for this
  // inventory field, so accept each known variant when rendering details.
  const bedroomDimensions =
    lead.bedroom_dimensions ??
    lead.bedroom_dimension ??
    lead.bedroom_size ??
    lead.bed_room_dimensions ??
    lead.bedroomDimension;

  const getTypeLabel = (type: any): string => {
    if (!type) return 'Unknown';
    const str = safeStr(type);
    if (str.trim().toLowerCase() === 'agent') return 'Agent Inventory';
    return str.charAt(0).toUpperCase() + str.slice(1);
  };

  const formatBudget = (): string => {
    const min = lead.budget_min ? safeNum(lead.budget_min) : 0;
    const max = lead.budget_max ? safeNum(lead.budget_max) : 0;
    const unit = formatUnit(lead.unit);
    
    // If min and max are same, show only one value
    if (min === max && min > 0) {
      return `₹${min} ${unit}`;
    }
    // If only min exists
    if (min > 0 && max === 0) {
      return `₹${min}+ ${unit}`;
    }
    // If only max exists
    if (max > 0 && min === 0) {
      return `Up to ₹${max} ${unit}`;
    }
    // Both exist
    return `₹${min} - ₹${max} ${unit}`;
  };

  const formatUnit = (unit: string | null): string => {
    if (!unit) return '';
    switch (unit.toUpperCase()) {
      case 'CR':
        return 'Cr';
      case 'L':
        return 'L';
      case 'K':
      case 'TH':
        return 'K';
      default:
        return unit;
    }
  };

  const isInventoryLead = (): boolean => {
    const type = safeStr(lead.lead_type).toLowerCase();
    return ['seller', 'owner', 'landlord', 'builder', 'agent'].includes(type);
  };

  const inventoryFloorPricing = isInventoryLead()
    ? loadInventoryEditPricing(lead).floorPrices.map(row => ({
        floor_label: row.floor, floor_amount: Number(row.price),
      }))
    : [];

  const isClientLead = (): boolean => {
    const type = safeStr(lead.lead_type).toLowerCase();
    return ['buyer', 'tenant'].includes(type);
  };

  // Render a detail row safely
  const renderDetailRow = (icon: string, label: string, value: any) => {
    const strValue = safeStr(value);
    if (!strValue) return null;
    return (
      <View style={styles.detailRow}>
        <Ionicons name={icon as any} size={18} color="#6B7280" />
        <Text style={styles.detailLabel}>{label}</Text>
        <Text style={styles.detailValue}>{strValue}</Text>
      </View>
    );
  };

  // Check if user can view sensitive data for this lead
  const canViewData = canViewLeadContacts(lead, user?.id);
  const canManageLead = canViewSensitiveData(user?.role, user?.id, lead?.created_by, lead?.current_assignee_id || lead?.assigned_to);
  
  // Get display values for sensitive fields (location is visible to everyone)
  const displayPhone = canViewData ? lead?.phone : maskPhone(lead?.phone);
  const displayAddress = canViewData ? lead?.address : (lead?.address ? '**********' : null);
  const latestFollowup = followups[0];
  const matchedPropertyCount = Array.isArray(lead.matched_properties) ? lead.matched_properties.length : 0;
  const commandStats = [
    { label: 'Status', value: safeStr(lead.lead_status) || 'New', color: '#2563EB' },
    { label: 'Temp', value: safeStr(lead.lead_temperature) || 'N/A', color: '#EF4444' },
    { label: isClientLead() ? 'Matches' : 'Files', value: isClientLead() ? String(matchedPropertyCount) : String(images.length + floorplans.length), color: '#059669' },
  ];

  const requestDetailAccess = async () => {
    if (requestingAccess || lead.detail_access_status === 'pending') return;
    setRequestingAccess(true);
    try {
      const result = await api.requestLeadDetailAccess(lead.id);
      setLead((current: any) => current ? { ...current, detail_access_status: result?.status || 'pending' } : current);
      Alert.alert('Request Sent', result?.message || 'The lead creator has been notified.');
    } catch (requestError: any) {
      Alert.alert('Request Failed', requestError?.message || 'Could not request access.');
    } finally {
      setRequestingAccess(false);
    }
  };

  // Toggle selection of matched property
  const toggleMatchedSelection = (propId: number) => {
    setSelectedMatchedIds((current) =>
      current.includes(propId) ? current.filter((id) => id !== propId) : [...current, propId]
    );
  };

  // Share selected matched properties via WhatsApp
  const shareSelectedMatched = async () => {
    if (selectedMatchedIds.length === 0) {
      Alert.alert('Select Properties', 'Please select at least one property to share.');
      return;
    }

    if (!lead?.phone) {
      Alert.alert('No Phone Number', 'Lead does not have a phone number to send WhatsApp message.');
      return;
    }

    setSharingMatched(true);
    try {
      // Convert matched properties to the format expected by composeMultipleInventoriesMessage
      const selectedProps = (lead.matched_properties || []).filter((p: any) => 
        selectedMatchedIds.includes(p.property_id || p.id)
      ).map((p: any) => ({
        id: p.property_id || p.id,
        name: p.property_name,
        location: p.property_location,
        address: p.property_address,
        area_size: p.property_size,
        floor: p.property_floor,
        bhk: p.property_bhk,
        lead_status: p.property_status,
        floor_pricing: p.floor_pricing,
        unit: p.property_unit,
        budget_min: p.property_budget_min,
        budget_max: p.property_budget_max,
        area_unit: p.property_area_unit,
        car_parking_number: p.property_parking,
        required_amenities: p.property_amenities,
        park_facing: p.property_park_facing,
        park_at_rear: p.property_park_at_rear,
        wide_road: p.property_wide_road,
        main_road: p.property_main_road,
        peaceful_location: p.property_peaceful_location,
        corner: p.property_corner,
        notes: p.property_notes,
      }));

      const message = composeMultipleInventoriesMessage(selectedProps);
      await openWhatsApp(lead.phone, message);
    } catch (error: any) {
      Alert.alert('Share Failed', error?.message || 'Could not share via WhatsApp.');
    } finally {
      setSharingMatched(false);
    }
  };

  const getActivityIcon = (activity: any): keyof typeof Ionicons.glyphMap => {
    switch (safeStr(activity.type).toLowerCase()) {
      case 'whatsapp': return 'logo-whatsapp';
      case 'visit': return 'location';
      case 'deal': return 'cash';
      case 'action': return 'calendar';
      case 'conversation':
        switch (safeStr(activity.meta?.channel || activity.title).toLowerCase()) {
          case 'call': return 'call';
          case 'whatsapp': return 'logo-whatsapp';
          case 'sms': return 'chatbubble';
          case 'email': return 'mail';
          case 'visit': return 'walk';
          default: return 'chatbubbles';
        }
      default: return 'ellipse';
    }
  };

  const getActivityColor = (activity: any) => {
    switch (safeStr(activity.type).toLowerCase()) {
      case 'whatsapp': return '#25D366';
      case 'visit': return '#10B981';
      case 'deal': return '#B7791F';
      case 'action': return '#3B82F6';
      case 'conversation': return '#6D5BD0';
      default: return '#6B7280';
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header with Back Button */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBackButton}>
          <Ionicons name="arrow-back" size={24} color="#1F2937" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{'Lead Details'}</Text>
        <View style={styles.headerSpacer} />
      </View>
      
      <ScrollView style={styles.scrollContent}>
      {/* Header */}
      <View style={styles.headerCard}>
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <InventorySourceBadge leadType={lead.lead_type} />
            <Text style={styles.leadName}>{safeStr(lead.name) || 'Unknown'}</Text>
            <View style={styles.badges}>
              {!isAgentInventory(lead.lead_type) && <View style={styles.typeBadge}>
                <Text style={styles.typeBadgeText}>{getTypeLabel(lead.lead_type)}</Text>
              </View>}
              {lead.lead_temperature ? (
                <View style={styles.temperatureBadge}>
                  <Text style={styles.temperatureText}>{safeStr(lead.lead_temperature)}</Text>
                </View>
              ) : null}
            </View>
          </View>
          
          {/* Header Action Icons - Only show edit/delete if user can view data */}
          <View style={styles.headerActions}>
            {canManageLead ? (
              <TouchableOpacity style={styles.headerIconButton} onPress={handleEdit}>
                <Ionicons name="create-outline" size={18} color="#3B82F6" />
              </TouchableOpacity>
            ) : null}
            {isInventoryLead() ? (
              <TouchableOpacity style={styles.headerIconButton} onPress={handleCopyDetails}>
                <Ionicons name="copy-outline" size={18} color="#10B981" />
              </TouchableOpacity>
            ) : null}
            {canManageLead ? (
              <TouchableOpacity style={styles.headerIconButton} onPress={handleDelete}>
                <Ionicons name="trash-outline" size={18} color="#EF4444" />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {!canViewData ? (
          <TouchableOpacity
            style={[styles.actionButton, { marginTop: 12 }]}
            onPress={requestDetailAccess}
            disabled={requestingAccess || lead.detail_access_status === 'pending'}
          >
            {requestingAccess ? <ActivityIndicator size="small" color="#3B82F6" /> : (
              <Ionicons name={lead.detail_access_status === 'pending' ? 'hourglass-outline' : 'shield-checkmark-outline'} size={22} color="#3B82F6" />
            )}
            <Text style={styles.actionButtonText}>{lead.detail_access_status === 'pending' ? 'Pending' : 'Request Access'}</Text>
          </TouchableOpacity>
        ) : null}

        {/* Quick Action Buttons - Only show Call/WhatsApp if user can view data */}
        <View style={styles.actionButtons}>
          {lead.phone && canViewData ? (
            <TouchableOpacity style={styles.actionButton} onPress={handleCall}>
              <Ionicons name="call-outline" size={20} color="#3B82F6" />
              <Text style={styles.actionButtonText}>{'Call'}</Text>
            </TouchableOpacity>
          ) : null}
          {lead.phone && canViewData ? (
            <TouchableOpacity style={styles.actionButton} onPress={handleWhatsApp}>
              <Ionicons name="logo-whatsapp" size={20} color="#25D366" />
              <Text style={styles.actionButtonText}>{'WhatsApp'}</Text>
            </TouchableOpacity>
          ) : null}
          {lead.email ? (
            <TouchableOpacity style={styles.actionButton} onPress={handleEmail}>
              <Ionicons name="mail-outline" size={20} color="#6B7280" />
              <Text style={styles.actionButtonText}>{'Email'}</Text>
            </TouchableOpacity>
          ) : null}
          {isInventoryLead() && canViewData && lead.Property_locationUrl ? (
            <TouchableOpacity
              style={[styles.actionButton, styles.mapActionButton]}
              onPress={handleOpenMap}
              accessibilityRole="button"
              accessibilityLabel="Open location in Google Maps"
            >
              <GoogleMapsIcon />
              <Text style={styles.mapActionButtonText}>Google Maps</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Command Center */}
      <View style={styles.commandCenter}>
        <View style={styles.commandHeader}>
          <View>
            <Text style={styles.commandTitle}>Command Center</Text>
            <Text style={styles.commandSubtitle}>
              {latestFollowup ? `Last touch: ${safeStr(latestFollowup.channel)} - ${safeStr(latestFollowup.outcome)}` : 'No conversation logged yet'}
            </Text>
          </View>
          {lead.is_pending_sync ? (
            <View style={styles.pendingSyncBadge}>
              <Ionicons name="cloud-upload-outline" size={14} color="#D97706" />
              <Text style={styles.pendingSyncText}>Queued</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.commandStats}>
          {commandStats.map((item) => (
            <View key={item.label} style={styles.commandStat}>
              <Text style={[styles.commandStatValue, { color: item.color }]}>{item.value}</Text>
              <Text style={styles.commandStatLabel}>{item.label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.commandActions}>
          <TouchableOpacity style={styles.commandAction} onPress={() => setShowLogModal(true)}>
            <Ionicons name="chatbubbles-outline" size={18} color="#3B82F6" />
            <Text style={styles.commandActionText}>Log</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.commandAction}
            onPress={() => router.push(`/reminders/add?lead_id=${id}&lead_name=${encodeURIComponent(safeStr(lead.name))}` as any)}
          >
            <Ionicons name="alarm-outline" size={18} color="#F59E0B" />
            <Text style={styles.commandActionText}>Reminder</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.commandAction}
            onPress={() => router.push({
              pathname: '/site-visit/add',
              params: { lead_id: id, lead_name: lead?.name }
            } as any)}
          >
            <Ionicons name="location-outline" size={18} color="#10B981" />
            <Text style={styles.commandActionText}>Visit</Text>
          </TouchableOpacity>
          {(isClientLead() || isInventoryLead()) ? (
            <TouchableOpacity
              style={styles.commandAction}
              onPress={() => setShowMatchingModal(true)}
            >
              <Ionicons name={isClientLead() ? 'git-compare-outline' : 'people-outline'} size={18} color="#2563EB" />
              <Text style={styles.commandActionText}>{isClientLead() ? 'Matches' : 'Clients'}</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {isClientLead() ? (
          <View style={styles.matchInsight}>
            <Ionicons name="sparkles" size={18} color="#2563EB" />
            <Text style={styles.matchInsightText}>
              {matchedPropertyCount > 0
                ? `${matchedPropertyCount} matched propert${matchedPropertyCount === 1 ? 'y' : 'ies'} ready for review`
                : 'No matched properties yet. Add requirements or review inventory filters.'}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Lead Dates */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{'Lead Information'}</Text>
        {isInventoryLead() ? renderDetailRow('person-outline', 'Created by', lead.created_by_name || 'Unknown') : null}
        <View style={styles.leadDatesRow}>
          <View style={styles.leadDateItem}>
            <Ionicons name="calendar-outline" size={18} color="#6B7280" />
            <View>
              <Text style={styles.leadDateLabel}>Created</Text>
              <Text style={styles.leadDateValue}>{formatLeadDate(lead.created_at)}</Text>
            </View>
          </View>
          <View style={styles.leadDateItem}>
            <Ionicons name="refresh-outline" size={18} color="#6B7280" />
            <View>
              <Text style={styles.leadDateLabel}>Updated</Text>
              <Text style={styles.leadDateValue}>
                {formatLeadDate(lead.updated_on || lead.updated_at)}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Contact Info */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{'Contact Information'}</Text>
        {renderDetailRow('call', 'Phone', displayPhone)}
        {renderDetailRow('mail', 'Email', lead.email)}
        
        {/* Location - Hyperlinked if Property_locationUrl exists */}
        {lead.location && (
          <View style={styles.detailRow}>
            <Ionicons name="location" size={18} color="#6B7280" />
            <Text style={styles.detailLabel}>Location</Text>
            {canViewData && lead.Property_locationUrl?.trim() ? (
              <SavedMapAddress address={lead.location} url={lead.Property_locationUrl} />
            ) : (
              <Text style={styles.detailValue}>{lead.location}</Text>
            )}
          </View>
        )}
        
        {/* Address - Hyperlinked if Property_locationUrl exists */}
        {displayAddress && (
          <View style={styles.detailRow}>
            <Ionicons name="home" size={18} color="#6B7280" />
            <Text style={styles.detailLabel}>Address</Text>
            {canViewData && lead.Property_locationUrl?.trim() ? (
              <SavedMapAddress address={displayAddress} url={lead.Property_locationUrl} />
            ) : (
              <Text style={styles.detailValue}>{displayAddress}</Text>
            )}
          </View>
        )}
      </View>

      {/* Property Details */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{'Property Details'}</Text>
        {renderDetailRow('business', 'Type', lead.property_type)}
        {renderDetailRow('bed', 'BHK', lead.bhk)}
        {renderDetailRow('layers', 'Floor', lead.floor)}
        {renderDetailRow('resize', 'Covered Area', lead.area_size ? `${safeStr(lead.area_size)} ${lead.area_unit || 'YD'}` : null)}
        {isInventoryLead() ? renderDetailRow('expand', 'Bedroom Dimensions', bedroomDimensions) : null}
        {renderDetailRow('car', 'Parking', lead.car_parking_number)}
        {renderDetailRow('arrow-up', 'Lift', lead.lift_available)}
        {renderDetailRow('compass-outline', 'Direction', lead.building_facing)}
        {renderDetailRow('calendar-outline', 'Possession Date', lead.possession_on ? formatLeadDate(lead.possession_on) : null)}
        {renderDetailRow('time-outline', 'Property Age', (() => {
          const age = lead.property_age ?? lead.how_old;
          if (age == null || String(age).trim() === '') return null;
          return /^\d+$/.test(String(age)) ? `${age} ${Number(age) === 1 ? 'year' : 'years'}` : age;
        })())}
        {!isInventoryLead() && (lead.budget_min || lead.budget_max) ? (
          <View style={styles.detailRow}>
            <Ionicons name="cash" size={18} color="#6B7280" />
            <Text style={styles.detailLabel}>{'Budget'}</Text>
            <Text style={styles.detailValue}>{formatBudget()}</Text>
          </View>
        ) : null}
        <View style={styles.detailRow}>
          <Ionicons name="flag" size={18} color="#6B7280" />
          <Text style={styles.detailLabel}>{'Status'}</Text>
          <Text style={styles.detailValue}>{safeStr(lead.lead_status) || 'New'}</Text>
        </View>
      </View>

      {/* Floor Pricing - For Inventory Leads */}
      {isInventoryLead() && inventoryFloorPricing.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Floor-wise Pricing'}</Text>
          <FloorPricingGrid floorPricing={inventoryFloorPricing} unit={lead.unit} />
        </View>
      ) : null}

      {/* Plot Size Specification - For Inventory Leads */}
      {isInventoryLead() && lead.calculations?.plot_specifications ? (
        <View style={styles.section}>
          <View style={styles.calcHeader}>
            <Ionicons name="calculator-outline" size={20} color="#0369A1" />
            <Text style={styles.sectionTitleWithIcon}>{'Plot Size Specification'}</Text>
          </View>
          <PlotSpecifications plotSpecs={lead.calculations.plot_specifications} />
        </View>
      ) : null}

      {/* Circle Value - For Inventory Leads */}
      {isInventoryLead() && lead.calculations?.circle_values && lead.calculations.circle_values.length > 0 ? (
        <View style={styles.section}>
          <View style={styles.calcHeader}>
            <Ionicons name="stats-chart-outline" size={20} color="#7C3AED" />
            <Text style={styles.sectionTitleWithIcon}>{'Circle Value (approx)'}</Text>
          </View>
          <CircleValues circleValues={lead.calculations.circle_values} />
        </View>
      ) : null}

      {/* Client Notes - Show before Matched Property List */}
      {isClientLead() && lead.notes ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Notes'}</Text>
          <Text style={styles.notesText}>{safeStr(lead.notes)}</Text>
        </View>
      ) : null}

      {/* Matched Property List - For Client Leads */}
      {isClientLead() && lead.matched_properties && lead.matched_properties.length > 0 ? (
        <View style={styles.section}>
          <View style={styles.matchedHeaderRow}>
            <Text style={styles.sectionTitle}>{'Preferred / Shared Properties'}</Text>
            {selectedMatchedIds.length > 0 && (
              <TouchableOpacity 
                style={styles.shareMatchedBtn}
                onPress={shareSelectedMatched}
                disabled={sharingMatched}
              >
                {sharingMatched ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="logo-whatsapp" size={16} color="#FFFFFF" />
                    <Text style={styles.shareMatchedBtnText}>Share ({selectedMatchedIds.length})</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
          {lead.matched_properties.map((prop: any, index: number) => {
            // Check if user can view sensitive data for this matched property
            const canViewPropertyData = prop.can_view_sensitive === true;
            const displayPropertyPhone = canViewPropertyData ? prop.property_phone : (prop.property_phone ? '**********' : null);
            const displayPropertyAddress = canViewPropertyData ? prop.property_address : (prop.property_address ? '**********' : null);
            const propId = prop.property_id || prop.id || index;
            const isSelected = selectedMatchedIds.includes(propId);
            
            return (
            <TouchableOpacity 
              key={index} 
              style={[styles.matchedPropertyCard, isSelected && styles.matchedPropertyCardSelected]}
              onPress={() => toggleMatchedSelection(propId)}
              activeOpacity={0.7}
            >
              {/* Checkbox and Property Header with Action Icons */}
              <View style={styles.matchedPropertyHeader}>
                <View style={[styles.matchedCheckbox, isSelected && styles.matchedCheckboxChecked]}>
                  {isSelected && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
                </View>
                <View style={styles.matchedPropertyNameContainer}>
                  <InventorySourceBadge leadType={prop.property_type} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                    <Text style={styles.matchedPropertyName}>{safeStr(prop.property_name)}</Text>
                    {!isAgentInventory(prop.property_type) && <Text style={styles.matchedPropertyType}>{getTypeLabel(prop.property_type)}</Text>}
                  </View>
                  <Text style={{ fontSize: 11, color: '#94A3B8', marginTop: 3 }}>Lead ID: #{prop.property_id || prop.id}</Text>
                </View>
                <View style={styles.matchedPropertyActions}>
                  {/* Only show Call/WhatsApp icons if user can view data */}
                  {prop.property_phone && canViewPropertyData ? (
                    <TouchableOpacity 
                      style={styles.actionIcon}
                      onPress={(e) => {
                        e.stopPropagation();
                        makeCall(prop.property_phone);
                      }}
                    >
                      <Ionicons name="call" size={18} color="#22C55E" />
                    </TouchableOpacity>
                  ) : null}
                  {prop.property_phone && canViewPropertyData ? (
                    <TouchableOpacity 
                      style={styles.actionIcon}
                      onPress={(e) => {
                        e.stopPropagation();
                        openWhatsApp(prop.property_phone);
                      }}
                    >
                      <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
                    </TouchableOpacity>
                  ) : null}
                  {prop.property_map_url ? (
                    <TouchableOpacity 
                      style={styles.actionIcon}
                      onPress={(e) => {
                        e.stopPropagation();
                        Linking.openURL(prop.property_map_url);
                      }}
                    >
                      <Ionicons name="location" size={18} color="#3B82F6" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
              
              {/* Phone with Gen By - Masked if no permission */}
              {(prop.property_phone || prop.created_by_fullname) ? (
                <View style={styles.matchedPropertyInfoRow}>
                  <Ionicons name="call-outline" size={16} color={canViewPropertyData ? "#22C55E" : "#9CA3AF"} />
                  <Text style={styles.matchedPropertyInfoText}>
                    {displayPropertyPhone || ''}
                    {prop.created_by_fullname ? (
                      <Text style={styles.genByText}>{`  (Gen By: ${safeStr(prop.created_by_fullname)})`}</Text>
                    ) : null}
                  </Text>
                </View>
              ) : null}
              
              {/* Property Details Row - Address (masked) | Location (visible) | Floor | BHK | Size */}
              <View style={styles.matchedPropertyInfoRow}>
                <Ionicons name="home-outline" size={16} color="#6B7280" />
                <Text style={styles.matchedPropertyInfoText}>
                  {[
                    displayPropertyAddress,
                    prop.property_location,
                    prop.property_floor,
                    prop.property_bhk,
                    prop.property_size ? `${prop.property_size} sq yds` : null
                  ].filter(Boolean).join(' | ')}
                </Text>
              </View>
              
              {/* Status Row */}
              {prop.property_status ? (
                <View style={styles.matchedPropertyInfoRow}>
                  <Text style={styles.statusLabel}>{'Status: '}</Text>
                  <Text style={styles.statusValue}>{safeStr(prop.property_status)}</Text>
                </View>
              ) : null}
              
              {/* Notes */}
              {prop.property_notes ? (
                <Text style={styles.matchedPropertyNotes}>
                  {'Notes: '}{safeStr(prop.property_notes)}
                </Text>
              ) : null}
              
              {/* Floor-wise Pricing */}
              {prop.floor_pricing && prop.floor_pricing.length > 0 ? (
                <View style={styles.matchedPropertyFloorPricing}>
                  <Text style={styles.matchedPropertyFloorPricingTitle}>{'Floor-wise Pricing:'}</Text>
                  {prop.floor_pricing.map((fp: any, fpIndex: number) => (
                    <Text key={fpIndex} style={styles.matchedPropertyFloorPricingItem}>
                      {`• ${safeStr(fp.floor_label)}: ₹${safeNum(fp.floor_amount)} ${formatUnit(prop.property_unit).toUpperCase()}`}
                    </Text>
                  ))}
                  <Text style={styles.negotiableText}>{'(All prices are negotiable)'}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
            );
          })}
        </View>
      ) : isClientLead() ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Preferred / Shared Properties'}</Text>
          <Text style={styles.noMatchedText}>{'No preferred or shared properties found'}</Text>
        </View>
      ) : null}

      {/* Additional Features */}
      {(lead.park_facing || lead.wide_road || lead.peaceful_location || lead.main_road || lead.corner) ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Features'}</Text>
          <View style={styles.featuresGrid}>
            {lead.park_facing ? <View style={styles.featureBadge}><Text style={styles.featureText}>{'Park Facing'}</Text></View> : null}
            {lead.wide_road ? <View style={styles.featureBadge}><Text style={styles.featureText}>{'Wide Road'}</Text></View> : null}
            {lead.peaceful_location ? <View style={styles.featureBadge}><Text style={styles.featureText}>{'Peaceful'}</Text></View> : null}
            {lead.main_road ? <View style={styles.featureBadge}><Text style={styles.featureText}>{'Main Road'}</Text></View> : null}
            {lead.corner ? <View style={styles.featureBadge}><Text style={styles.featureText}>{'Corner'}</Text></View> : null}
          </View>
        </View>
      ) : null}

      {/* Notes - For Inventory Leads only (Client notes shown before Matched Properties) */}
      {isInventoryLead() && lead.notes ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Notes'}</Text>
          <Text style={styles.notesText}>{safeStr(lead.notes)}</Text>
        </View>
      ) : null}

      {/* Images & Documents Section - Only for Inventory leads */}
      {isInventoryLead() ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{'Images & Documents'}</Text>
          
          {/* Images Grid */}
          <View style={styles.fileSubsection}>
            <View style={styles.fileSubsectionHeader}>
              <Text style={styles.fileSubsectionTitle}>{'Property Images'}</Text>
              <View style={styles.uploadButtonsRow}>
                <TouchableOpacity 
                  style={styles.uploadButton}
                  onPress={handlePickImage}
                  disabled={uploadingImage}
                >
                  {uploadingImage ? (
                    <ActivityIndicator size="small" color="#3B82F6" />
                  ) : (
                    <>
                      <Ionicons name="images" size={18} color="#3B82F6" />
                      <Text style={styles.uploadButtonText}>{'Gallery'}</Text>
                    </>
                  )}
                </TouchableOpacity>
                <TouchableOpacity 
                  style={styles.uploadButton}
                  onPress={handleTakePhoto}
                  disabled={uploadingImage}
                >
                  <Ionicons name="camera" size={18} color="#3B82F6" />
                  <Text style={styles.uploadButtonText}>{'Camera'}</Text>
                </TouchableOpacity>
              </View>
            </View>
            
            {loadingFiles ? (
              <ActivityIndicator size="small" color="#6B7280" style={styles.loadingFiles} />
            ) : images.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.imageScrollView}>
                {images.map((img, index) => (
                  <TouchableOpacity 
                    key={index} 
                    style={styles.imageCard}
                    onPress={() => handleViewFile(img.url)}
                  >
                    <Image 
                      source={{ uri: img.url }} 
                      style={styles.imageThumbnail}
                      resizeMode="cover"
                    />
                    <Text style={styles.imageFilename} numberOfLines={1}>{safeStr(img.filename)}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <Text style={styles.noFilesText}>{'No images uploaded yet'}</Text>
            )}
          </View>
          
          {/* Floorplans/PDFs */}
          <View style={styles.fileSubsection}>
            <View style={styles.fileSubsectionHeader}>
              <Text style={styles.fileSubsectionTitle}>{'Floor Plans (PDF)'}</Text>
              <TouchableOpacity 
                style={styles.uploadButton}
                onPress={handlePickPdf}
                disabled={uploadingPdf}
              >
                {uploadingPdf ? (
                  <ActivityIndicator size="small" color="#10B981" />
                ) : (
                  <>
                    <Ionicons name="document" size={18} color="#10B981" />
                    <Text style={[styles.uploadButtonText, { color: '#10B981' }]}>{'Upload PDF'}</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
            
            {loadingFiles ? (
              <ActivityIndicator size="small" color="#6B7280" style={styles.loadingFiles} />
            ) : floorplans.length > 0 ? (
              <View style={styles.pdfList}>
                {floorplans.map((pdf, index) => (
                  <TouchableOpacity 
                    key={index} 
                    style={styles.pdfCard}
                    onPress={() => handleViewFile(pdf.url)}
                  >
                    <Ionicons name="document-text" size={24} color="#EF4444" />
                    <View style={styles.pdfInfo}>
                      <Text style={styles.pdfFilename} numberOfLines={1}>{safeStr(pdf.filename)}</Text>
                      <Text style={styles.pdfSize}>{`${Math.round(pdf.size / 1024)} KB`}</Text>
                    </View>
                    <Ionicons name="open-outline" size={18} color="#6B7280" />
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              <Text style={styles.noFilesText}>{'No floor plans uploaded yet'}</Text>
            )}
          </View>
        </View>
      ) : null}

      {/* Activity Timeline Section */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{'Activity Timeline'}</Text>
          <TouchableOpacity 
            style={styles.addLogButton}
            onPress={() => setShowLogModal(true)}
          >
            <Ionicons name="add-circle" size={24} color="#3B82F6" />
            <Text style={styles.addLogButtonText}>{'Log'}</Text>
          </TouchableOpacity>
        </View>
        
        {activityItems.length > 0 ? (
          activityItems.map((activity, index) => {
            const activityColor = getActivityColor(activity);
            return (
              <View key={`${activity.type}-${activity.id}-${index}`} style={styles.timelineCard}>
                <View style={[styles.timelineIcon, { backgroundColor: activityColor }]}>
                  <Ionicons name={getActivityIcon(activity)} size={15} color="#FFFFFF" />
                </View>
                <View style={styles.timelineContent}>
                  <View style={styles.timelineHeader}>
                    <Text style={styles.timelineTitle}>{safeStr(activity.title || activity.description || activity.type)}</Text>
                    {activity.status ? (
                      <View style={styles.timelineStatusBadge}>
                        <Text style={styles.timelineStatusText}>{safeStr(activity.status)}</Text>
                      </View>
                    ) : null}
                  </View>
                  {activity.description ? (
                    <Text style={styles.timelineDescription}>{safeStr(activity.description)}</Text>
                  ) : null}
                  <View style={styles.timelineFooter}>
                    <Text style={styles.timelineDate}>{formatDateTime(activity.date)}</Text>
                    {activity.created_by ? (
                      <Text style={styles.timelineOwner}>by {safeStr(activity.created_by)}</Text>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })
        ) : (
          <Text style={styles.noFollowupsText}>{'No activity logged yet'}</Text>
        )}
      </View>

      <LeadCollaborationPanel leadId={String(id)} />

      {/* Spacing at bottom */}
      <View style={styles.bottomSpacing} />
      </ScrollView>

      {/* Log Conversation Modal */}
      <Modal
        visible={showLogModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowLogModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{'Log Conversation'}</Text>
              <TouchableOpacity onPress={() => setShowLogModal(false)}>
                <Ionicons name="close" size={24} color="#6B7280" />
              </TouchableOpacity>
            </View>
            
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.modalLabel}>{'Date of Conversation'}</Text>
              <TouchableOpacity style={styles.dateSelector} onPress={() => setShowLogDatePicker(true)}>
                <Text style={styles.dateSelectorText}>{logDate || 'Select date'}</Text>
                <Ionicons name="calendar-outline" size={18} color="#6B7280" />
              </TouchableOpacity>
              {showLogDatePicker && (
                <DateTimePicker
                  style={styles.compactDatePicker}
                  value={parseInputDate(logDate)}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'compact' : 'default'}
                  onChange={(_, date) => {
                    setShowLogDatePicker(false);
                    if (date) setLogDate(formatDateForInput(date));
                  }}
                />
              )}
              
              <Text style={styles.modalLabel}>{'Channel'}</Text>
              <View style={styles.optionWrap}>
                {CHANNELS.map((channel) => (
                  <TouchableOpacity
                    key={channel}
                    style={[styles.optionChip, logChannel === channel && styles.optionChipActive]}
                    onPress={() => setLogChannel(channel)}
                  >
                    <Text style={[styles.optionChipText, logChannel === channel && styles.optionChipTextActive]}>{channel}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              
              <Text style={styles.modalLabel}>{'Outcome'}</Text>
              <View style={styles.optionWrap}>
                {OUTCOMES.map((outcome) => (
                  <TouchableOpacity
                    key={outcome}
                    style={[styles.optionChip, logOutcome === outcome && styles.optionChipActive]}
                    onPress={() => setLogOutcome(outcome)}
                  >
                    <Text style={[styles.optionChipText, logOutcome === outcome && styles.optionChipTextActive]}>{outcome}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              
              <Text style={styles.modalLabel}>{'Notes'}</Text>
              <TextInput
                style={styles.notesInput}
                multiline
                numberOfLines={3}
                placeholder="Add notes about this conversation..."
                value={logNotes}
                onChangeText={setLogNotes}
              />
              
              <Text style={styles.modalLabel}>{'Next Reminder Date (Optional)'}</Text>
              <TouchableOpacity style={styles.dateSelector} onPress={() => setShowNextDatePicker(true)}>
                <Text style={styles.dateSelectorText}>{nextReminderDate || 'Select next reminder date'}</Text>
                <Ionicons name="calendar-outline" size={18} color="#6B7280" />
              </TouchableOpacity>
              {showNextDatePicker && (
                <DateTimePicker
                  style={styles.compactDatePicker}
                  value={parseInputDate(nextReminderDate)}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'compact' : 'default'}
                  onChange={(_, date) => {
                    setShowNextDatePicker(false);
                    if (date) setNextReminderDate(formatDateForInput(date));
                  }}
                />
              )}
            </ScrollView>
            
            <View style={styles.modalActions}>
              <TouchableOpacity 
                style={styles.cancelButton}
                onPress={() => setShowLogModal(false)}
              >
                <Text style={styles.cancelButtonText}>{'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.saveLogButton, savingLog && styles.disabledButton]}
                onPress={handleSaveLog}
                disabled={savingLog}
              >
                {savingLog ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveLogButtonText}>{'Save Log'}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <MatchingLeadsModal
        visible={showMatchingModal}
        lead={lead}
        mode={isClientLead() ? 'inventory' : 'clients'}
        onClose={() => setShowMatchingModal(false)}
        onSaved={loadLead}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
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
  headerBackButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
  },
  headerSpacer: {
    width: 40,
  },
  scrollContent: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#6B7280',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    padding: 20,
  },
  errorText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#374151',
    marginTop: 16,
    textAlign: 'center',
  },
  errorSubText: {
    fontSize: 14,
    color: '#6B7280',
    marginTop: 8,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  backButton: {
    marginTop: 24,
    backgroundColor: '#3B82F6',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  backButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  headerCard: {
    backgroundColor: '#FFFFFF',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerLeft: {
    flex: 1,
    paddingRight: 12,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  headerIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  leadName: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 8,
  },
  badges: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  typeBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    marginRight: 8,
  },
  typeBadgeText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E40AF',
  },
  temperatureBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  temperatureText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  actionButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionButton: {
    flexGrow: 1,
    flexBasis: '28%',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    padding: 12,
    borderRadius: 12,
  },
  actionButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  mapActionButton: { backgroundColor: '#2563EB' },
  mapActionButtonText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  commandCenter: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  commandHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  commandTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  commandSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 3,
  },
  pendingSyncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  pendingSyncText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D97706',
  },
  commandStats: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  commandStat: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    padding: 10,
  },
  commandStatValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  commandStatLabel: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    fontWeight: '600',
  },
  commandActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  commandAction: {
    flex: 1,
    minWidth: '22%',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 4,
  },
  commandActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
  },
  matchInsight: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  matchInsightText: {
    flex: 1,
    fontSize: 12,
    color: '#1E40AF',
    fontWeight: '600',
    marginLeft: 8,
  },
  section: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    marginHorizontal: 12,
    borderRadius: 14,
    marginTop: 12,
  },
  bottomSpacing: {
    height: 40,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 16,
  },
  leadDatesRow: {
    flexDirection: 'row',
    gap: 12,
  },
  leadDateItem: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    padding: 10,
  },
  leadDateLabel: {
    fontSize: 11,
    color: '#6B7280',
  },
  leadDateValue: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1F2937',
    marginTop: 2,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  detailLabel: {
    flex: 1,
    fontSize: 14,
    color: '#6B7280',
    marginLeft: 12,
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1F2937',
    textAlign: 'right',
    flex: 1,
  },
  mapLinkContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    justifyContent: 'flex-end',
    gap: 4,
  },
  mapLinkText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#3B82F6',
    textDecorationLine: 'underline',
    textAlign: 'right',
  },
  featuresGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  floorPricingGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  floorPricingCard: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    marginRight: 12,
    marginBottom: 12,
    minWidth: 100,
    alignItems: 'center',
  },
  floorLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#065F46',
    marginBottom: 4,
  },
  floorPrice: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#047857',
  },
  featureBadge: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginRight: 8,
    marginBottom: 8,
  },
  featureText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#0369A1',
  },
  notesText: {
    fontSize: 14,
    color: '#4B5563',
    lineHeight: 22,
  },
  noMatchedText: {
    fontSize: 14,
    color: '#9CA3AF',
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 20,
  },
  matchedHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  shareMatchedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#22C55E',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
  },
  shareMatchedBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  matchedPropertyCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: '#E2E8F0',
  },
  matchedPropertyCardSelected: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  matchedCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  matchedCheckboxChecked: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  matchedPropertyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  matchedPropertyNameContainer: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  matchedPropertyName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E293B',
  },
  matchedPropertyType: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  matchedPropertyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
  },
  actionIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  matchedPropertyInfoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  matchedPropertyInfoText: {
    fontSize: 13,
    color: '#374151',
    marginLeft: 8,
    flex: 1,
    lineHeight: 18,
  },
  genByText: {
    fontSize: 12,
    color: '#6B7280',
    fontStyle: 'italic',
  },
  statusLabel: {
    fontSize: 13,
    color: '#6B7280',
    marginLeft: 24,
  },
  statusValue: {
    fontSize: 13,
    color: '#059669',
    fontWeight: '600',
  },
  matchedPropertyNotes: {
    fontSize: 12,
    color: '#6B7280',
    fontStyle: 'italic',
    marginTop: 4,
    marginBottom: 8,
    paddingLeft: 24,
  },
  matchedPropertyTypeBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  matchedPropertyTypeText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#1E40AF',
  },
  matchedPropertyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  matchedPropertyRowText: {
    fontSize: 14,
    color: '#475569',
    marginLeft: 8,
    flex: 1,
  },
  matchedPropertyAddressContainer: {
    flex: 1,
    marginLeft: 8,
  },
  matchedPropertyAddressText: {
    fontSize: 14,
    color: '#475569',
  },
  matchedPropertyDetailsText: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  linkText: {
    color: '#3B82F6',
    textDecorationLine: 'underline',
  },
  matchedPropertyDetails: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#F1F5F9',
    padding: 10,
    borderRadius: 8,
    marginBottom: 8,
  },
  matchedPropertyDetailText: {
    fontSize: 13,
    color: '#64748B',
  },
  matchedPropertyNotesRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    padding: 10,
    borderRadius: 8,
    marginBottom: 8,
  },
  matchedPropertyNotesText: {
    fontSize: 13,
    color: '#92400E',
    marginLeft: 8,
    flex: 1,
  },
  matchedPropertyFloorPricing: {
    backgroundColor: '#F0FDF4',
    padding: 12,
    borderRadius: 8,
    marginTop: 8,
  },
  matchedPropertyFloorPricingTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#065F46',
    marginBottom: 6,
  },
  matchedPropertyFloorPricingItem: {
    fontSize: 14,
    color: '#047857',
    fontWeight: '500',
    marginLeft: 4,
    marginBottom: 2,
  },
  negotiableText: {
    fontSize: 12,
    color: '#6B7280',
    fontStyle: 'italic',
    marginTop: 6,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  addLogButton: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  addLogButtonText: {
    color: '#3B82F6',
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 4,
  },
  followupCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 14,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#3B82F6',
  },
  followupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  followupChannelBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#3B82F6',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    marginRight: 8,
  },
  followupChannelText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
  },
  followupOutcomeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  followupOutcomeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  followupNotes: {
    fontSize: 14,
    color: '#374151',
    lineHeight: 20,
    marginBottom: 8,
  },
  followupFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  followupDate: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  followupOwner: {
    fontSize: 12,
    color: '#6B7280',
    fontStyle: 'italic',
  },
  noFollowupsText: {
    fontSize: 14,
    color: '#9CA3AF',
    textAlign: 'center',
    paddingVertical: 20,
    fontStyle: 'italic',
  },
  timelineCard: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  timelineIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    marginTop: 2,
  },
  timelineContent: {
    flex: 1,
    minWidth: 0,
  },
  timelineHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  timelineTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    lineHeight: 20,
  },
  timelineStatusBadge: {
    backgroundColor: '#EEF2FF',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  timelineStatusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4338CA',
  },
  timelineDescription: {
    fontSize: 13,
    color: '#4B5563',
    lineHeight: 19,
    marginTop: 5,
  },
  timelineFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 8,
  },
  timelineDate: {
    flex: 1,
    fontSize: 12,
    color: '#6B7280',
  },
  timelineOwner: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    maxHeight: '82%',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#1F2937',
  },
  modalLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#374151',
    marginBottom: 8,
    marginTop: 12,
  },
  modalScroll: {
    flexGrow: 0,
  },
  modalScrollContent: {
    paddingBottom: 12,
  },
  optionWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dateSelector: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dateSelectorText: {
    fontSize: 14,
    color: '#1F2937',
  },
  compactDatePicker: {
    alignSelf: 'flex-start',
    marginTop: 8,
    marginBottom: 4,
  },

  optionChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  optionChipActive: {
    backgroundColor: '#DBEAFE',
    borderColor: '#3B82F6',
  },
  optionChipText: {
    fontSize: 13,
    color: '#4B5563',
    fontWeight: '500',
  },
  optionChipTextActive: {
    color: '#1D4ED8',
    fontWeight: '600',
  },
  notesInput: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 14,
    fontSize: 14,
    color: '#1F2937',
    textAlignVertical: 'top',
    minHeight: 110,
    maxHeight: 150,
  },
  dateInput: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 14,
    fontSize: 14,
    color: '#1F2937',
    marginBottom: 4,
  },
  modalActions: {
    flexDirection: 'row',
    marginTop: 12,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginRight: 10,
  },
  cancelButtonText: {
    color: '#6B7280',
    fontSize: 16,
    fontWeight: '600',
  },
  saveLogButton: {
    flex: 1,
    backgroundColor: '#3B82F6',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
  },
  saveLogButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  disabledButton: {
    opacity: 0.6,
  },
  bottomActions: {
    padding: 20,
    paddingBottom: 40,
  },
  deleteButton: {
    flexDirection: 'row',
    backgroundColor: '#EF4444',
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginLeft: 8,
  },
  // File upload styles
  fileSubsection: {
    marginBottom: 20,
  },
  fileSubsectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  fileSubsectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#374151',
  },
  uploadButtonsRow: {
    flexDirection: 'row',
  },
  uploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginLeft: 8,
  },
  uploadButtonText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#3B82F6',
    marginLeft: 4,
  },
  loadingFiles: {
    marginVertical: 20,
  },
  imageScrollView: {
    marginTop: 8,
  },
  imageCard: {
    marginRight: 12,
    alignItems: 'center',
  },
  imageThumbnail: {
    width: 100,
    height: 100,
    borderRadius: 8,
    backgroundColor: '#E5E7EB',
  },
  imageFilename: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 4,
    maxWidth: 100,
    textAlign: 'center',
  },
  noFilesText: {
    fontSize: 14,
    color: '#9CA3AF',
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 16,
  },
  pdfList: {
    marginTop: 8,
  },
  pdfCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
  },
  pdfInfo: {
    flex: 1,
    marginLeft: 12,
  },
  pdfFilename: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1F2937',
  },
  pdfSize: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  // Plot Specs and Circle Value styles
  calcHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitleWithIcon: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
    marginLeft: 8,
  },
  specGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  specCard: {
    flex: 1,
    backgroundColor: '#F0F9FF',
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  specLabel: {
    fontSize: 12,
    color: '#0369A1',
    marginBottom: 4,
  },
  specValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0C4A6E',
  },
  circleValueGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 12,
  },
  circleValueCard: {
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    minWidth: 80,
  },
  circleFloorLabel: {
    fontSize: 11,
    color: '#7C3AED',
    marginBottom: 2,
  },
  circleFloorValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#5B21B6',
  },
  totalCircleValueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#7C3AED',
    padding: 14,
    borderRadius: 10,
  },
  totalCircleLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#FFFFFF',
  },
  totalCircleValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
