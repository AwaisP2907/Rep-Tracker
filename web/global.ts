// Polyfill Buffer for react-native-ble-plx base64 handling
import { Buffer } from 'buffer';
global.Buffer = Buffer;
