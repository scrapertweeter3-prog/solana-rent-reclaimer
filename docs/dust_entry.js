import { Buffer } from 'buffer';
if (!window.Buffer) window.Buffer = Buffer;
if (!window.global) window.global = globalThis;
if (!window.process) window.process = { env: {} };
import './dust_main.js';
export * from './dust.js';
