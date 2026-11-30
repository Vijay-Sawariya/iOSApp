import React from 'react';
import { Alert, Linking, StyleSheet, Text, TouchableOpacity } from 'react-native';
import GoogleMapsIcon from './GoogleMapsIcon';

export default function SavedMapAddress({ address, url }: { address: string; url: string }) {
  return <TouchableOpacity style={styles.row} accessibilityRole="button"
    accessibilityLabel={`Open ${address || 'location'} in Google Maps`}
    onPress={event => {
      event.stopPropagation();
      void Linking.openURL(url.trim()).catch(() => Alert.alert('Unable to open map', 'Please try again.'));
    }}>
    <GoogleMapsIcon />
    <Text style={styles.text} numberOfLines={2}>{address || 'View location'}</Text>
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, minWidth: 0, minHeight: 36 },
  text: { color: '#EA4335', fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
