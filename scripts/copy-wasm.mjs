// Chép WASM của MediaPipe vào public/wasm để chạy offline (không phụ thuộc CDN)
import { cpSync, mkdirSync, existsSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
if (existsSync(src)) { mkdirSync('public/wasm', { recursive: true }); cpSync(src, 'public/wasm', { recursive: true }); console.log('copied mediapipe wasm'); }
