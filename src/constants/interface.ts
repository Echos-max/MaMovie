import { Platform, PlatformColor } from 'react-native';

const system = (name: string, fallback: string) => Platform.OS === 'ios' ? PlatformColor(name) : fallback;

export const ui = {
  page: system('systemGroupedBackground', '#F4F4F8'),
  surface: system('secondarySystemGroupedBackground', '#FFFFFF'),
  raised: system('tertiarySystemGroupedBackground', '#F0F2F6'),
  fill: system('tertiarySystemFill', '#E8E9EF'),
  selected: system('secondarySystemFill', '#D9DFEA'),
  text: system('label', '#1B1D24'),
  secondary: system('secondaryLabel', '#555966'),
  subtle: system('secondaryLabel', '#666B78'),
  separator: system('separator', '#DADCE3'),
  accent: system('systemBlue', '#0762C6'),
  accentFill: '#075EBC',
  danger: system('systemRed', '#B72820'),
  success: system('systemGreen', '#187643'),
  warning: system('systemOrange', '#915700'),
};
