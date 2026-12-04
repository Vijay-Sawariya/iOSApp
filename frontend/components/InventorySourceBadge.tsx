import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const isAgentInventory = (type: unknown): boolean => String(type || '').trim().toLowerCase() === 'agent';
export const agentInventoryAccent = { borderLeftWidth: 3, borderLeftColor: '#B18222' };

export default function InventorySourceBadge({ leadType }: { leadType?: unknown }) {
  if (!isAgentInventory(leadType)) return null;
  return <View style={styles.source} accessible accessibilityLabel="Agent Inventory. Sourced through an agent. Lower priority.">
    <View style={styles.badge}>
      <Ionicons name="people-outline" size={13} color="#704C0A" />
      <Text style={styles.label}>Agent Inventory</Text>
    </View>
    <Text style={styles.note}>Via agent · Lower priority</Text>
  </View>;
}
const styles = StyleSheet.create({
  source: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginVertical: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#FFF7E6', borderColor: '#D8BD80', borderWidth: 1, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  label: { color: '#704C0A', fontSize: 12, fontWeight: '700' },
  note: { color: '#665638', fontSize: 12 },
});
