import 'tsx/cjs';

import type { ExpoConfig } from 'expo/config';

import { colors } from './src/theme/theme';

export default {
  name: 'Sushifyyyy',
  slug: 'sushifyyyy',
  scheme: 'sushifyyyy',
  version: '1.0.1',
  orientation: 'portrait',
  platforms: ['android', 'ios'],
  userInterfaceStyle: 'dark',
  backgroundColor: colors.obsidian,
  plugins: [
    'expo-router',
    'expo-asset',
    ['expo-audio', { microphonePermission: 'Allow Sushifyyyy to record your voice.', enableBackgroundRecording: false }],
    ['expo-image-picker', {
      cameraPermission: 'Allow Sushifyyyy to open your phone camera for performance videos.',
      microphonePermission: 'Allow Sushifyyyy to record sound with your performance video.',
      photosPermission: false,
    }],
    ['expo-secure-store', { configureAndroidBackup: false, faceIDPermission: false }],
    ['expo-splash-screen', { backgroundColor: colors.obsidian }],
  ],
  experiments: { typedRoutes: true },
  android: {
    package: 'com.sushifyyyy.studio', versionCode: Number(process.env.SUSHIFY_VERSION_CODE || 4),
    allowBackup: false, softwareKeyboardLayoutMode: 'resize',
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
    ],
  },
  ios: { bundleIdentifier: 'com.sushifyyyy.studio' },
} satisfies ExpoConfig;
