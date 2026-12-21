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
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundRecording: false }],
    ['expo-secure-store', { configureAndroidBackup: false, faceIDPermission: false }],
    ['expo-splash-screen', { backgroundColor: colors.obsidian }],
  ],
  experiments: { typedRoutes: true },
  android: {
    package: 'com.sushifyyyy.studio', versionCode: Number(process.env.SUSHIFY_VERSION_CODE || 4),
    allowBackup: false, softwareKeyboardLayoutMode: 'resize',
    blockedPermissions: [
      'android.permission.RECORD_AUDIO', 'android.permission.CAMERA',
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
