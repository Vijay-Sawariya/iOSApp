import React from 'react';
import { Image, StyleSheet } from 'react-native';

export default function GoogleMapsIcon() {
  return <Image source={require('../assets/images/google-maps.png')} style={styles.icon} resizeMode="contain" accessible={false} />;
}

const styles = StyleSheet.create({
  icon: { width: 28, height: 28, flexShrink: 0 },
});
